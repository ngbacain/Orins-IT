import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { formatOutletPhone, type Records, type OutletPhone } from './records.ts';

export function billingPhone(value: string) {
  const raw = formatOutletPhone(value);
  if (!/^[+\d\s().-]+$/.test(raw)) return '';
  const num = formatOutletPhone(raw.replace(/[^\d]/g,''));
  return /^0\d{7,14}$/.test(num) ? num : '';
}
type Owner = { code:string; name:string; provider:string; internet:boolean };
export class Billing {
  db: DatabaseSync;
  private outletNames = new Map<string,string>();
  private lookupOutlet(unit:string){
    if(!unit)return '';
    const code=/\bMPO[-\s]*(\d{1,4})\b/i.exec(unit);
    if(code){
      const key=code[1].padStart(3,'0');
      return this.outletNames.has(key)?key:'';
    }
    const key=(value:string)=>value.toLowerCase().replace(/^mpo[-\s]*(?:\d+\s+)?/,'')
      .replace(/\s+-\s+(cctv|internet|digital platform|platform).*$/,'').replace(/[^a-z0-9]/g,'');
    const target=key(unit);
    const matches=[...this.outletNames].filter(([,name])=>target&&key(name)===target);
    return matches.length===1?matches[0][0]:'';
  }
  private refreshOutletNames(){
    this.outletNames=new Map([...(this.records.ready()?this.records.outlets():new Map())].map(([code,outlet])=>[code,outlet.name]));
  }
  records: Records;
  constructor(db: DatabaseSync, records: Records, labels: ReadonlyMap<string,string> = new Map()) {
    this.db=db;
    this.records=records;
    db.exec('CREATE TABLE IF NOT EXISTS billing_lookup (id INTEGER PRIMARY KEY, units TEXT NOT NULL) STRICT');
    const stored=db.prepare('SELECT units FROM billing_lookup WHERE id=1').get();
    this.sharedLabels=stored?new Map(JSON.parse(String(stored.units))):null;
    db.function('billing_unit', (number, unit) => {
      const normalized=billingPhone(String(number));
      return this.sharedLabels?.get(normalized)||String(unit||(!this.sharedLabels?labels.get(normalized):'')||'');
    });
    db.function('billing_outlet', (unit) => this.lookupOutlet(String(unit)));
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
      FROM outlet_bill b LEFT JOIN billing_assignment a USING(month,vendor,number);
    CREATE TEMP VIEW IF NOT EXISTS reported_bills AS
      SELECT month,vendor,number,amount,reason,unit_label AS unit,
        COALESCE(target,NULLIF(billing_outlet(unit_label),''),code) AS code
      FROM (SELECT *,billing_unit(number,unit) AS unit_label FROM linked_bills);`);
  }

  private sharedLabels:Map<string,string>|null=null;

  publishLookup(value:unknown){
    if(!Array.isArray(value)||!value.length||value.length>3000)return {ok:false};
    const labels=new Map<string,string>();
    for(const row of value){
      if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||typeof row[1]!=='string')return {ok:false};
      const number=billingPhone(row[0]),label=row[1].trim();
      if(!number||!label||label.length>200||labels.has(number))return {ok:false};
      labels.set(number,label);
    }
    this.db.prepare('INSERT INTO billing_lookup VALUES(1,?) ON CONFLICT(id) DO UPDATE SET units=excluded.units').run(JSON.stringify([...labels]));
    this.sharedLabels=labels;
    return {ok:true,count:labels.size};
  }

  directory(outlets=this.records.outlets()){
    const numbers=new Map<string,Owner[]>();
    const add=(code:string, value:string, provider='', type='')=>{
      const num=billingPhone(value||''), outlet=outlets.get(code);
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

  directorySnapshot(){
    const outlets=this.records.outlets();
    const numbers=this.directory(outlets);
    const billed=new Set(numbers.map(row=>row.number));
    const contacts=new Map<string,string[]>();
    for(const outlet of outlets.values()){
      const number=billingPhone(outlet.phone);
      if(!number||billed.has(number))continue;
      const names=contacts.get(number)||[];
      names.push(outlet.name);
      contacts.set(number,names);
    }
    return {
      numbers,
      units:[
        ...numbers.filter(row=>!row.ambiguous).map(row=>[row.number,row.name]),
        ...[...contacts].filter(([,names])=>names.length===1).map(([number,names])=>[number,names[0]]),
      ],
    };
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
      const num=billingPhone(row.number) || (/^\d{8,16}$/.test(row.number)?row.number:!row.number&&ref?'ref:'+ref:'');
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
    const rows=this.db.prepare('SELECT number,code,vendor,billing_unit(number,unit) AS unit,target FROM linked_bills WHERE month=? ORDER BY number,vendor').all(month);
    const billed=new Set(rows.map(r=>String(r.number)));
    const names=[...outlets].map(([code,o])=>({code,name:o.name}));
    const current=[...lists].flatMap(([code,phones])=>outlets.has(code)?phones.map(p=>({
      number:billingPhone(p.num),code,provider:p.provider,type:p.type
    })):[]);
    const entries=rows.filter(r=>r.vendor===vendor&&billingPhone(String(r.number))).map(r=>{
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
      const link=this.db.prepare('INSERT INTO billing_assignment VALUES(?,?,?,?) ON CONFLICT(month,vendor,number) DO UPDATE SET target=excluded.target');
      for(const item of assign){
        const entry=preview.entries.find(e=>e.number===item?.number);
        if(!entry||entry.conflict||moved.has(entry.number)||!preview.names.some(o=>o.code===item.code))throw Error('Invalid assignment');
        moved.add(entry.number);
        const code=String(item.code),num=entry.number;
        const matches=(p:OutletPhone)=>billingPhone(p.num)===num;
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
        lists.set(row.code,contacts.filter(p=>billingPhone(p.num)!==row.number||p.provider.trim().toLowerCase()!==vendor));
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
    this.refreshOutletNames();
    return this.db.prepare(`SELECT month,
      SUM(CASE WHEN vendor='isp' THEN amount END) AS isp,
      SUM(CASE WHEN vendor!='isp' THEN amount END) AS telecom,
      SUM(CASE WHEN vendor='xl' THEN amount END) AS xl,
      SUM(CASE WHEN vendor='telkomsel' THEN amount END) AS telkomsel,
      SUM(amount) AS total, SUM(code='' AND unit='') AS unmatched,
      SUM(code='' AND unit<>'') AS lookupOnly,
      SUM(vendor='isp' AND code='' AND unit='') AS unmatched_isp,
      SUM(vendor='xl' AND code='' AND unit='') AS unmatched_xl,
      SUM(vendor='telkomsel' AND code='' AND unit='') AS unmatched_telkomsel,
      SUM(vendor='isp' AND code='' AND unit<>'') AS lookupOnly_isp,
      SUM(vendor='xl' AND code='' AND unit<>'') AS lookupOnly_xl,
      SUM(vendor='telkomsel' AND code='' AND unit<>'') AS lookupOnly_telkomsel
      FROM reported_bills GROUP BY month ORDER BY month DESC`).all();
  }

  detail(from:string,to=from){
    this.refreshOutletNames();
    return this.db.prepare(`SELECT month,code,number,vendor,amount,unit,CASE WHEN code='' THEN reason ELSE '' END AS reason FROM reported_bills WHERE month BETWEEN ? AND ?
      ORDER BY code,month DESC,number,vendor`).all(from,to).map(row=>({...row,name:this.outletNames.get(String(row.code))||''}));
  }

  list(code?:string){
    this.refreshOutletNames();
    return this.db.prepare('SELECT code,month,number,vendor,amount/100.0 AS amount FROM reported_bills '+
      (code?'WHERE code=? ':"WHERE code<>'' ")+'ORDER BY month DESC,code,number,vendor').all(...(code?[code]:[]));
  }
}
