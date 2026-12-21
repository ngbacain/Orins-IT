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
    const totals=new Map<string,number>();
    const rejected:string[]=[];
    for(const row of rows){
      if(typeof row?.number!=='string'||typeof row.amount!=='number'||!Number.isFinite(row.amount)||Math.abs(row.amount)>1e12)return {ok:false};
      const num=phone(row.number);
      const owner=owners.get(num);
      if(!owner||owner.ambiguous||owner.code!==row.code||
        (vendor==='isp'?!owner.internet:/^(xl|telkomsel)$/i.test(owner.provider.trim())&&owner.provider.trim().toLowerCase()!==vendor)){
        rejected.push(num||'Invalid number'); continue;
      }
      totals.set(num,(totals.get(num)||0)+row.amount);
    }
    const existing=this.db.prepare('SELECT code FROM outlet_bill WHERE month=? AND vendor=? AND number=?');
    const save=this.db.prepare(`INSERT INTO outlet_bill VALUES(?,?,?,?,?,?)
      ON CONFLICT(month,vendor,number) DO UPDATE SET amount=excluded.amount,updated=excluded.updated`);
    const updated=new Date().toISOString();
    let saved=0;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const [num,total] of totals){
        const code=owners.get(num)!.code;
        const prior=existing.get(month,vendor,num);
        const amount=Math.round(total*100);
        if((prior&&prior.code!==code)||!Number.isSafeInteger(amount)){rejected.push(num);continue;}
        save.run(month,vendor,num,code,amount,updated);
        saved++;
      }
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error}
    return {ok:true,saved,rejected};
  }

  list(code?:string){
    return this.db.prepare('SELECT code,month,number,vendor,amount/100.0 AS amount FROM outlet_bill '+
      (code?'WHERE code=? ':'')+'ORDER BY month DESC,code,number,vendor').all(...(code?[code]:[]));
  }
}
