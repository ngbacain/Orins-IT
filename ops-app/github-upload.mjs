import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertModuleFiles, collectorFile, deploymentFiles, moduleFiles } from './module-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = /^(?:https:\/\/github\.com\/ngbacain\/Orins-IT(?:\.git)?\/?|git@github\.com:ngbacain\/Orins-IT(?:\.git)?)$/i;
const rootFiles = new Set([
  'README.md', 'AGENTS.md', '.gitignore', 'Upload ke GitHub.cmd', 'Tarik dari GitHub.cmd',
  'Buat Admin Portal.cmd',
  ...Object.values(moduleFiles).filter(path=>!path.includes('/')),
  'Orins.png', 'color palete orins.jpeg',
]);
const sourceFile = /\.(?:[cm]?js|[cm]?ts|tsx|jsx|html|css|md|json|cmd|bat|ps1|png|jpe?g|webp|svg|ico|woff2?)$/i;

function git(...args) {
  const command = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (command.error) throw command.error;
  if (command.status !== 0) throw new Error(command.stderr.trim() || command.stdout.trim() || `Git gagal menjalankan ${args[0]}.`);
  return command.stdout;
}

function canUpload(path) {
  if (/(^|\/)collector\.settings\.json$/i.test(path)) return false;
  if (path.startsWith('ops-app/collector/')) return path === collectorFile;
  if (rootFiles.has(path)) return true;
  const [folder, ...parts] = path.split('/');
  if (!['ops-app', 'Outlet'].includes(folder) || !parts.length) return false;
  if (parts.some(part => /^(?:data|node_modules|backup|backups|secrets?|credentials?)(?:\.|$)/i.test(part))) return false;
  if (parts.length === 1 && parts[0] === '.gitignore') return true;
  return !parts.some(part => part.startsWith('.') || /(?:^|[-_.])(?:secret|credential|private[-_.]?key)(?:[-_.]|$)/i.test(part)) && sourceFile.test(path);
}

const fields = text => text.split('\0').filter(Boolean);
const staged = () => fields(git('diff', '--cached', '--name-only', '--no-renames', '-z'));

function confirmUpload(message) {
  const command = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-Command',
    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($env:ORINS_UPLOAD_MESSAGE, 'Upload Orins IT ke GitHub', 'YesNo', 'Question', 'Button2')"],
  { windowsHide: true, encoding: 'utf8', env: { ...process.env, ORINS_UPLOAD_MESSAGE: message } });
  if (command.error || command.status !== 0) throw new Error('Dialog konfirmasi gagal dibuka.');
  return command.stdout.trim() === 'Yes';
}

function upload({ preview = false } = {}) {
  if (git('branch', '--show-current').trim() !== 'main') throw new Error('Buka branch main untuk memakai tombol ini.');
  const destination = git('remote', 'get-url', '--push', '--all', 'origin').trim();
  if (!target.test(destination) || !target.test(git('remote', 'get-url', 'origin').trim())) {
    throw new Error('Remote origin harus mengarah ke ngbacain/Orins-IT.');
  }
  for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']) {
    const path = git('rev-parse', '--path-format=absolute', '--git-path', state).trim();
    if (existsSync(path)) throw new Error('Selesaikan operasi Git yang sedang berjalan sebelum mengunggah.');
  }

  const blockedStage = staged().filter(path => !canUpload(path));
  if (blockedStage.length) throw new Error(`Ada file di luar cakupan unggahan yang sudah di-stage. Periksa dulu:\n${blockedStage.join('\n')}`);
  assertModuleFiles(root);
  const changes = fields(git('status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all', '--no-renames'));
  const files = changes.map(change => change.slice(3)).filter(canUpload);
  const skipped = changes.length - files.length;
  if (preview) {
    console.log(files.length ? files.join('\n') : 'Tidak ada perubahan kode yang siap diunggah.');
    console.log(`Perubahan yang dilewati: ${skipped}.`);
    return;
  }

  console.log('Memeriksa branch main di GitHub...');
  git('fetch', '--no-tags', 'origin', 'refs/heads/main');
  const remoteCommit = git('rev-parse', 'FETCH_HEAD').trim();
  const localCommit = git('rev-parse', 'HEAD').trim();
  const [behind, ahead] = git('rev-list', '--left-right', '--count', `${remoteCommit}...${localCommit}`).trim().split(/\s+/).map(Number);
  if (behind) throw new Error('GitHub punya commit baru. Sinkronkan main lokal sebelum mengunggah.');
  if (!files.length && !ahead) {
    console.log('Sudah sinkron. Belum ada perubahan kode untuk diunggah.');
    return;
  }

  const pendingCommits = ahead ? git('log', '--oneline', `${remoteCommit}..${localCommit}`).trim().split('\n') : [];
  if (files.length) console.log(`\nFile untuk commit baru:\n${files.join('\n')}`);
  if (ahead) console.log(`\nCommit lokal untuk dikirim:\n${pendingCommits.join('\n')}`);
  const list = files.slice(0, 18).join('\n');
  const more = files.length > 18 ? `\n... dan ${files.length - 18} file lain (lihat jendela terminal).` : '';
  const commits = ahead ? `\n${ahead} commit lokal yang belum terkirim juga akan diunggah.` : '';
  const omitted = skipped ? `\n${skipped} perubahan di luar cakupan dilewati.` : '';
  if (!confirmUpload(`Tujuan: ngbacain/Orins-IT (main)\n\n${files.length} file untuk commit baru.${list ? `\n${list}${more}` : ''}${commits}${omitted}\n\nLanjut upload?`)) {
    console.log('Upload dibatalkan.');
    return;
  }

  if (git('rev-parse', 'HEAD').trim() !== localCommit || git('branch', '--show-current').trim() !== 'main') {
    throw new Error('Branch lokal berubah saat dialog terbuka. Jalankan tombol lagi.');
  }
  if (staged().some(path => !files.includes(path))) throw new Error('Daftar stage berubah. Jalankan tombol lagi untuk meninjaunya.');
  if (files.length) {
    git('--literal-pathspecs', 'add', '-A', '--', ...files);
  }
  const ready = staged();
  if (ready.some(path => !files.includes(path))) throw new Error('Daftar stage berubah. Jalankan tombol lagi untuk meninjaunya.');
  git('--literal-pathspecs','ls-files','--error-unmatch','--',...deploymentFiles);
  if (ready.length) git('commit', '-m', `Update Orins IT (${new Date().toISOString().slice(0, 10)})`);
  console.log('Mengunggah ke GitHub...');
  if (git('remote', 'get-url', '--push', '--all', 'origin').trim() !== destination) {
    throw new Error('Tujuan push berubah. Periksa remote sebelum menjalankan tombol lagi.');
  }
  git('push', 'origin', 'HEAD:refs/heads/main');
  console.log(`Berhasil. GitHub main sekarang di commit ${git('rev-parse', '--short', 'HEAD').trim()}.`);
}

try {
  upload({ preview: process.argv.includes('--preview') });
} catch (error) {
  console.error(error.message);
  console.error('Jika commit sudah dibuat sebelum push gagal, klik tombol lagi setelah masalahnya beres.');
  process.exitCode = 1;
}
