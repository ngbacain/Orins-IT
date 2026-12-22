import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { deploymentHost, deploymentSubnets, portalHost } from './portal-network.mjs';

export const managedCollectorUrl = url => url || 'http://127.0.0.1:8080';
export const portalProbeHost = host => host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
export const portalUrl = (host, port) => `http://${host.includes(':') ? `[${host}]` : host}:${port}`;

function collectorDiagnosis(startup, payload) {
  if (payload?.error) {
    if (/\b401\b|\b403\b|AuthError/i.test(String(payload.error))) return 'Collector hidup, tetapi autentikasi MikroTik ditolak.';
    return 'Collector merespons, tetapi pengambilan data router gagal. Buka modul Infrastruktur untuk melihat statusnya.';
  }
  const message = {
    'disabled': 'Autostart collector dimatikan oleh OPS_AUTOSTART_COLLECTOR=0.',
    'missing-script': 'Collector bawaan ops-app/collector/server.py tidak ditemukan. Periksa hasil pull.',
    'missing-router-config': 'Isi ROUTER_HOST, ROUTER_USER, dan ROUTER_PASS di ops-app/.env server atau gunakan konfigurasi perangkat lama (monitoring.ps1 atau collector.settings.json).',
    'python-unavailable': 'Python 3 tidak ditemukan oleh akun Task Scheduler. Isi OPS_PYTHON dengan path lengkap ke python.exe.',
    'python-spawn-failed': 'Python ditemukan, tetapi proses collector tidak dapat dimulai oleh akun Task Scheduler.',
    'python-import-error': 'Collector berhenti karena ada modul Python yang tidak dapat diimpor.',
    'collector-exited': 'Proses collector berhenti'+(Number.isInteger(startup?.exitCode)?' dengan kode '+startup.exitCode:'')+'.',
    'port-in-use': 'Port collector sudah dipakai, tetapi endpoint /api/data belum mengirim data router.',
    'started': 'Python sudah berjalan, tetapi endpoint collector belum mengirim data router.',
  };
  return message[startup?.state]||'Collector belum siap. Cek collectorStartup pada /api/health.';
}

export function runtimeId(directory) {
  const path = realpathSync(directory);
  return createHash('sha256').update(process.platform === 'win32' ? path.toLowerCase() : path).digest('hex');
}

function controlTask(command, directory, name, network) {
  const script = readFileSync(new URL('orins-task.ps1', import.meta.url), 'utf8');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    windowsHide: true, encoding: 'utf8',
    env: { ...process.env, ORINS_TASK_COMMAND: command, ORINS_TASK_DIRECTORY: directory,
      ORINS_TASK_NAME: name, ORINS_TASK_NODE: process.execPath,
      ORINS_TASK_HOST: network?.host, ORINS_TASK_PORT: network?.port,
      ORINS_TASK_SUBNETS: network && deploymentSubnets.join(',') },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const diagnostic = result.stderr.match(/<S S="Error">(.*?)<\/S>/)?.[1]?.replace(/_x000D__x000A_/g, '').trim();
    throw new Error(`Task Scheduler gagal menjalankan ${command}. ${diagnostic || ''}\nJika Windows menolak akses, jalankan tombol sebagai administrator dengan akun yang akan menjalankan portal.`);
  }
}

function listenerExists(host, port) {
  return new Promise(resolve => {
    const socket = createConnection({ host, port });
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
  const host = portalProbeHost(portalHost(process.env.OPS_HOST || config.OPS_HOST));
  const address = portalUrl(host, port);
  const health = `${address}/api/health`;
  const current = await readJson(health);
  const previous = host !== '127.0.0.1' && await readJson(`${portalUrl('127.0.0.1', port)}/api/health`);
  const owns = status => status?.managed && status.checkout === id;
  if ((!owns(current) && await listenerExists(host, port)) ||
      (host !== '127.0.0.1' && !owns(previous) && await listenerExists('127.0.0.1', port))) {
    throw new Error(`Port ${port} masih dipakai proses di luar task ${name}. Jika portal masih dijalankan lewat npm.cmd start, tutup proses lama sekali lalu klik tombol lagi.`);
  }

  console.log(`Menyiapkan autostart Windows: ${name}.`);
  controlTask('Stop', directory, name);
  if (!(await waitFor(async () => !(await listenerExists(host, port)), 15000))) {
    throw new Error(`Port ${port} belum bebas setelah task Orins IT dihentikan.`);
  }
  installDependencies(directory);
  console.log('Menjalankan Orins IT...');
  controlTask('Start', directory, name);
  if (!(await waitFor(async () => {
    const ready = await readJson(health);
    return owns(ready) && ready.boot !== current?.boot && ready.boot !== previous?.boot;
  }, 30000))) throw new Error(`Portal belum merespons. Periksa Last Run Result task ${name} di Task Scheduler.`);

  console.log(`Orins IT aktif di ${address}. Autostart terpasang.`);
  const ready = await readJson(health);
  if (ready?.accessReady === false) console.log('Belum ada akun admin. Jalankan Buat Admin Portal.cmd di server sebelum mencoba login.');
  if (ready?.dataImported === false) console.log('Data aset dan outlet belum diimpor. Pulihkan cadangan SQLite beserta kuncinya ke server.');
  let firewallError;
  if (host === deploymentHost) {
    try {
      controlTask('Firewall', directory, name, { host, port });
      console.log('Aturan Windows Firewall untuk VLAN 1, 10, 20, 30, 40, 50, dan 60 sudah terpasang.');
    } catch (error) { firewallError = error; }
  }
  const monitor = URL.parse(managedCollectorUrl(process.env.OPS_MONITOR_URL || config.OPS_MONITOR_URL));
  if (monitor?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(monitor.hostname) && monitor.port) {
    const collectorReady = await waitFor(async () => {
      const payload = await readJson(new URL('/api/data', monitor));
      const timestamp = Number(payload?.data?.ts);
      return Boolean(!payload?.error && payload?.data?.isp && Number.isFinite(timestamp) &&
        Date.now() / 1000 - timestamp <= Math.max(30, (Number(payload.poll) || 5) * 4));
    }, 30000);
    if (collectorReady) console.log('Collector lokal sudah mengirim data.');
    else {
      const currentState=await readJson(health);
      const payload=await readJson(new URL('/api/data',monitor));
      console.error('Portal aktif. '+collectorDiagnosis(currentState?.collectorStartup,payload));
      process.exitCode = 1;
    }
  } else if (monitor) console.log('Portal memakai collector yang dikonfigurasi di OPS_MONITOR_URL.');
  if (firewallError) throw firewallError;
}
