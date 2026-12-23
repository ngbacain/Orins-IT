import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { assetIdentity, assetUserField, type AssetUser } from './asset-network.ts';
import { modules } from './model.ts';

type Level='view'|'edit';
type Permissions=Record<string,Level>;
export type Actor={id:number;username:string;name:string;role:string;admin:boolean;canViewBoard:boolean;permissions:Permissions};
const actorContext=new AsyncLocalStorage<Pick<Actor,'username'|'id'>>();
export const asActor=<T>(actor:Pick<Actor,'username'|'id'>,run:()=>T)=>actorContext.run(actor,run);
const moduleIds=new Set<string>(modules.map(m=>m.id));
const boardPermission={id:'summary_board',name:'Summary Board',viewOnly:true};
const usernameOf=(value:unknown)=>typeof value==='string'?value.trim().toLowerCase():'';
const validUsername=(value:string)=>/^[a-z0-9][a-z0-9._-]{2,49}$/.test(value);
const validPassword=(value:unknown):value is string=>typeof value==='string'&&[...value].length>=8&&Buffer.byteLength(value)<=256;
const ttl=8*60*60*1000;
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
const key=(password:string,salt:string)=>new Promise<Buffer>((resolve,reject)=>{
  scrypt(password,salt,64,{N:2**17,r:8,p:1,maxmem:192*1024*1024},(error,value)=>error?reject(error):resolve(value));
});
async function passwordHash(password:string){
  const salt=randomBytes(16).toString('hex');
  return salt+':'+(await key(password,salt)).toString('hex');
}
export const allowed=(actor:Actor,module:string,level:Level='view')=>actor.admin||actor.permissions[module]==='edit'||
  (level==='view'&&actor.permissions[module]==='view');
export const activityModule:Record<string,string>={form_pdf:'telekomunikasi',billing_pdf:'tagihan',billing_xlsx:'tagihan',label_print:'label'};
export const attentionModule:Record<string,string>={Infrastructure:'infrastruktur','Asset Inventory':'aset',Outlets:'outlet'};

function assetDepartmentNames(users: ReadonlyMap<string,AssetUser>) {
  const names = new Map<string,string>();
  for (const user of users.values()) {
    for (const [id,name] of user.departments) if (!names.has(id)) names.set(id,name);
  }
  return names;
}

export class Access {
  private attempts=new Map<string,{count:number;until:number}>();
  private verifying=0;
  readonly db:DatabaseSync;
  constructor(db:DatabaseSync){
    this.db=db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS portal_instance(singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS portal_migration(id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS portal_role(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,permissions TEXT NOT NULL) STRICT;
      INSERT OR IGNORE INTO portal_role VALUES('admin','Administrator','{}');
      CREATE TABLE IF NOT EXISTS portal_user(
        id INTEGER PRIMARY KEY,username TEXT NOT NULL UNIQUE,name TEXT NOT NULL,role TEXT NOT NULL REFERENCES portal_role(id),
        password TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1
      ) STRICT;
      CREATE TABLE IF NOT EXISTS portal_session(
        token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES portal_user(id),expires INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS portal_department(
        id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS portal_user_department(
        user_id INTEGER PRIMARY KEY REFERENCES portal_user(id) ON DELETE CASCADE,
        department_id INTEGER NOT NULL REFERENCES portal_department(id) ON DELETE RESTRICT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS portal_asset_user_department(
        user_key TEXT PRIMARY KEY, user_name TEXT NOT NULL,
        department_id INTEGER NOT NULL REFERENCES portal_department(id) ON DELETE RESTRICT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS portal_session_user ON portal_session(user_id);
      CREATE TABLE IF NOT EXISTS portal_audit(
        id INTEGER PRIMARY KEY,at TEXT NOT NULL,actor_id INTEGER NOT NULL,actor TEXT NOT NULL,module TEXT NOT NULL,
        action TEXT NOT NULL,record TEXT NOT NULL,changes TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS portal_audit_record ON portal_audit(module, record, id);
    `);
    db.prepare('INSERT OR IGNORE INTO portal_instance VALUES(1,?)').run(randomBytes(16).toString('hex'));
    db.exec(`
      BEGIN IMMEDIATE;
      UPDATE portal_role SET permissions=json_set(permissions,'$.summary_board','view')
      WHERE lower(trim(name)) IN ('it','tech support')
        AND json_type(permissions,'$.summary_board') IS NULL
        AND NOT EXISTS (SELECT 1 FROM portal_migration WHERE id='summary_board_permission');
      INSERT OR IGNORE INTO portal_migration VALUES('summary_board_permission');
      COMMIT;
    `);
  }
  instance(){return String(this.db.prepare('SELECT id FROM portal_instance WHERE singleton=1').get()!.id);}

  private decode(row:Record<string,unknown>):Actor {
    const admin=row.role==='admin';
    const permissions:Permissions=JSON.parse(String(row.permissions));
    return {id:Number(row.id),username:String(row.username),name:String(row.name),role:String(row.role),
      admin,canViewBoard:admin||permissions[boardPermission.id]==='view',permissions};
  }
  private record(module:string,action:string,record:string,changes:unknown){
    const actor=actorContext.getStore();
    if(!actor)return;
    this.db.prepare('INSERT INTO portal_audit(at,actor_id,actor,module,action,record,changes) VALUES(?,?,?,?,?,?,?)')
      .run(new Date().toISOString(),actor.id,actor.username,module,action,record,JSON.stringify(changes));
  }
  audit(module:string,action:string,record:string,changes:unknown){this.record(module,action,record,changes);}
  ready(){return Boolean(this.db.prepare("SELECT 1 FROM portal_user WHERE role='admin' AND active=1").get());}
  async bootstrap(username:unknown,password:unknown,operator='system:setup'){
    const account=usernameOf(username);
    if(!validUsername(account)||!validPassword(password))throw Error('Username 3–50 karakter dan password minimal 8 karakter diperlukan.');
    if(this.ready())throw Error('Admin aktif sudah tersedia. Kelola akun dari Dashboard Administrator.');
    if(this.db.prepare('SELECT 1 FROM portal_user WHERE username=?').get(account))throw Error('Username sudah ada. Pilih username admin baru.');
    const hash=await passwordHash(password);
    return asActor({id:0,username:operator},()=>{
      this.db.exec('BEGIN IMMEDIATE');
      try{
        const created=this.db.prepare(`INSERT INTO portal_user(username,name,role,password)
          SELECT ?,?,'admin',? WHERE NOT EXISTS(SELECT 1 FROM portal_user WHERE role='admin' AND active=1)
          AND NOT EXISTS(SELECT 1 FROM portal_user WHERE username=?)`).run(account,account,hash,account);
        if(!created.changes)throw Error('Admin aktif atau username tersebut sudah tersedia.');
        this.record('access','create',account,{role:'admin'});
        this.db.exec('COMMIT');
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    });
  }

  async login(username:unknown,password:unknown,ip:string){
    const account=usernameOf(username);
    if(!validUsername(account)||typeof password!=='string'||Buffer.byteLength(password)>256)return {status:401 as const};
    const now=Date.now();
    for(const [k,v] of this.attempts)if(v.until<=now)this.attempts.delete(k);
    const keys=['ip:'+ip,'pair:'+ip+':'+account];
    if(this.verifying>=2||this.attempts.size>4096||keys.some((k,i)=>(this.attempts.get(k)?.count||0)>=(i===0?30:6)))return {status:429 as const};
    keys.forEach(k=>{const hit=this.attempts.get(k);this.attempts.set(k,{count:(hit?.count||0)+1,until:hit?.until||now+15*60*1000});});
    const row=this.db.prepare('SELECT id,active,password FROM portal_user WHERE username=?').get(account);
    const [salt,stored]=String(row?.password||'0'.repeat(32)+':'+ '0'.repeat(128)).split(':');
    this.verifying++;
    let actual:Buffer;
    try{actual=await key(password,salt);}finally{this.verifying--;}
    if(!row?.active||!timingSafeEqual(actual,Buffer.from(stored,'hex')))return {status:401 as const};
    const token=randomBytes(32).toString('hex'),expires=Date.now()+ttl;
    this.db.prepare('DELETE FROM portal_session WHERE expires<=?').run(now);
    const created=this.db.prepare(`INSERT INTO portal_session SELECT ?,id,? FROM portal_user
      WHERE id=? AND active=1 AND password=?`).run(digest(token),expires,row.id,row.password);
    if(!created.changes)return {status:401 as const};
    this.attempts.delete(keys[1]);
    const source=this.attempts.get(keys[0]);if(source)source.count=Math.max(0,source.count-1);
    return {status:200 as const,token,expires};
  }
  token(header:string|undefined,secure=false){
    const pattern=secure?/(?:^|;\s*)__Host-orins_session=([\da-f]{64})(?:;|$)/:/(?:^|;\s*)orins_session=([\da-f]{64})(?:;|$)/;
    return pattern.exec(header||'')?.[1]||'';
  }
  session(token:string):Actor|null{
    if(!token)return null;
    const row=this.db.prepare(`SELECT u.id,u.username,u.name,u.role,r.permissions FROM portal_session s
      JOIN portal_user u ON u.id=s.user_id JOIN portal_role r ON r.id=u.role
      WHERE s.token=? AND s.expires>? AND u.active=1`).get(digest(token),Date.now());
    return row?this.decode(row):null;
  }
  logout(token:string){if(token)this.db.prepare('DELETE FROM portal_session WHERE token=?').run(digest(token));}
  roster(){
    const roles=this.db.prepare('SELECT id,name,permissions FROM portal_role ORDER BY name').all()
      .map(row=>({...row,permissions:JSON.parse(String(row.permissions))}));
    const users=this.db.prepare('SELECT id,username,name,role,active FROM portal_user ORDER BY username').all();
    return {roles,users,modules:[boardPermission,...modules.map(({id,name})=>({id,name}))]};
  }
  departments(assetUsers: ReadonlyMap<string,AssetUser>){
    const assignments = this.db.prepare('SELECT user_key,user_name,department_id FROM portal_asset_user_department').all();
    const users = new Map([...assetUsers].map(([id,user])=>[id,{
      id,name:user.name,departmentId:null as number|null,onAsset:true,assetDepartments:[...user.departments.values()],
    }]));
    for(const row of assignments){
      const id=String(row.user_key);
      const user=users.get(id)??{id,name:String(row.user_name),onAsset:false,assetDepartments:[]};
      users.set(id,{...user,departmentId:Number(row.department_id)});
    }
    const departments=this.db.prepare('SELECT id,name FROM portal_department ORDER BY name').all();
    const registered=new Set(departments.map(item=>assetIdentity(String(item.name))));
    return {
      departments,
      sourceDepartments:[...assetDepartmentNames(assetUsers)].filter(([id])=>!registered.has(id))
        .map(([,name])=>name).sort((a,b)=>a.localeCompare(b,'id')),
      users:[...users.values()].sort((a,b)=>a.name.localeCompare(b.name,'id')),
    };
  }
  saveDepartment({action,id,name,userId,departmentId,sourceDepartment}:Record<string,unknown>, assetUsers?: ReadonlyMap<string,AssetUser>){
    const validId=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
    if(action==='assign'&&typeof userId==='string'&&userId&&(departmentId===null||validId(departmentId))){
      if(departmentId===null&&sourceDepartment===undefined)this.db.prepare('DELETE FROM portal_asset_user_department WHERE user_key=?').run(userId);
      else{
        const userName=assetUsers?.get(userId)?.name;
        if(!userName)return 'User not found in Asset Inventory.';
        const assign=this.db.prepare(`INSERT INTO portal_asset_user_department VALUES(?,?,?) ON CONFLICT(user_key)
          DO UPDATE SET user_name=excluded.user_name,department_id=excluded.department_id`);
        if(departmentId!==null){
          if(!this.db.prepare('SELECT 1 FROM portal_department WHERE id=?').get(departmentId))return 'Department not found.';
          assign.run(userId,userName,departmentId);
          return '';
        }
        const departmentKey=typeof sourceDepartment==='string'?assetIdentity(sourceDepartment):'';
        const observed=assetDepartmentNames(assetUsers!).get(departmentKey);
        if(!observed)return 'Department not found in Asset Inventory.';
        this.db.exec('BEGIN IMMEDIATE');
        try{
          const existing=this.db.prepare('SELECT id,name FROM portal_department').all()
            .find(item=>assetIdentity(String(item.name))===departmentKey);
          const selected=existing?.id??this.db.prepare('INSERT INTO portal_department(name) VALUES(?) RETURNING id').get(observed)!.id;
          assign.run(userId,userName,selected);
          this.db.exec('COMMIT');
        }catch(error){this.db.exec('ROLLBACK');throw error;}
      }
      return '';
    }
    if(action==='delete'&&validId(id)){
      this.db.exec('BEGIN IMMEDIATE');
      try{
        if(this.db.prepare('SELECT 1 FROM portal_asset_user_department WHERE department_id=?').get(id)){
          this.db.exec('ROLLBACK');
          return 'Move or unassign the asset users in this department first.';
        }
        this.db.prepare('DELETE FROM portal_user_department WHERE department_id=?').run(id);
        const deleted=this.db.prepare('DELETE FROM portal_department WHERE id=?').run(id).changes;
        this.db.exec('COMMIT');
        return deleted?'':'Department not found.';
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    }
    if(action==='save'&&(id===null||validId(id))&&typeof name==='string'&&name.trim()&&name.trim().length<=100){
      const label=name.trim();
      if(this.db.prepare('SELECT 1 FROM portal_department WHERE name=? AND id<>?').get(label,id??0)){
        return 'A department with that name already exists.';
      }
      if(id===null)this.db.prepare('INSERT INTO portal_department(name) VALUES(?)').run(label);
      else if(!this.db.prepare('UPDATE portal_department SET name=? WHERE id=?').run(label,id).changes)return 'Department not found.';
      return '';
    }
    return 'Enter valid department details.';
  }
  saveRole(body:Record<string,unknown>){
    const supplied=typeof body.id==='string'&&body.id;
    const id=supplied||randomBytes(10).toString('hex');
    const name=typeof body.name==='string'?body.name.trim():'';
    if(id==='admin'||!name||name.length>80||!body.permissions||typeof body.permissions!=='object'||Array.isArray(body.permissions))return false;
    const permissions=Object.entries(body.permissions);
    if(permissions.some(([module,level])=>module===boardPermission.id
      ? level!=='view'
      : !moduleIds.has(module)||(level!=='view'&&level!=='edit')))return false;
    const encoded=JSON.stringify(Object.fromEntries(permissions.sort(([a],[b])=>a.localeCompare(b))));
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const prior=this.db.prepare('SELECT name,permissions FROM portal_role WHERE id=?').get(id);
      if((supplied&&!prior)||this.db.prepare('SELECT 1 FROM portal_role WHERE name=? AND id<>?').get(name,id)){
        this.db.exec('ROLLBACK');
        return false;
      }
      this.db.prepare(`INSERT INTO portal_role VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,permissions=excluded.permissions`)
        .run(id,name,encoded);
      if(prior&&prior.permissions!==encoded){
        this.db.prepare('DELETE FROM portal_session WHERE user_id IN (SELECT id FROM portal_user WHERE role=?)').run(id);
      }
      this.db.exec('COMMIT');
      return true;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  async saveUser(body:Record<string,unknown>,actor:Actor){
    const username=usernameOf(body.username),name=typeof body.name==='string'?body.name.trim():'';
    const role=typeof body.role==='string'?body.role:'';
    const id=body.id===undefined?null:Number(body.id);
    if(!validUsername(username)||!name||name.length>100||!role||typeof body.active!=='boolean'||
      (id!==null&&(!Number.isSafeInteger(id)||id<1)))return false;
    const changePassword=body.password!==undefined&&body.password!=='';
    if((!id||changePassword)&&!validPassword(body.password))return false;
    const password=changePassword?await passwordHash(body.password as string):null;
    if(!this.sessionActorStillAdmin(actor.id))return false;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const before=id?this.db.prepare('SELECT username,role,active FROM portal_user WHERE id=?').get(id):null;
      if((id&&(!before||before.username!==username))||!this.db.prepare('SELECT 1 FROM portal_role WHERE id=?').get(role)||
        (!id&&this.db.prepare('SELECT 1 FROM portal_user WHERE username=?').get(username))||
        (actor.id===id&&(!body.active||role!=='admin'))||
        (before?.role==='admin'&&before.active&&(!body.active||role!=='admin')&&
          Number(this.db.prepare("SELECT COUNT(*) AS n FROM portal_user WHERE active=1 AND role='admin'").get()?.n)<2)){
        this.db.exec('ROLLBACK');return false;
      }
      if(id){
        this.db.prepare('UPDATE portal_user SET name=?,role=?,active=?,password=COALESCE(?,password) WHERE id=?')
          .run(name,role,Number(body.active),password,id);
        if(password||before?.role!==role||!body.active)this.db.prepare('DELETE FROM portal_session WHERE user_id=?').run(id);
      }else this.db.prepare('INSERT INTO portal_user(username,name,role,active,password) VALUES(?,?,?,?,?)')
        .run(username,name,role,Number(body.active),password!);
      this.db.exec('COMMIT');return true;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  private sessionActorStillAdmin(id:number){return Boolean(this.db.prepare("SELECT 1 FROM portal_user WHERE id=? AND role='admin' AND active=1").get(id));}
  async changePassword(actor:Actor,current:unknown,next:unknown){
    if(typeof current!=='string'||Buffer.byteLength(current)>256||!validPassword(next))return false;
    const row=this.db.prepare('SELECT password FROM portal_user WHERE id=? AND active=1').get(actor.id);
    if(!row)return false;
    const [salt,stored]=String(row.password).split(':');
    if(this.verifying>=2)return false;
    this.verifying++;
    let hash:string;
    try{
      if(!timingSafeEqual(await key(current,salt),Buffer.from(stored,'hex')))return false;
      hash=await passwordHash(next);
    }finally{this.verifying--;}
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const result=this.db.prepare('UPDATE portal_user SET password=? WHERE id=? AND active=1 AND password=?')
        .run(hash,actor.id,row.password);
      if(result.changes)this.db.prepare('DELETE FROM portal_session WHERE user_id=?').run(actor.id);
      this.db.exec('COMMIT');return Boolean(result.changes);
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  auditPage(before:number,module:string){
    const query=`SELECT a.*, CASE WHEN d.restored_at IS NOT NULL THEN 'restored' WHEN d.cells IS NOT NULL THEN 'available' END AS restore
      FROM portal_audit AS a LEFT JOIN ops_asset_deleted AS d ON d.audit_id=a.id
      WHERE a.id<?${module?' AND a.module=?':''} ORDER BY a.id DESC LIMIT 51`;
    const rows=this.db.prepare(query).all(before,...(module?[module]:[]));
    return {entries:rows.slice(0,50).map(row=>({...row,changes:JSON.parse(String(row.changes))})),next:rows.length>50?rows[49].id:null};
  }
  assetUserHistory(gid: string, row: number, before: number) {
    const rows = this.db.prepare(`SELECT id,at,changes FROM portal_audit
      WHERE module='aset' AND record=? AND id<? AND action IN ('insert','update') ORDER BY id DESC`)
      .iterate(`Category ${gid} / row ${row}`, before);
    const entries: { id: number; at: string; before: string | null; after: string | null }[] = [];
    const name = (value: unknown) => typeof value === 'string' ? value.trim() || null : null;
    for (const event of rows) {
      const changes = JSON.parse(String(event.changes)) as Record<string, { before?: unknown; after?: unknown }>;
      const field = Object.keys(changes).find(assetUserField);
      if (!field) continue;
      const previous = name(changes[field].before), next = name(changes[field].after);
      if (previous === next) continue;
      if (entries.length === 30) return { entries, next: entries[29].id };
      entries.push({ id: Number(event.id), at: String(event.at), before: previous, after: next });
    }
    return { entries, next: null };
  }
  installAudit(unpack?:(encoding:string)=>unknown){
    const db=this.db;
    const diff=(entity:string,headers:SQLInputValue,old:SQLInputValue,next:SQLInputValue)=>{
      const parse=(data:SQLInputValue)=>{
        if(data===null)return {};
        const value=['asset row','outlet'].includes(entity)&&unpack?unpack(String(data)):JSON.parse(String(data));
        if(Array.isArray(value)&&headers)return Object.fromEntries((JSON.parse(String(headers)) as string[]).map((name,i)=>[name,value[i]]));
        if(entity==='organization'&&Array.isArray(value?.Members)){
          return Object.fromEntries(value.Members.map((member:{id:string;name:string;manager?:string;roles:string[]})=>
            [member.id,[member.name,member.roles.join(' / '),member.manager||''].filter(Boolean).join(' · ')]));
        }
        return value as Record<string,unknown>;
      };
      const a=parse(old),b=parse(next);
      const changes:Record<string,unknown>=Object.create(null);
      for(const field of new Set([...Object.keys(a),...Object.keys(b)])){
        if(JSON.stringify(a[field])===JSON.stringify(b[field]))continue;
        // Preserve the name of a changed sensitive field without copying its value into audit.
        const secret=/pass|kata sandi|token|secret|credential|\blogin|logins|\bpin\b|community|ssid|admin router|phone|telp|email|\bmac\b|nomor|apikey/i.test(field);
        const display=(value:unknown)=>value===undefined?null:typeof value==='string'?value.slice(0,250):
          typeof value==='object'&&value!==null?JSON.stringify(value).slice(0,450):value;
        changes[field]=secret?{redacted:true}:{before:display(a[field]),after:display(b[field])};
      }
      if(entity==='outlet'&&(old===null||next===null))changes['Outlet record']={before:old===null?null:'Exists',after:next===null?null:'Exists'};
      return Object.keys(changes).length?JSON.stringify(changes):null;
    };
    db.function('portal_actor',()=>actorContext.getStore()?.username||null);
    db.function('portal_actor_id',()=>actorContext.getStore()?.id||0);
    db.function('portal_change_diff',(entity,headers,old,next)=>diff(String(entity),headers,old,next));
    const attach=(table:string,module:string,entity:string,record:(r:string)=>string,value:(r:string)=>string,headers=(r:string)=>'NULL',only?:string[],condition=(_action:string)=>'1')=>{
      for(const action of only||['INSERT','UPDATE','DELETE']){
        const r=action==='DELETE'?'OLD':'NEW';
        db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS audit_${table}_${action} AFTER ${action} ON main.${table}
          WHEN portal_actor() IS NOT NULL AND (${condition(action)}) BEGIN
          INSERT INTO portal_audit(at,actor_id,actor,module,action,record,changes)
          SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now'),portal_actor_id(),portal_actor(),'${module}','${action.toLowerCase()}',${record(r)},details
          FROM (SELECT portal_change_diff('${entity}',${headers(r)},${action==='INSERT'?'NULL':value('OLD')},${action==='DELETE'?'NULL':value('NEW')}) AS details)
          WHERE details IS NOT NULL;
          END;`);
      }
    };
    attach('portal_role','access','role',r=>r+'.id',r=>`json_object('Name',${r}.name,'Permissions',json(${r}.permissions))`);
    attach('portal_user','access','user',r=>r+'.username',r=>`json_object('Name',${r}.name,'Role',${r}.role,'Active',${r}.active,'Password',${r}.password)`);
    attach('ops_asset_row','aset','asset row',r=>`'Category '||${r}.gid||' / row '||${r}.row`,r=>r+'.cells',
      r=>`(SELECT headers FROM ops_asset_sheet WHERE gid=${r}.gid)`,['INSERT','UPDATE'],action=>action==='INSERT'?
        'NOT EXISTS(SELECT 1 FROM ops_asset_deleted WHERE gid=NEW.gid AND row=NEW.row AND cells IS NOT NULL)':'1');
    db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS audit_ops_asset_row_delete AFTER DELETE ON main.ops_asset_row
      WHEN portal_actor() IS NOT NULL BEGIN
      INSERT INTO portal_audit(at,actor_id,actor,module,action,record,changes)
        VALUES(strftime('%Y-%m-%dT%H:%M:%fZ','now'),portal_actor_id(),portal_actor(),'aset','delete',
          'Category '||OLD.gid||' / row '||OLD.row,
          COALESCE(portal_change_diff('asset row',(SELECT headers FROM ops_asset_sheet WHERE gid=OLD.gid),OLD.cells,NULL),'{}'));
      INSERT INTO ops_asset_deleted(audit_id,gid,row,headers,cells)
        VALUES(last_insert_rowid(),OLD.gid,OLD.row,(SELECT headers FROM ops_asset_sheet WHERE gid=OLD.gid),OLD.cells);
      END;`);
    attach('portal_department','departments','department',r=>`'Department #'||${r}.id`,r=>`json_object('Name',${r}.name)`);
    attach('portal_user_department','departments','assignment',r=>`COALESCE((SELECT username FROM portal_user WHERE id=${r}.user_id),'Account #'||${r}.user_id)`,
      r=>`json_object('Department',(SELECT name FROM portal_department WHERE id=${r}.department_id))`);
    attach('portal_asset_user_department','departments','assignment',r=>r+'.user_name',
      r=>`json_object('Department',(SELECT name FROM portal_department WHERE id=${r}.department_id))`);
    attach('ops_outlet_change','outlet','outlet',r=>`'MPO-'||${r}.code`,r=>r+'.fields',
      undefined,['INSERT','UPDATE'],()=> "NEW.action<>'delete'");
    for(const action of ['INSERT','UPDATE'])db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS audit_outlet_removed_${action}
      AFTER ${action} ON main.ops_outlet_change WHEN portal_actor() IS NOT NULL AND NEW.action='delete' BEGIN
      INSERT INTO portal_audit(at,actor_id,actor,module,action,record,changes)
      VALUES(strftime('%Y-%m-%dT%H:%M:%fZ','now'),portal_actor_id(),portal_actor(),'outlet','delete',
        'MPO-'||NEW.code,portal_change_diff('outlet',NULL,NEW.fields,NULL));
      END;`);
    attach('ops_attention','attention','issue',r=>r+'.id',r=>`json_object('PIC',${r}.assigned,'Status',${r}.handling,'Notes',${r}.notes)`,undefined,['UPDATE']);
    attach('ops_it_organization','organization','organization',()=>" 'IT Organization' ",r=>`json_object('Members',json(${r}.members))`);
    attach('outlet_bill','tagihan','bill',r=>`${r}.month||' / '||${r}.vendor||' / …'||substr(${r}.number,-4)`,r=>`json_object('Amount (IDR)',${r}.amount/100.0,'Outlet',${r}.code,'Match status',${r}.reason,'Unit',${r}.unit)`);
    attach('billing_assignment','tagihan','bill link',r=>`${r}.month||' / '||${r}.vendor||' / …'||substr(${r}.number,-4)`,r=>`json_object('Outlet',${r}.target)`);
    attach('billing_lookup','tagihan','lookup',()=>" 'Unit lookup' ",r=>`json_object('Phone unit mappings',${r}.units,'Entries',json_array_length(${r}.units))`);
    attach('activity','activity','document',r=>r+'.id',r=>`json_object('Activity',${r}.kind)`);
    attach('laptop_agent','aset','agent',r=>r+'.hostname',r=>`COALESCE(${r}.cells,'{}')`,()=>"json_array('Hostname','Manufacturer','Model','Serial','OS','Build','Processor','RAM','Storage')",['UPDATE']);
    attach('shift_schedule','shift','schedule',()=>" 'Shift schedule' ",r=>r+'.document');
  }
}
