import type { DatabaseSync } from 'node:sqlite';
import { formatOutletPhone, outletCode, type Records } from './records.ts';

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
  }

  directory(){
    const outlets=this.records.outlets();
    const {source,changes}=this.records.outletData();
    const replaced=new Set(changes.filter(c=>c.fields.phones).map(c=>c.code));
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
    const hi=source.phone.findIndex(r=>r.some(h=>/outlet code/i.test(h)));
    const col=(re:RegExp)=>source.phone[hi]?.findIndex(h=>re.test(h))??-1;
    for(const r of source.phone.slice(hi+1)){
      const code=outletCode(r[col(/outlet code/i)]||'');
      if(!replaced.has(code))add(code,r[col(/phone|msisdn|number/i)],r[col(/provider/i)],r[col(/type/i)]);
    }
    for(const c of changes)for(const p of c.fields.phones||[])add(c.code,p.num,p.provider,p.type);
    return [...numbers].map(([number,list])=>({number,...list[0],ambiguous:new Set(list.map(o=>o.code)).size>1}));
  }

  save(body:Record<string,unknown>){
    const {month,vendor,rows}=body;
    if(typeof month!=='string'||!/^20\d\d-(0[1-9]|1[012])$/.test(month)||
      (vendor!=='xl'&&vendor!=='telkomsel'&&vendor!=='isp')||!Array.isArray(rows)||!rows.length||rows.length>2500||
      (vendor==='isp'&&rows.length!==1))return {ok:false};
    const owners=new Map(this.directory().map(o=>[o.number,o]));
    const grouped=new Map<string,{amount:number;code:string;reason:string}>();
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
      grouped.set(num,{amount:(prior?.amount||0)+row.amount,code:reason?'':owner!.code,reason});
    }
    const existing=this.db.prepare('SELECT code FROM outlet_bill WHERE month=? AND vendor=? AND number=?');
    const save=this.db.prepare(`INSERT INTO outlet_bill(month,vendor,number,code,amount,updated,reason,reference) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(month,vendor,number) DO UPDATE SET amount=excluded.amount,updated=excluded.updated,
        code=excluded.code,reason=excluded.reason,reference=excluded.reference`);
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
        save.run(month,vendor,num,line.code,amount,updated,line.reason,ref);
        if(line.reason)unmatched.push(num);
        else saved++;
      }
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error}
    return {ok:true,saved,rejected,unmatched};
  }

  monthly(){
    return this.db.prepare(`SELECT month,
      SUM(CASE WHEN vendor='isp' THEN amount END) AS isp,
      SUM(CASE WHEN vendor!='isp' THEN amount END) AS telecom,
      SUM(amount) AS total, SUM(code='') AS unmatched
      FROM outlet_bill GROUP BY month ORDER BY month DESC`).all();
  }

  detail(from:string,to=from){
    const outlets=this.records.ready()?this.records.outlets():new Map();
    return this.db.prepare(`SELECT month,code,number,vendor,amount,reason FROM outlet_bill WHERE month BETWEEN ? AND ?
      ORDER BY code,month DESC,number,vendor`).all(from,to).map(row=>({...row,name:outlets.get(String(row.code))?.name||''}));
  }

  list(code?:string){
    return this.db.prepare('SELECT code,month,number,vendor,amount/100.0 AS amount FROM outlet_bill '+
      (code?'WHERE code=? ':"WHERE code<>'' ")+'ORDER BY month DESC,code,number,vendor').all(...(code?[code]:[]));
  }
}
