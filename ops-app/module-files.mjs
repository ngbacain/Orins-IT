import { statSync } from 'node:fs';
import { join } from 'node:path';

export const moduleFiles = Object.freeze({
  infrastruktur: 'ops-app/infrastructure/index.html',
  aset: 'Asset Data.html',
  outlet: 'Outlet/Outlet.html',
  telekomunikasi: 'Form Permintaan Nomor Telekomunikasi.html',
  tagihan: 'Generator Tagihan.html',
  label: 'Label_Aset_Orins_TnJ107.html',
  shift: 'Generator_Jadwal_Support.html',
});

export function assertModuleFiles(root) {
  const missing=Object.values(moduleFiles).filter(path=>{
    const file=statSync(join(root,path),{throwIfNoEntry:false});
    return !file?.isFile()||file.size===0;
  });
  if(missing.length)throw new Error('Berkas modul belum lengkap:\n'+missing.join('\n'));
}
