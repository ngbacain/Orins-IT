import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

export const managedCollectorUrl = url => url || 'http://127.0.0.1:8080';

export function runtimeId(directory) {
  const path = realpathSync(directory);
  return createHash('sha256').update(process.platform === 'win32' ? path.toLowerCase() : path).digest('hex');
}

function controlTask(command, directory, name) {
  const script = readFileSync(new URL('orins-task.ps1', import.meta.url), 'utf8');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    windowsHide: true, encoding: 'utf8',
    env: { ...process.env, ORINS_TASK_COMMAND: command, ORINS_TASK_DIRECTORY: directory,
      ORINS_TASK_NAME: name, ORINS_TASK_NODE: process.execPath },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const diagnostic = result.stderr.match(/<S S="Error">(.*?)<\/S>/)?.[1]?.replace(/_x000D__x000A_/g, '').trim();
    throw new Error(`Task Scheduler gagal menjalankan ${command}. ${diagnostic || ''}\nJika Windows menolak akses, jalankan tombol sebagai administrator dengan akun yang akan menjalankan portal.`);
  }
}

function listenerExists(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = listening => { socket.destroy(); resolve(listening); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}

async function readJson(url) {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) });
    if (response.ok) return await response.json();
  } catch {}
}

async function waitFor(check, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await delay(700);
  }
  return false;
}

function installDependencies(directory) {
  const lock = createHash('sha256').update(readFileSync(join(directory, 'package-lock.json'))).digest('hex');
  const modules = join(directory, 'node_modules');
  const stamp = join(modules, '.orins-lock');
  if (existsSync(modules) && (lstatSync(modules).isSymbolicLink() || realpathSync(modules).toLowerCase() !== modules.toLowerCase())) {
    throw new Error('node_modules harus berada di folder ops-app untuk menjalankan npm ci otomatis.');
  }
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === lock && existsSync(join(modules, '.package-lock.json'))) return;

  console.log('Menyiapkan dependensi sesuai package-lock.json...');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'npm.cmd ci --no-audit --no-fund; exit $LASTEXITCODE'], { cwd: directory, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('npm ci gagal. Periksa pesan di atas lalu klik lagi untuk mencoba.');
  writeFileSync(stamp, lock);
}

export async function deployWindows() {
  if (process.platform !== 'win32') throw new Error('Autostart ini memerlukan Windows Task Scheduler.');
  const directory = realpathSync(import.meta.dirname);
  const id = runtimeId(directory);
  const name = `Orins IT ${id.slice(0, 10)}`;
  const envFile = join(directory, '.env');
  const config = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  const port = Number(process.env.OPS_PORT || config.OPS_PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('OPS_PORT di .env harus berupa port antara 1 dan 65535.');
  const health = `http://127.0.0.1:${port}/api/health`;
  const current = await readJson(health);
  if ((!current?.managed || current.checkout !== id) && await listenerExists(port)) {
    throw new Error(`Port ${port} masih dipakai proses di luar task ${name}. Jika portal masih dijalankan lewat npm.cmd start, tutup proses lama sekali lalu klik tombol lagi.`);
  }

  console.log(`Menyiapkan autostart Windows: ${name}.`);
  controlTask('Stop', directory, name);
  if (!(await waitFor(async () => !(await listenerExists(port)), 15000))) {
    throw new Error(`Port ${port} belum bebas setelah task Orins IT dihentikan.`);
  }
  installDependencies(directory);
  console.log('Menjalankan Orins IT...');
  controlTask('Start', directory, name);
  if (!(await waitFor(async () => {
    const ready = await readJson(health);
    return ready?.checkout === id && ready.managed && ready.boot !== current?.boot;
  }, 30000))) throw new Error(`Portal belum merespons. Periksa Last Run Result task ${name} di Task Scheduler.`);

  console.log(`Orins IT aktif di http://127.0.0.1:${port}. Autostart terpasang.`);
  const monitor = URL.parse(managedCollectorUrl(process.env.OPS_MONITOR_URL || config.OPS_MONITOR_URL));
  if (monitor?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(monitor.hostname) && monitor.port) {
    const collectorReady = await waitFor(async () => {
      const data = await readJson(new URL('/api/data', monitor));
      return Boolean(data?.isp && Number.isFinite(Number(data.ts)));
    }, 30000);
    if (!collectorReady) throw new Error('Portal aktif, tetapi collector lokal belum mengirim data. Periksa Python, folder Infrastruktur, dan OPS_AUTOSTART_COLLECTOR di .env.');
    console.log('Collector lokal sudah mengirim data.');
  } else if (monitor) console.log('Portal memakai collector yang dikonfigurasi di OPS_MONITOR_URL.');
}
