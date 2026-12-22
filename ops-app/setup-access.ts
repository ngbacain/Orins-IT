import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { userInfo } from 'node:os';
import { Access } from './access.ts';

try{
  process.stdin.setEncoding('utf8');
  let input='';
  for await(const chunk of process.stdin){
    input+=chunk;
    if(input.length>1024)throw Error('Invalid setup input.');
  }
  const {username,password}=JSON.parse(input.trim().replace(/^\uFEFF/,''));
  const dbpath=process.env.OPS_DB||resolve(import.meta.dirname,'data','ops.sqlite');
  if(dbpath===':memory:')throw Error('Use the persistent portal database.');
  mkdirSync(dirname(resolve(dbpath)),{recursive:true});
  const db=new DatabaseSync(dbpath);
  db.exec('PRAGMA busy_timeout=5000');
  try{await new Access(db).bootstrap(username,password,'windows:'+userInfo().username);}
  finally{db.close();}
  console.log('Admin awal dibuat. Buka portal dan masuk dengan akun tersebut.');
}catch(error){
  console.error(error instanceof Error?error.message:'Gagal membuat admin.');
  process.exitCode=1;
}
