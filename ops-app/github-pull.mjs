import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertModuleFiles } from './module-files.mjs';

const rootUrl = new URL('../', import.meta.url);
const root = fileURLToPath(rootUrl);
const target = /^(?:https:\/\/github\.com\/ngbacain\/Orins-IT(?:\.git)?\/?|git@github\.com:ngbacain\/Orins-IT(?:\.git)?)$/i;

function git(...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `Git gagal menjalankan ${args[0]}.`);
  return result.stdout.trim();
}

async function pull() {
  if (git('branch', '--show-current') !== 'main') throw new Error('Checkout server harus memakai branch main.');
  if (!target.test(git('remote', 'get-url', 'origin'))) throw new Error('Remote origin harus mengarah ke ngbacain/Orins-IT.');
  const changes = git('status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=all');
  if (changes) throw new Error(`Ada perubahan lokal di file Git. Selesaikan perubahan ini sebelum menarik update:\n${changes}`);
  if (process.argv.includes('--preview')) {
    console.log('Branch main dan remote origin siap. Mode preview tidak mengambil commit dari GitHub.');
    return;
  }

  try { process.loadEnvFile(fileURLToPath(new URL('ops-app/.env', rootUrl))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const { persistCollectorSettings } = await import('./collector.ts');
  persistCollectorSettings();

  const before = git('rev-parse', 'HEAD');
  console.log('Mengambil main dari GitHub...');
  git('fetch', '--no-tags', '--no-recurse-submodules', 'origin', 'refs/heads/main');
  const incoming = git('rev-parse', 'FETCH_HEAD');
  const [ahead] = git('rev-list', '--left-right', '--count', `${before}...${incoming}`).split(/\s+/).map(Number);
  if (ahead) throw new Error('Master lokal punya commit sendiri. Periksa perbedaannya sebelum menarik update di server.');

  if (before === incoming) {
    console.log(`Kode sudah sinkron di ${before.slice(0, 7)}.`);
  } else {
    if (git('rev-parse', 'HEAD') !== before) throw new Error('Branch lokal berubah saat mengambil update. Jalankan tombol lagi.');
    git('-c', 'submodule.recurse=false', 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', incoming);
    console.log(`Kode diperbarui: ${before.slice(0, 7)} -> ${incoming.slice(0, 7)}.`);
  }

  assertModuleFiles(root);
  if (process.argv.includes('--deploy')) {
    const { deployWindows } = await import('./windows-runtime.mjs');
    await deployWindows();
    return;
  }
  if (before !== incoming) console.log('Restart proses Orins IT agar kode baru dipakai.');

  const missing = path => !existsSync(new URL(path, rootUrl));
  const dependenciesChanged = git('diff', '--name-only', before, incoming, '--', 'ops-app/package.json', 'ops-app/package-lock.json');
  if (dependenciesChanged || missing('ops-app/node_modules/.package-lock.json')) {
    console.log('Siapkan dependensi sebelum menjalankan portal: npm ci dari folder ops-app (Windows: npm.cmd ci).');
  }
  if (missing('ops-app/.env')) console.log('Siapkan ops-app/.env dengan konfigurasi server.');
  if (missing('ops-app/data/ops.sqlite') || missing('ops-app/data/ops.sqlite.key')) {
    console.log('Untuk data portal yang sudah ada, pulihkan ops.sqlite bersama ops.sqlite.key dari cadangan.');
  }
}

try {
  await pull();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
