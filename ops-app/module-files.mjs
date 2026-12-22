import { statSync } from 'node:fs';
import { join } from 'node:path';

export const moduleFiles = Object.freeze({
  infrastruktur: 'ops-app/infrastructure/index.html',
  aset: 'Asset Data.html',
  outlet: 'Outlet/Outlet.html',
  telekomunikasi: 'Form Permintaan Nomor Telekomunikasi.html',
  tagihan: 'Generator Tagihan.html',
  label: 'Label_Aset_Orins_TnJ107.html',
  nomor:'ops-app/directory.html', email:'ops-app/directory.html', dokumentasi:'ops-app/directory.html',
  shift: 'Generator_Jadwal_Support.html',
});

export const collectorFile = 'ops-app/collector/server.py';
export const deploymentFiles = Object.freeze([...Object.values(moduleFiles), collectorFile]);

export function assertModuleFiles(root) {
  const missing=deploymentFiles.filter(path=>{
    const file=statSync(join(root,path),{throwIfNoEntry:false});
    return !file?.isFile()||file.size===0;
  });
  if(missing.length)throw new Error('Berkas portal belum lengkap:\n'+missing.join('\n'));
}
