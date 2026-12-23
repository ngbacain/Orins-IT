import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { outletOperatingStatus, parseOutletDate, type OutletMasterEntry } from './model.ts';
import { assetUserField, collectAssetUsers, computerCategory, computerColumns, hostnameColumn, macColumn, macKey, normalizeHostname, omadaColumns, serialColumn } from './asset-network.ts';

export type AssetSheet = { gid: string; name: string; headers: string[]; calc: boolean[]; readonly: boolean; rows: { row: number; v: string[] }[] };
export type OutletDataset = { info: string[][]; jam: string[][]; spv: string[][]; phone: string[][]; pos: string[][]; posLocked?: boolean };
type Fields = Record<string, unknown>;
export type OutletPhone = { num: string; provider: string; type: string; tags: string[]; review: boolean };
type OutletLogin = { user: string; pass: string; pin: string; emp: string; role: string };
export type OutletChange = { code: string; action: 'create' | 'update' | 'delete'; fields: Fields & { phones?: OutletPhone[]; logins?: OutletLogin[] } };
const statusOf = (value: string) => /up/i.test(value) ? 'Upcoming' : /non/i.test(value) ? 'Non Aktif' : 'Aktif';
const outletDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' });
export function formatOutletPhone(value: string) {
  let phone = value.trim();
  if (/^\d+(?:\.\d+)?e\+?\d+$/i.test(phone)) {
    const number = Number(phone);
    if (!Number.isSafeInteger(number) || number <= 0) return phone;
    phone = String(number);
  }
  if (/^\+?62\d{7,13}$/.test(phone)) return phone.replace(/^\+?62/, '0');
  if (/^8\d{8,12}$/.test(phone)) return '0' + phone;
  return phone;
}

export function formatPostalCode(value: string) {
  return value.trim().replace(/^([0-9]{5})\.0+$/, '$1');
}

export function formatOutletSource(source: OutletDataset): OutletDataset {
  const formatColumn = (rows: string[][], columnName: string, format: (value: string) => string) => {
    const header = rows.findIndex(row => row.includes(columnName));
    if (header < 0) return rows;
    const column = rows[header].indexOf(columnName);
    return rows.map((row, index) => index <= header || !row[column] ? row :
      row.map((value, i) => i === column ? format(value) : value));
  };
  const info = formatColumn(source.info, 'Telepon', formatOutletPhone);
  return { ...source, info: formatColumn(info, 'Kode Pos', formatPostalCode), phone: formatColumn(source.phone, 'Phone Number', formatOutletPhone) };
}

function parseOutletPhones(value: unknown): OutletPhone[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const phones: OutletPhone[] = [];
  for (const item of value) {
    if (!item || typeof item.num !== 'string' || typeof item.provider !== 'string' || typeof item.type !== 'string' ||
        !Array.isArray(item.tags) || item.tags.length > 12 ||
        item.tags.some((tag: unknown) => typeof tag !== 'string' || !tag.trim() || tag.length > 60)) return null;
    const num = formatOutletPhone(formatOutletPhone(item.num).replace(/[\s().-]/g, ''));
    const provider = item.provider.trim();
    const type = item.type.trim();
    if (!/^\+?\d{6,18}$/.test(num) || provider.length > 40 || !type || type.length > 60) return null;
    phones.push({ num, provider, type, tags: [...new Set<string>(item.tags.map((tag: string) => tag.trim()))], review: item.review === true });
  }
  return phones;
}

function parseOutletLogins(value: unknown): OutletLogin[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const logins: OutletLogin[] = [];
  for (const item of value) {
    if (!item || typeof item.user !== 'string' || !item.user.trim() || item.user.length > 160 ||
        ['pass', 'pin', 'emp', 'role'].some(key => typeof item[key] !== 'string' || item[key].length > 240)) return null;
    logins.push({ user: item.user.trim(), pass: item.pass, pin: item.pin.trim(), emp: item.emp.trim(), role: item.role.trim() });
  }
  return logins;
}

export const outletCode = (value: string) => {
  const match = value.match(/MPO-?\s*(\d+)/i) || value.match(/^\s*(\d{1,3})\b/);
  return match ? String(Number(match[1])).padStart(3, '0') : '';
};

const outletField = /^(outlet|nama outlet)$/i;
const companyField = /^(nama cv|cv|company|nama perusahaan|perusahaan)$/i;

function masterColumns(headers: string[]) {
  return {
    outlet: headers.findIndex(name => outletField.test(name.trim())),
    company: headers.findIndex(name => companyField.test(name.trim())),
  };
}

function linkedAsset(cells: string[], columns: ReturnType<typeof masterColumns>, master: Map<string, OutletMasterEntry>) {
  const outlet = master.get(outletCode(cells[columns.outlet] || ''));
  if (!outlet) return cells;
  return cells.map((value, index) => index === columns.outlet ? outlet.name : index === columns.company ? outlet.company : value);
}

export function baseOutlets(data: OutletDataset) {
  const index = data.info.findIndex(row => row.includes('Outlet') && row.includes('Alamat'));
  const heading = data.info[index];
  if (!heading || !heading.includes('Status')) throw new Error('Kolom Outlet, Alamat, dan Status wajib tersedia.');
  const code = heading.indexOf('Outlet');
  const status = heading.indexOf('Status');
  const phone = heading.indexOf('Telepon');
  const opening = heading.findIndex(value => /opening|pembukaan|tgl\.? ?buka/i.test(value));
  const company = heading.findIndex(value => companyField.test(value.trim()));
  const result = new Map<string, { name: string; status: string; open: string; company: string; phone: string }>();
  for (const row of data.info.slice(index + 1)) {
    const name = String(row[code] || '').trim();
    const key = outletCode(name);
    if (key) result.set(key, { name, status: statusOf(String(row[status] || '').trim()),
      open: row[opening] || '', company: (row[company] || '').trim(), phone: (row[phone] || '').trim() });
  }
  return result;
}

export class Records {
  private key?: Buffer;
  private readonly db: DatabaseSync;
  private readonly path: string;
  constructor(db: DatabaseSync, path: string) {
    this.db = db;
    this.path = path;
    db.exec(`
      CREATE TABLE IF NOT EXISTS ops_import (id INTEGER PRIMARY KEY CHECK(id = 1), recorded_at TEXT NOT NULL, outlet_feed TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS ops_asset_sheet (gid TEXT PRIMARY KEY, name TEXT NOT NULL, headers TEXT NOT NULL, calc TEXT NOT NULL, readonly INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 1, next_row INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS ops_asset_row (gid TEXT NOT NULL REFERENCES ops_asset_sheet(gid), row INTEGER NOT NULL, cells TEXT NOT NULL, PRIMARY KEY(gid, row)) STRICT;
      CREATE TABLE IF NOT EXISTS ops_asset_deleted (
        audit_id INTEGER PRIMARY KEY REFERENCES portal_audit(id),
        gid TEXT NOT NULL, row INTEGER NOT NULL, headers TEXT NOT NULL, cells TEXT, restored_at TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS ops_asset_deleted_pending ON ops_asset_deleted(gid, row) WHERE cells IS NOT NULL;
      CREATE TABLE IF NOT EXISTS ops_outlet_change (code TEXT PRIMARY KEY, action TEXT NOT NULL, fields TEXT NOT NULL) STRICT;
    `);
    if (this.ready()) this.transaction(() => this.upgradeComputerAssets());
  }
  ready() { return Boolean(this.db.prepare('SELECT id FROM ops_import WHERE id=1').get()); }
  private encryptionKey() {
    if (this.key) return this.key;
    if (this.path === ':memory:') return this.key = randomBytes(32);
    const file = this.path + '.key';
    try { this.key = readFileSync(file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || this.ready()) throw error;
      try { writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch (writeError) {
        if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') throw writeError;
      }
      this.key = readFileSync(file);
    }
    if (this.key.length !== 32) throw new Error('Kunci database tidak valid.');
    return this.key;
  }
  private seal(data: unknown) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), nonce);
    const bytes = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString('base64');
  }
  private open<T>(data: string) {
    const bytes = Buffer.from(data, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')) as T;
  }
  openAuditValue(data:string) { return this.open<unknown>(data); }
  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private upgradeComputerAssets() {
    const sheets = this.db.prepare('SELECT gid,name,headers,calc FROM ops_asset_sheet').all();
    const rows = this.db.prepare('SELECT row,cells FROM ops_asset_row WHERE gid=?');
    const updateRow = this.db.prepare('UPDATE ops_asset_row SET cells=? WHERE gid=? AND row=?');
    const updateSheet = this.db.prepare('UPDATE ops_asset_sheet SET headers=?,calc=?,rev=rev+1 WHERE gid=?');
    for (const sheet of sheets.filter(sheet => computerCategory(String(sheet.name)))) {
      const headers = JSON.parse(String(sheet.headers)) as string[];
      const calc = JSON.parse(String(sheet.calc)) as boolean[];
      const previousLength = headers.length;
      computerColumns(String(sheet.name), headers, calc);
      if (JSON.stringify(headers) === sheet.headers && JSON.stringify(calc) === sheet.calc) continue;
      if (headers.length !== previousLength) {
        for (const row of rows.all(sheet.gid)) {
          const values = this.open<string[]>(String(row.cells));
          const cells = headers.map((_, index) => values[index] || '');
          updateRow.run(this.seal(cells), sheet.gid, row.row);
        }
      }
      updateSheet.run(JSON.stringify(headers), JSON.stringify(calc), sheet.gid);
    }
  }
  import(sheets: AssetSheet[], outlet: OutletDataset, beforeCommit?:()=>void) {
    if (!sheets.length || !baseOutlets(outlet).size) throw new Error('Impor kosong.');
    return this.transaction(() => {
      if (this.ready()) throw new Error('SQLite sudah menjadi sumber utama.');
      const sheetInsert = this.db.prepare('INSERT INTO ops_asset_sheet (gid,name,headers,calc,readonly,next_row) VALUES (?,?,?,?,?,?)');
      const rowInsert = this.db.prepare('INSERT INTO ops_asset_row VALUES (?,?,?)');
      for (const sheet of sheets) {
        const { gid, name, headers, calc, readonly, rows } = sheet;
        if (!headers.length || headers.length !== calc.length || calc.some(Boolean)) throw new Error('Skema atau rumus aset memerlukan peninjauan.');
        if (rows.some(row => !Number.isSafeInteger(row.row) || row.row < 1 || row.v.length !== headers.length)) throw new Error('Baris aset tidak valid.');
        sheetInsert.run(gid, name, JSON.stringify(headers), JSON.stringify(calc), Number(readonly), Math.max(1, ...rows.map(r => r.row)) + 1);
        for (const row of rows) rowInsert.run(gid, row.row, this.seal(row.v));
        const restored = this.assetList(gid);
        const ordered = [...rows].sort((a, b) => a.row - b.row);
        if (!restored.ok || JSON.stringify(restored.rows) !== JSON.stringify(ordered)) throw new Error('Verifikasi baris aset gagal.');
      }
      const packed = this.seal(outlet);
      if (JSON.stringify(this.open<OutletDataset>(packed)) !== JSON.stringify(outlet)) throw new Error('Verifikasi data Outlet gagal.');
      this.db.prepare('INSERT INTO ops_import VALUES (1,?,?)').run(new Date().toISOString(), packed);
      this.upgradeComputerAssets();
      beforeCommit?.();
    });
  }
  refreshOutletSource(outlet: OutletDataset) {
    return this.transaction(() => {
      const { source } = this.outletData();
      const previous = baseOutlets(source);
      const incoming = baseOutlets(outlet);
      if (!previous.size || [...previous.keys()].some(code => !incoming.has(code))) {
        throw new Error('Impor Outlet dibatalkan karena kode dari sumber sebelumnya hilang.');
      }
      if (!outlet.jam.length || !outlet.spv.length || !outlet.phone.length || !outlet.pos.length) {
        throw new Error('Tab referensi Outlet tidak lengkap.');
      }
      const feed = this.seal(outlet);
      const updated = this.db.prepare('UPDATE ops_import SET outlet_feed = ? WHERE id = 1').run(feed);
      if (updated.changes !== 1 || JSON.stringify(this.outletData().source) !== JSON.stringify(outlet)) {
        throw new Error('Verifikasi pembaruan Outlet gagal.');
      }
      return incoming.size;
    });
  }
  assetSheets() {
    return this.db.prepare(`SELECT s.gid, s.name, COUNT(r.row) AS count FROM ops_asset_sheet s
      LEFT JOIN ops_asset_row r ON r.gid = s.gid GROUP BY s.gid ORDER BY s.rowid`).all();
  }
  assetUsers() {
    const users = new Map<string,string>();
    const rows = this.db.prepare('SELECT cells FROM ops_asset_row WHERE gid=? ORDER BY row');
    for (const sheet of this.db.prepare('SELECT gid,headers FROM ops_asset_sheet ORDER BY rowid').all()) {
      const headers: string[] = JSON.parse(String(sheet.headers));
      const columns = headers.flatMap((name, index) => assetUserField(name) ? [index] : []);
      if (!columns.length) continue;
      for (const row of rows.iterate(sheet.gid)) collectAssetUsers(users, this.open<string[]>(String(row.cells)), columns);
    }
    return users;
  }
  hasComputerAsset(gid: string, row: number) {
    const record = this.db.prepare(`SELECT s.name FROM ops_asset_row AS r
      JOIN ops_asset_sheet AS s ON s.gid=r.gid WHERE r.gid=? AND r.row=?`).get(gid, row);
    return !!record && computerCategory(String(record.name));
  }
  assetList(gid: string, rev?: string) {
    const sheet = this.db.prepare('SELECT * FROM ops_asset_sheet WHERE gid=?').get(gid);
    if (!sheet) return { ok: false as const, error: 'Asset category not found.' };
    const headers = JSON.parse(String(sheet.headers)) as string[];
    const columns = masterColumns(headers);
    const master = columns.outlet >= 0 && this.ready() ? this.outletMaster() : [];
    const byCode = new Map(master.map(outlet => [outlet.code, outlet]));
    const revision = master.length ? String(sheet.rev) + ':' +
      createHash('sha256').update(JSON.stringify(master)).digest('hex') : String(sheet.rev);
    const rows = this.db.prepare('SELECT row,cells FROM ops_asset_row WHERE gid=? ORDER BY row').all(gid);
    return {
      ok: true as const, headers, calc: JSON.parse(String(sheet.calc)) as boolean[],
      readonly: Boolean(sheet.readonly), name: String(sheet.name), rev: revision, unchanged: revision === rev,
      rows: revision === rev ? [] : rows.map(row => ({ row: Number(row.row), v: linkedAsset(this.open<string[]>(String(row.cells)), columns, byCode) })),
    };
  }
  assetWrite(body: Fields) {
    const { action, data, orig } = body;
    const gid = String(body.gid ?? '');
    return this.transaction(() => {
      const sheet = this.db.prepare('SELECT * FROM ops_asset_sheet WHERE gid=?').get(gid);
      if (!sheet || sheet.readonly) return { ok: false, error: 'This asset category cannot be edited.' };
      const headers = JSON.parse(String(sheet.headers)) as string[];
      const calc = JSON.parse(String(sheet.calc)) as boolean[];
      const columns = masterColumns(headers);
      const master = this.ready() && (columns.outlet >= 0 || columns.company >= 0) ? this.outletMaster() : [];
      const byCode = new Map(master.map(outlet => [outlet.code, outlet]));
      const computer = computerCategory(String(sheet.name));
      const serial = computer ? serialColumn(headers) : -1;
      const firstEditable = calc.findIndex((value, index) => !value && index !== serial);
      const mac = computer ? macColumn(headers) : -1;
      const hostname = computer ? hostnameColumn(headers) : -1;
      const withoutLiveAddresses = (value: unknown) => Array.isArray(value) && computer ?
        value.map((cell, index) => omadaColumns.has(headers[index]) ? '' : cell) : value;
      if (action !== 'delete' && (!Array.isArray(data) || data.length !== headers.length ||
          data.some(value => typeof value !== 'string') || (firstEditable >= 0 && !data[firstEditable]?.trim()))) {
        return { ok: false, error: 'Invalid asset details.' };
      }
      const row = action === 'add' ? Number(sheet.next_row) : Number(body.row);
      let before: string[] = [];
      if (action !== 'add') {
        const previous = this.db.prepare('SELECT cells FROM ops_asset_row WHERE gid=? AND row=?').get(gid, row);
        if (!previous) return { ok: false, error: 'conflict' };
        before = this.open<string[]>(String(previous.cells));
        const current = linkedAsset(before, columns, byCode);
        if (JSON.stringify(withoutLiveAddresses(orig)) !== JSON.stringify(current)) return { ok: false, error: 'conflict' };
      }
      if (action === 'delete') this.db.prepare('DELETE FROM ops_asset_row WHERE gid=? AND row=?').run(gid, row);
      else {
        const values = withoutLiveAddresses(data) as string[];
        if (hostname >= 0 && values[hostname] && values[hostname] !== before[hostname] && !normalizeHostname(values[hostname])) {
          return { ok: false, error: 'Enter the computer hostname as it appears in Omada Clients.' };
        }
        if (mac >= 0 && values[mac] && values[mac] !== before[mac] && !macKey(values[mac])) {
          return { ok: false, error: 'Enter a valid MAC address, for example 02:00:00:00:00:01.' };
        }
        const selected = byCode.get(outletCode(values[columns.outlet] || ''));
        if (master.length && columns.outlet >= 0 && values[columns.outlet] && !selected && values[columns.outlet] !== before[columns.outlet]) {
          return { ok: false, error: 'Select an outlet from the outlet master.' };
        }
        if (master.length && columns.company >= 0 && !selected && values[columns.company] &&
            values[columns.company] !== before[columns.company] && !master.some(outlet => outlet.company === values[columns.company])) {
          return { ok: false, error: 'Select a company from the outlet master.' };
        }
        this.db.prepare('INSERT INTO ops_asset_row VALUES (?,?,?) ON CONFLICT(gid,row) DO UPDATE SET cells=excluded.cells')
          .run(gid, row, this.seal(linkedAsset(values, columns, byCode)));
      }
      this.db.prepare('UPDATE ops_asset_sheet SET rev=rev+1, next_row=MAX(next_row,?) WHERE gid=?').run(row + 1, gid);
      return { ok: true, row };
    });
  }
  restoreAsset(auditId: number, onRestore: (gid: string, row: number) => void) {
    return this.transaction(() => {
      const deleted = this.db.prepare('SELECT * FROM ops_asset_deleted WHERE audit_id=?').get(auditId);
      if (!deleted) return { ok: false as const, status:404, message:'No saved copy is available for this deletion.' };
      if (deleted.restored_at) return { ok: false as const, status:409, message:'This deletion has already been restored.' };
      const gid = String(deleted.gid), row = Number(deleted.row);
      const sheet = this.db.prepare('SELECT headers,readonly FROM ops_asset_sheet WHERE gid=?').get(gid);
      if (!sheet || sheet.readonly) return { ok: false as const, status:409, message:'The original asset category is unavailable.' };
      if (this.db.prepare('SELECT 1 FROM ops_asset_row WHERE gid=? AND row=?').get(gid,row)) {
        return { ok: false as const, status:409, message:'The original asset row is already occupied.' };
      }
      const newer = this.db.prepare('SELECT 1 FROM ops_asset_deleted WHERE gid=? AND row=? AND audit_id>?').get(gid,row,auditId);
      if (newer) return { ok: false as const, status:409, message:'Restore the most recent deletion for this asset.' };
      let cells = String(deleted.cells);
      if (sheet.headers !== deleted.headers) {
        const oldHeaders = JSON.parse(String(deleted.headers)) as string[];
        const headers = JSON.parse(String(sheet.headers)) as string[];
        if (new Set(oldHeaders).size !== oldHeaders.length || new Set(headers).size !== headers.length ||
            oldHeaders.some(header => !headers.includes(header))) {
          return { ok: false as const, status:409, message:'The asset columns have changed. The saved copy is still available.' };
        }
        const values = this.open<string[]>(cells);
        const byHeader = new Map(oldHeaders.map((header,index) => [header,values[index]]));
        cells = this.seal(headers.map(header => byHeader.get(header) ?? ''));
      } else {
        // Verify that the saved copy can still be opened with this database's key.
        this.open<string[]>(cells);
      }
      this.db.prepare('INSERT INTO ops_asset_row(gid,row,cells) VALUES(?,?,?)').run(gid,row,cells);
      this.db.prepare('UPDATE ops_asset_sheet SET rev=rev+1, next_row=MAX(next_row,?) WHERE gid=?').run(row+1,gid);
      this.db.prepare('UPDATE ops_asset_deleted SET cells=NULL, restored_at=? WHERE audit_id=?').run(new Date().toISOString(),auditId);
      onRestore(gid,row);
      return { ok: true as const, gid, row };
    });
  }
  outletData() {
    const row = this.db.prepare('SELECT outlet_feed FROM ops_import WHERE id=1').get();
    if (!row) throw new Error('Outlet belum diimpor.');
    const source = this.open<OutletDataset>(String(row.outlet_feed));
    const changes: OutletChange[] = this.db.prepare('SELECT * FROM ops_outlet_change ORDER BY code').all().map(row => ({
      code: String(row.code), action: row.action as OutletChange['action'], fields: this.open<OutletChange['fields']>(String(row.fields)),
    }));
    return { source, changes };
  }
  outletPhones(){
    const {source,changes}=this.outletData();
    const lists=new Map<string,OutletPhone[]>();
    const header=source.phone.findIndex(r=>r.some(h=>/outlet code/i.test(h)));
    const col=(p:RegExp)=>source.phone[header]?.findIndex(h=>p.test(h))??-1;
    for(const row of source.phone.slice(header+1)){
      const code=outletCode(row[col(/outlet code/i)]||'');
      const num=formatOutletPhone(row[col(/phone|msisdn|number/i)]||'');
      if(!code||!num)continue;
      const label=(row[col(/type/i)]||'').trim();
      const type=/internet/i.test(label)?'internet':!label||/platform|digital/i.test(label)?'platform':label;
      const tags=(row[col(/^platforms?$/i)]||'').split(/[,;|]/).map(t=>t.trim()).filter(Boolean);
      if(!tags.length&&!/^(platform|internet|other)/i.test(type))tags.push(type);
      const list=lists.get(code)||[];
      list.push({num,provider:(row[col(/provider/i)]||'').trim(),type,tags,review:/check/i.test(row[col(/review/i)]||'')});
      lists.set(code,list);
    }
    for(const change of changes){
      if(change.action==='delete')lists.delete(change.code);
      else if(change.fields.phones)lists.set(change.code,change.fields.phones);
    }
    return lists;
  }

  // Called within the same transaction as the billing links.
  replaceBillingPhones(code:string,before:OutletPhone[],after:OutletPhone[],period:string){
    const previous=this.db.prepare('SELECT action,fields FROM ops_outlet_change WHERE code=?').get(code);
    const fields=previous?this.open<Fields>(String(previous.fields)):{};
    this.db.prepare('INSERT INTO outlet_phone_backup(code,period,created,phones) VALUES(?,?,?,?)')
      .run(code,period,new Date().toISOString(),this.seal(before));
    this.db.prepare('INSERT INTO ops_outlet_change VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET action=excluded.action,fields=excluded.fields')
      .run(code,String(previous?.action||'update'),this.seal({...fields,phones:after}));
  }

  outlets() {
    const { source, changes } = this.outletData();
    const outlets = baseOutlets(source);
    for (const { code, action, fields } of changes) {
      if (action === 'delete') outlets.delete(code);
      else {
        const previous = outlets.get(code);
        outlets.set(code, {
          name: String(fields.name ?? previous?.name ?? ''),
          status: String(fields.status ?? previous?.status ?? 'Aktif'),
          open: String(fields.open ?? previous?.open ?? ''),
          company: String(fields.cv ?? previous?.company ?? '').trim(),
          phone: String(fields.telp ?? previous?.phone ?? '').trim(),
        });
      }
    }
    return outlets;
  }
  outletMaster(now = new Date()): OutletMasterEntry[] {
    const today = outletDay.format(now);
    return [...this.outlets()].map(([code, outlet]) => ({ code, name: outlet.name, company: outlet.company,
      status: outletOperatingStatus(outlet.status, parseOutletDate(outlet.open), today) }))
      .sort((a, b) => Number(a.code) - Number(b.code));
  }
  outletWrite(body: Fields) {
    const bulk = body.action === 'bulk';
    const updates = bulk ? body.updates : [body];
    if (!Array.isArray(updates) || !updates.length || updates.length > 250) return { ok: false, error: 'Use 1–250 outlet rows per update.' };
    return this.transaction(() => {
      const outlets = this.outlets();
      const staged = new Map<string, { action: string; fields: Fields }>();
      for (const [index, update] of updates.entries()) {
        if (!update || typeof update !== 'object' || Array.isArray(update) ||
          (bulk && (update.action !== undefined || !update.fields || !Object.keys(update.fields).length))) {
          return { ok: false, error: `Invalid outlet update at row ${index + 2}.` };
        }
        const result = this.stageOutletWrite(update, outlets);
        if (!result.ok) return { ...result, error: bulk ? `Row ${index + 2}: ${result.error}` : result.error };
        if (staged.has(result.code)) return { ok: false, error: `Duplicate outlet MPO-${result.code}.` };
        staged.set(result.code, result);
      }
      const write = this.db.prepare('INSERT INTO ops_outlet_change VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET action=excluded.action,fields=excluded.fields');
      for (const [code, { action, fields }] of staged) write.run(code, action, this.seal(fields));
      return { ok: true, count: staged.size };
    });
  }
  private stageOutletWrite(body: Fields, outlets: ReturnType<Records['outlets']>) {
    const action = body.action ?? 'update';
    const input = body.fields as Fields | undefined;
    if (action !== 'create' && action !== 'update' && action !== 'delete') return { ok: false as const, error: 'Invalid action.' };
    const code = outletCode(String(action === 'create' ? input?.kode ?? '' : body.kode ?? body.outlet ?? ''));
    if (!code || code === '000') return { ok: false, error: 'Invalid outlet code.' };
    const existing = outlets.get(code);
    const previous = this.db.prepare('SELECT * FROM ops_outlet_change WHERE code=?').get(code);
    if (action === 'create' && previous?.action === 'delete') return { ok: false, error: 'This outlet code was retired. Choose a new code.' };
    if (action === 'create' ? existing : !existing || existing.name !== body.outlet) return { ok: false, error: 'The outlet has changed. Reload the data.' };
    if (action === 'delete') return { ok: true as const, code, action, fields: { name: existing!.name } };
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Outlet details are incomplete.' };
    const fields: Fields = {};
    for (const field of ['name','status','open','telp','email','alamat','kel','kec','kota','prov','pos','cv','geo','sa']) {
      if (typeof input[field] === 'string') fields[field] = input[field];
    }
    if (Object.hasOwn(input, 'pos')) {
      const postal = typeof input.pos === 'string' ? input.pos.trim() : null;
      if (postal === null || (postal && !/^[0-9]{5}$/.test(postal))) {
        return { ok: false, error: 'Postal code must contain five digits.' };
      }
      fields.pos = postal;
    }
    if (fields.name !== undefined && (outletCode(String(fields.name)) !== code || !/^MPO-\d+\s+\S/i.test(String(fields.name)))) {
      return { ok: false, error: 'Invalid outlet name or code.' };
    }
    if ((action === 'create' && (!fields.name || !fields.status)) ||
        (fields.status !== undefined && !['Aktif','Non Aktif','Upcoming'].includes(String(fields.status)))) return { ok: false, error: 'Invalid outlet status.' };
    if (Object.hasOwn(input, 'jam')) {
      const jam = input.jam as { wd?: unknown[]; we?: unknown[] } | null;
      if (jam !== null && (!Array.isArray(jam?.wd) || !Array.isArray(jam?.we) ||
        jam.wd.length !== 2 || jam.we.length !== 2 || [...jam.wd, ...jam.we].some(v => typeof v !== 'string'))) {
        return { ok: false, error: 'Invalid outlet hours.' };
      }
      fields.jam = jam;
    }
    if (Object.hasOwn(input, 'spv')) {
      if (!Array.isArray(input.spv) || input.spv.some(v => !v || typeof v.name !== 'string' || typeof v.hp !== 'string')) return { ok: false, error: 'Invalid supervisor details.' };
      fields.spv = input.spv.map(({ name, hp }) => ({ name, hp }));
    }
    if (Object.hasOwn(input, 'phones')) {
      const phones = parseOutletPhones(input.phones);
      if (!phones) return { ok: false, error: 'Check phone numbers, providers, categories, and platforms.' };
      fields.phones = phones;
    }
    if (Object.hasOwn(input, 'logins')) {
      const logins = parseOutletLogins(input.logins);
      if (!logins) return { ok: false, error: 'Check POS login details. Each account needs a username.' };
      fields.logins = logins;
    }
    const storedAction = action === 'update' && previous?.action === 'create' ? 'create' : action;
    const storedFields = action === 'update' && previous
      ? { ...this.open<Fields>(String(previous.fields)), ...fields }
      : fields;
    return { ok: true as const, code, action: storedAction, fields: storedFields };
  }
}
