import {isIPv4} from 'node:net';
import {createHash} from 'node:crypto';
export const computer=(name:string)=>/^pc[\s/&-]*laptop$/i.test(name);
const mac=(v:string)=>String(v||'').replace(/[:.\s-]/g,'').toUpperCase();
const valid=(s:string)=>/^[\dA-F]{12}$/.test(s)&&!/^0+$|^F+$/.test(s);
const serial=(v:string)=>String(v||'').trim().toUpperCase();
type Device={mac:string;ip:string};
export function ipIndex(devices:Device[]){
  const ips=new Map<string,string>();
  for(const device of devices){
    const key=mac(device.mac);
    if(!valid(key)||!isIPv4(device.ip)||device.ip==='0.0.0.0')continue;
    ips.set(key,ips.has(key)&&ips.get(key)!==device.ip?'':device.ip);
  }
  return ips;
}
export function bridgeIps(payload:any){
  const sw=payload.switch?.data;
  const addresses:Record<string,string>={};
  if(!sw||payload.switch.error||!payload.data||payload.error)return addresses;
  const ips=ipIndex(payload.data.devices||[]);
  const ports=new Map<string,Set<string>>();
  for(const row of sw.bridge||[]){
    if(!/^ether\d+$/.test(row.port)||!valid(mac(row.mac)))continue;
    const members=ports.get(row.port)||new Set<string>();
    members.add(mac(row.mac));ports.set(row.port,members);
  }
  for(const [port,members] of ports){
    const ip=ips.get([...members][0]);
    if(members.size===1&&ip&&sw.ports?.some(p=>p.name===port&&p.running))addresses[port]=ip;
  }
  return addresses;
}
export function computerView(sheet:any,wifi:any,reports:any[],people:any[],revision?:string){
  const h:string[]=sheet.headers, sn=h.findIndex(x=>/^serial( number)?$|^s\/?n$/i.test(x)),m=h.findIndex(x=>/^mac( address)?$/i.test(x));
  const fresh=wifi?.data&&!wifi.error&&(!wifi.data.observed||Date.now()/1000-wifi.data.observed<180);
  const ips=ipIndex(fresh?(wifi.data.client_ips||wifi.data.aps?.flatMap(a=>a.list||[])||[]):[]);
  const unique=new Map<string,string>();
  for(const {v} of reports){
    const key=serial(v[3]);
    if(!key||/^(N\/?A|NONE|UNKNOWN|DEFAULT STRING|0+|-|TO BE FILLED BY O.E.M.)$/i.test(key))continue;
    unique.set(key,unique.has(key)?'':v[10]||'');
  }
  const seen=new Set<string>(),duplicate=new Set<string>();
  for(const {v} of sheet.rows){const key=serial(v[sn]);if(seen.has(key))duplicate.add(key);seen.add(key)}
  const claimed=new Set(sheet.rows.map(row=>mac(row.v[m])).filter(Boolean));
  const rows=sheet.rows.map(row=>{
    const v=row.v.slice(),key=serial(v[sn]);
    const agent=unique.get(key)||'';
    const candidates=agent.split(',').map(mac).filter(valid);
    const online=candidates.filter(k=>ips.get(k));
    const inferred=online.length===1?online[0]:candidates.length===1?candidates[0]:'';
    const address=mac(v[m])||(!claimed.has(inferred)?inferred:'');
    const ip=!key?'Missing serial':duplicate.has(key)?'Duplicate serial':!address?'Missing MAC':!fresh?'Omada offline':ips.get(address)||'No unique IP';
    return {...row,v:[...v,ip],suggestedMac:!v[m]&&!duplicate.has(key)?address:''};
  });
  const rev=createHash('sha256').update(JSON.stringify([sheet.rev,rows,people])).digest('hex');
  return {...sheet,headers:[...h,'Omada IP'],calc:[...sheet.calc,true],rows:revision===rev?[]:rows,rev,unchanged:revision===rev,people};
}
export function prepareComputerWrite(body:any,existing:any){
  const m=existing.headers.findIndex(x=>/^mac( address)?$/i.test(x));
  const sn=existing.headers.findIndex(x=>/^serial( number)?$|^s\/?n$/i.test(x));
  const n=existing.headers.length;
  for(const field of ['data','orig'])if(Array.isArray(body[field])&&body[field].length===n+1)body[field]=body[field].slice(0,n);
  if(body.action==='delete'||!Array.isArray(body.data))return;
  const addr=mac(body.data[m]);
  if(!addr)return;
  if(!valid(addr)||!serial(body.data[sn]))return 'Provide a serial number and a valid MAC address.';
  if(existing.rows.some(r=>(body.action==='add'||r.row!==Number(body.row))&&mac(r.v[m])===addr))return 'MAC address already assigned.';
  body.data[m]=addr.match(/../g)!.join(':');
}

export function saveAgentLinks(records:import('./records.ts').Records,reports:any[]){
  for(const entry of records.assetSheets()){
    if(!computer(String(entry.name)))continue;
    const gid=String(entry.gid),sheet=records.assetList(gid);
    if(!sheet.ok||sheet.readonly)continue;
    const index=sheet.headers.findIndex(h=>/^mac( address)?$/i.test(h));
    if(index<0)continue;
    const view=computerView(sheet,null,reports,[]);
    for(const row of view.rows){
      if(!row.suggestedMac||view.rows.filter(o=>o.suggestedMac===row.suggestedMac).length!==1)continue;
      const orig=row.v.slice(0,-1),data=orig.slice();
      data[index]=row.suggestedMac;
      const body={action:'update',gid,row:row.row,orig,data};
      if(!prepareComputerWrite(body,sheet))records.assetWrite(body);
    }
  }
}
