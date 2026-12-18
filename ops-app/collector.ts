import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';

const source = resolve(import.meta.dirname, '..', 'OrinsCorp Infrastructure');
const allowed = /^(ROUTER_|OMADA_|SWITCH_|NAS_|HPE_|DSM_)/;

function localTarget(url?: string) {
  const target = url ? URL.parse(url) : null;
  if (target?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname) && target.port) {
    return { host: target.hostname, port: Number(target.port) };
  }
}

function launchCollector(port?: number) {
  const settings = readFileSync(resolve(source, 'monitoring.ps1'), 'utf8');
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase();
    env[process.platform === 'win32' || allowed.test(upper) ? upper : key] = value;
  }
  env.LISTEN_HOST = '127.0.0.1';
  if (port) env.LISTEN_PORT = String(port);
  for (const key of ['TELEGRAM_TOKEN', 'TELEGRAM_CHAT_ID', 'SMTP_HOST', 'MAIL_TO']) delete env[key];

  // Match the original PowerShell launcher's device assignments.
  for (const line of settings.split(/\r?\n/)) {
    const assignment = /^\s*\$env:([A-Z_]+)\s*=\s*'((?:[^']|'')*)'\s*(?:#.*)?$/i.exec(line);
    if (assignment && allowed.test(assignment[1].toUpperCase())) {
      const [, name, value] = assignment;
      env[name.toUpperCase()] = value.replace(/''/g, "'");
    }
  }
  if (!env.ROUTER_HOST || !env.ROUTER_USER || !env.ROUTER_PASS) {
    throw new Error('Lengkapi konfigurasi router pada monitoring.ps1 atau environment collector.');
  }
  return spawn(env.OPS_PYTHON || 'python.exe', ['-u', 'server.py', '--collector-only'],
    { cwd: source, env, stdio: 'inherit', windowsHide: true });
}

function portInUse(target: { host: string; port: number }) {
  return new Promise<boolean>(resolve => {
    const socket = createConnection(target);
    const finish = (inUse: boolean) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1500, () => finish(false));
  });
}

export function superviseCollector(url?: string) {
  const target = localTarget(url);
  if (!target || process.env.OPS_AUTOSTART_COLLECTOR === '0') return;
  const { port } = target;

  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  let child: ReturnType<typeof launchCollector> | undefined;
  let reported = '';
  const report = (message: string) => {
    if (reported !== message) console.error(message);
    reported = message;
  };
  const schedule = () => {
    if (!stopped) retry = setTimeout(check, 5000).unref();
  };
  const check = async () => {
    const occupied = await portInUse(target);
    if (stopped) return;
    if (occupied) {
      reported = '';
      schedule();
      return;
    }
    try {
      const collector = launchCollector(port);
      child = collector;
      collector.once('error', () => report('Collector: Python tidak dapat dijalankan. Periksa OPS_PYTHON.'));
      collector.once('close', code => {
        child = undefined;
        if (!stopped && collector.pid) report(code === null ? 'Collector berhenti. Mencoba lagi.' :
          `Collector berhenti (kode ${code}). Mencoba lagi.`);
        schedule();
      });
    } catch (error) {
      report(`Collector: ${(error as Error).message}`);
      schedule();
    }
  };

  void check();
  return () => {
    stopped = true;
    clearTimeout(retry);
    child?.kill();
  };
}

if (import.meta.main) {
  const target = localTarget(process.env.OPS_MONITOR_URL);
  if (process.env.OPS_MONITOR_URL && !target) {
    throw new Error('Collector lokal memerlukan OPS_MONITOR_URL HTTP menuju localhost dengan port.');
  }
  const child = launchCollector(target?.port);
  child.on('error', () => {
    console.error('Python tidak dapat dijalankan. Isi OPS_PYTHON dengan path python.exe.');
    process.exitCode = 1;
  });
  child.on('exit', code => { process.exitCode = code ?? 1; });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill());
}
