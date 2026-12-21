import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { formatOutletPhone, type Records, type OutletPhone } from './records.ts';

function phone(value: string) {
  const raw = formatOutletPhone(value);
  if (!/^[+\d\s().-]+$/.test(raw)) return '';
  const num = formatOutletPhone(raw.replace(/[^\d]/g,''));
  return /^0\d{7,14}$/.test(num) ? num : '';
}
type Owner = { code:string; name:string; provider:string; internet:boolean };
export class Billing {
  db: DatabaseSync;
  records: Records;
  constructor(db: DatabaseSync, records: Records) {
    this.db=db;
    this.records=records;
    db.exec(`CREATE TABLE IF NOT EXISTS outlet_bill(
      month TEXT NOT NULL, vendor TEXT NOT NULL, number TEXT NOT NULL,
      code TEXT NOT NULL, amount INTEGER NOT NULL, updated TEXT NOT NULL,
      PRIMARY KEY(month,vendor,number)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS bills_by_outlet ON outlet_bill(code,month);`);
    if(!db.prepare('PRAGMA table_info(outlet_bill)').all().some(c=>c.name==='reason')){
      db.exec("ALTER TABLE outlet_bill ADD COLUMN reason TEXT NOT NULL DEFAULT ''");
    }
    if(!db.prepare('PRAGMA table_info(outlet_bill)').all().some(c=>c.name==='reference')){
      db.exec("ALTER TABLE outlet_bill ADD COLUMN reference TEXT NOT NULL DEFAULT ''");
    }
    if(!db.prepare('PRAGMA table_info(outlet_bill)').all().some(c=>c.name==='unit')){
      db.exec("ALTER TABLE outlet_bill ADD COLUMN unit TEXT NOT NULL DEFAULT ''");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS outlet_phone_backup(
      id INTEGER PRIMARY KEY, code TEXT NOT NULL, period TEXT NOT NULL, created TEXT NOT NULL, phones TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS billing_assignment(
      month TEXT NOT NULL, vendor TEXT NOT NULL, number TEXT NOT NULL, target TEXT NOT NULL,
      PRIMARY KEY(month,vendor,number)
    ) STRICT;
    CREATE TEMP VIEW IF NOT EXISTS linked_bills AS
      SELECT b.month,b.vendor,b.number,b.amount,b.updated,b.reference,b.unit,a.target,
        COALESCE(a.target,b.code) AS code,CASE WHEN a.target IS NULL THEN b.reason ELSE '' END AS reason
      FROM outlet_bill b LEFT JOIN billing_assignment a USING(month,vendor,number);`);
  }

  directory(){
    const outlets=this.records.outlets();
    const numbers=new Map<string,Owner[]>();
    const add=(code:string, value:string, provider='', type='')=>{
      const num=phone(value||''), outlet=outlets.get(code);
      if(!num || !outlet)return;
      const list=numbers.get(num)||[];
      const internet=/internet/i.test(type);
      const previous=list.find(o=>o.code===code && o.provider===provider);
      if(previous)previous.internet ||= internet;
      else list.push({code,name:outlet.name,provider,internet});
      numbers.set(num,list);
    };
    for(const [code,phones] of this.records.outletPhones())for(const p of phones)add(code,p.num,p.provider,p.type);
    return [...numbers].map(([number,list])=>({number,...list[0],ambiguous:new Set(list.map(o=>o.code)).size>1}));
  }

  save(body:Record<string,unknown>){
    const {month,vendor,rows}=body;
    if(typeof month!=='string'||!/^20\d\d-(0[1-9]|1[012])$/.test(month)||
      (vendor!=='xl'&&vendor!=='telkomsel'&&vendor!=='isp')||!Array.isArray(rows)||!rows.length||rows.length>2500||
      (vendor==='isp'&&rows.length!==1))return {ok:false};
    const owners=new Map(this.directory().map(o=>[o.number,o]));
    const grouped=new Map<string,{amount:number;code:string;reason:string;unit:string}>();
    const ref=vendor==='isp' && typeof body.reference==='string' ? body.reference.trim().slice(0,120) : '';
    for(const row of rows){
      if(typeof row?.number!=='string'||typeof row.amount!=='number'||!Number.isFinite(row.amount)||Math.abs(row.amount)>1e12)return {ok:false};
      const num=phone(row.number) || (/^\d{8,16}$/.test(row.number)?row.number:!row.number&&ref?'ref:'+ref:'');
      if(!num)return {ok:false};
      const owner=owners.get(num);
      const reason=num.startsWith('ref:')?'No outlet number':!owner?'Not in outlet master':
        owner.ambiguous?'Multiple outlets':owner.code!==row.code?'Assignment changed':
        (vendor==='isp'?!owner.internet:/^(xl|telkomsel)$/i.test(owner.provider.trim())&&owner.provider.trim().toLowerCase()!==vendor)?
        'Provider or category mismatch':'';
      const prior=grouped.get(num);
      if(prior && prior.reason!==reason)return {ok:false};
      grouped.set(num,{amount:(prior?.amount||0)+row.amount,code:reason?'':owner!.code,reason,unit:typeof row.unit==='string'?row.unit.trim().slice(0,200):''});
    }
    const existing=this.db.prepare('SELECT code FROM linked_bills WHERE month=? AND vendor=? AND number=?');
    const save=this.db.prepare(`INSERT INTO outlet_bill(month,vendor,number,code,amount,updated,reason,reference,unit) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(month,vendor,number) DO UPDATE SET amount=excluded.amount,updated=excluded.updated,
        code=excluded.code,reason=excluded.reason,reference=excluded.reference,unit=excluded.unit`);
    const updated=new Date().toISOString();
    let saved=0;
    const rejected:string[]=[], unmatched:string[]=[];
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const [num,line] of grouped){
        const prior=existing.get(month,vendor,num);
        const amount=Math.round(line.amount*100);
        // Never reassign a previously posted bill after a number changes hands.
        if((prior?.code&&prior.code!==line.code)||!Number.isSafeInteger(amount)){rejected.push(num);continue;}
        if(ref && this.db.prepare("SELECT 1 FROM outlet_bill WHERE month=? AND vendor='isp' AND reference=? AND number<>? AND code<>''").get(month,ref,num)){
          rejected.push(num);continue;
        }
        if(ref && line.code)this.db.prepare("DELETE FROM outlet_bill WHERE month=? AND vendor='isp' AND number=? AND code=''").run(month,'ref:'+ref);
        save.run(month,vendor,num,line.code,amount,updated,line.reason,ref,line.unit);
        if(line.reason)unmatched.push(num);
        else saved++;
      }
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error}
    return {ok:true,saved,rejected,unmatched};
  }

  syncPreview(month:string,vendor:string){
    if(!/^20\d{2}-(0[1-9]|1[012])$/.test(month)||!['xl','telkomsel','isp'].includes(vendor))return null;
    const outlets=this.records.outlets();
    const lists=this.records.outletPhones();
    const rows=this.db.prepare('SELECT number,code,vendor,unit,target FROM linked_bills WHERE month=? ORDER BY number,vendor').all(month);
    const billed=new Set(rows.map(r=>String(r.number)));
    const names=[...outlets].map(([code,o])=>({code,name:o.name}));
    const current=[...lists].flatMap(([code,phones])=>outlets.has(code)?phones.map(p=>({
      number:phone(p.num),code,provider:p.provider,type:p.type
    })):[]);
    const entries=rows.filter(r=>r.vendor===vendor&&phone(String(r.number))).map(r=>{
      const number=String(r.number);
      return {number,unit:String(r.unit),assigned:r.target!==null,code:String(r.code),current:current.filter(p=>p.number===number),
        conflict:vendor!=='isp'&&rows.some(x=>x.number===number&&x.vendor!==vendor&&x.vendor!=='isp')};
    });
    const removals=entries.length&&vendor!=='isp'?current.filter(p=>p.provider.trim().toLowerCase()===vendor&&p.number&&!billed.has(p.number)):[];
    const revision=createHash('sha256').update(JSON.stringify([month,vendor,names,rows,[...lists]])).digest('hex');
    return {month,vendor,names,entries,removals:[...new Map(removals.map(p=>[p.code+':'+p.number,p])).values()],revision};
  }

  syncPhones(body:Record<string,unknown>){
    const {month,vendor,revision,assign,remove}=body;
    if(typeof month!=='string'||typeof vendor!=='string'||!Array.isArray(assign)||!Array.isArray(remove))return {ok:false};
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const preview=this.syncPreview(month,vendor);
      if(!preview||!preview.entries.length||revision!==preview.revision)throw Error('Review the latest data before applying.');
      const original=this.records.outletPhones();
      const lists=new Map(original);
      const moved=new Set<string>();
      const link=this.db.prepare('INSERT OR REPLACE INTO billing_assignment VALUES(?,?,?,?)');
      for(const item of assign){
        const entry=preview.entries.find(e=>e.number===item?.number);
        if(!entry||entry.conflict||moved.has(entry.number)||!preview.names.some(o=>o.code===item.code))throw Error('Invalid assignment');
        moved.add(entry.number);
        const code=String(item.code),num=entry.number;
        const matches=(p:OutletPhone)=>phone(p.num)===num;
        const previous:OutletPhone[]=[];
        for(const owner of new Set(entry.current.map(p=>p.code))){
          const contacts=lists.get(owner)||[];
          previous.push(...contacts.filter(matches));
          lists.set(owner,contacts.filter(p=>!matches(p)));
        }
        if(!previous.length || (vendor==='isp'&&!previous.some(p=>p.type==='internet'))){
          previous.push({num,provider:previous[0]?.provider||'',type:vendor==='isp'?'internet':'Other',tags:[],review:vendor!=='isp'});
        }
        const next=previous.map(p=>({...p,num,provider:vendor==='isp'?p.provider:vendor==='xl'?'XL':'Telkomsel'}));
        lists.set(code,[...(lists.get(code)||[]),...new Map(next.map(p=>[JSON.stringify(p),p])).values()]);
        link.run(month,vendor,num,code);
      }
      const removed=new Set<string>();
      for(const item of remove){
        const row=preview.removals.find(p=>p.code===item?.code&&p.number===item?.number);
        if(!row)throw Error('Invalid removal');
        const contacts=lists.get(row.code)||[];
        lists.set(row.code,contacts.filter(p=>phone(p.num)!==row.number||p.provider.trim().toLowerCase()!==vendor));
        removed.add(row.code+':'+row.number);
      }
      let changed=0;
      for(const [code,after] of lists){
        const before=original.get(code)||[];
        if(JSON.stringify(before)===JSON.stringify(after))continue;
        if(after.length>100)throw Error('Contact limit exceeded');
        this.records.replaceBillingPhones(code,before,after,month+' '+vendor);
        changed++;
      }
      this.db.exec('COMMIT');
      return {ok:true,changed,assigned:moved.size,removed:removed.size};
    }catch{
      this.db.exec('ROLLBACK');
      return {ok:false};
    }
  }

  monthly(){
    return this.db.prepare(`SELECT month,
      SUM(CASE WHEN vendor='isp' THEN amount END) AS isp,
      SUM(CASE WHEN vendor!='isp' THEN amount END) AS telecom,
      SUM(amount) AS total, SUM(code='') AS unmatched
      FROM linked_bills GROUP BY month ORDER BY month DESC`).all();
  }

  detail(from:string,to=from){
    const outlets=this.records.ready()?this.records.outlets():new Map();
    return this.db.prepare(`SELECT month,code,number,vendor,amount,reason FROM linked_bills WHERE month BETWEEN ? AND ?
      ORDER BY code,month DESC,number,vendor`).all(from,to).map(row=>({...row,name:outlets.get(String(row.code))?.name||''}));
  }

  list(code?:string){
    return this.db.prepare('SELECT code,month,number,vendor,amount/100.0 AS amount FROM linked_bills '+
      (code?'WHERE code=? ':"WHERE code<>'' ")+'ORDER BY month DESC,code,number,vendor').all(...(code?[code]:[]));
  }
}
