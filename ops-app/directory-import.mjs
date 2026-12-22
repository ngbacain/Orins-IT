import {readFileSync,writeFileSync,statSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import vm from 'node:vm';
import {Records} from './records.ts';
import {Directory} from './directory.ts';

const root=resolve(process.argv[2]),dir=join(import.meta.dirname,'data');
const path=join(dir,'ops.sqlite');
if(statSync(path+'.key').size!==32)throw Error('Existing database key required');
const db=new DatabaseSync(':memory:'),records=new Records(db,path);
const ctx={};
vm.runInNewContext(readFileSync(join(import.meta.dirname,'../Generator Tagihan.html'),'utf8').match(/<script>(\/\*! xlsx\.js[\s\S]*?)<\/script>/)[1],ctx);
const folder=join(root,'Email & Username Orins Shop');
const files=readdirSync(folder).filter(f=>/^Email MPO.*\.xlsx$/i.test(f));
if(files.length!==1)throw Error('Select a unique email workbook');
const wb=ctx.XLSX.read(readFileSync(join(folder,files[0])),{type:'buffer'});
const rows=[];
function put(area,label,value,category,secret,source){
  const id=createHash('sha256').update(JSON.stringify([area,source])).digest('hex');
  rows.push({area,id,label,value,category,notes:'',secret});
}
for(const name of wb.SheetNames){
  const grid=ctx.XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,raw:false,defval:''});
  let header=[];
  for(const [i,row] of grid.entries()){
    if(row.some(x=>/^e[- ]?mail\b/i.test(x.trim()))&&row.some(x=>/passw/i.test(x)))header=row;
    for(const [j,x] of row.entries()){
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())||/passw/i.test(header[j]||''))continue;
      const secret=/email|e-mail/i.test(header[j]||'')&&/^password\b/i.test(header[j+1]?.trim()||'')?row[j+1]:'';
      put('email',name+' · '+(i+1),x.trim(),name,secret,[name,i,j]);
    }
  }
}
for(const file of ['Hypernet','NAS','Device Admin Credential','List Address Monitoring','List Wifi Rumah Orins']){
  const data=readFileSync(join(root,'Topologi & Credentials',file+'.txt'),'utf8');
  const parts=data.split(/^[ \t]*[-=_*]{3,}[ \t]*\r?$/m).filter(x=>x.trim());
  parts.forEach((secret,i)=>{
    const value=secret.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0]||file;
    put('dokumentasi',file+' · '+(i+1),value,file,secret,[file,i]);
  });
}
const blob=records.seal({kind:'orins-directory-v1',rows});
const check=new Directory(db,records);
if(!rows.length||check.importPackage(blob)!==rows.length||check.importPackage(blob)!==0)throw Error('Import check failed');
writeFileSync(join(dir,'directory-pack.enc'),blob,{flag:'wx',mode:0o600});
console.log({sheets:wb.SheetNames.length,email:check.stored('email').length,paired:check.stored('email').filter(x=>x.hasSecret).length,docs:check.stored('dokumentasi').length});
