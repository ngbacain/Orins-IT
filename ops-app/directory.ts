import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Records } from './records.ts';
import { outletCode } from './records.ts';
import { billingPhone, type Billing } from './billing.ts';
import { allowed, type Actor, type Access } from './access.ts';

export const areas=['nomor','email','dokumentasi','people'];
type Item={label:string;value:string;category:string;notes:string;secret?:string};
type Row=Item & {id:string;rev:number;source?:string;hasSecret?:boolean};
export class Directory {
  db:DatabaseSync; records:Records; billing:Billing; access:Access;
  constructor(db:DatabaseSync,records:Records,billing:Billing,access:Access){
    Object.assign(this,{db,records,billing,access});
    db.exec('CREATE TABLE IF NOT EXISTS directory_entry(id TEXT PRIMARY KEY,area TEXT NOT NULL,rev INTEGER NOT NULL,body TEXT NOT NULL) STRICT; CREATE INDEX IF NOT EXISTS directory_area ON directory_entry(area)');
  }
  seedPeople(){
    if(!this.records.ready())return;
    this.db.exec('CREATE TABLE IF NOT EXISTS directory_import(id TEXT PRIMARY KEY) STRICT');
    this.records.transaction(()=>{
      if(!this.db.prepare("INSERT OR IGNORE INTO directory_import VALUES('people-v1')").run().changes)return;
      const known=new Set(this.stored('people').map(item=>item.label.toLowerCase()));
      const pairs=new Map<string,{label:string,value:string}>();
      for(const sheet of this.records.assetSheets()){
        if(!/^pc[\s/&-]*laptop$/i.test(String(sheet.name)))continue;
        const data=this.records.assetList(String(sheet.gid));
        if(!data.ok)continue;
        const user=data.headers.findIndex(x=>/^(user|nama user)$/i.test(x));
        const dept=data.headers.findIndex(x=>/^depart(emen|ment)$/i.test(x));
        for(const {v} of data.rows){
          const label=v[user]?.trim(),value=v[dept]?.trim(),key=label?.toLowerCase();
          if(!label||!value||label==='-'||value==='-')continue;
          if(pairs.has(key)&&pairs.get(key)?.value!==value)known.add(key);
          pairs.set(key,{label,value});
        }
      }
      for(const [key,pair] of pairs)if(!known.has(key))this.db.prepare("INSERT INTO directory_entry VALUES(?,'people',1,?)").run(randomUUID(),this.records.seal({...pair,category:'',notes:''}));
    });
  }
  importPackage(envelope:string, source=this.records){
    const pack=source.openAuditValue(envelope) as {kind:string,rows:(Item & {area:string,id:string})[]};
    if(pack.kind!=='orins-directory-v1'||!Array.isArray(pack.rows))throw Error('Invalid package');
    this.db.exec('CREATE TABLE IF NOT EXISTS directory_import(id TEXT PRIMARY KEY) STRICT');
    return this.records.transaction(()=>{
      let count=0;
      const mark=this.db.prepare('INSERT OR IGNORE INTO directory_import VALUES(?)');
      const add=this.db.prepare('INSERT INTO directory_entry VALUES(?,?,1,?)');
      for(const {id,area,...item} of pack.rows){
        if(!['email','dokumentasi'].includes(area)||!id||!item.label||!item.value)throw Error('Invalid entry');
        if(!mark.run(id).changes)continue;
        add.run(id,area,this.records.seal(item));count++;
      }
      return count;
    });
  }
  stored(area:string):Row[]{
    return this.db.prepare('SELECT * FROM directory_entry WHERE area=?').all(area).map(row=>{
      const {secret,...item}=this.records.openAuditValue(String(row.body)) as Item;
      return {...item,id:String(row.id),rev:Number(row.rev),hasSecret:!!secret};
    });
  }
  numbers(){
    const result=new Map<string,Row>();
    const outlets=this.records.ready()?this.records.outlets():new Map();
    for(const row of this.db.prepare("SELECT number,unit,code,vendor,month FROM reported_bills WHERE vendor IN ('xl','telkomsel') ORDER BY month DESC").all()){
      const value=billingPhone(String(row.number));
      if(!value||result.has(value))continue;
      result.set(value,{id:'bill-'+value,rev:0,value,category:String(row.vendor).toUpperCase(),label:outlets.get(row.code)?.name||String(row.unit||'Unassigned'),notes:String(row.month),source:'Billing'});
    }
    for(const item of this.stored('nomor'))result.set(item.value,item);
    if(this.records.ready())for(const [code,phones] of this.records.directoryPhones()){
      const outlet=outlets.get(code);if(!outlet)continue;
      for(const phone of phones){
        const value=billingPhone(phone.num);if(!value)continue;
        const prior=result.get(value);
        const label=prior?.source==='Outlet' && !prior.label.split(' / ').includes(outlet.name)?prior.label+' / '+outlet.name:prior?.source==='Outlet'?prior.label:outlet.name;
        result.set(value,{id:'outlet-'+value,rev:0,value,category:phone.provider||prior?.category||'',label,notes:phone.type,source:'Outlet'});
      }
    }
    return [...result.values()];
  }
  list(area:string){
    if(area==='nomor')return this.numbers();
    const items=this.stored(area);
    if(area!=='email'||!this.records.ready())return items;
    const {source,changes}=this.records.outletData(), mails=new Map<string,string>();
    const h=source.info.findIndex(r=>r.includes('Outlet')&&r.includes('Alamat'));
    if(h<0)return items;
    const email=source.info[h].findIndex(x=>/^e-?mail$/i.test(x.trim()));
    for(const r of source.info.slice(h+1))mails.set(outletCode(r[source.info[h].indexOf('Outlet')]||''),r[email]||'');
    for(const c of changes)if(typeof c.fields.email==='string')mails.set(c.code,c.fields.email);
    const byEmail=new Map(items.map(item=>[item.value.toLowerCase(),item]));
    for(const [code,o] of this.records.outlets()){
      const value=mails.get(code)?.trim();if(!value||!value.includes('@'))continue;
      const prior=byEmail.get(value.toLowerCase());
      if(prior){prior.notes=[prior.notes,o.name].filter(Boolean).join(' · ');continue}
      items.push({id:'outlet-'+code,rev:0,label:o.name,value,category:'Outlet',notes:'',source:'Outlet'});
    }
    return items;
  }
  request(user:Actor,area:string,body?:Record<string,unknown>,secure=true){
    const denied={status:403,data:{error:'Access denied'}},bad={status:400,data:{error:'Check the required fields and format.'}};
    if(!areas.includes(area)||(area==='people'?!user.admin:!allowed(user,area)))return denied;
    const edit=user.admin||allowed(user,area,'edit'),sensitive=['email','dokumentasi'].includes(area);
    const reveal=sensitive&&allowed(user,'rahasia');
    if(!body)return {status:200,data:{items:this.list(area),edit,reveal,secure}};
    const {action,id,rev}=body;
    const existing=typeof id==='string'&&id?this.db.prepare('SELECT * FROM directory_entry WHERE area=? AND id=?').get(area,id):null;
    if(action==='reveal'){
      if(!reveal||!secure||!existing)return denied;
      const entry=this.records.openAuditValue(String(existing.body)) as Item;
      this.access.audit(area,'reveal','Entry '+existing.id,{password:{redacted:true}});
      return {status:200,data:{secret:entry.secret||''}};
    }
    if(!edit)return denied;
    if(id&&(!existing||existing.rev!==rev))return {status:409,data:{error:'Record changed. Refresh before editing.'}};
    if(action==='delete'&&existing){
      this.db.prepare('DELETE FROM directory_entry WHERE id=? AND area=?').run(existing.id,area);
      this.access.audit(area,'delete','Entry '+existing.id,{});
      return {status:200,data:{ok:true}};
    }
    if(action!=='save')return bad;
    const text=(k:string)=>typeof body[k]==='string'?String(body[k]).trim():'';
    const item:Item={label:text('label'),value:text('value'),category:text('category'),notes:text('notes')};
    if(!item.label||!item.value||Object.values(item).some(x=>x.length>2000))return bad;
    if(area==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.value))return bad;
    if(area==='nomor'){
      item.value=billingPhone(item.value);
      if(!item.value||this.numbers().some(r=>r.value===item.value&&r.id!==id&&r.source!=='Billing'))return bad;
    }
    if(area==='people'&&this.stored(area).some(r=>r.id!==id&&r.label.toLowerCase()===item.label.toLowerCase()))return bad;
    if(sensitive){
      if(body.secret&&(!secure||!reveal||typeof body.secret!=='string'))return denied;
      item.secret=typeof body.secret==='string'&&body.secret?body.secret:existing?(this.records.openAuditValue(String(existing.body)) as Item).secret:'';
    }
    const key=String(existing?.id||randomUUID());
    this.db.prepare('INSERT INTO directory_entry VALUES(?,?,1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,rev=rev+1').run(key,area,this.records.seal(item));
    this.access.audit(area,existing?'update':'create','Entry '+key,body.secret?{password:{redacted:true}}:{});
    return {status:200,data:{ok:true}};
  }
}
