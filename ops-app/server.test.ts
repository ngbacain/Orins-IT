import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { modules, outletOpeningStatus, outletOperatingStatus, parseOutletDate } from './model.ts';
import { Access, asActor } from './access.ts';
import { Billing } from './billing.ts';
import { assertModuleFiles, collectorFile, deploymentFiles, moduleFiles } from './module-files.mjs';
import { DatabaseSync } from 'node:sqlite';
import { formatOutletSource, Records } from './records.ts';
import { legacyPage, summarizePhoneDirectory } from './integrations.ts';
import { resolve } from 'node:path';
import { Operations } from './operations.ts';
import { inventoryIps, neighborIps, watchInventory } from './collector.ts';
import { omadaClientsByHostname, withOmadaAddresses } from './asset-network.ts';
import type { CollectorStartup } from './collector.ts';
import { agentGroup, LaptopAgents } from './laptop-agent.mjs';

test('Audit records real encrypted asset changes inside the write transaction',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const records=new Records(db,':memory:');
    records.import([{gid:'s',name:'Test devices',headers:['Device','Status','Password'],calc:[false,false,false],
      readonly:false,rows:[{row:2,v:['Test','Active','do-not-log-original']}]}],
    {info:[['Outlet','Alamat','Status'],['MPO-001 Test','A','Aktif']],jam:[],spv:[],pos:[],phone:[]});
    new Operations(db,records);
    new Billing(db,records);
    new LaptopAgents(db);
    db.exec("CREATE TABLE activity(id TEXT PRIMARY KEY,kind TEXT); CREATE TABLE shift_schedule(user_id INTEGER PRIMARY KEY,document TEXT)");
    const access=new Access(db);access.installAudit(value=>records.openAuditValue(value));
    asActor({id:17,username:'fixture-tech'},()=>{
      const original=['Test','Active','do-not-log-original'];
      const result=records.assetWrite({action:'update',gid:'s',row:2,orig:original,data:['Test','Broken','do-not-log-new']});
      assert.equal(result.ok,true);
      const conflict=records.assetWrite({action:'update',gid:'s',row:2,orig:original,data:['Test','Active','no']});
      assert.equal(conflict.ok,false);
    });
    const audit=access.auditPage(Number.MAX_SAFE_INTEGER,'aset').entries;
    assert.equal(audit.length,1);
    assert.equal(audit[0].actor,'fixture-tech');
    assert.equal(audit[0].action,'update');
    assert.deepEqual(audit[0].changes.Status,{before:'Active',after:'Broken'});
    assert.deepEqual(audit[0].changes.Password,{redacted:true});
    assert.doesNotMatch(JSON.stringify(audit),/do-not-log/);
  }finally{db.close();}
});

test('PC user history and admin restore keep the original asset row and audit trail', async () => {
  const directory=mkdtempSync(resolve(tmpdir(),'orins-user-history-'));
  const database=resolve(directory,'ops.sqlite');
  const db=new DatabaseSync(database);
  try {
    const records=new Records(db,database);
    records.import([
      {gid:'pc',name:'PC/Laptop',headers:['Hostname','Nama User','Status','Password'],calc:[false,false,false,false],readonly:false,
        rows:[{row:2,v:['QA-PC','Staff A','Active','fixture-private']},{row:3,v:['QA-OTHER','Other Staff','Active','']}]},
      {gid:'tablet',name:'Tablet',headers:['User'],calc:[false],readonly:false,rows:[{row:2,v:['Tablet Staff']}]},
    ],{info:[['Outlet','Alamat','Status'],['MPO-001 Test','A','Aktif']],jam:[],spv:[],pos:[],phone:[]});
    new Operations(db,records);
    new Billing(db,records);
    new LaptopAgents(db);
    db.exec('CREATE TABLE activity(id TEXT PRIMARY KEY,kind TEXT,day TEXT); CREATE TABLE shift_schedule(user_id INTEGER PRIMARY KEY,document TEXT)');
    const history=new Access(db);
    history.installAudit(value=>records.openAuditValue(value));
    asActor({id:1,username:'fixture-editor'},()=>{
      const original=records.assetList('pc');
      if(!original.ok)throw new Error(original.error);
      const initial=original.rows[0].v;
      const reassigned=initial.map((value,i)=>i===1?'Staff B':i===3?'fixture-private-changed':value);
      const inactive=reassigned.map((value,i)=>i===2?'Retired':value);
      const unassigned=inactive.map((value,i)=>i===1?'':value);
      const update=(orig:string[],data:string[])=>records.assetWrite({action:'update',gid:'pc',row:2,orig,data});
      assert.equal(update(initial,reassigned).ok,true);
      assert.equal(update(initial,unassigned).ok,false);
      assert.equal(update(reassigned,inactive).ok,true);
      assert.equal(update(inactive,unassigned).ok,true);
    });
  } finally {db.close();}

  const previousEnv=process.env;
  let running: typeof import('./server.ts') | undefined;
  let failure: unknown;
  try {
    process.env={...previousEnv,OPS_PORT:'0',OPS_HOST:'127.0.0.1',OPS_DB:database,OPS_MONITOR_URL:'',OPS_PUBLIC_ORIGIN:'',OPS_TOPOLOGY_DISCOVERY:'0'};
    running=await import(new URL('./server.ts?asset-user-history',import.meta.url).href);
    const {server,access}=running!;
    await once(server,'listening');
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const history='/api/assets?action=user-history&gid=pc&row=2';
    assert.equal((await fetch(base+history)).status,401);
    await access.bootstrap('history-admin','FixturePassword');
    assert.ok(access.saveRole({name:'Asset viewer',permissions:{aset:'view'}}));
    const role=access.roster().roles.find(item=>item.name==='Asset viewer')!.id;
    assert.ok(await access.saveUser({username:'history-viewer',name:'Asset viewer',role,active:true,password:'ViewerPassword'},
      {id:1,username:'history-admin',name:'History admin',role:'admin',admin:true,canViewBoard:true,permissions:{}}));
    const cookie=async(username:string,password:string)=>{
      const login=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username,password})});
      assert.equal(login.status,200);
      return login.headers.get('set-cookie')!.split(';')[0];
    };
    const headers={Cookie:await cookie('history-viewer','ViewerPassword')};
    const admin={Cookie:await cookie('history-admin','FixturePassword')};
    const get=(path:string)=>fetch(base+path,{headers});
    const addTargets='/api/assets?action=sheets&add=1';
    assert.equal((await get(addTargets)).status,403);
    const targets=await (await fetch(base+addTargets,{headers:admin})).json();
    assert.deepEqual(targets.sheets,[
      {gid:'pc',categoryGid:'pc',category:'PC/Laptop',ownership:'',types:[]},
      {gid:'tablet',categoryGid:'tablet',category:'Tablet',ownership:'',types:[]},
    ]);
    assert.equal((await get('/api/audit')).status,403);
    assert.equal((await get('/api/assets?action=user-history&gid=tablet&row=2')).status,404);
    assert.equal((await get('/api/assets?action=user-history&gid=pc&row=0')).status,400);
    assert.deepEqual((await (await get('/api/assets?action=user-history&gid=pc&row=3')).json()).entries,[]);
    const result=await(await get(history)).json();
    assert.equal(result.next,null);
    assert.deepEqual(result.entries.map((entry:{before:string;after:string})=>[entry.before,entry.after]),[['Staff B',null],['Staff A','Staff B']]);
    assert.ok(result.entries.every((entry:{at:string})=>Number.isFinite(Date.parse(entry.at))));
    assert.doesNotMatch(JSON.stringify(result),/fixture-private|fixture-editor/);
    const older=await(await get(history+'&before='+result.entries[0].id)).json();
    assert.deepEqual(older.entries,[result.entries[1]]);

    const list='/api/assets?action=list&gid=pc';
    const initial=await (await fetch(base+list,{headers:admin})).json();
    const row=initial.rows.find((item:{row:number})=>item.row===2);
    const post=(path:string,body:unknown,auth:{Cookie:string},type='application/json',origin=base)=>fetch(base+path,
      {method:'POST',headers:{...auth,Origin:origin,'Content-Type':type},body:JSON.stringify(body)});
    const remove=()=>post('/api/assets',{action:'delete',gid:'pc',row:2,orig:row.v},admin,'text/plain');
    const audit=()=>fetch(base+'/api/audit?module=aset',{headers:admin}).then(res=>res.json());
    const restore='/api/audit/restore-asset';
    assert.equal((await remove()).status,200);
    const pending=(await audit()).entries[0];
    assert.equal(pending.action,'delete');
    assert.equal(pending.restore,'available');
    assert.deepEqual(pending.changes.Password,{redacted:true});
    assert.doesNotMatch(JSON.stringify(pending),/fixture-private-changed|cells/);
    assert.equal((await get(history)).status,404);
    assert.equal((await post(restore,{auditId:pending.id},headers)).status,403);
    assert.equal((await post(restore,{auditId:pending.id},admin,'application/json','http://other.example')).status,403);
    assert.equal((await post(restore,{auditId:result.entries[0].id},admin)).status,404);
    const attempts=await Promise.all([post(restore,{auditId:pending.id},admin),post(restore,{auditId:pending.id},admin)]);
    assert.deepEqual(attempts.map(res=>res.status).sort(),[200,409]);
    const restored=await (await fetch(base+list,{headers:admin})).json();
    assert.deepEqual(restored.rows,initial.rows);
    assert.notEqual(restored.rev,initial.rev);
    assert.deepEqual((await(await get(history)).json()).entries,result.entries);
    const after=await audit();
    assert.equal(after.entries[0].action,'restore');
    assert.equal(after.entries[0].actor,'history-admin');
    assert.equal(after.entries[0].changes['Deletion entry'],pending.id);
    assert.equal(after.entries.find((entry:{id:number})=>entry.id===pending.id).restore,'restored');
    assert.equal(access.db.prepare('SELECT cells FROM ops_asset_deleted WHERE audit_id=?').get(pending.id)!.cells,null);

    const encrypted=access.db.prepare("SELECT cells FROM ops_asset_row WHERE gid='pc' AND row=2").get()!.cells;
    assert.equal((await remove()).status,200);
    const nextDeletion=(await audit()).entries[0];
    access.db.prepare("INSERT INTO ops_asset_row VALUES ('pc',2,?)").run(encrypted);
    assert.equal((await post(restore,{auditId:nextDeletion.id},admin)).status,409);
    assert.equal(access.db.prepare("SELECT cells FROM ops_asset_row WHERE gid='pc' AND row=2").get()!.cells,encrypted);
  } catch(error) {
    failure=error;
    throw error;
  } finally {
    if(running){await new Promise<void>(resolve=>running!.server.close(()=>resolve()));running.access.db.close();}
    process.env=previousEnv;
    try {rmSync(directory,{recursive:true,force:true,maxRetries:3,retryDelay:50});}
    catch(error) {if(!failure)throw error;}
  }
});
import { assetAddTargets, assetCatalog, groupedAssetList } from './asset-catalog.ts';

test('Grouped assets keep ownership and editable source links without deleting source categories', () => {
  const db=new DatabaseSync(':memory:');
  try{
    const records=new Records(db,':memory:');
    const sheet=(gid:string,name:string,headers:string[],rows:string[][])=>({
      gid,name,headers,calc:headers.map(()=>false),readonly:false,rows:rows.map((v,i)=>({row:i+2,v})),
    });
    records.import([
      sheet('11','HP (Office)',['Kategori','User','Serial Number'],[['Handphone','IT','U01'],['Charger','IT','A01']]),
      sheet('12','HP, Tablet, & Printer',['Kategori','Outlet','Tipe','Serial Number'],[['Tablet','MPO-001 Test','T','T01'],['Printer','MPO-001 Test','P','P01']]),
      sheet('13','Pengadaan Tablet 23 Unit',['Kategori','Serial Number'],[['Tablet','T01']]),
      sheet('14','Inventory',['Serial'],[['A']]),
      sheet('15','Router',['Outlet','Tipe','Serial Number'],[['MPO-001 Test','R','R01']]),
      sheet('16','Server & Networking',['Kategori','Lokasi','Model'],[['Switch','Office','S']]),
      sheet('17','PC/Laptop',['Brand'],[['A']]),
    ],{info:[['Outlet','Alamat','Status'],['MPO-001 Test','A','Aktif']],jam:[],spv:[],pos:[],phone:[]});
    assert.deepEqual(assetCatalog(records).map(tab=>[tab.name,tab.count]),[['Smart Device',2],['Server & Networking',2],['Printers',1],['PC/Laptop',1]]);
    assert.deepEqual(assetAddTargets(records).map(({category,ownership,gid})=>[category,ownership,gid]),[
      ['Smart Device','Office','11'],['Printers','Office','11'],
      ['Smart Device','Outlet','12'],['Printers','Outlet','12'],
      ['Server & Networking','Outlet','15'],['Server & Networking','Office','16'],['PC/Laptop','','17'],
    ]);
    const smart=groupedAssetList(records,'smart-devices')!;
    assert.deepEqual(smart.rows.map(row=>row.v.slice(0,2)),[['Handphone','Office'],['Tablet','Outlet']]);
    assert.deepEqual(smart.rows[1].source,{gid:'12',row:2});
    assert.deepEqual(groupedAssetList(records,'network-infrastructure')!.rows.map(row=>row.v.slice(0,2)),[['Router','Outlet'],['Switch','Office']]);
    assert.equal(groupedAssetList(records,'smart-devices',smart.rev)?.unchanged,true);
    assert.equal(records.assetList('13').ok,true);
    assert.equal(records.assetList('14').ok,true);
  }finally{db.close()}
});

test('PC inventory matches Omada by hostname and preserves manual MAC on migration and edits', () => {
  const directory=mkdtempSync(resolve(tmpdir(),'orins-asset-'));
  const path=resolve(directory,'ops.sqlite');
  let db=new DatabaseSync(path);
  try {
    let records=new Records(db,path);
    const sheet=(gid:string,name:string,headers:string[],values:string[][])=>({
      gid,name,headers,calc:headers.map(()=>false),readonly:false,rows:values.map((v,i)=>({row:i+2,v})),
    });
    records.import([
      sheet('pc','Legacy PC',['Serial Number','User','Departemen','Comp. Name','MAC Address','Omada IP'],[
        ['','Staff A','IT',' QA-1 ','02:00:00:00:00:09',''],['','','','QA-2','',''],['','','','QA-3','',''],['','','','QA-3.test','',''],
      ]),
    ],{info:[['Outlet','Alamat','Status'],['MPO-001 Test','A','Aktif']],jam:[],spv:[],pos:[],phone:[]});
    db.prepare('UPDATE ops_asset_sheet SET name=?,calc=? WHERE gid=?').run('PC & Laptop','[false,false,false,false,false,true]','pc');
    db.close();
    db=new DatabaseSync(path);
    records=new Records(db,path);
    const list=()=>{
      const result=records.assetList('pc');
      if (!result.ok) throw new Error(result.error);
      return result;
    };
    assert.deepEqual(list().headers,['Serial Number','User','Departemen','Hostname','MAC Address','Omada IP','Omada MAC']);
    assert.deepEqual(list().rows[0].v.slice(3),[' QA-1 ','02:00:00:00:00:09','','']);
    assert.deepEqual(list().calc.slice(5),[true,true]);
    const first=withOmadaAddresses(list(),omadaClientsByHostname([
      {hostname:'qa-1.example.test.',mac:'0200.0000.0001',ip:'192.0.2.10'},
      {hostName:'QA-1',mac:'02:00:00:00:00:01',ip:'192.0.2.10'},
      {name:'QA-2',mac:'02:00:00:00:00:02',ip:'192.0.2.20'},
      {hostname:'QA-3',mac:'02:00:00:00:00:03',ip:'192.0.2.30'},
    ]));
    assert.deepEqual(first.rows.map(row=>row.v.slice(5)),[['192.0.2.10','02:00:00:00:00:01'],['',''],['',''],['','']]);
    const changed=withOmadaAddresses(list(),omadaClientsByHostname([{hostname:'QA-1',mac:'02:00:00:00:00:01',ip:'192.0.2.11'}]),first.rev);
    assert.equal(changed.unchanged,false);
    assert.equal(changed.rows[0].v[5],'192.0.2.11');
    assert.equal(records.assetWrite({action:'update',gid:'pc',row:2,orig:first.rows[0].v,
      data:['','Staff B','Operations','renamed.example.test','02:00:00:00:00:09','192.0.2.10','02:00:00:00:00:01']}).ok,true);
    db.close();
    db=new DatabaseSync(path);
    records=new Records(db,path);
    assert.deepEqual(list().rows[0].v,['','Staff B','Operations','renamed.example.test','02:00:00:00:00:09','','']);
    const conflicts=omadaClientsByHostname([{hostname:'renamed',mac:'02:00:00:00:00:02',ip:'192.0.2.21'},
      {hostname:'renamed',mac:'02:00:00:00:00:03',ip:'192.0.2.21'}]);
    assert.deepEqual(withOmadaAddresses(list(),conflicts).rows[0].v.slice(5),['','']);
    const otherDomain=omadaClientsByHostname([{hostname:'renamed.other.test',mac:'02:00:00:00:00:02',ip:'192.0.2.21'}]);
    assert.deepEqual(withOmadaAddresses(list(),otherDomain).rows[0].v.slice(5),['','']);
    assert.equal(records.assetWrite({action:'update',gid:'pc',row:2,orig:list().rows[0].v,
      data:['','Staff B','Operations','192.0.2.8','','','']}).ok,false);
  } finally {db.close();rmSync(directory,{recursive:true,force:true});}
});

test('Laptop agent validates signed reports and updates a single read-only inventory row', () => {
  const db=new DatabaseSync(':memory:');
  try {
    const agents=new LaptopAgents(db);
    assert.throws(()=>agents.enroll('QA-PC','http://example.com'));
    const enrollment=agents.enroll('qa-pc','http://10.10.1.20:3000');
    const now=Date.now();
    const report=(stamp:number,changes:Record<string,unknown>={}, secret=enrollment.secret)=>{
      const payload=JSON.stringify({
        schemaVersion:1,hostname:'QA-PC',manufacturer:'Vendor',model:'Test model',serialNumber:'TEST-123',
        os:{name:'Windows',version:'10.0',build:'26100'},processors:['CPU'],memoryBytes:17179869184,
        storage:[{model:'Test Disk',sizeBytes:512000000000}],...changes
      });
      const signature=createHmac('sha256',Buffer.from(secret,'hex')).update(enrollment.id+'\n'+stamp+'\n'+payload).digest('hex');
      return {id:enrollment.id,stamp:String(stamp),signature,payload};
    };
    assert.equal(agents.summary().count,0);
    assert.equal(agents.accept(report(now,{hostname:'OTHER-PC'}),now),400);
    assert.equal(agents.accept({...report(now),signature:'f'.repeat(64)},now),401);
    assert.equal(agents.accept(report(now-300001),now),401);
    assert.equal(agents.accept(report(now),now),200);
    assert.equal(agents.accept(report(now),now),409);
    const first=agents.list(null);
    assert.equal(first.readonly,true);
    assert.equal(first.rows[0].v[0],'QA-PC');
    assert.equal(agents.list(first.rev).unchanged,true);
    assert.equal(agents.accept(report(now+1,{model:'Updated'}),now+1),200);
    assert.equal(agents.list(first.rev).rows[0].row,first.rows[0].row);
    assert.equal(agents.list(first.rev).rows[0].v[2],'Updated');
    assert.equal(agents.summary().count,1);
    const replacement=agents.enroll('QA-PC','http://10.10.1.20:3000');
    assert.equal(replacement.id,enrollment.id);
    assert.equal(agents.accept(report(now+2),now+2),401);
    assert.equal(agents.accept(report(now+2,{},replacement.secret),now+2),200);
  } finally { db.close(); }
});

test('Collector retries with bundled code and local settings in a checkout without the infrastructure submodule',async t=>{
  const root=mkdtempSync(resolve(tmpdir(),'orins-collector-'));
  const app=resolve(root,'ops-app');
  mkdirSync(resolve(app,'collector'),{recursive:true});
  mkdirSync(resolve(app,'data'));
  for (const file of ['collector.ts','module-files.mjs']) copyFileSync(resolve(import.meta.dirname,file),resolve(app,file));
  const {superviseCollector,persistCollectorSettings,localTopology}=await import(pathToFileURL(resolve(app,'collector.ts')).href);
  const socket=createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const {port}=socket.address() as AddressInfo;
  await new Promise<void>(done=>socket.close(()=>done()));
  const former=process.env;
  process.env={...former,OPS_AUTOSTART_COLLECTOR:'1',OPS_PYTHON:resolve(root,'no-interpreter.exe')};
  for(const key of ['OPS_COLLECTOR_DIR','OPS_COLLECTOR_SETTINGS','ROUTER_HOST','ROUTER_USER','ROUTER_PASS']) delete process.env[key];
  const status:CollectorStartup={state:'idle'};
  const stop=superviseCollector('http://127.0.0.1:'+port,status,80);
  t.after(()=>{
    stop?.();
    process.env=former;
    rmSync(root,{recursive:true,force:true});
  });
  await t.waitFor(()=>assert.equal(status.state,'missing-script'));
  assert.ok(deploymentFiles.includes(collectorFile));
  copyFileSync(resolve(import.meta.dirname,'..',collectorFile),resolve(root,collectorFile));
  await t.waitFor(()=>assert.equal(status.state,'missing-router-config'));
  const legacy=resolve(root,'OrinsCorp Infrastructure');
  mkdirSync(legacy);
  writeFileSync(resolve(legacy,'monitoring.ps1'),"$env:ROUTER_HOST = '127.0.0.1'\n$env:ROUTER_USER = 'fixture'\n$env:ROUTER_PASS = 'fixture'");
  writeFileSync(resolve(legacy,'collector.settings.json'),'\uFEFF'+JSON.stringify({SWITCH_HOST:'192.0.2.2'}));
  persistCollectorSettings();
  const saved=resolve(app,'data','collector.settings.json');
  const original=readFileSync(saved,'utf8');
  writeFileSync(resolve(legacy,'monitoring.ps1'),'# Updated checkout');
  persistCollectorSettings();
  assert.equal(readFileSync(saved,'utf8'),original);
  assert.deepEqual(localTopology('http://127.0.0.1:'+port),{router:'127.0.0.1',core:'192.0.2.2'});
  await t.waitFor(()=>assert.equal(status.state,'python-unavailable'));
});

test('Inventory uses uniquely identified bound RouterOS leases and live WAN addresses', () => {
  const wan=[{interface:'Hypernet',address:'192.0.2.1/29'}, {interface:'ether2',address:'192.0.2.2/29',disabled:'true'}];
  const wd={'mac-address':'AA','host-name':'OrinsCloud',status:'bound',address:'192.0.2.3','active-address':'192.0.2.14'};
  const server={'mac-address':'BB','host-name':'ORINS-SERVER01',status:'bound',address:'192.0.2.21'};
  const mess={'mac-address':'CC','host-name':'EC230-G1',comment:'AP Mess',status:'bound',address:'192.0.2.23'};
  assert.deepEqual(inventoryIps(wan,[wd,server,mess]),{hypernet:'192.0.2.1/29',ether19:'192.0.2.14',ether21:'192.0.2.21',ether23:'192.0.2.23'});
  assert.deepEqual(inventoryIps([],[wd,{...wd,'mac-address':'EE'}]),{});
  assert.deepEqual(inventoryIps([],[{...wd,status:'waiting'},{...server,disabled:'true'}]),{});
  assert.deepEqual(inventoryIps([],[{...wd,'host-name':'Phone'}]),{});
  assert.deepEqual(inventoryIps([],[],[{interface:'ether1',status:'bound',address:'192.0.2.1/29'}]),{hypernet:'192.0.2.1/29'});
  const office={interface:'bridge,ether9',identity:'Office-BOD',address:'192.0.2.9','mac-address':'02:00:00:00:00:01'};
  assert.deepEqual(neighborIps([office]),{ether9:'192.0.2.9'});
  assert.deepEqual(neighborIps([{...office,interface:'ether10'}]),{});
  assert.deepEqual(neighborIps([office,{...office,address:'192.0.2.99'}]),{});
});

test('Inventory polls RouterOS with an external collector and Python autostart disabled', async t => {
  const router = createServer((req, res) => {
    const path = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    assert.ok(['/rest/ip/address','/rest/ip/dhcp-server/lease','/rest/ip/dhcp-client','/rest/ip/neighbor'].includes(path));
    const rows = path === '/rest/ip/address' ? [{interface:'Hypernet', address:'192.0.2.1/29'}] :
      path === '/rest/ip/dhcp-server/lease' ? [{address:'192.0.2.19',status:'bound',comment:'WDMYCLOUD'}] :
      path === '/rest/ip/neighbor' && req.headers.authorization === 'Basic '+Buffer.from('switch:fixture').toString('base64') ?
        [{address:'192.0.2.9',identity:'Office-BOD',interface:'ether9'}] : [];
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(rows));
  });
  router.listen(0, '127.0.0.1');
  await once(router, 'listening');
  t.after(() => router.close());
  const port=(router.address() as AddressInfo).port;
  const settings=['ROUTER','SWITCH'].flatMap(device=>
    ["$env:"+device+"_HOST = '127.0.0.1'", "$env:"+device+"_PORT = '"+port+"'",
     "$env:"+device+"_SCHEME = 'http'", "$env:"+device+"_USER = '"+device.toLowerCase()+"'", "$env:"+device+"_PASS = 'fixture'"]).join('\n');
  const autostart=process.env.OPS_AUTOSTART_COLLECTOR;
  process.env.OPS_AUTOSTART_COLLECTOR='0';
  t.after(()=>{
    if(autostart===undefined)delete process.env.OPS_AUTOSTART_COLLECTOR;
    else process.env.OPS_AUTOSTART_COLLECTOR=autostart;
  });
  const topology:Record<string,string>={};
  const stop=watchInventory('http://192.0.2.31:8080',topology,settings);
  t.after(()=>stop?.());
  await t.waitFor(()=>assert.equal(topology.ether19,'192.0.2.19'));
  assert.equal(topology.hypernet,'192.0.2.1/29');
  assert.equal(topology.ether9,'192.0.2.9');
});
import { deploymentClientAllowed, deploymentHost, portalHost } from './portal-network.mjs';

test('Deployment host binds locally and limits direct access to the selected VLANs', () => {
  assert.equal(portalHost(undefined, { Ethernet: [{ address: deploymentHost }] }), deploymentHost);
  assert.equal(portalHost(undefined, { Ethernet: [{ address: '10.10.60.27' }] }), '127.0.0.1');
  assert.equal(portalHost('127.0.0.1', { Ethernet: [{ address: deploymentHost }] }), '127.0.0.1');
  for (const vlan of [1, 10, 20, 30, 40, 50, 60]) assert.equal(deploymentClientAllowed(`10.10.${vlan}.27`), true);
  assert.equal(deploymentClientAllowed('10.10.70.27'), false);
  assert.equal(deploymentClientAllowed(''), false);
});

test('Izin Summary Board untuk role lama diisi satu kali',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`
      CREATE TABLE portal_role(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,permissions TEXT NOT NULL) STRICT;
      INSERT INTO portal_role VALUES('it','IT','{"aset":"edit"}'),('tech','Tech Support','{"infrastruktur":"view"}'),
        ('planner','Scheduling','{"shift":"view"}');
    `);
    const access=new Access(db);
    const permissions=(id:string)=>access.roster().roles.find(role=>role.id===id)?.permissions;
    assert.deepEqual(permissions('it'),{aset:'edit',summary_board:'view'});
    assert.deepEqual(permissions('tech'),{infrastruktur:'view',summary_board:'view'});
    assert.deepEqual(permissions('planner'),{shift:'view'});
    assert.equal(access.saveRole({id:'tech',name:'Tech Support',permissions:{infrastruktur:'view'}}),true);
    new Access(db);
    assert.deepEqual(permissions('tech'),{infrastruktur:'view'});
  }finally{db.close();}
});

test('Summary Board, modul portal, dan pencatatan aktivitas', async t => {
  let monitorHealthy = true;
  let assetWrite = false;
  let outletHealthy = false;
  const mock = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/outlets.csv') {
      res.writeHead(outletHealthy ? 200 : 503, { 'Content-Type': 'text/csv' });
      res.end('Outlet,Alamat,Status\nMPO-1,"Jalan, satu",Aktif\nMPO-2,Jalan Dua,Upcoming\nMPO-3,Jalan Tiga,Non Aktif');
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/data') {
      const alerts = [{ level: 'warn' }];
      const data = { ts: Date.now() / 1000, alerts, isp: { a: { state: 'aktif' }, b: { state: 'failover' } } };
      res.end(JSON.stringify({ data, error: monitorHealthy ? null : 'connection lost', poll: 5 }));
      return;
    }
    if (req.method === 'POST') {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text);
      assetWrite = body.token === 'fixture-token' && body.action === 'update';
      res.end(JSON.stringify({ ok: assetWrite }));
      return;
    }
    assert.equal(url.searchParams.get('token'), 'fixture-token');
    const response = url.searchParams.get('action') === 'sheets'
      ? { ok: true, sheets: [{ gid: '1' }] }
      : { ok: true, headers: ['Status','Nama User','Departemen'], rows: [
        { v: ['rusak','Asset Staff','Finance'] }, { v: ['Active',' asset  staff ','Operations'] }, { v: ['','-',''] },
      ] };
    res.end(JSON.stringify(response));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  t.after(() => mock.close());
  const upstream = 'http://127.0.0.1:' + (mock.address() as AddressInfo).port;
  Object.assign(process.env, {
    OPS_PORT: '0', OPS_DB: ':memory:', OPS_MONITOR_URL: upstream, OPS_TOPOLOGY_DISCOVERY: '0',
    OPS_ASSETS_URL: upstream + '/assets', OPS_ASSETS_TOKEN: 'fixture-token', OPS_OUTLET_URL: '',
    OPS_OUTLET_CSV_URL: upstream + '/outlets.csv',
  });
  const { server,access } = await import('./server.ts');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const login=async(username:string,password:string)=>{
    const result=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},
      body:JSON.stringify({username,password})});
    assert.equal(result.status,200);
    return result.headers.get('set-cookie')!.split(';')[0];
  };
  assert.equal((await fetch(base+'/api/assets?action=sheets')).status,401);
  assert.equal((await fetch(base+'/modul/shift/',{redirect:'manual'})).status,303);
  for(const path of ['/','/modul/telekomunikasi/','/modul/outlet/'])assert.equal((await fetch(base+path)).status,200);
  const portalHtml=await (await fetch(base+'/')).text();
  assert.match(portalHtml,/<title>Operations Modules · Orins IT<\/title>/);
  assert.match(portalHtml,/<div id="board" class="board" hidden>/);
  const guestPage=await (await fetch(base+'/modul/outlet/')).text();
  assert.match(guestPage,/data-can-edit="false" data-billing-access="false"/);
  const guest=(await (await fetch(base+'/api/portal-session')).json()).user;
  assert.equal(guest.canViewBoard,false);
  assert.deepEqual(guest.permissions,{outlet:'view',telekomunikasi:'view'});
  for(const path of ['/api/summary','/api/attention/history','/api/data','/api/billing','/api/access'])assert.equal((await fetch(base+path)).status,401);
  assert.equal((await fetch(base+'/api/outlet-records',{method:'POST',headers:{Origin:base},body:'{}'})).status,401);
  const healthBefore=await(await fetch(base+'/api/health')).json();
  assert.equal(healthBefore.accessReady,false);
  assert.match(await (await fetch(base+'/login')).text(),/Buat Admin Portal\.cmd/);
  const loginForm=(password:string)=>fetch(base+'/api/login',{method:'POST',headers:{Origin:base},
    body:new URLSearchParams({username:'fixture-admin',password}),redirect:'manual'});
  assert.equal((await loginForm('Fixture8')).status,503);
  await assert.rejects(()=>access.bootstrap('fixture-admin','Fixture'),/minimal 8/);
  await access.bootstrap('fixture-admin','Fixture8');
  const healthAfter=await(await fetch(base+'/api/health')).json();
  assert.equal(healthAfter.accessReady,true);
  assert.equal(healthAfter.accessDatabase,healthBefore.accessDatabase);
  const native=await loginForm('Fixture8');
  assert.equal(native.status,303);
  assert.equal(native.headers.get('location'),'/access#admin');
  assert.match(native.headers.get('set-cookie')||'',/HttpOnly/);
  const cookie=await login('fixture-admin','Fixture8');
  const get = (path: string) => fetch(base + path,{headers:{Cookie:cookie}});
  await t.test('Laptop agent endpoint and read-only asset category', async () => {
    const directory=await (await get('/api/assets?action=sheets')).json();
    assert.ok(directory.sheets.some((sheet:{gid:string})=>sheet.gid===agentGroup));
    const list=await (await get('/api/assets?action=list&gid='+agentGroup)).json();
    assert.equal(list.readonly,true);
    const result=await fetch(base+'/api/laptop-agent/report',{
      method:'POST',headers:{'Content-Type':'application/json'},body:'{}',
    });
    assert.equal(result.status,401);
  });
  const post = (path: string, data: unknown, type = 'application/json') => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': type, Origin: base, Cookie:cookie }, body: JSON.stringify(data),
  });
  await t.test('Module access checks direct routes, API, and records changes in Audit Trail',async()=>{
    assert.equal((await post('/api/access/role',{name:'Scheduling',permissions:{shift:'edit',outlet:'view'}})).status,200);
    const roster=await(await get('/api/access')).json();
    const role=roster.roles.find((entry:{name:string})=>entry.name==='Scheduling').id;
    assert.equal((await post('/api/access/user',{username:'fixture-planner',password:'fixture-planner-password',name:'Planner',role,active:true})).status,200);
    const planner=await login('fixture-planner','fixture-planner-password');
    const viewer=(path:string)=>fetch(base+path,{headers:{Cookie:planner}});
    assert.equal((await viewer('/modul/shift/')).status,200);
    assert.equal((await viewer('/modul/infrastruktur/')).status,403);
    assert.equal((await viewer('/api/data')).status,403);
    assert.equal((await viewer('/api/billing')).status,403);
    assert.equal((await viewer('/api/audit')).status,403);
    const change=(path:string,data:unknown,origin=base)=>fetch(base+path,{method:'POST',headers:{Cookie:planner,Origin:origin,
      'Content-Type':path==='/api/outlet-records'?'text/plain':'application/json'},body:JSON.stringify(data)});
    assert.equal((await change('/api/outlet-records',{})).status,403);
    assert.equal((await viewer('/api/departments')).status,403);
    assert.equal((await change('/api/departments',{action:'save',id:null,name:'IT'})).status,403);
    assert.equal((await post('/api/departments',{action:'save',id:null,name:'IT'})).status,200);
    assert.equal((await post('/api/departments',{action:'save',id:null,name:'it'})).status,400);
    const departments=await(await get('/api/departments')).json();
    const departmentId=departments.departments[0].id;
    assert.deepEqual(departments.sourceDepartments,['Finance','Operations']);
    assert.deepEqual(departments.users,[{id:'asset staff',name:'Asset Staff',departmentId:null,onAsset:true,assetDepartments:['Finance','Operations']}]);
    assert.equal((await post('/api/departments',{action:'assign',userId:'fixture-planner',departmentId})).status,400);
    assert.equal((await post('/api/departments',{action:'assign',userId:'asset staff',departmentId})).status,200);
    assert.equal((await post('/api/departments',{action:'delete',id:departmentId})).status,400);
    assert.equal((await post('/api/departments',{action:'save',id:departmentId,name:'IT Operations'})).status,200);
    const updated=await(await get('/api/departments')).json();
    assert.equal(updated.departments[0].name,'IT Operations');
    assert.equal(updated.users[0].departmentId,departmentId);
    const departmentAudit=await(await get('/api/audit?module=departments')).json();
    assert.ok(departmentAudit.entries.some((entry:{record:string})=>entry.record==='Asset Staff'));
    assert.equal((await post('/api/departments',{action:'assign',userId:'asset staff',departmentId:null})).status,200);
    assert.equal((await post('/api/departments',{action:'delete',id:departmentId})).status,200);
    assert.equal((await post('/api/departments',{action:'assign',userId:'asset staff',departmentId:null,sourceDepartment:'Unknown Department'})).status,400);
    assert.equal((await post('/api/departments',{action:'assign',userId:'asset staff',departmentId:null,sourceDepartment:'Finance'})).status,200);
    const fromAsset=await(await get('/api/departments')).json();
    assert.deepEqual(fromAsset.sourceDepartments,['Operations']);
    assert.equal(fromAsset.users[0].departmentId,fromAsset.departments.find((item:{name:string})=>item.name==='Finance').id);
    assert.deepEqual(fromAsset.users[0].assetDepartments,['Finance','Operations']);
    const draft={previous:null,document:{people:[{name:'Planner',anchor:'2027-01-01'}],pola:'P,M,OFF',jam:'8',alamat:'Office',hol:'',cuti:false}};
    assert.equal((await change('/api/shift-schedule',draft,'http://other.example')).status,403);
    assert.equal((await change('/api/shift-schedule',draft)).status,200);
    assert.equal((await change('/api/shift-schedule',draft)).status,409);
    const audit=await(await get('/api/audit?module=shift')).json();
    assert.equal(audit.entries.length,1);
    assert.equal(audit.entries[0].actor,'fixture-planner');
    assert.equal(audit.entries[0].changes.pola.after,'P,M,OFF');
    assert.ok(!JSON.stringify(await (await get('/api/audit')).json()).includes('fixture-planner-password'));
    assert.equal((await (await viewer('/api/portal-session')).json()).user.canViewBoard,false);
    assert.equal((await viewer('/api/summary')).status,403);
    assert.equal((await viewer('/api/attention/history')).status,403);
    assert.equal((await change('/api/attention',{})).status,403);
    assert.equal((await post('/api/access/role',{id:role,name:'Scheduling',permissions:{shift:'view'}})).status,200);
    assert.equal((await viewer('/api/session')).status,401);
    const limitedCookie=await login('fixture-planner','fixture-planner-password');
    assert.equal((await fetch(base+'/modul/shift/',{headers:{Cookie:limitedCookie}})).status,200);
    for(const path of ['/modul/outlet/','/modul/telekomunikasi/']){
      const page=await fetch(base+path,{headers:{Cookie:limitedCookie}});
      assert.equal(page.status,200);
      assert.match(await page.text(),/data-can-edit="false"/);
    }
    const limited=await (await fetch(base+'/api/portal-session',{headers:{Cookie:limitedCookie}})).json();
    assert.deepEqual(limited.user.permissions,{shift:'view',outlet:'view',telekomunikasi:'view'});
    assert.equal((await fetch(base+'/api/shift-schedule',{method:'POST',
      headers:{Cookie:limitedCookie,Origin:base,'Content-Type':'application/json'},body:JSON.stringify(draft)})).status,403);
    const user=(await(await get('/api/access')).json()).users.find((item:{username:string})=>item.username==='fixture-planner');
    assert.equal((await post('/api/access/user',{id:user.id,username:user.username,name:user.name,role,active:false})).status,200);
    assert.equal((await fetch(base+'/api/session',{headers:{Cookie:limitedCookie}})).status,401);
  });
  await t.test('Admin dapat memberi dan mencabut izin Summary Board untuk role dengan nama apa pun',async()=>{
    const name='Tech Support Jakarta';
    const username='fixture-tech-jkt';
    const password='fixture-board-password';
    assert.equal((await post('/api/access/role',{name,permissions:{summary_board:'edit'}})).status,400);
    assert.equal((await post('/api/access/role',{name,permissions:{outlet:'view'}})).status,200);
    const roster=await(await get('/api/access')).json();
    assert.deepEqual(roster.modules.find((entry:{id:string})=>entry.id==='summary_board'),
      {id:'summary_board',name:'Summary Board',viewOnly:true});
    const role=roster.roles.find((entry:{name:string})=>entry.name===name).id;
    assert.equal((await post('/api/access/user',{username,password,name,role,active:true})).status,200);
    let headers={Cookie:await login(username,password)};
    const tech=(path:string)=>fetch(base+path,{headers});
    assert.equal((await (await tech('/api/portal-session')).json()).user.canViewBoard,false);
    assert.equal((await tech('/api/summary')).status,403);
    assert.equal((await post('/api/access/role',{id:role,name,permissions:{outlet:'view',summary_board:'view'}})).status,200);
    assert.equal((await tech('/api/session')).status,401);
    headers={Cookie:await login(username,password)};
    assert.equal((await (await tech('/api/portal-session')).json()).user.canViewBoard,true);
    const response=await tech('/api/summary');
    assert.equal(response.status,200);
    const board=await response.json();
    assert.deepEqual(board.network.values,{});
    assert.ok(board.attention.every((item:{source:string})=>item.source==='Outlets'));
    assert.equal((await tech('/api/attention/history')).status,200);
    assert.equal((await post('/api/access/role',{id:role,name,permissions:{outlet:'view'}})).status,200);
    assert.equal((await tech('/api/session')).status,401);
    headers={Cookie:await login(username,password)};
    assert.equal((await (await tech('/api/portal-session')).json()).user.canViewBoard,false);
    for(const path of ['/api/summary','/api/attention/history']){
      assert.equal((await tech(path)).status,403);
    }
  });
  const summary = async () => (await get('/api/summary')).json();
  await t.test('sumber aktual, arsip, kondisi kosong, dan data monitoring lama', async () => {
    const first = await summary();
    assert.equal(first.network.status, 'live');
    assert.deepEqual(first.network.values, { active: 1, total: 2, alerts: 1 });
    assert.deepEqual(first.assets.values, { total: 3, attention: 0, withoutStatus: 1, statusSheets: 1 });
    assert.ok(first.directory.numbers > 0);
    assert.equal(first.outlets.status, 'offline');
    assert.equal(first.activity.length, 7);
    assert.deepEqual(first.activity[6].counts, {});
    assert.equal(first.attention[0].source, 'Infrastructure');
    assert.equal(first.trends.length, 30);
    monitorHealthy = false;
    const stale = await summary();
    assert.equal(stale.network.status, 'stale');
    assert.equal(stale.network.values.active, 1);
    const issue = first.attention[0];
    const handling = { id: issue.id, picId: 'iwan-surjadi', status: 'In Progress', notes: 'Checking router', version: issue.version };
    assert.equal((await post('/api/attention', { ...handling, status: 'Invalid' })).status, 400);
    assert.equal((await post('/api/attention', { ...handling, picId: 'not-on-the-roster' })).status, 400);
    assert.equal((await post('/api/attention', handling)).status, 200);
    const assigned = (await summary()).attention.find(item => item.id === issue.id);
    assert.equal(assigned.pic, 'Iwan Surjadi');
    assert.equal(assigned.picId, 'iwan-surjadi');
    assert.deepEqual(assigned.picRoles, ['IT Department Head', 'IT Developer Section Head']);
    assert.equal((await post('/api/attention', handling)).status, 409);
    assert.equal((await post('/api/attention', { ...handling, status: 'Done', version: issue.version + 1 })).status, 200);
    const archive = await (await get('/api/attention/history')).json();
    assert.deepEqual(archive.entries.map(({ item }) => [item.id, item.status, item.notes]), [[issue.id, 'Done', handling.notes]]);
    assert.deepEqual(archive.entries[0].item.picRoles, assigned.picRoles);
    assert.equal((await summary()).attention.some(item => item.id === issue.id), false);
  });
  await t.test('IT Organization can add members and edit reporting lines', async () => {
    const before = (await summary()).organization;
    assert.equal(before.members.length, 8);
    const created = await post('/api/organization', { revision: before.revision, name: 'New IT member', roles: ['Tech Support'], manager: 'chaerul-rachman' });
    assert.equal(created.status, 200);
    const { members, revision } = await created.json();
    const member = members.find(person => person.name === 'New IT member');
    const change = { id: member.id, revision, name: member.name, roles: ['Dev Ops', 'Tech Support'], manager: 'iwan-surjadi' };
    assert.equal((await post('/api/organization', { ...change, revision: before.revision })).status, 409);
    assert.equal((await post('/api/organization', { ...change, manager: member.id })).status, 400);
    assert.equal((await post('/api/organization', { ...change, id: 'iwan-surjadi', manager: member.id })).status, 400);
    assert.equal((await post('/api/organization', { ...change, manager: 'no-such-manager' })).status, 400);
    assert.equal((await post('/api/organization', change)).status, 200);
    assert.deepEqual((await summary()).organization.members.find(person => person.id === member.id),
      { id: member.id, name: member.name, roles: change.roles, manager: change.manager });
  });
  await t.test('halaman detail, aset statis, dan proxy sumber', async () => {
    const health = await (await get('/api/health')).json();
    assert.equal((await get('/api/billing-summary?from=2025-12&to=2026-01')).status,200);
    assert.equal((await get('/api/billing-summary?from=2026-01&to=2025-12')).status,400);
    assert.equal((await get('/api/billing-summary?from=2026-01')).status,400);
    assert.match(health.checkout, /^[a-f0-9]{64}$/);
    assert.match(health.boot, /^[a-f0-9-]{36}$/);
    assert.equal(health.managed, false);
    assert.match(await (await get('/')).text(), /Ops\. &amp; Maintenance/);
    assert.deepEqual(modules.map(module=>module.name), [
      'Asset Inventory','Asset Labels','Billing Generator','Infrastructure','Number Requests','Outlets','Shift Generator',
    ]);
    assert.deepEqual(Object.keys(moduleFiles).sort(),modules.map(module=>module.id).sort());
    assert.doesNotThrow(()=>assertModuleFiles(resolve(import.meta.dirname,'..')));
    assert.throws(()=>assertModuleFiles(import.meta.dirname),/Generator_Jadwal_Support\.html/);
    for (const module of modules) {
      const response = await get('/modul/' + module.id + '/');
      assert.equal(response.status, 200, module.id);
      const page = await response.text();
      assert.match(page, /\/bridge\.js/);
      assert.match(page, /href="\/material-controls\.css"/);
      if (module.id !== 'infrastruktur') assert.match(page, /src="\/material-controls\.js"/);
      if (module.id === 'aset') {
        assert.match(page, /const API_URL='\/api\/assets'/);
        assert.match(page, /const TOKEN=''/);
      }
      if (module.id === 'shift') {
        assert.match(page, /lang="id" data-module="shift"/);
        assert.match(page, /.holiday-badge\.collective\{[^}]*border-style:dashed/);
      }
    }
    for (const name of ['app.js', 'favicon.png', 'logo.png', 'manifest.json', 'motion.js', 'overview.css', 'overview.js', 'style.css', 'topology.css', 'topology.js']) {
      assert.equal((await get(`/static/${name}`)).status, 200, name);
    }
    const topology = await (await get('/static/topology.js')).text();
    assert.doesNotMatch(topology, /\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    assert.equal((await get('/brand.png')).headers.get('content-type'), 'image/png');
    const favicon = await get('/favicon.ico');
    assert.equal(favicon.headers.get('content-type'), 'image/x-icon');
    const icon = Buffer.from(await favicon.arrayBuffer());
    assert.equal(icon.readUInt16LE(2), 1);
    assert.equal(icon.readUInt32LE(14), icon.length - 22);
    assert.match(await (await get('/modul/outlet/')).text(), /href="\/static\/favicon\.png\?v=2"/);

    // The portal is also served over HTTP on private LAN addresses.
    const window = { addEventListener() {}, dispatchEvent() {} } as { opsEvent?: (kind: string) => Promise<void> };
    let tracked = '';
    runInNewContext(await (await get('/bridge.js')).text(), {
      window, document: { documentElement:{dataset:{}}, addEventListener() {} },
      crypto: { getRandomValues: (bytes: Uint8Array) => crypto.getRandomValues(bytes) },
      fetch: async (_url: string, request: RequestInit) => { tracked = JSON.parse(String(request.body)).id; return { ok: true }; },
    });
    await window.opsEvent!('label_print');
    assert.match(tracked, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.match(await (await get('/ui/xlsx.js')).text(), /xlsx\.js/);
    for (const asset of ['material-controls.css', 'material-controls.js']) {
      const response = await fetch(base + '/' + asset);
      assert.equal(response.status, 200, asset);
      assert.match(await response.text(), /data-m3-drop/);
    }
    assert.equal((await get('/modul/outlet/assets/logo.png')).status, 200);
    assert.equal((await get('/.env')).status, 404);
    assert.equal((await get('/Outlet/Phone_Numbers.csv')).status, 404);
    const update = await post('/api/assets', { action: 'update', token: 'discard' }, 'text/plain');
    assert.equal(update.status, 200);
    assert.equal(assetWrite, true);
  });
  await t.test('validasi dan deduplikasi aktivitas serta agregat outlet', async () => {
    const id = crypto.randomUUID();
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await post('/api/activity', { id, kind: 'form_pdf' })).status, 200);
    }
    assert.equal((await post('/api/activity', { id, kind: 'unknown' })).status, 400);
    assert.equal((await post('/api/outlets', { total: 3, active: 1, upcoming: 0, inactive: 1 })).status, 400);
    assert.equal((await post('/api/outlets', { total: 3, active: 1, upcoming: 1, inactive: 1 })).status, 200);
    const result = await summary();
    assert.equal(result.activity[6].counts.form_pdf, 1);
    assert.equal(result.outlets.values.active, 1);
    assert.equal(result.outlets.status, 'live');
  });
  await t.test('Outlet dapat disinkronkan langsung dari CSV sumber', async () => {
    outletHealthy = true;
    const result = await summary();
    assert.equal(result.outlets.status, 'live');
    assert.deepEqual(result.outlets.values, { total: 3, active: 1, upcoming: 1, inactive: 1 });
  });
});

test('Needs Attention links, ownership, history and outlet inventory use measured data', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const records = new Records(db, ':memory:');
    records.import([{ gid: 'a', name: 'Router', headers: ['Name', 'Outlet', 'Status'], calc: [false, false, false], readonly: false,
      rows: [{ row: 2, v: ['Router fixture', 'MPO-001 Test', 'In Repair'] }, { row: 3, v: ['Unlinked', 'Office', 'Active'] },
        { row: 4, v: ['Missing device', 'Office', 'Lost'] }, { row: 5, v: ['Damaged device', 'Office', 'Broken'] }] }],
    { info: [['Outlet', 'Alamat', 'Status', 'Opening Date'], ['MPO-001 Test', 'Test Street', 'Upcoming', '20 December 2026']],
      jam: [['MPO-001 Test', '09:00', '21:00', '09:00', '21:00']], spv: [['1', '', '', 'MPO-001 Test', 'Area lead']], phone: [], pos: [] });
    const ops = new Operations(db, records);
    const start = new Date('2026-12-18T09:00:00+07:00');
    ops.inventory(start);
    ops.openings(start);
    const asset = ops.attention().find(item => item.id === 'asset:a:2');
    assert.equal(asset?.route, '#/aset?gid=a&v=att&row=2');
    assert.deepEqual(ops.attention().filter(item => item.source === 'Asset Inventory').map(item => item.id), ['asset:a:2']);
    assert.equal(asset?.status, 'Open');
    assert.equal(ops.outletAssets('001')[0].name,'Router fixture');
    assert.equal(ops.updateAttention('asset:a:2', 'IT Support', 'In Progress', 'Awaiting spare parts', asset?.version), 'saved');
    assert.equal(ops.updateAttention('asset:a:2', 'Other PIC', 'Done', '', asset?.version), 'conflict');
    const active = ops.attention().find(item => item.id === 'asset:a:2')!;
    assert.equal(active.notes, 'Awaiting spare parts');
    assert.equal(active.status, 'In Progress');
    assert.equal(ops.updateAttention(active.id, active.pic, 'Done', undefined, active.version), 'saved');
    ops.inventory(start);
    assert.equal(ops.attention().some(item => item.id === active.id), false);
    const archived = ops.history().entries[0];
    assert.equal(archived.item.pic, 'IT Support');
    assert.equal(archived.item.notes, 'Awaiting spare parts');
    assert.equal(archived.item.status, 'Done');
    assert.equal(archived.automatic, false);
    assert.equal(ops.updateAttention('invalid', 'IT Support'), 'missing');
    assert.deepEqual(ops.relatedAssets('001'), [{ gid: 'a', name: 'Router', count: 1 }]);
    assert.equal(ops.attention().find(item => item.id === 'outlet:opening:001')?.pic, 'Area lead');
    assert.equal(ops.updateAttention('outlet:opening:001', '', undefined, undefined, undefined, ''), 'saved');
    ops.openings(start);
    assert.equal(ops.attention().find(item => item.id === 'outlet:opening:001')?.pic, '');
    assert.equal(records.outletMaster(new Date('2026-12-19T16:59:59Z'))[0].status, 'Upcoming');
    assert.equal(records.outletMaster(new Date('2026-12-19T17:00:00Z'))[0].status, 'Aktif');
    assert.equal(ops.trends(start).at(-1)?.ready, 1);
    assert.equal(ops.trends(start)[0].assetsPending, null);
    const seconds = start.getTime() / 1000;
    ops.network({ ts: seconds, isp: { hypernet: { state: 'aktif' } } }, start);
    const failover = { from: 'hypernet', to: 'indibiz', status: 'ok', vlans: ['Office'] };
    for (const offset of [30, 60]) {
      ops.network({ ts: seconds + offset, isp: { hypernet: { state: 'failover' } }, failover }, new Date(start.getTime() + offset * 1000));
    }
    assert.equal(ops.attention().find(item => item.id === 'network:link:hypernet')?.impact, 'Rerouted VLANs: Office');
    assert.equal(ops.trends(start).at(-1)?.disruptionMinutes, .5);
    assert.equal(ops.trends(start).at(-1)?.failovers, 1);
    ops.network(null, start);
    assert.equal(ops.attention().find(item => item.id === 'network:link:hypernet')?.stale, true);
    assert.ok(ops.attention().some(item => item.id === 'collector:offline'));
    const update = { action: 'update', gid: 'a', row: 2, orig: ['Router fixture', 'MPO-001 Test', 'In Repair'], data: ['Router fixture', 'MPO-001 Test', 'In Stock'] };
    assert.equal(records.assetWrite(update).ok, true);
    ops.assetWrite(update, start);
    ops.inventory(start);
    assert.equal(ops.trends(start).at(-1)?.assetsRepaired, 1);
    assert.equal(ops.trends(start).at(-1)?.assetsPending, 0);
    assert.equal(ops.attention().some(item => item.id === 'asset:a:2'), false);
    assert.equal(records.assetWrite({ ...update, orig: update.data, data: update.orig }).ok, true);
    const later = new Date(start.getTime() + 180_000);
    ops.inventory(later);
    const reopened = ops.attention().find(item => item.id === active.id);
    assert.equal(reopened?.status, 'Open');
    assert.equal(reopened?.firstSeen, later.toISOString());
    assert.equal(reopened?.notes, '');
    const team = ops.organization.read();
    const person = team.members.find(member => member.id === 'agung-permana')!;
    assert.equal(ops.updateAttention(active.id, '', 'In Progress', '', reopened?.version, person.id), 'saved');
    assert.equal(ops.organization.save({ ...person, revision: team.revision, roles: ['IT Support Lead'] }).status, 200);
    assert.deepEqual(ops.attention().find(item => item.id === active.id)?.picRoles, ['IT Support Lead']);
    assert.equal(records.assetWrite(update).ok, true);
    ops.inventory(new Date(later.getTime() + 60_000));
    assert.equal(ops.history().entries[0].automatic, true);
  } finally { db.close(); }
});

test('Outlet master connects inventory by code and refreshes company and name', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const records = new Records(db, ':memory:');
    records.import([{ gid: 'a', name: 'Inventory', headers: ['Outlet', 'Nama CV', 'Status'], calc: [false, false, false], readonly: false,
      rows: [{ row: 2, v: ['MPO-001 Old name', 'Old copy', 'Active'] }, { row: 3, v: ['Main Office', 'Legacy CV', 'Active'] }] }],
    { info: [['Outlet', 'Alamat', 'Status', 'Nama CV'], ['MPO-001 Original', 'Street', 'Aktif', 'Original CV']],
      jam: [], spv: [], phone: [], pos: [] });
    const before = records.assetList('a');
    assert.deepEqual(before.rows[0].v, ['MPO-001 Original', 'Original CV', 'Active']);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Original', fields: { name: 'MPO-001 Revised', cv: 'Revised CV' } }).ok, true);
    assert.deepEqual(records.outletMaster()[0], { code: '001', name: 'MPO-001 Revised', company: 'Revised CV', status: 'Aktif' });
    const after = records.assetList('a');
    assert.notEqual(before.rev, after.rev);
    assert.deepEqual(after.rows[0].v, ['MPO-001 Revised', 'Revised CV', 'Active']);
    assert.equal(records.assetWrite({ action: 'add', gid: 'a', data: ['Fake', 'Revised CV', 'Active'] }).ok, false);
    assert.equal(records.assetWrite({ action: 'add', gid: 'a', data: ['MPO-001 Revised', '', 'Active'] }).ok, true);
    assert.deepEqual(records.assetList('a').rows.at(-1)?.v, ['MPO-001 Revised', 'Revised CV', 'Active']);
    const legacy = after.rows[1];
    assert.equal(records.assetWrite({ action: 'update', gid: 'a', row: legacy.row, orig: legacy.v, data: ['Main Office', 'Legacy CV', 'Broken'] }).ok, true);
  } finally { db.close(); }
});

test('Impor atomik, SQLite sebagai sumber utama dan perubahan tersimpan', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const records = new Records(db, ':memory:');
    const sheet = { gid: '1', name: 'Inventory', headers: ['Name', 'Password'], calc: [false, false], readonly: false,
      rows: [{ row: 2, v: ['Fixture', 'fixture-secret'] }] };
    const outlet = { info: [['Outlet','Alamat','Status'],['MPO-001 Contoh','Jalan','Aktif']],
      jam: [['Jadwal']], spv: [['Supervisor']], phone: [['Phone']], pos: [['POS']] };
    assert.throws(() => records.import([sheet, { ...sheet, gid: '2', calc: [false, true] }], outlet));
    assert.equal(records.ready(), false);
    assert.deepEqual(records.assetSheets(), []);
    records.import([sheet], outlet);
    assert.equal(records.ready(), true);
    assert.throws(() => records.import([sheet], outlet));
    assert.doesNotMatch(String(db.prepare('SELECT cells FROM ops_asset_row').get()?.cells), /fixture-secret/);
    assert.equal(records.assetWrite({ action: 'update', gid: '1', row: 2, orig: ['wrong'], data: ['New',''] }).error, 'conflict');
    assert.equal(records.assetWrite({ action: 'update', gid: '1', row: 2, orig: sheet.rows[0].v, data: ['New',''] }).ok, true);
    assert.equal(records.assetWrite({ action: 'add', gid: '1', data: ['Added',''] }).row, 3);
    assert.equal(records.assetWrite({ action: 'delete', gid: '1', row: 2, orig: ['New',''] }).ok, true);
    assert.deepEqual(records.assetList('1').rows, [{ row: 3, v: ['Added',''] }]);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Contoh', fields: { status: 'Upcoming' } }).ok, true);
    assert.equal(records.outlets().get('001')?.status, 'Upcoming');
    assert.equal(records.outletWrite({ action: 'delete', outlet:'MPO-001 Stale',kode:'001' }).ok,false);
    assert.equal(records.outlets().size,1);
    assert.equal(records.outletWrite({ outlet:'MPO-001 Contoh', fields:{name:'MPO-001 Baru'} }).ok,true);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: { status: 'Non Aktif' } }).ok, true);
    assert.equal(records.outlets().get('001')?.name, 'MPO-001 Baru');
    assert.equal(records.outlets().get('001')?.status, 'Non Aktif');
    const phone = [['Outlet Code', 'Phone Number', 'Review'], ['001', '8.123456789E10', 'Check'],
      ['MPO-001', '6281234567890', ''], ['999', '08123456789', '']];
    assert.equal(records.refreshOutletSource({ ...outlet, phone }), 1);
    assert.equal(records.outlets().get('001')?.status, 'Non Aktif');
    assert.deepEqual(summarizePhoneDirectory(records.outletData().source.phone, new Set(records.outlets().keys())),
      { numbers: 1, outlets: 1, review: 1 });
    const formatted = formatOutletSource({ ...outlet,
      info: [['Outlet', 'Alamat', 'Status', 'Telepon', 'Kode Pos'], ['MPO-001 Contoh', 'Jalan', 'Aktif', '8.123456789E10', '10330.0']], phone });
    assert.equal(formatted.phone[1][1], '081234567890');
    assert.equal(formatted.phone[2][1], '081234567890');
    assert.equal(formatted.info[1][3], '081234567890');
    assert.equal(formatted.info[1][4], '10330');
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: { pos: '10330.0' } }).ok, false);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: { pos: '[object Object]' } }).ok, false);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: { pos: '01234' } }).ok, true);
    assert.equal(records.outletData().changes.find(row => row.code === '001')?.fields.pos, '01234');
    const contacts = {
      phones: [{ num: '0812-5555-1234', provider: 'XL', type: 'platform', tags: ['GoFood', 'GrabFood'], review: false }],
      logins: [{ user: 'test-cashier', pass: 'test-pos-pass', pin: '0042', emp: 'Cashier', role: 'Operator' }],
    };
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: contacts }).ok, true);
    assert.equal(records.outletData().changes[0].fields.phones?.[0].num, '081255551234');
    assert.equal(records.outletData().changes[0].fields.logins?.[0].pin, '0042');
    assert.doesNotMatch(String(db.prepare('SELECT fields FROM ops_outlet_change').get()?.fields), /test-pos-pass/);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: { logins: [{ user: '' }] } }).ok, false);
    const managedDirectory = () => summarizePhoneDirectory(phone, new Set(records.outlets().keys()), records.outletData().changes);
    assert.deepEqual(managedDirectory(), { numbers: 1, outlets: 1, review: 0 });
    assert.equal(records.outletWrite({ action: 'create', fields: { kode: '002', name: 'MPO-002 Baru', status: 'Aktif',
      phones: [{ ...contacts.phones[0], num: '081255551235', type: 'CCTV', tags: [] }], logins: contacts.logins } }).ok, true);
    assert.equal(managedDirectory()?.numbers, 2);
    assert.equal(records.outletWrite({ outlet: 'MPO-001 Baru', fields: { phones: [], logins: [] } }).ok, true);
    assert.equal(managedDirectory()?.numbers, 1);
    assert.deepEqual(records.outletData().changes.find(row => row.code === '001')?.fields.logins, []);
    const billing=new Billing(db,records);
    const updates=[
      {kode:'001',outlet:'MPO-001 Baru',fields:{telp:'02112345678'}},
      {kode:'002',outlet:'MPO-002 Baru',fields:{name:'MPO-002 Renamed',pos:'invalid'}},
    ];
    assert.equal(records.outletWrite({action:'bulk',updates}).ok,false);
    assert.equal(records.outlets().get('001')?.phone,'');
    updates[1].fields.pos='01234';
    assert.deepEqual(records.outletWrite({action:'bulk',updates}),{ok:true,count:2});
    assert.deepEqual(billing.directorySnapshot().units,[['081255551235','MPO-002 Renamed'],['02112345678','MPO-001 Baru']]);
    assert.equal(records.outletWrite({action:'delete',kode:'002',outlet:'MPO-002 Renamed'}).ok,true);
    assert.equal(records.outlets().has('002'),false);
    assert.deepEqual(billing.directorySnapshot().units,[['02112345678','MPO-001 Baru']]);
    assert.equal(records.outletWrite({action:'create',fields:{kode:'002',name:'MPO-002 Reuse',status:'Aktif'}}).ok,false);
    assert.throws(() => records.refreshOutletSource({ ...outlet, info: [outlet.info[0]] }));
    assert.deepEqual(records.outletData().source.phone, phone);
    const root = resolve(import.meta.dirname, '..');
    const page = await legacyPage(root, 'outlet', true);
    assert.match(page, /const apiUrl=\(\)=>"\/api\/outlet-records"/);
    assert.match(page, /const \{source,changes\}=await response\.json\(\)/);
    assert.doesNotMatch(page, /docs\.google\.com|script\.google\.com/);
    assert.equal(outletOpeningStatus('Upcoming', parseOutletDate('18 Desember 2026'), '2026-12-17'), 'Upcoming');
    assert.equal(outletOpeningStatus('Upcoming', '2026-12-18', '2026-12-18'), 'New Opening');
    assert.equal(outletOpeningStatus('Aktif', '2026-12-18', '2026-12-31'), 'New Opening');
    assert.equal(outletOpeningStatus('Upcoming', '2026-12-18', '2027-01-01'), 'Aktif');
    assert.equal(outletOpeningStatus('Non Aktif', '2026-12-18', '2026-12-19'), 'Non Aktif');
    assert.equal(outletOperatingStatus('Upcoming', '2026-12-18', '2026-12-18'), 'Aktif');
    assert.equal(outletOperatingStatus('Upcoming', '2026-12-18', '2026-12-17'), 'Upcoming');
    assert.equal(outletOperatingStatus('Upcoming', '', '2026-12-18'), 'Upcoming');
    assert.equal(outletOperatingStatus('Non Aktif', '2026-12-18', '2026-12-18'), 'Non Aktif');
  } finally { db.close(); }
});

test('Topology keeps credentials private and refreshes IPs in diagram, inventory and mobile', async () => {
  const { topologyAddresses } = await import('./collector.ts');
  const { readFileSync } = await import('node:fs');
  const topology = topologyAddresses([
    "$env:ROUTER_HOST = '192.0.2.1'", "$env:SWITCH_HOST = '192.0.2.2'",
    "$env:OMADA_URL = 'https://192.0.2.3:8043'", "$env:NAS_HOST = '192.0.2.4'",
    "$env:HPE_HOST = '192.0.2.5'", "$env:ROUTER_PASS = 'private'"
  ].join('\n'), 'ip: "192.0.2.6", port: "ether19"', { hypernet: '192.0.2.8/29', ether23: 'invalid', password: '192.0.2.22' });
  assert.deepEqual(Object.keys(topology).sort(), ['core','ether19','hpe','hypernet','nas','omada','router']);
  const reference=topologyAddresses('',`hypernet: { rows: [["Public IP","192.0.2.1 – 192.0.2.2",1]] }
    ${'row("Hypernet", "ISP 1", "192.0.2.3")'}
    indibiz: { rows: [["Private IP","192.0.2.4",1]] }`,{},false);
  assert.deepEqual(reference,{hypernet:'192.0.2.3',indibiz:'192.0.2.4'});
  const panels: Record<string, string> = {};
  const fields = ['rt-ip','core-ip','dev-7-ip','isp-hypernet-ip'].map(u => ({dataset:{u},textContent:''}));
  const root = {
    classList: {add(){}, remove(){}}, innerHTML: '',
    querySelector: () => ({style:{},addEventListener(){},clientWidth:1200}),
    querySelectorAll: (selector: string) => selector === '[data-u]' ? fields : []
  };
  const context = {
    window:{}, addEventListener(){}, KEYS:['hypernet','indibiz'], nf0:new Intl.NumberFormat(),
    esc: (s: string) => String(s ?? ''), $: (id: string) => id === '#phys' ? root : id,
    setHtml: (id: string, key: string, sig: string, html: string) => { panels[id] = html; }
  };
  const render = runInNewContext(readFileSync(new URL('./infrastructure/topology.js', import.meta.url), 'utf8') + '\nphysPanel', context);
  render({error:'unavailable', topology});
  assert.equal(fields[3].textContent,topology.hypernet+' · Reference');
  for (const value of Object.values(topology)) for (const html of Object.values(panels)) assert.ok(html.includes(value));
  for (const field of fields) assert.ok(root.innerHTML.includes('data-u="' + field.dataset.u + '"'));
  for (const ip of ['192.0.2.10','192.0.2.11']) {
    render({topology,topologyLeaseDiscovery:{state:'connected',matched:1,wan:['hypernet']},data:{system:{cpu:12},infra:[{key:'SERVER',host:'192.0.2.7',status:'up'}]},
      wifi:{enabled:true,data:{aps:[{name:'Office',ip,online:true,clients:1}]}}});
    for (const id of ['#physDoc','#physM']) {
      assert.ok(panels[id].includes(ip));
      assert.ok(panels[id].includes('192.0.2.7'));
    }
    assert.deepEqual(fields.map(f=>f.textContent),[topology.router, topology.core, ip, topology.hypernet]);
  }
  render({error:'unavailable', topology});
  assert.equal(fields[2].textContent,'');
  assert.ok(!panels['#physDoc'].includes('192.0.2.11'));
});

test('Infrastructure skips overlapping polls and recovers after a timeout', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('./infrastructure/app.js', import.meta.url), 'utf8');
  let calls = 0;
  const results: any[] = [];
  const tick = runInNewContext(js.slice(js.indexOf('let polling = false;'), js.lastIndexOf('\ntick();')) + '\ntick', {
    AbortSignal, lastD: null, render: (p: unknown) => results.push(p),
    fetch: async () => {
      if (++calls === 1) throw new Error('timeout');
      return {json: async () => ({data: true})};
    }
  });
  await Promise.all([tick(),tick()]);
  assert.equal(calls, 1);
  assert.match(results[0].error, /could not be reached/);
  await tick();
  assert.equal(results[1].data, true);
});

test('Monthly billing validates the outlet directory, preserves history and deduplicates exports', async () => {
  const {Billing}=await import('./billing.ts');
  const db=new DatabaseSync(':memory:');
  try {
    const records=new Records(db,':memory:');
    records.import([{gid:'a',name:'Router',headers:['Outlet'],calc:[false],readonly:false,rows:[]}],{
      info:[['Outlet','Alamat','Status'],['MPO-001 Test','A','Aktif'],['MPO-002 Test','B','Aktif']],
      jam:[],spv:[],pos:[],phone:[['Outlet Code','Phone Number','Provider','Type'],
        ['001','8.123456789E10','XL','Internet'],['001','085512345678','XL','Internet'],['002','085512345678','XL','Internet']]});
    const billing=new Billing(db,records);
    const row={number:'+62 812-3456-7890',code:'001',amount:100};
    const payload={month:'2026-10',vendor:'xl',rows:[row,{...row,amount:5}]};
    assert.equal(billing.save(payload).saved,1);
    assert.equal(billing.save(payload).saved,1);
    assert.equal(billing.list().length,1);
    assert.equal(billing.list()[0].amount,105);
    assert.equal(billing.save({...payload,month:'2026-13'}).ok,false);
    assert.equal(billing.save({...payload,vendor:'telkomsel'}).saved,0);
    assert.equal(billing.save({...payload,vendor:'isp',rows:[row]}).saved,1);
    assert.equal(billing.save({...payload,rows:[{...row,number:'085512345678'}]}).saved,0);
    assert.equal(billing.save({...payload,rows:[{...row,code:'002'}]}).saved,0);
    assert.equal(billing.save({...payload,month:'2026-11'}).saved,1);
    assert.equal(billing.list('001').length,3);
    assert.ok(records.outletWrite({outlet:'MPO-001 Test',fields:{phones:[]}}).ok);
    assert.ok(records.outletWrite({outlet:'MPO-002 Test',fields:{phones:[{num:'081234567890',type:'internet',provider:'XL',tags:[]}]}}).ok);
    assert.equal(billing.save({...payload,rows:[{...row,code:'002'}]}).saved,0);
    assert.equal(billing.save({...payload,month:'2026-12',rows:[{...row,code:'002'}]}).saved,1);
    assert.equal(billing.list('002').length,1);
    const october=billing.monthly().find(m=>m.month==='2026-10')!;
    assert.equal(october.unmatched,2);
    assert.equal(october.total,41000);
    assert.equal(october.telecom,31000);
    assert.equal(october.isp,10000);
    assert.equal(billing.detail('2026-10').filter(d=>!d.code).length,2);
    const isp={month:'2027-01',vendor:'isp',reference:'Invoice 1',rows:[{number:'',amount:555}]};
    billing.save(isp);
    billing.save(isp);
    assert.equal(billing.monthly()[0].total,55500);
    assert.equal(billing.monthly()[0].telecom,null);
    assert.equal(billing.save({...isp,rows:[{...row,code:'002'}]}).saved,1);
    billing.save(isp);
    assert.equal(billing.monthly()[0].total,10000);
    assert.equal(billing.monthly()[0].unmatched,0);
    const period=billing.detail('2026-12','2027-01');
    assert.deepEqual(period.map(item=>item.month),['2027-01','2026-12']);
    assert.equal(period.reduce((sum,line)=>sum+Number(line.amount),0),20000);
    assert.deepEqual(billing.detail('2026-12','2026-12'),billing.detail('2026-12'));
    const pending={month:'2027-02',vendor:'xl',rows:[{...row,code:''}]};
    billing.save(pending);
    assert.equal(billing.monthly()[0].unmatched,1);
    billing.save({...pending,rows:[{...row,code:'002'}]});
    assert.equal(billing.monthly()[0].unmatched,0);
    assert.equal(billing.monthly()[0].total,10000);
  } finally {db.close()}
});

test('Batch generation keeps repeated providers separate and pairs only unambiguous documents', async () => {
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('../Generator%20Tagihan.html',import.meta.url),'utf8');
  const code=html.slice(html.indexOf('function getBatch(v)'),html.indexOf('function batchControls('));
  const batches=new Map();
  const {newBill,groupBills,attach}=runInNewContext(code+'\n;({newBill,groupBills,attach})',{
    batches,PPL:[],profile:{},todayISO:()=>'',pemohonOf:()=>({}),autoFill:()=>{}
  });
  const provider={vendor:'xl',name:'XL',key:'xl'};
  const one=newBill(provider),two=newBill(provider),invoice=newBill(provider);
  one.data={end:'2026-11-30'};
  two.data={end:'2026-12-31'};
  invoice.invoice={file:'test.pdf',info:{no:'A',end:'2026-12-31'}};
  const tax=newBill(provider);
  tax.faktur={file:'tax.pdf',info:{ref:'A'}};
  groupBills();
  assert.equal(batches.size,2);
  assert.equal(two.invoice.file,'test.pdf');
  assert.equal(two.faktur.file,'tax.pdf');
  assert.equal(one.invoice,null);
  const other=newBill(provider);
  other.data={end:'2026-11-30'};
  const extra=newBill(provider);
  extra.invoice={file:'ambiguous.pdf',info:{end:'2026-11-30'}};
  groupBills();
  assert.equal(batches.size,4);
  assert.equal(extra.selected,false);
  attach(extra,one,'invoice');
  assert.equal(batches.size,3);
  assert.equal(one.invoice.file,'ambiguous.pdf');
  assert.equal(other.invoice,null);
});

test('Bulk billing skips repeated sheets and invoices, preserving distinct months', async () => {
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('../Generator%20Tagihan.html',import.meta.url),'utf8');
  const code=html.slice(html.indexOf('function getBatch(v)'),html.indexOf('function batchControls('))+
    html.slice(html.indexOf('async function ingestSheet('),html.indexOf('async function ingestPdf('));
  const batches=new Map();
  const {ingestSheet,duplicateDocument,requiresReview}=runInNewContext(code+'\n;({ingestSheet,duplicateDocument,requiresReview})',{
    batches,PPL:[],profile:{},todayISO:()=>'',pemohonOf:()=>({}),resetAuto(){},
    readSheets:(f:{sheets:unknown[]})=>f.sheets,findHeader:()=>0,
    parseXL:(sh:{rows:string[][]})=>({kind:'xl',rows:[{key:'8111111111'}],end:sh.rows[0][0]})
  });
  const sheet={name:'Original',rows:[['2026-01-31']]};
  const f={name:'Bills.xlsx',sheets:[sheet,{...sheet,name:'Copy'},{name:'February',rows:[['2026-02-28']]}]};
  await ingestSheet(f,[]);
  await ingestSheet(f,[]);
  assert.equal(batches.size,2);
  assert.equal([...batches.values()].filter(b=>b.selected).length,2);
  const first=[...batches.values()][0];
  first.invoice={info:{no:'inv-1'},bytes:new Uint8Array([10,20])};
  assert.equal(duplicateDocument(new Uint8Array([10,20]),'invoice',{},'xl'),first);
  assert.equal(duplicateDocument(new Uint8Array([11,22]),'invoice',{no:'inv-1'},'xl'),first);
  assert.equal(duplicateDocument(new Uint8Array([11,22]),'invoice',{no:'inv-2'},'xl'),undefined);
  assert.equal(requiresReview({faktur:{}}),true);
});

test('Outlet exports total each number and outlet once for the inclusive period', async () => {
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('../Outlet/Outlet.html',import.meta.url),'utf8');
  const part=(a:string,b:string)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
  const build=runInNewContext(part('const vendorName=', 'const billRange=')+part('function inPeriod(', 'function render360(')+
    part('function billingExport(', 'async function exportOutlets(')+'\nbillingExport');
  const rows=[['Code','Outlet'],['MPO-001','Test'],['MPO-002','Other']];
  const entry={code:'001',vendor:'xl',number:'0811111111',amount:50000};
  const bills=[{...entry,month:'2025-11'},{...entry,month:'2025-12'},{...entry,month:'2026-01'},
    {...entry,month:'2026-01',number:'0822222222',amount:60000},{...entry,month:'2026-02'}];
  const {csv,summary,numbers,lines}=build(rows,bills,{from:'2025-12',to:'2026-01'});
  assert.equal(summary[1].at(-2),160000);
  assert.equal(summary[2].at(-2),'');
  assert.equal(numbers[1].at(-1),100000);
  assert.equal(numbers[2].at(-1),60000);
  assert.equal(csv[1].at(-1),160000);
  assert.equal(csv[2].at(-1),'');
  assert.equal(lines.length,4);
  assert.equal(build(rows,bills,{from:'2026-01',to:'2026-01'}).summary[1].at(-2),110000);
});

test('Billing sync moves contacts atomically, keeps raw bills and limits removals to reviewed provider',async()=>{
  const {Billing}=await import('./billing.ts');
  const db=new DatabaseSync(':memory:');
  try{
    const records=new Records(db,':memory:');
    records.import([{gid:'a',name:'Router',headers:['Outlet'],calc:[false],readonly:false,rows:[]}],{
      info:[['Outlet','Alamat','Status'],['MPO-001 Test','A','Aktif'],['MPO-002 Other','B','Aktif']],
      jam:[],spv:[],pos:[],phone:[['Outlet Code','Phone Number','Provider','Type','Platforms'],
        ['001','081234567890','XL','Internet','GrabFood'],['001','081234567890','XL','Platform','GoFood'],
        ['001','081234567891','XL','Internet',''],['001','081234567892','Telkomsel','Internet','']]});
    const billing=new Billing(db,records);
    const month='2026-01',vendor='xl';
    billing.save({month,vendor,rows:[{number:'081234567890',code:'001',amount:50000,unit:'MPO-002 Other'},
      {number:'081234567893',code:'',amount:30000,unit:'MPO Other'}]});
    const raw=()=>db.prepare('SELECT * FROM outlet_bill ORDER BY number').all();
    const lookupOnly='081234567894',unmatched='081234567895';
    billing.save({month:'2026-02',vendor:'telkomsel',rows:[{number:lookupOnly,amount:100},{number:unmatched,amount:20}]});
    assert.equal(billing.publishLookup([[lookupOnly,'IT Office']]).ok,true);
    const monthSummary=billing.monthly().find(row=>row.month==='2026-02')!;
    assert.equal(monthSummary.unmatched,1);
    assert.equal(monthSummary.lookupOnly,1);
    assert.equal(monthSummary.telkomsel,12000);
    assert.equal(monthSummary.xl,null);
    assert.equal(billing.detail('2026-02').find(row=>row.number===lookupOnly)?.unit,'IT Office');
    const before=raw();
    const preview=billing.syncPreview(month,vendor)!;
    assert.equal(preview.entries[0].unit,'MPO-002 Other');
    assert.deepEqual(preview.removals.map(p=>p.number),['081234567891']);
    assert.deepEqual(billing.syncPreview(month,'telkomsel')!.removals,[]);
    const payload={month,vendor,revision:preview.revision,assign:preview.entries.map(p=>({number:p.number,code:'002'})),remove:preview.removals};
    assert.equal(billing.syncPhones({...payload,remove:[{number:'081234567892',code:'001'}]}).ok,false);
    assert.equal(billing.list('002').length,2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM billing_assignment').get()?.n,0);
    assert.deepEqual(billing.syncPhones(payload),{ok:true,changed:2,assigned:2,removed:1});
    assert.equal(billing.syncPhones(payload).ok,false);
    assert.deepEqual(raw(),before);
    assert.equal(billing.monthly().find(row=>row.month===month)!.unmatched,0);
    assert.equal(billing.monthly().find(row=>row.month===month)!.total,8000000);
    assert.equal(billing.list('002').length,2);
    assert.deepEqual(records.outletPhones().get('001')!.map(p=>p.num),['081234567892']);
    assert.deepEqual(records.outletPhones().get('002')!.flatMap(p=>p.tags),['GrabFood','GoFood']);
    const backups=db.prepare('SELECT phones FROM outlet_phone_backup').all();
    assert.equal(backups.length,2);
    assert.ok(!JSON.stringify(backups).includes('081234567890'));
    billing.save({month,vendor:'telkomsel',rows:[{number:'081234567890',amount:1}]});
    const conflict=billing.syncPreview(month,vendor)!;
    assert.ok(conflict.entries[0].conflict);
    assert.equal(billing.syncPhones({...payload,remove:[],revision:conflict.revision}).ok,false);
  }finally{db.close()}
});

test('XL attachment reads separate currency cells, multiline headers and explicit zero totals',async()=>{
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('../Generator Tagihan.html',import.meta.url),'utf8');
  const parse=runInNewContext(html.slice(html.indexOf('const cellStr ='),html.indexOf('function parseTsel('))+'\nparseXL',{
    normKey:(v:string)=>v,allDates:()=>[],parseDateText:()=>null
  });
  const bill=parse({rows:[
    ['Jumlah Tagihan Bulan Ini :',':','Rp.',null,'125.000,50'],
    ['Pembayaran diterima','Rp',0],
    ['MSISDN','Sisa Tagihan Lalu','Tagihan\nBulan Ini','Jumlah Tagihan (Rp)'],
    ['081234567890','(1.200,00)',125000.5,0]
  ]},2);
  assert.equal(bill.meta.cur,125000.5);
  assert.equal(bill.meta.paid,0);
  assert.equal(bill.meta.prev,-1200);
  assert.equal(bill.rows[0].all,0);
  assert.equal(bill.meta.tot,0);
});

test('XL PDF totals appear once below the final row across pages', async()=>{
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('../Generator Tagihan.html',import.meta.url),'utf8');
  const draw=runInNewContext(html.slice(html.indexOf('async function drawLampiranXL('),html.indexOf('async function drawShot('))+'\ndrawLampiranXL',{
    PDFLib:{rgb:()=>null},winAnsi:String,embedImg:async()=>null,LOGO_XL:null,
    pageKit:()=>({T:(y:number)=>792-y}),toNum:Number
  });
  const pages:string[][]=[];
  const doc={addPage(){
    const texts:string[]=[];
    pages.push(texts);
    return {drawLine(){},drawRectangle(){},drawText(value:string){texts.push(value)}};
  }};
  const font={widthOfTextAtSize:(v:string,size:number)=>v.length*size/2};
  const rows=Array.from({length:210},()=>({paid:1,prev:2,total:125000,all:0}));
  await draw(doc,font,font,{data:{meta:{},rows}});
  assert.equal(pages.length,3);
  assert.equal(pages.flat().filter(t=>t==='TOTAL').length,1);
  assert.deepEqual(pages.at(-1)?.slice(-5),['TOTAL','Rp 210.00','Rp 420.00','Rp 26,250,000.00','Rp 0.00']);
});
