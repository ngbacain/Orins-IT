import { Billing, billingPhone } from './billing.ts';
import { LaptopAgents, agentGroup } from './laptop-agent.mjs';
import { assetAddTargets, assetCatalog, groupedAsset, groupedAssetList } from './asset-catalog.ts';
import { assetUserColumns, collectAssetUsers, computerCategory, omadaClientsByHostname, withOmadaAddresses, type AssetUser } from './asset-network.ts';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripTypeScriptTypes } from 'node:module';
import { csvRows, files, legacyPage, phoneDirectory, summarizePhoneDirectory } from './integrations.ts';
import { formatOutletSource, formatPostalCode, Records } from './records.ts';
import { localTopology, persistCollectorSettings, superviseCollector, watchInventory } from './collector.ts';
import type { CollectorStartup } from './collector.ts';
import type { LeaseDiscovery } from './collector.ts';
import { managedCollectorUrl, portalProbeHost, portalUrl, runtimeId } from './windows-runtime.mjs';
import { deploymentClientAllowed, deploymentHost, portalHost } from './portal-network.mjs';
import { assetAttentionStatus, Operations } from './operations.ts';
import { handlingStatuses, outletOpeningStatus, parseOutletDate } from './model.ts';
import { Access, activityModule, allowed, asActor, attentionModule } from './access.ts';
import type { Actor } from './access.ts';
import type { EventId, Source, Status, Summary } from './model.ts';

const app = import.meta.dirname;
// Direct launches from a different working directory must use the same collector
// settings as npm start and the Windows task. Explicit environment values win.
if(import.meta.main){
  try { process.loadEnvFile(join(app,'.env')); }
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  persistCollectorSettings();
}
const managed = process.argv.includes('--managed-windows');
const health = { checkout: runtimeId(app), boot: randomUUID(), managed };
const faviconPng = readFileSync(join(app, 'infrastructure', 'favicon.png'));
const faviconHeader = Buffer.from([0, 0, 1, 0, 1, 0, faviconPng.readUInt32BE(16), faviconPng.readUInt32BE(20), 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0]);
faviconHeader.writeUInt32LE(faviconPng.length, 14);
const favicon = Buffer.concat([faviconHeader, faviconPng]);
const root = resolve(app, '..');
const database = process.env.OPS_DB || join(app, 'data', 'ops.sqlite');
if (database !== ':memory:') mkdirSync(resolve(database, '..'), { recursive: true });
const db = new DatabaseSync(database);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS snapshots (
    source TEXT PRIMARY KEY, recorded_at TEXT NOT NULL, metrics TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, day TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS activity_day ON activity(day);
`);
const records = new Records(db, database);
const laptopAgents = new LaptopAgents(db);
const billingLabels = new Map<string,string>();
try {
  const seed = readFileSync(join(root,files.tagihan),'utf8').match(/^const SEED_LOOKUP = (.+);\s*$/m)?.[1];
  if(seed) for(const [number,label] of JSON.parse(seed)) {
    const normalized = billingPhone(number);
    if(normalized) billingLabels.set(normalized,label);
  }
} catch { console.warn('Billing lookup seed could not be loaded.'); }
const billing = new Billing(db,records,billingLabels);
const operations = new Operations(db, records);
db.exec("CREATE TABLE IF NOT EXISTS shift_schedule (user_id INTEGER PRIMARY KEY, document TEXT NOT NULL) STRICT");
export const access=new Access(db);
access.installAudit(value=>records.openAuditValue(value));

const html = readFileSync(join(app, 'index.html'), 'utf8');
const accessHtml = readFileSync(join(app, 'access.html'), 'utf8');
const accessClient = readFileSync(join(app, 'access-client.js'), 'utf8');
const css = readFileSync(join(app, 'style.css'), 'utf8');
const client = stripTypeScriptTypes(readFileSync(join(app, 'client.ts'), 'utf8'));
const animation = stripTypeScriptTypes(readFileSync(join(app, 'animation.ts'), 'utf8'));
const moduleLanguage = stripTypeScriptTypes(readFileSync(join(app, 'module-language.ts'), 'utf8'));
const moduleAppearance = stripTypeScriptTypes(readFileSync(join(app, 'module-appearance.ts'), 'utf8'));
const moduleTheme = readFileSync(join(app, 'module-theme.css'), 'utf8');
const materialControls = readFileSync(join(app, 'material-controls.js'), 'utf8');
const materialTheme = readFileSync(join(app, 'material-controls.css'), 'utf8');
const model = stripTypeScriptTypes(readFileSync(join(app, 'model.ts'), 'utf8'));
const directory = phoneDirectory(root).catch(() => null);
const assetsUrl = process.env.OPS_ASSETS_URL;
const assetsToken = process.env.OPS_ASSETS_TOKEN ?? '';
const monitorUrl = import.meta.main ? managedCollectorUrl(process.env.OPS_MONITOR_URL) : process.env.OPS_MONITOR_URL;
const topology = localTopology(monitorUrl);
const topologyLeaseDiscovery:LeaseDiscovery={state:'waiting',matched:0};
const collectorStartup:CollectorStartup={state:'idle'};
const outletUrl = process.env.OPS_OUTLET_URL;
const outletCsvUrls = process.env.OPS_OUTLET_CSV_URL ? [process.env.OPS_OUTLET_CSV_URL] : [];
const events: readonly EventId[] = ['form_pdf', 'billing_pdf', 'billing_xlsx', 'label_print'];
const publicOrigin=process.env.OPS_PUBLIC_ORIGIN?new URL(process.env.OPS_PUBLIC_ORIGIN).origin:'';
const secureCookie=publicOrigin.startsWith('https:');
function sessionCookie(token:string,seconds:number){
  return `${secureCookie?'__Host-':''}orins_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secureCookie?'; Secure':''}`;
}
const jakartaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric',
});

function respond(res: ServerResponse, status: number, body: string | Buffer, type: string) {
  res.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'self'",
    'Referrer-Policy': 'same-origin',
  });
  res.end(body);
}
const json = (res: ServerResponse, status: number, body: unknown) =>
  respond(res, status, JSON.stringify(body), 'application/json; charset=utf-8');

async function readBody(req: IncomingMessage) {
  req.setEncoding('utf8');
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 262144) throw new Error('Body terlalu besar');
  }
  return body;
}
async function requestBody(req: IncomingMessage){return JSON.parse(await readBody(req));}

function loginPage(message=''){
  return accessHtml.replace('id="login-section" hidden','id="login-section"').replace('<!--login-message-->',message);
}

function save(source: string, values: Record<string, number>, at = new Date().toISOString()) {
  db.prepare(`INSERT INTO snapshots VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE
    SET recorded_at=excluded.recorded_at, metrics=excluded.metrics
    WHERE excluded.recorded_at >= snapshots.recorded_at`).run(source, at, JSON.stringify(values));
}

function snapshot(source: string, state: Status, maxAge: number): Source {
  const row = db.prepare('SELECT recorded_at, metrics FROM snapshots WHERE source=?').get(source);
  if (!row) return { status: state === 'live' ? 'waiting' : state, at: null, values: {} };
  const at = String(row.recorded_at);
  const recent = Date.now() - Date.parse(at) <= maxAge;
  return { status: state === 'live' && recent ? 'live' : 'stale', at, values: JSON.parse(String(row.metrics)) };
}

async function readJson(url: URL, options: RequestInit = {}) {
  const result = await fetch(url, { ...options, signal: AbortSignal.timeout(6500) });
  if (!result.ok) throw new Error('Sumber tidak merespons');
  return result.json();
}

let omadaAddresses = omadaClientsByHostname(null);
let omadaChecked = 0;
let omadaPending: Promise<typeof omadaAddresses> | undefined;
function assetOmadaAddresses(force = false) {
  if (!monitorUrl) return Promise.resolve(omadaAddresses);
  if (omadaPending) return omadaPending;
  if (!force && Date.now() - omadaChecked < 5_000) return Promise.resolve(omadaAddresses);
  omadaPending = readJson(new URL('/api/omada-clients', monitorUrl))
    .then(data => omadaClientsByHostname(data?.clients), () => omadaClientsByHostname(null))
    .then(addresses => {
      omadaChecked = Date.now();
      return omadaAddresses = addresses;
    }).finally(() => { omadaPending = undefined; });
  return omadaPending;
}

async function assetSource(params: URLSearchParams, body?: Record<string, unknown>, catalog=true) {
  if (body?.gid === agentGroup) return { ok: false, error: 'Agent reports are read-only.' };
  if (typeof body?.gid==='string' && groupedAsset(body.gid)) return {ok:false,error:'Open the source record to edit this asset.'};
  if (!body && params.get('action') === 'list' && params.get('gid') === agentGroup) {
    return laptopAgents.list(params.get('rev'));
  }
  if (!body && params.get('action') === 'sheets' && records.ready()) {
    return { ok: true, sheets: [...(catalog?assetCatalog(records):records.assetSheets()), laptopAgents.summary()] };
  }
  if (records.ready()) {
    if (body) {
      const result = records.assetWrite(body);
      if (result.ok && records.assetSheets().some(sheet => sheet.gid === String(body.gid) && computerCategory(String(sheet.name)))) {
        await assetOmadaAddresses(true);
      }
      return result;
    }
    const gid=params.get('gid')||'', revision=params.get('rev')||undefined;
    const grouped = groupedAssetList(records,gid,revision);
    if (grouped) return grouped;
    const sheet = records.assetList(gid,revision);
    if (!sheet.ok || !computerCategory(sheet.name)) return sheet;
    const addresses = await assetOmadaAddresses();
    const current = records.assetList(gid);
    return current.ok ? { ...withOmadaAddresses(current, addresses, revision), userHistory: true } : current;
  }
  if (!body && params.get('action') === 'sheets' && !assetsUrl) return {ok:true,sheets:[laptopAgents.summary()]};
  if (!assetsUrl) throw new Error('Sumber aset belum dikonfigurasi');
  const url = new URL(assetsUrl);
  if (body) return readJson(url, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, token: assetsToken }),
  });
  for (const [key, val] of params) url.searchParams.set(key, val);
  url.searchParams.set('token', assetsToken);
  const result = await readJson(url);
  if (!body && params.get('action') === 'sheets' && result.ok && Array.isArray(result.sheets)) {
    result.sheets.push(laptopAgents.summary());
  }
  return result;
}

async function assetUsersForDepartments() {
  if (records.ready()) return records.assetUsers();
  const users = new Map<string,AssetUser>();
  if (!assetsUrl) return users;
  const catalog = await assetSource(new URLSearchParams({action:'sheets'}),undefined,false);
  if (!catalog.ok || !Array.isArray(catalog.sheets)) throw Error('Asset categories unavailable');
  const sources = catalog.sheets.filter(({gid}:{gid:string})=>gid!==agentGroup);
  for (let offset=0;offset<sources.length;offset+=4) {
    const sheets = await Promise.all(sources.slice(offset,offset+4).map(({gid}:{gid:string})=>
      assetSource(new URLSearchParams({action:'list',gid:String(gid)}))));
    for (const sheet of sheets) {
      if (!sheet.ok || !Array.isArray(sheet.headers) || !Array.isArray(sheet.rows)) throw Error('Asset rows unavailable');
      const columns = assetUserColumns(sheet.headers);
      for (const row of sheet.rows) collectAssetUsers(users,row.v,columns);
    }
  }
  return users;
}

let assetResult: Source | undefined;
let assetChecked = 0;
let assetPending: Promise<Source> | undefined;
function summarizeAssets() {
  if (records.ready()) return collectAssets();
  if (assetPending) return assetPending;
  if (assetResult && Date.now() - assetChecked < 30_000) return Promise.resolve(assetResult);
  assetPending = collectAssets().then(value => {
    assetResult = value;
    assetChecked = Date.now();
    return value;
  }).finally(() => { assetPending = undefined; });
  return assetPending;
}

async function collectAssets() {
  if (!assetsUrl && !records.ready()) return snapshot('assets', 'unconfigured', 120_000);
  try {
    const response = await assetSource(new URLSearchParams({ action: 'sheets' }),undefined,false);
    if (!response.ok || !Array.isArray(response.sheets)) throw new Error('Daftar sheet tidak valid');
    let total = 0;
    let attention = 0;
    let withoutStatus = 0;
    let statusSheets = 0;
    // Limit concurrency for the existing Apps Script quota.
    for (let offset = 0; offset < response.sheets.length; offset += 4) {
      const results = await Promise.all(response.sheets.slice(offset, offset + 4).map(({ gid }: { gid: string }) =>
        assetSource(new URLSearchParams({ action: 'list', gid: String(gid), rev: '' }))));
      for (const sheet of results) {
        if (!sheet.ok || !Array.isArray(sheet.headers) || !Array.isArray(sheet.rows)) throw new Error('Data aset tidak lengkap');
        total += sheet.rows.length;
        const col = sheet.headers.findIndex((header: string) => /^status$/i.test(header.trim()));
        if (col < 0) continue;
        statusSheets++;
        for (const row of sheet.rows) {
          const value = String(row.v[col] || '').trim();
          if (!value) withoutStatus++;
          else if (assetAttentionStatus.test(value)) attention++;
        }
      }
    }
    const values: Record<string, number> = { total };
    if (statusSheets || total === 0) Object.assign(values, { attention, withoutStatus, statusSheets });
    save('assets', values);
    return snapshot('assets', 'live', 120_000);
  } catch {
    return snapshot('assets', 'offline', 120_000);
  }
}

const monitor = () => readJson(new URL('/api/data', monitorUrl));

async function summarizeOutlets() {
  const maxAge = 15 * 60_000;
  if (records.ready()) {
    const outlets = records.outlets();
    const today = jakartaDate.format(new Date());
    const values = { total: outlets.size, active: 0, upcoming: 0, inactive: 0, newOpening: 0 };
    for (const outlet of outlets.values()) {
      const status = outletOpeningStatus(outlet.status, parseOutletDate(outlet.open), today);
      if (status === 'Upcoming') values.upcoming++;
      else if (status === 'Non Aktif') values.inactive++;
      else {
        values.active++;
        if (status === 'New Opening') values.newOpening++;
      }
    }
    save('outlets', values);
    return snapshot('outlets', 'live', maxAge);
  }
  if (!outletUrl && !outletCsvUrls.length) return snapshot('outlets', 'live', maxAge);
  try {
    const rows = await readOutletRows();
    const heading = rows.findIndex(row => row.includes('Outlet') && row.includes('Alamat'));
    if (heading < 0) throw new Error('Kolom outlet tidak lengkap');
    const col = rows[heading].indexOf('Outlet');
    const status = rows[heading].indexOf('Status');
    if (status < 0) throw new Error('Kolom status outlet tidak tersedia');
    const unique = new Map<number, string>();
    for (const row of rows.slice(heading + 1)) {
      const label = String(row[col] || '');
      const code = label.match(/MPO-?\s*(\d+)/i) || label.match(/^\s*(\d{1,3})\b/);
      if (code) unique.set(Number(code[1]), String(row[status] || '').trim());
    }
    const values = { total: unique.size, active: 0, upcoming: 0, inactive: 0 };
    for (const value of unique.values()) {
      if (/up/i.test(value)) values.upcoming++;
      else if (/non/i.test(value)) values.inactive++;
      else values.active++;
    }
    save('outlets', values);
    return snapshot('outlets', 'live', maxAge);
  } catch {
    if (!outletUrl) {
      const fallback = snapshot('outlets', 'live', maxAge);
      if (fallback.at) return fallback;
    }
    return snapshot('outlets', 'offline', maxAge);
  }
}

async function readOutletRows(): Promise<string[][]> {
  if (outletUrl) {
    const endpoint = new URL(outletUrl);
    endpoint.searchParams.set('action', 'read');
    const data = await readJson(endpoint);
    if (!data.ok || !Array.isArray(data.info)) throw new Error('Daftar outlet tidak valid');
    return data.info;
  }
  for (const endpoint of outletCsvUrls) {
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) continue;
      const rows = csvRows(await response.text());
      if (rows.some(row => row.includes('Outlet') && row.includes('Alamat') && row.includes('Status'))) return rows;
    } catch {
      // Try the other export route already used by the Outlet module.
    }
  }
  throw new Error('Google Sheet Outlet tidak dapat dibaca');
}

async function summarizeNetwork() {
  if (!monitorUrl) return snapshot('network', 'unconfigured', 30_000);
  try {
    const payload = await monitor();
    const { data } = payload;
    if (!data && !payload.error) return snapshot('network', 'waiting', 30_000);
    const ts = Number(data?.ts);
    if (!Number.isFinite(ts) || !data.isp || !Array.isArray(data.alerts)) throw new Error('Data collector tidak lengkap');
    const links = Object.values(data.isp) as Array<{state: string}>;
    const values = {
      active: links.filter(link => link.state === 'aktif').length,
      total: links.length,
      alerts: data.alerts.filter((alert: {level: string}) => alert.level === 'crit' || alert.level === 'warn').length,
    };
    save('network', values, new Date(ts * 1000).toISOString());
    const maxAge = Math.max(30, Number(payload.poll || 5) * 4) * 1000;
    const state = snapshot('network', payload.error ? 'offline' : 'live', maxAge);
    operations.network(state.status === 'live' ? data : null);
    return state;
  } catch {
    operations.network(null);
    return snapshot('network', 'offline', 30_000);
  }
}

async function summary(): Promise<Summary> {
  const [network, assets, outlets, archivedPhones] = await Promise.all([summarizeNetwork(), summarizeAssets(), summarizeOutlets(), directory]);
  const outletData = records.ready() ? records.outletData() : undefined;
  const outletPhones = outletData
    ? summarizePhoneDirectory(outletData.source.phone, new Set(records.outlets().keys()), outletData.changes)
    : null;
  const phones = outletPhones ? { ...outletPhones, source: 'outlets' as const } : archivedPhones;
  const now = new Date();
  operations.inventory(now);
  operations.openings(now);
  const activity = Array.from({ length: 7 }, (_, index) => ({
    date: jakartaDate.format(now.getTime() - (6 - index) * 86400000),
    counts: {} as Partial<Record<EventId, number>>,
  }));
  const aggregate = db.prepare('SELECT day, kind, COUNT(*) as n FROM activity WHERE day >= ? GROUP BY day, kind').all(activity[0].date);
  for (const day of activity) {
    for (const row of aggregate.filter(row => row.day === day.date)) day.counts[row.kind as EventId] = Number(row.n);
  }
  const organization = operations.organization.read();
  return {
    generatedAt: now.toISOString(), network, assets, directory: phones,
    outlets, activity, attention: operations.attention(organization.members), trends: operations.trends(now), organization,
  };
}

function permittedSummary(view:Summary,user:Actor):Summary{
  const hidden:Source={status:'unconfigured',at:null,values:{}};
  const network=allowed(user,'infrastruktur'),assets=allowed(user,'aset'),outlet=allowed(user,'outlet');
  return {...view,network:network?view.network:hidden,assets:assets?view.assets:hidden,outlets:outlet?view.outlets:hidden,
    directory:outlet?view.directory:null,
    activity:view.activity.map(day=>({...day,counts:Object.fromEntries(Object.entries(day.counts).filter(([key])=>allowed(user,activityModule[key])))})),
    attention:view.attention.filter(item=>allowed(user,attentionModule[item.source])),
    trends:view.trends.map(day=>({...day,
      disruptionMinutes:network?day.disruptionMinutes:null,failovers:network?day.failovers:null,
      assetsAdded:assets?day.assetsAdded:null,assetsRepaired:assets?day.assetsRepaired:null,assetsPending:assets?day.assetsPending:null,
      upcoming:outlet?day.upcoming:null,ready:outlet?day.ready:null,
    })),
  };
}

function permitsApi(path:string,method:string,user:Actor){
  const write=method==='POST';
  switch(path){
    case '/api/summary': case '/api/attention/history': case '/api/attention': return user.canViewBoard;
    case '/api/activity':
    case '/api/session': case '/api/logout': case '/api/password': return true;
    case '/api/access': case '/api/access/role': case '/api/access/user': case '/api/departments': case '/api/audit': case '/api/audit/restore-asset': case '/api/organization': return user.admin;
    case '/api/data': return allowed(user,'infrastruktur');
    case '/api/assets': return allowed(user,'aset',write?'edit':'view');
    case '/api/outlet-records': case '/api/outlets': return allowed(user,'outlet',write?'edit':'view');
    case '/api/outlet-assets': return allowed(user,'outlet');
    case '/api/outlet-master': return ['aset','outlet','tagihan','telekomunikasi'].some(module=>allowed(user,module));
    case '/api/billing-directory': return allowed(user,'tagihan');
    case '/api/billing-summary': case '/api/billing-lookup': return allowed(user,'tagihan',write?'edit':'view');
    case '/api/billing': return allowed(user,'tagihan',write?'edit':'view');
    case '/api/billing-sync': return allowed(user,'tagihan',write?'edit':'view')&&allowed(user,'outlet',write?'edit':'view');
    case '/api/shift-schedule': return allowed(user,'shift',write?'edit':'view');
    default:return false;
  }
}

const bridge = `${moduleAppearance}
const recordsChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('orins-it:records') : null;
window.opsChanged = section => recordsChannel?.postMessage(section);
window.opsOutletMaster = async () => {
  const response = await fetch('/api/outlet-master', {cache:'no-store', signal: AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error('Outlet master unavailable');
  return (await response.json()).outlets;
};
async function updateOutletLists() {
  const lists = document.querySelectorAll('datalist[data-outlet-list]');
  if (!lists.length) return;
  try {
    const outlets = await window.opsOutletMaster();
    for (const list of lists) {
      const values = list.dataset.outletList === 'company' ? [...new Set(outlets.map(item => item.company).filter(Boolean))].sort() :
        outlets.map(item => item.name);
      list.replaceChildren(...values.map(value => new Option(value)));
    }
  } catch {}
}
document.addEventListener('DOMContentLoaded', updateOutletLists);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void updateOutletLists(); });
window.addEventListener('message', event => {
  if (event.origin === location.origin && event.source === window.parent && event.data === 'orins:module-visible') void updateOutletLists();
});
recordsChannel?.addEventListener('message', event => {
  window.dispatchEvent(new CustomEvent('orins:records-changed', { detail: event.data }));
  if (event.data === 'outlets') void updateOutletLists();
});
async function opsSend(path, data) {
  try {
    const response = await fetch(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), keepalive:true});
    return response.ok;
  } catch {}
}
window.opsEvent = async kind => {
  if(document.documentElement.dataset.guest==="true")return;
  let id;
  if (typeof crypto.randomUUID === 'function') id = crypto.randomUUID();
  else {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }
  if (await opsSend('/api/activity', {kind, id})) window.opsChanged('activity');
};
`;
let workbookScript: string | undefined;
const staticTypes: Record<string, string> = {
  '.png': 'image/png', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2',
};
const uiAssets = new Map([
  ['/ui/jakarta.woff2', '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2'],
  ['/ui/gsap.js', 'gsap/dist/gsap.min.js'],
  ['/ui/scroll-trigger.js', 'gsap/dist/ScrollTrigger.min.js'],
  ['/ui/lenis.js', 'lenis/dist/lenis.min.js'],
  ['/ui/lenis.css', 'lenis/dist/lenis.css'],
  ['/ui/motion.js', 'motion/dist/motion.js'],
  ['/ui/phosphor.css', '@phosphor-icons/web/src/regular/style.css'],
  ['/ui/Phosphor.woff2', '@phosphor-icons/web/src/regular/Phosphor.woff2'],
]);

const guest:Actor & {guest:true}={id:0,username:'guest',name:'Sign in',role:'guest',admin:false,canViewBoard:false,guest:true,
  permissions:{outlet:'view',telekomunikasi:'view'}};
const publicPaths=new Set(['/', '/client.js','/animation.js','/model.js','/bridge.js','/module-language.js','/module-theme.css','/material-controls.js','/material-controls.css',
  '/static/favicon.png','/modul/outlet/','/modul/outlet/logo.png','/modul/outlet/assets/logo.png','/modul/telekomunikasi/',
  '/api/outlet-records','/api/outlet-assets','/api/outlet-master']);
const host = portalHost(process.env.OPS_HOST);
export const server = createServer(async (req, res) => {
  if (host === deploymentHost && !deploymentClientAllowed(req.socket.remoteAddress)) {
    return json(res, 403, { ok: false });
  }
  const { pathname: path, searchParams } = new URL(req.url || '/', 'http://localhost');
  const htmlType = 'text/html; charset=utf-8';
  const jsType = staticTypes['.js'];
  if (req.headers['sec-fetch-site'] === 'cross-site' && path.startsWith('/api/')) return json(res, 403, { ok: false });
  try {
    if (req.method === 'POST' && path === '/api/laptop-agent/report') {
      if (req.headers['origin'] || !req.headers['content-type']?.startsWith('application/json')) {
        return json(res, 403, {ok:false});
      }
      const body = await requestBody(req).catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res,400,{ok:false});
      const device=typeof body.id==='string'?db.prepare('SELECT hostname FROM laptop_agent WHERE id=?').get(body.id):null;
      const status = asActor({id:0,username:'agent:'+String(device?.hostname||'unknown')},()=>laptopAgents.accept(body));
      return json(res,status,{ok:status===200});
    }
    const originMatches=()=>req.headers.origin===(publicOrigin||`http://${req.headers.host}`);
    if(req.method==='POST'&&path==='/api/login'){
      const contentType=req.headers['content-type']||'';
      const form=contentType.startsWith('application/x-www-form-urlencoded');
      const error=(status:number,message:string)=>form?respond(res,status,loginPage(message),htmlType):json(res,status,{ok:false,message});
      if(!originMatches())return error(403,'Open the portal using its configured address, then try signing in again.');
      if(!form&&!contentType.startsWith('application/json'))return error(400,'Invalid sign-in request.');
      if(!access.ready())return error(503,'Portal setup is incomplete. Run Buat Admin Portal.cmd on the server that hosts this portal.');
      const body=await(form?readBody(req).then(raw=>Object.fromEntries(new URLSearchParams(raw))):requestBody(req)).catch(()=>null);
      const result=await access.login(body?.username,body?.password,req.socket.remoteAddress||'unknown');
      if(result.status!==200)return error(result.status,result.status===429?'Too many attempts. Try again later.':'Username or password is incorrect.');
      const account=access.session(result.token);
      const destination=account?.admin?'/access#admin':'/';
      res.setHeader('Set-Cookie',sessionCookie(result.token,8*60*60));
      if(form){res.writeHead(303,{'Location':destination,'Cache-Control':'no-store'});res.end();return;}
      return json(res,200,{ok:true,next:destination});
    }
    if(req.method==='GET'&&path==='/api/health')return json(res,200,{...health,dataImported:records.ready(),accessReady:access.ready(),accessDatabase:access.instance(),collectorStartup});
    if(req.method==='GET'&&path==='/login')return respond(res,200,loginPage(access.ready()?'':'Portal setup is incomplete. Run Buat Admin Portal.cmd on the server that hosts this portal.'),htmlType);
    if(req.method==='GET'&&path==='/access-client.js')return respond(res,200,accessClient,jsType);
    if(req.method==='GET'&&path==='/favicon.ico')return respond(res,200,favicon,'image/x-icon');
    if(req.method==='GET'&&path==='/style.css')return respond(res,200,css,staticTypes['.css']);
    if(req.method==='GET'&&path==='/brand.png')return respond(res,200,await readFile(join(app,'infrastructure','logo.png')),'image/png');
    const token=access.token(req.headers.cookie,secureCookie),session=access.session(token);
    // Public reads stay available after sign-in without widening write or reporting permissions.
    const portalUser=session ? {...session,permissions:{...guest.permissions,...session.permissions}} : guest;
    if(req.method==='GET'&&path==='/api/portal-session')return json(res,200,{user:portalUser});
    const user=req.method==='GET'&&(publicPaths.has(path)||uiAssets.has(path))?portalUser:session;
    if(!user){
      if(path.startsWith('/api/'))return json(res,401,{ok:false,error:'Sign in required.'});
      res.writeHead(303,{'Location':'/login','Cache-Control':'no-store'});res.end();return;
    }
    if(req.method==='POST'&&!originMatches())return json(res,403,{ok:false});
    if(path.startsWith('/api/')&&!permitsApi(path,req.method||'',user))return json(res,403,{ok:false,error:'Access denied.'});
    const moduleId=/^\/modul\/([a-z]+)(?:\/|$)/.exec(path)?.[1];
    if(moduleId&&!allowed(user,moduleId))return respond(res,403,'Access denied. Return to the portal to see your available modules.', 'text/plain; charset=utf-8');
    return await asActor(user,async()=>{
    if (req.method === 'GET') {
      if (path === '/') return respond(res, 200, html, htmlType);
      if (path === '/access') return respond(res,200,accessHtml,htmlType);
      if (path === '/api/session') return json(res,200,{user});
      if (path === '/api/access') return json(res,200,access.roster());
      if (path === '/api/departments') return json(res,200,access.departments(await assetUsersForDepartments()));
      if (path === '/api/audit') {
        const before=Number(searchParams.get('before')||Number.MAX_SAFE_INTEGER);
        const module=searchParams.get('module')||'';
        if(!Number.isSafeInteger(before)||before<1||module.length>40)return json(res,400,{ok:false});
        return json(res,200,access.auditPage(before,module));
      }
      if (path === '/api/shift-schedule') {
        const row=db.prepare('SELECT document FROM shift_schedule WHERE user_id=1').get();
        return json(res,200,{document:row?JSON.parse(String(row.document)):null});
      }
      if (path === '/client.js') return respond(res, 200, client, jsType);
      if (path === '/animation.js') return respond(res, 200, animation, jsType);
      if (path === '/module-language.js') return respond(res, 200, moduleLanguage, jsType);
      if (path === '/module-theme.css') return respond(res, 200, moduleTheme, staticTypes['.css']);
      if (path === '/material-controls.css') return respond(res, 200, materialTheme, staticTypes['.css']);
      if (path === '/material-controls.js') return respond(res, 200, materialControls, jsType);
      const uiAsset = uiAssets.get(path);
      if (uiAsset) return respond(res, 200, await readFile(join(app, 'node_modules', uiAsset)), staticTypes[extname(path)]);
      if (path === '/model.js') return respond(res, 200, model, jsType);
      if (path === '/bridge.js') return respond(res, 200, bridge, jsType);
      if (path === '/ui/xlsx.js') {
        workbookScript ??= (await readFile(join(root, files.tagihan), 'utf8'))
          .match(/<script>(\/\*! xlsx\.js[\s\S]*?)<\/script>/)?.[1];
        if (!workbookScript) return respond(res, 404, '', jsType);
        return respond(res, 200, workbookScript, jsType);
      }
      if (path === '/api/summary') return json(res, 200, permittedSummary(await asActor({id:0,username:'system:monitoring'},summary),user));
      if (path === '/api/data') {
        if (!monitorUrl) return json(res, 503, { error: 'The infrastructure collector is not configured.', topology, topologyLeaseDiscovery });
        try {
          const data = await monitor();
          if (typeof data.error === 'string' && /AuthError|\b401\b|\b403\b/.test(data.error)) {
            data.error = 'MikroTik rejected REST authentication. Check the collector account.';
          }
          return json(res, 200, { ...data, topology, topologyLeaseDiscovery });
        } catch {
          const startupErrors:Partial<Record<CollectorStartup['state'],string>>={
            'missing-router-config':'Router settings are incomplete. Check the collector configuration.',
            'python-unavailable':'Python 3 is unavailable. Check OPS_PYTHON on the portal server.',
            'missing-script':'The Python collector script is missing.',
            'starting':'Starting the infrastructure collector…',
            'port-in-use':'The local collector port is occupied but did not return monitoring data.',
          };
          return json(res, 503, { error: startupErrors[collectorStartup.state] || 'The infrastructure collector did not respond.', topology, topologyLeaseDiscovery });
        }
      }
      if (path === '/api/assets') {
        if (searchParams.get('action') === 'user-history') {
          const gid = searchParams.get('gid') || '';
          const row = Number(searchParams.get('row'));
          const before = Number(searchParams.get('before') || Number.MAX_SAFE_INTEGER);
          if (!gid || !Number.isSafeInteger(row) || row < 1 || !Number.isSafeInteger(before) || before < 1) {
            return json(res, 400, { ok: false });
          }
          if (!records.hasComputerAsset(gid, row)) return json(res, 404, { ok: false });
          return json(res, 200, { ok: true, ...access.assetUserHistory(gid, row, before) });
        }
        if (!['sheets', 'list'].includes(searchParams.get('action') || '')) return json(res, 400, { ok: false });
        if (searchParams.get('action')==='sheets'&&searchParams.get('add')==='1') {
          if(!allowed(user,'aset','edit'))return json(res,403,{ok:false,error:'Access denied.'});
          if(records.ready())return json(res,200,{ok:true,sheets:assetAddTargets(records)});
          const catalog=await assetSource(new URLSearchParams({action:'sheets'}));
          const sheets=Array.isArray(catalog.sheets)?catalog.sheets:[];
          return json(res,catalog.ok?200:502,{ok:catalog.ok,sheets:sheets.filter(sheet=>sheet.gid!==agentGroup&&!sheet.readonly)
            .map(sheet=>({gid:String(sheet.gid),categoryGid:String(sheet.gid),category:sheet.name,ownership:'',types:[]}))});
        }
        const result=await assetSource(searchParams);
        if(!allowed(user,'aset','edit')&&Array.isArray(result.headers)&&Array.isArray(result.rows)){
          const secret=result.headers.map((name:string)=>/pass|kata sandi|admin router|token|secret|credential|\bpin\b/i.test(name));
          result.rows=result.rows.map((row:{row:number;v:string[]})=>({...row,v:row.v.map((value,i)=>secret[i]?'':value)}));
          result.readonly=true;
        }
        return json(res,200,result);
      }
      if (path === '/api/outlet-records') {
        if (!records.ready()) return json(res, 503, { ok: false, error: 'Outlet database has not been imported.' });
        const { source, changes } = records.outletData();
        const canEdit=allowed(user,'outlet','edit');
        return json(res,200,{source:formatOutletSource(canEdit?source:{...source,pos:[],posLocked:true}),
          changes:changes.map(change=>{
            if(change.action==='delete')return {code:change.code,action:change.action,fields:{}};
            const fields={...change.fields};
            if(typeof fields.pos==='string')fields.pos=formatPostalCode(fields.pos);
            if(!canEdit)delete fields.logins;
            return {...change,fields};
          })});
      }
      if (path === '/api/billing-sync') {
        if (!records.ready()) return json(res,503,{ok:false});
        const preview=billing.syncPreview(searchParams.get('month')||'',searchParams.get('vendor')||'');
        return json(res,preview?200:400,preview||{ok:false});
      }
      if (path === '/api/billing-summary') {
        const month=searchParams.get('month');
        const from=searchParams.get('from')??month, to=searchParams.get('to')??month;
        if(from===null && to===null)return json(res,200,{months:billing.monthly()});
        const valid=/^20\d{2}-(0[1-9]|1[012])$/;
        if(!from||!to||!valid.test(from)||!valid.test(to)||from>to)return json(res,400,{ok:false});
        return json(res,200,{lines:billing.detail(from,to)});
      }
      if (path === '/api/billing' || path === '/api/billing-directory') {
        if (!records.ready()) return json(res,503,{ok:false});
        return json(res,200,path==='/api/billing'?{bills:billing.list()}:billing.directorySnapshot());
      }
      if (path === '/api/outlet-assets') {
        const code = searchParams.get('code') || '';
        if (!/^\d{3,}$/.test(code) || !records.ready() || !records.outlets().has(code)) return json(res, 404, { ok: false });
        return json(res, 200, {assets:allowed(user,'aset')?operations.outletAssets(code):[], bills:allowed(user,'tagihan')?billing.list(code):[]});
      }
      if (path === '/api/outlet-master') {
        return records.ready() ? json(res, 200, { outlets: records.outletMaster() })
          : json(res, 503, { ok: false, error: 'Outlet master has not been imported.' });
      }
      if (path === '/api/attention/history') {
        const before = searchParams.get('before');
        if (before !== null && (!Number.isSafeInteger(Number(before)) || Number(before) < 1)) return json(res, 400, { ok: false });
        const result=operations.history(before === null ? undefined : Number(before));
        return json(res,200,{...result,entries:result.entries.filter(entry=>allowed(user,attentionModule[entry.item.source]))});
      }
      const id = /^\/modul\/([a-z]+)\/$/.exec(path)?.[1];
      if (id && Object.hasOwn(files, id)) {
        const page=(await legacyPage(root,id,records.ready())).replace(`data-module="${id}"`,
          `data-module="${id}" data-can-edit="${allowed(user,id,'edit')}" data-billing-access="${allowed(user,'tagihan')}" data-guest="${user===guest}"`);
        return respond(res,200,page,htmlType);
      }
      const file = /^\/static\/([a-z]+\.(?:css|js|png|json))$/.exec(path)?.[1];
      if (file) return respond(res, 200, await readFile(join(app, 'infrastructure', file)), staticTypes[extname(file)]);
      if (path === '/modul/outlet/logo.png' || path === '/modul/outlet/assets/logo.png') {
        return respond(res, 200, await readFile(join(root, 'Outlet/logo.png')), 'image/png');
      }
    }
    if(req.method==='POST'&&['/api/logout','/api/access/role','/api/access/user','/api/departments','/api/password','/api/shift-schedule','/api/audit/restore-asset'].includes(path)){
      if(!req.headers['content-type']?.startsWith('application/json'))return json(res,403,{ok:false});
      if(path==='/api/logout'){
        access.logout(token);res.setHeader('Set-Cookie',sessionCookie('',0));
        return json(res,200,{ok:true});
      }
      const body=await requestBody(req).catch(()=>null);
      if(!body||typeof body!=='object'||Array.isArray(body))return json(res,400,{ok:false});
      if (path === '/api/audit/restore-asset') {
        if (!Number.isSafeInteger(body.auditId) || body.auditId < 1) return json(res,400,{ok:false,message:'Invalid deletion record.'});
        const result = records.restoreAsset(body.auditId,(gid,row)=>access.audit('aset','restore',`Category ${gid} / row ${row}`,
          {'Deletion entry':body.auditId}));
        if (!result.ok) return json(res,result.status,{ok:false,message:result.message});
        assetChecked=0;
        return json(res,200,result);
      }
      if(path==='/api/access/role'){
        const ok=access.saveRole(body);return json(res,ok?200:400,{ok});
      }
      if(path==='/api/access/user'){
        const ok=await access.saveUser(body,user);return json(res,ok?200:400,{ok});
      }
      if(path==='/api/departments'){
        const users=body.action==='assign'&&(typeof body.departmentId==='number'||typeof body.sourceDepartment==='string')
          ? await assetUsersForDepartments() : undefined;
        const message=access.saveDepartment(body,users);
        return json(res,message?400:200,{ok:!message,message});
      }
      if(path==='/api/password'){
        const ok=await access.changePassword(user,body.current,body.next);
        if(ok)res.setHeader('Set-Cookie',sessionCookie('',0));
        return json(res,ok?200:400,{ok});
      }
      const doc=body.document;
      const bounded=(value:unknown,max:number)=>typeof value==='string'&&value.length<=max;
      if(!doc||!Array.isArray(doc.people)||!doc.people.length||doc.people.length>40||
          doc.people.some((p:Record<string,unknown>)=>!p||!bounded(p.name,100)||!bounded(p.anchor,10)||
            (p.anchor!==''&&!/^20\d{2}-\d{2}-\d{2}$/.test(String(p.anchor))))||
          !bounded(doc.pola,300)||!bounded(doc.jam,12)||!bounded(doc.alamat,1500)||!bounded(doc.hol,20000)||
          typeof doc.cuti!=='boolean')return json(res,400,{ok:false});
      const document=JSON.stringify({people:doc.people.map(({name,anchor}:{name:string;anchor:string})=>({name,anchor})),
        pola:doc.pola,jam:doc.jam,alamat:doc.alamat,hol:doc.hol,cuti:doc.cuti});
      const before=db.prepare('SELECT document FROM shift_schedule WHERE user_id=1').get();
      if((before?.document||null)!==body.previous)return json(res,409,{ok:false});
      db.prepare('INSERT INTO shift_schedule VALUES(1,?) ON CONFLICT(user_id) DO UPDATE SET document=excluded.document').run(document);
      return json(res,200,{ok:true});
    }
    if (req.method === 'POST' && ['/api/activity', '/api/outlets', '/api/assets', '/api/outlet-records', '/api/attention', '/api/organization','/api/billing','/api/billing-sync','/api/billing-lookup'].includes(path)) {
      const expected = path === '/api/assets' || path === '/api/outlet-records' ? 'text/plain' : 'application/json';
      const origin = req.headers.origin;
      if (!req.headers['content-type']?.startsWith(expected) ||
          (origin && new URL(origin).host !== req.headers.host)) return json(res, 403, { ok: false });
      const body = await requestBody(req).catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { ok: false });
      if(path==='/api/billing-lookup'){
        const result=billing.publishLookup(body.units);
        return json(res,result.ok?200:400,result);
      }
      if (path === '/api/billing-sync') {
        if(!records.ready())return json(res,503,{ok:false});
        const result=billing.syncPhones(body);
        return json(res,result.ok?200:409,result);
      }
      if (path === '/api/billing') {
        if (!records.ready()) return json(res,503,{ok:false});
        const result=billing.save(body);
        return json(res,result.ok?200:400,result);
      }
      if (path === '/api/organization') {
        const result = operations.organization.save(body);
        return json(res, result.status, result.body);
      }
      if (path === '/api/attention') {
        if (typeof body.id !== 'string' || !body.id || body.id.length > 240 ||
            (body.picId === undefined ? typeof body.pic !== 'string' || body.pic.length > 80 :
              body.picId !== '' && !operations.organization.read().members.some(member => member.id === body.picId)) ||
            (body.status !== undefined && !handlingStatuses.includes(body.status as typeof handlingStatuses[number])) ||
            (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 1200)) ||
            (body.version !== undefined && (!Number.isSafeInteger(body.version) || Number(body.version) < 0))) {
          return json(res, 400, { ok: false });
        }
        const issue=operations.attention().find(item=>item.id===body.id);
        if(!issue||!allowed(user,attentionModule[issue.source],'edit'))return json(res,403,{ok:false});
        const result = operations.updateAttention(body.id, typeof body.pic === 'string' ? body.pic.trim() : '',
          body.status as typeof handlingStatuses[number] | undefined, (body.notes as string | undefined)?.trim(),
          body.version as number | undefined, body.picId as string | undefined);
        return json(res, result === 'saved' ? 200 : result === 'conflict' ? 409 : 404, { ok: result === 'saved' });
      }
      if (path === '/api/outlet-records') return json(res, records.ready() ? 200 : 503,
        records.ready() ? records.outletWrite(body) : { ok: false, error: 'Outlet belum diimpor.' });
      if (path === '/api/activity') {
        if (!events.includes(body.kind) || !/^[\da-f-]{36}$/i.test(body.id)) return json(res, 400, { ok: false });
        if(!allowed(user,activityModule[body.kind]))return json(res,403,{ok:false});
        db.prepare('INSERT OR IGNORE INTO activity VALUES (?, ?, ?)').run(body.id, body.kind, jakartaDate.format(new Date()));
        return json(res, 200, { ok: true });
      }
      if (path === '/api/outlets') {
        if (outletUrl || records.ready()) return json(res, 200, { ok: true });
        const { total, active, upcoming, inactive } = body;
        if (![total, active, upcoming, inactive].every(v => Number.isSafeInteger(v) && v >= 0 && v <= 100000) ||
            active + upcoming + inactive !== total) return json(res, 400, { ok: false });
        save('outlets', { total, active, upcoming, inactive });
        access.audit('outlet','update','Outlet counts',{total,active,upcoming,inactive});
        return json(res, 200, { ok: true });
      }
      if (!['add', 'update', 'delete'].includes(body.action)) return json(res, 400, { ok: false });
      const result = await assetSource(new URLSearchParams(), body);
      if (result.ok) {
        assetChecked = 0;
        if(!records.ready()){
          const proposed=Array.isArray(body.data)?body.data:[], original=Array.isArray(body.orig)?body.orig:[];
          access.audit('aset',String(body.action),`Category ${String(body.gid||'')} / row ${String(body.row||result.row||'')}`,
            {changedColumns:proposed.flatMap((value,index)=>value!==original[index]?[index+1]:[])});
        }
        try { operations.assetWrite(body); } catch { console.error('Asset trend update failed.'); }
      }
      return json(res, 200, result);
    }
    return json(res, 404, { ok: false, message: 'Halaman tidak ditemukan' });
    });
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (path.startsWith('/api/')) return json(res, 503, { ok: false, message: 'Sumber belum tersedia atau tidak dapat dijangkau' });
    return json(res, missing ? 404 : 500, { ok: false, message: missing ? 'Berkas tidak ditemukan' : 'Modul gagal dimuat' });
  }
});

const port = Number(process.env.OPS_PORT || 3000);
server.on('error', async (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EADDRINUSE') {
    console.error('Orins IT gagal dijalankan.', error.message);
    process.exitCode = 1;
    return;
  }
  const address = portalUrl(portalProbeHost(host), port);
  try {
    const response = await fetch(address, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    if (response.ok && /<title>(?:Operations Modules|Summary Board) · Orins (?:IT|Ops)<\/title>/.test(await response.text())) {
      console.log(`Orins IT sudah berjalan. Buka ${address}`);
      return;
    }
  } catch {
    // A different service may be listening without serving HTTP.
  }
  console.error(`Port ${port} sedang dipakai aplikasi lain. Ubah OPS_PORT di .env lalu jalankan npm.cmd start lagi.`);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log(`Orins IT: ${portalUrl(portalProbeHost(host), address.port)}`);
  const stopInventory = watchInventory(monitorUrl, topology, undefined, topologyLeaseDiscovery);
  if (stopInventory) server.once('close', stopInventory);
  if (!import.meta.main) return;
  const stopCollector = superviseCollector(monitorUrl,collectorStartup);
  const sample = () => {
    try {
      operations.inventory();
      operations.openings();
    } catch { console.error('Operations trend update failed.'); }
  };
  sample();
  const samples = setInterval(sample, 30000).unref();
  // The reference collector starts its device threads before the first RouterOS snapshot.
  const started=Date.now();
  let nextPoll:NodeJS.Timeout;
  const pollNetwork=async()=>{
    const network=await summarizeNetwork().catch(()=>null);
    if(!server.listening)return;
    const warming=network?.status!=='live' && Date.now()-started<30000;
    nextPoll=setTimeout(pollNetwork,warming?2500:30000).unref();
  };
  nextPoll=setTimeout(pollNetwork,1000).unref();
  server.once('close',()=>{clearInterval(samples);clearTimeout(nextPoll);});
  if (!stopCollector) return;
  const shutdown = () => {
    stopCollector();
    server.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.once('close', () => {
    stopCollector();
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
  });
});
