import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { userInfo } from 'node:os';
import { Access } from './access.ts';
import { portalHost } from './portal-network.mjs';
import { portalProbeHost,portalUrl,runtimeId } from './windows-runtime.mjs';

async function liveHealth(url:string){
  try{
    const response=await fetch(url+'/api/health',{signal:AbortSignal.timeout(2500),redirect:'error'});
    return response.ok?await response.json():null;
  }catch{return null;}
}

try{
  process.stdin.setEncoding('utf8');
  let input='';
  for await(const chunk of process.stdin){
    input+=chunk;
    if(input.length>1024)throw Error('Invalid setup input.');
  }
  const {username,password}=JSON.parse(input.trim().replace(/^\uFEFF/,''));
  const configured=process.env.OPS_DB||resolve(import.meta.dirname,'data','ops.sqlite');
  if(configured===':memory:')throw Error('Use the persistent portal database.');
  const dbpath=resolve(configured);
  const port=Number(process.env.OPS_PORT||3000);
  const address=portalUrl(portalProbeHost(portalHost(process.env.OPS_HOST)),port);
  const before=await liveHealth(address);
  if(before?.checkout&&before.checkout!==runtimeId(import.meta.dirname)){
    throw Error('Portal yang berjalan berasal dari folder lain. Jalankan tombol ini dari folder deployment.');
  }
  if(before?.accessDatabase){
    if(!existsSync(dbpath))throw Error('File SQLite portal tidak ditemukan di '+dbpath+'. Periksa OPS_DB pada .env.');
    const probe=new DatabaseSync(dbpath,{readOnly:true});
    let instance:unknown;
    try{instance=probe.prepare('SELECT id FROM portal_instance WHERE singleton=1').get()?.id;}
    catch{instance=null;}
    finally{probe.close();}
    if(before.accessDatabase!==instance)throw Error('Database ini berbeda dari database portal aktif. Samakan OPS_DB pada .env dan akun yang menjalankan portal.');
  }
  mkdirSync(dirname(resolve(dbpath)),{recursive:true});
  const db=new DatabaseSync(dbpath);
  db.exec('PRAGMA busy_timeout=5000');
  try{
    const access=new Access(db);
    if(before?.accessDatabase&&before.accessDatabase!==access.instance()){
      throw Error('Database ini berbeda dari database portal aktif. Samakan OPS_DB pada .env dan akun yang menjalankan portal.');
    }
    await access.bootstrap(username,password,'windows:'+userInfo().username);
  }
  finally{db.close();}
  console.log('Akun dibuat di '+dbpath);
  const after=await liveHealth(address);
  if(after?.accessReady===true)console.log('Admin aktif terverifikasi. Masuk di '+address+'/login');
  else if(after?.accessReady===false)throw Error('Portal yang berjalan masih belum melihat admin. Periksa OPS_DB dan folder deployment pada server.');
  else console.log('Portal belum dapat dicek dari PC ini. Pastikan tombol dijalankan di server yang menjalankan portal.');
}catch(error){
  console.error(error instanceof Error?error.message:'Gagal membuat admin.');
  process.exitCode=1;
}
