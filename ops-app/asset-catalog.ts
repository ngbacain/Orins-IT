import { createHash } from 'node:crypto';
import type { Records } from './records.ts';

const smart='smart-devices', network='network-infrastructure', printers='printers';
export const groupedAsset = (gid:string) => gid===smart||gid===network||gid===printers;
const clean=(value:string)=>value.toLowerCase().replace(/[^a-z0-9]/g,'');
const typeOf=(name:string)=>{
  const key=clean(name);
  if(key==='hpoffice')return 'office-smart';
  if(key==='hptabletprinter')return 'outlet-smart';
  if(key==='servernetworking')return 'office-network';
  if(key==='router')return 'outlet-network';
  if(key==='pengadaantablet23unit'||key==='inventory')return 'archive';
  return 'other';
};
const forGroup=(gid:string,name:string)=>typeOf(name).endsWith(gid===network?'-network':'-smart');

export function groupedAssetList(records:Records,gid:string,revision?:string){
  if(!groupedAsset(gid))return null;
  const name=gid===smart?'Smart Device':gid===printers?'Printers':'Server & Networking';
  const headers=gid===smart?
    ['Device Type','Ownership','Outlet','User','Brand','Model','Serial Number','Processor','RAM (GB)','Storage (GB)','Condition','Status','Buy Date','Distribution Date']:
    gid===printers?['Device Type','Ownership','Outlet','Brand','Model','Serial Number','Condition','Status','Buy Date','Distribution Date']:
    ['Device Type','Ownership','Outlet','Office Location','Brand','Model','Serial Number','Status','Buy Date','Distribution Date'];
  const rows:{row:number;v:string[];source:{gid:string;row:number}}[]=[];
  const identifiers=new Set<number>();
  const sources:{gid:string;ownership:string;name:string}[]=[];
  for(const item of records.assetSheets()){
    const origin=String(item.gid);
    if(!forGroup(gid,String(item.name)))continue;
    const sheet=records.assetList(origin);
    if(!sheet.ok)continue;
    const kind=typeOf(sheet.name);
    const ownership=kind.startsWith('outlet-')?'Outlet':'Office';
    sources.push({gid:origin,ownership,name:sheet.name});
    const columns=sheet.headers.map(clean);
    for(const row of sheet.rows){
      const field=(...names:string[])=>{
        for(const name of names){
          const value=row.v[columns.indexOf(clean(name))];
          if(value?.trim())return value;
        }
        return '';
      };
      const rawType=field('Kategori','Category','Perangkat','Device Type');
      const token=clean(rawType||field('Detail Kategori'));
      const portable=/^(?:handphone|hp|phone|smartphone|mobilephone|tablet)$/.test(token);
      if(gid===smart&&!portable)continue;
      if(gid===printers&&!token.includes('printer'))continue;
      const model=field('Model','Tipe','Type');
      const thermal=/thermal|termal|\b(?:p[o0]s58l|ep-58l|epx583|c58bt)\b/i.test([rawType,field('Detail Kategori'),model].join(' '));
      const deviceType=gid===smart?(token==='tablet'?'Tablet':'Handphone'):
        gid===printers?(thermal?'Thermal Printer':'Printer'):(rawType||(kind==='outlet-network'?'Router':''));
      const outlet=ownership==='Outlet'?field('Outlet','Nama Outlet','Lokasi'):'';
      const tail=[field('Status'),field('Buy Date'),field('Distribution Date')];
      const names=[field('Brand'),model,field('Serial Number','Serial')];
      const extra=gid===smart?[field('User'),...names,field('Prosesor','Prosessor','Processor'),field('RAM (GB)'),field('Storage (GB)'),field('Kondisi','Condition')]:
        gid===printers?[...names,field('Kondisi','Condition')]:
        [ownership==='Office'?field('Lokasi','Location'):'',...names];
      let identifier=createHash('sha256').update(origin+':'+row.row).digest().readUIntBE(0,6)+1;
      while(identifiers.has(identifier))identifier++;
      identifiers.add(identifier);
      rows.push({row:identifier,v:[deviceType,ownership,outlet,...extra,...tail],source:{gid:origin,row:row.row}});
    }
  }
  const rev=createHash('sha256').update(JSON.stringify([headers,sources,rows])).digest('hex');
  return {ok:true,name,headers,calc:headers.map(()=>true),readonly:true,sources,rev,unchanged:rev===revision,
    rows:rev===revision?[]:rows};
}

export function assetCatalog(records:Records){
  const sheets=records.assetSheets();
  const grouped=[smart,network,printers].flatMap(gid=>{
    const sheet=groupedAssetList(records,gid);
    return sheet?.sources.length?[{gid,name:sheet.name,count:sheet.rows.length}]:[];
  });
  return [...grouped,...sheets.filter(sheet=>typeOf(String(sheet.name))==='other')];
}

export function assetAddTargets(records:Records){
  return records.assetSheets().flatMap(sheet=>{
    const gid=String(sheet.gid),name=String(sheet.name),kind=typeOf(name);
    if(sheet.readonly||kind==='archive')return [];
    if(kind==='other')return [{gid,categoryGid:gid,category:name,ownership:'',types:[] as string[]}];
    const ownership=kind.startsWith('office-')?'Office':'Outlet';
    if(kind.endsWith('-network'))return [{gid,categoryGid:network,category:'Server & Networking',ownership,types:[]}];
    return [
      {gid,categoryGid:smart,category:'Smart Device',ownership,types:['Handphone','Tablet']},
      {gid,categoryGid:printers,category:'Printers',ownership,types:['Printer','Thermal Printer']},
    ];
  });
}
