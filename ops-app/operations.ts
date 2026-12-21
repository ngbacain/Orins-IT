import type { DatabaseSync } from 'node:sqlite';
import type { AttentionHistory, AttentionItem, HandlingStatus, ITMember, OperationsDay } from './model.ts';
import { outletOperatingStatus, parseOutletDate } from './model.ts';
import { Organization } from './organization.ts';
import { outletCode, Records } from './records.ts';

type Finding = Omit<AttentionItem, 'firstSeen' | 'stale' | 'status' | 'notes' | 'version' | 'picId' | 'picRoles'>;
type AssetSheet = Extract<ReturnType<Records['assetList']>, { ok: true }>;
type NetworkData = {
  ts?: number; isp?: Record<string, { state: string; name?: string }>;
  failover?: { from?: string; to?: string; status?: string; since?: number; vlans?: string[]; clients?: number };
  vlans?: { pref?: string; eff?: string; label?: string }[];
  alerts?: { level?: string; text?: string }[];
};

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayMs = 86400000;
export const assetAttentionStatus = /^(in repair|dalam servis)$/i;
const serviceComplete = /^(good|ok|available|active|staged|in stock|deployed|in use|working|baik|normal|aktif|siap pakai|terpakai|digunakan|dipakai|terpasang|disiapkan|stok)$/i;
const clean = (value?: string) => (value || '').trim();
const meaningful = (value?: string) => Boolean(clean(value) && !/^(?:-|–|—|n\/?a|tbd)$/i.test(clean(value)));
const href = (module: string, filters: Record<string, string>) => `#/${module}?${new URLSearchParams(filters)}`;
const heading = (sheet: AssetSheet, pattern: RegExp) => sheet.headers.findIndex(name => pattern.test(name.trim()));

export function outletAssetCode(value: string) {
  const match = /\bMPO[-\s]*(\d{1,3})\b/i.exec(value || '');
  return match ? outletCode(match[0]) : '';
}

export class Operations {
  readonly organization: Organization;
  private readonly db: DatabaseSync;
  private readonly records: Records;
  constructor(db: DatabaseSync, records: Records) {
    this.db = db;
    this.records = records;
    this.organization = new Organization(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS outlet_log (
        id INTEGER PRIMARY KEY, code TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL,
        amount INTEGER, status TEXT NOT NULL, created TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS outlet_log_code ON outlet_log(code,id);
      CREATE TABLE IF NOT EXISTS ops_attention (
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, item TEXT NOT NULL, assigned TEXT,
        first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, state TEXT NOT NULL,
        handling TEXT NOT NULL DEFAULT 'Open', notes TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ops_attention_history (
        seq INTEGER PRIMARY KEY, issue_id TEXT NOT NULL, first_seen TEXT NOT NULL,
        completed_at TEXT NOT NULL, item TEXT NOT NULL, automatic INTEGER NOT NULL,
        UNIQUE(issue_id, first_seen)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ops_trends (
        day TEXT PRIMARY KEY, network_ms INTEGER, failovers INTEGER,
        asset_added INTEGER, asset_repaired INTEGER, asset_pending INTEGER,
        upcoming INTEGER, ready INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ops_network_observation (
        id INTEGER PRIMARY KEY CHECK(id=1), at INTEGER NOT NULL, disrupted INTEGER NOT NULL, failover TEXT NOT NULL
      ) STRICT;
    `);
    const columns = new Set(db.prepare('PRAGMA table_info(ops_attention)').all().map(row => row.name));
    if (!columns.has('handling')) db.exec("ALTER TABLE ops_attention ADD COLUMN handling TEXT NOT NULL DEFAULT 'Open'");
    if (!columns.has('notes')) db.exec("ALTER TABLE ops_attention ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
    if (!columns.has('version')) db.exec("ALTER TABLE ops_attention ADD COLUMN version INTEGER NOT NULL DEFAULT 0");
  }

  private readItem(row: Record<string, unknown>, members: readonly ITMember[]): AttentionItem {
    const item = JSON.parse(String(row.item)) as Finding;
    const assignment = String(row.assigned ?? item.pic);
    const member = members.find(person => `it:${person.id}` === assignment) ??
      members.find(person => person.name.toLowerCase() === assignment.trim().toLowerCase());
    return { ...item, pic: member?.name ?? assignment, picId: member?.id, picRoles: member?.roles,
      firstSeen: String(row.first_seen), stale: row.state === 'stale',
      status: row.handling as HandlingStatus, notes: String(row.notes), version: Number(row.version) };
  }

  private archive(item: AttentionItem, now: string, automatic: boolean) {
    this.db.prepare(`INSERT OR IGNORE INTO ops_attention_history(issue_id,first_seen,completed_at,item,automatic)
      VALUES(?,?,?,?,?)`).run(item.id, item.firstSeen, now, JSON.stringify({ ...item, status: 'Done' }), Number(automatic));
  }

  private reconcile(scope: string, findings: Finding[] | null, now: string) {
    if (!findings) {
      this.db.prepare("UPDATE ops_attention SET state='stale' WHERE scope=? AND state='open'").run(scope);
      return;
    }
    const ids = new Set(findings.map(finding => finding.id));
    const close = this.db.prepare("UPDATE ops_attention SET state='closed', version=version+1 WHERE id=?");
    const save = this.db.prepare(`INSERT INTO ops_attention(id,scope,item,first_seen,last_seen,state) VALUES (?, ?, ?, ?, ?, 'open')
      ON CONFLICT(id) DO UPDATE SET item=excluded.item, last_seen=excluded.last_seen, state='open',
      handling=CASE WHEN ops_attention.state='closed' THEN 'Open' ELSE ops_attention.handling END,
      notes=CASE WHEN ops_attention.state='closed' THEN '' ELSE ops_attention.notes END,
      first_seen=CASE WHEN ops_attention.state='closed' THEN excluded.first_seen ELSE ops_attention.first_seen END`);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const old = this.db.prepare("SELECT * FROM ops_attention WHERE scope=? AND state<>'closed'").all(scope);
      const members = this.organization.read().members;
      for (const row of old) {
        if (ids.has(String(row.id))) continue;
        const item = this.readItem(row, members);
        const retiredAlert = scope === 'assets' && / · (Lost|Broken)$/.test(item.problem);
        if (item.status !== 'Done' && !retiredAlert) this.archive(item, now, true);
        close.run(item.id);
      }
      for (const finding of findings) save.run(finding.id, scope, JSON.stringify(finding), now, now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  network(data: NetworkData | null, now = new Date()) {
    const at = now.toISOString();
    if (!data?.isp || !Number.isFinite(data.ts)) {
      this.reconcile('network', null, at);
      this.db.exec('DELETE FROM ops_network_observation');
      this.reconcile('collector', [{
        id: 'collector:offline', source: 'Infrastructure', severity: 'critical', pic: '',
        problem: 'Infrastructure data unavailable', impact: 'Live router and link status cannot be verified.',
        route: href('infrastruktur', { section: 'top' }),
      }], at);
      return;
    }
    const observedAt = Math.round(Number(data.ts) * 1000);
    const previous = this.db.prepare('SELECT * FROM ops_network_observation WHERE id=1').get();
    if (previous && Number(previous.at) >= observedAt) return;
    this.reconcile('collector', [], at);
    const findings: Finding[] = [];
    const failover = data.failover;
    let disrupted = false;
    for (const [key, link] of Object.entries(data.isp)) {
      if (!['failover', 'gangguan', 'putus'].includes(link.state)) continue;
      disrupted = true;
      const failedOver = failover?.from === key && Boolean(failover.to);
      const labels = failedOver ? failover?.vlans || [] : data.vlans?.filter(row => row.pref === key).map(row => row.label).filter(Boolean) || [];
      const impact = labels.length ? `${failedOver ? 'Rerouted VLANs' : 'VLANs using this link'}: ${labels.join(', ')}` : 'Internet redundancy is reduced.';
      findings.push({ id: `network:link:${key}`, source: 'Infrastructure', pic: '',
        severity: link.state === 'failover' && failover?.status !== 'fail' ? 'warning' : 'critical',
        problem: `${link.name || key} ${link.state === 'failover' ? 'in failover' : 'link degraded'}`,
        impact: failover?.status === 'fail' && failedOver ? `${impact}. Backup traffic is unverified.` : impact,
        route: href('infrastruktur', { section: 'top', link: key }),
      });
    }
    for (const alert of data.alerts || []) {
      const problem = clean(alert.text);
      if (!problem || !['crit', 'warn'].includes(alert.level || '') ||
          /failed over \(default|fault \(probe|down \(interface|^failover is not carrying/i.test(problem)) continue;
      const section = /DHCP/i.test(problem) ? 'vlan' : /CPU|temperature|memory/i.test(problem) ? 'router' : 'traffic';
      findings.push({ id: 'network:alert:' + problem.split(/\d+(?:\.\d+)?%|:\s*\d/)[0].trim().toLowerCase(),
        source: 'Infrastructure', pic: '', severity: alert.level === 'crit' ? 'critical' : 'warning',
        problem, impact: section === 'vlan' ? 'New devices may have trouble obtaining an IP address.' :
          section === 'router' ? 'Router resources are outside their normal range.' : 'Link capacity needs review.',
        route: href('infrastruktur', { section }),
      });
    }
    this.reconcile('network', findings, at);
    const day = dayFormat.format(observedAt);
    const failoverKey = failover?.from && failover.to ? failover.from : '';
    const gap = previous ? observedAt - Number(previous.at) : Infinity;
    const continuous = Boolean(previous && gap <= 75000);
    if (continuous && previous?.disrupted && disrupted) {
      const startOfDay = Date.parse(day + 'T00:00:00+07:00');
      const previousDay = dayFormat.format(Number(previous.at));
      if (previousDay !== day) this.addNetworkDay(previousDay, startOfDay - Number(previous.at), 0);
      this.addNetworkDay(day, observedAt - Math.max(startOfDay, Number(previous.at)), Number(Boolean(failoverKey && previous.failover !== failoverKey)));
    } else {
      this.addNetworkDay(day, 0, Number(Boolean(continuous && failoverKey && previous?.failover !== failoverKey)));
    }
    this.db.prepare('INSERT OR REPLACE INTO ops_network_observation VALUES (1, ?, ?, ?)').run(observedAt, Number(disrupted), failoverKey);
  }

  private addNetworkDay(day: string, elapsed: number, failovers: number) {
    this.db.prepare(`INSERT INTO ops_trends(day,network_ms,failovers) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE SET
      network_ms=COALESCE(network_ms,0)+excluded.network_ms, failovers=COALESCE(failovers,0)+excluded.failovers`).run(day, elapsed, failovers);
  }

  private assetSheets() {
    return this.records.assetSheets().flatMap(({ gid }) => {
      const sheet = this.records.assetList(String(gid));
      return sheet.ok ? [{ ...sheet, gid: String(gid) }] : [];
    });
  }

  relatedAssets(code: string) {
    if (!this.records.ready()) return [];
    return this.assetSheets().flatMap(sheet => {
      const col = heading(sheet, /^(outlet|lokasi|location)$/i);
      const count = sheet.rows.filter(row => outletAssetCode(row.v[col]) === code).length;
      return count ? [{ gid: sheet.gid, name: sheet.name, count }] : [];
    });
  }

  recordOutlet(input: Record<string,unknown>) {
    const {code,kind,detail,amount,status,id} = input;
    if (typeof code !== 'string' || !this.records.ready() || !this.records.outlets().has(code)) return false;
    if (typeof id === 'number' && Number.isSafeInteger(id)) {
      return this.db.prepare(`UPDATE outlet_log SET status=CASE kind WHEN 'Bill' THEN 'Paid' ELSE 'Done' END
        WHERE id=? AND code=? AND status IN ('Unpaid','Open')`).run(id,code).changes === 1;
    }
    if (typeof detail !== 'string' || !detail.trim() || detail.length>180) return false;
    if (kind==='Bill') {
      if (typeof amount!=='number' || !Number.isSafeInteger(amount) || amount<=0 || amount>1e12) return false;
    } else if (kind==='Connection') {
      if (status!=='Online' && status!=='Offline' && status!=='Degraded') return false;
    } else if (kind!=='Ticket') return false;
    this.db.prepare('INSERT INTO outlet_log(code,kind,detail,amount,status,created) VALUES(?,?,?,?,?,?)')
      .run(code,kind,detail.trim(),kind==='Bill'? Number(amount):null,
        kind==='Connection'?String(status):kind==='Bill'?'Unpaid':'Open',new Date().toISOString());
    return true;
  }

  outletView(code: string) {
    const categories = this.relatedAssets(code);
    const log = this.db.prepare('SELECT * FROM outlet_log WHERE code=? ORDER BY id DESC').all(code);
    const issues = this.attention().filter(item => item.id === 'outlet:opening:'+code ||
      (item.source==='Asset Inventory' && outletAssetCode(item.impact)===code));
    return {categories, log, issues};
  }

  inventory(now = new Date()) {
    if (!this.records.ready()) return;
    const findings: Finding[] = [];
    for (const sheet of this.assetSheets()) {
      const state = heading(sheet, /^status$/i);
      const location = heading(sheet, /^(outlet|lokasi|location)$/i);
      const title = heading(sheet, /^(nama(?: aset| perangkat)?|asset(?: name)?|device|perangkat|serial(?: number)?|model)$/i);
      const pic = heading(sheet, /^(pic|penanggung jawab|responsible)$/i);
      if (state < 0) continue;
      for (const row of sheet.rows) {
        const status = clean(row.v[state]);
        if (!assetAttentionStatus.test(status)) continue;
        findings.push({ id: `asset:${sheet.gid}:${row.row}`, source: 'Asset Inventory', pic: clean(row.v[pic]),
          severity: 'warning',
          problem: `${sheet.name} · In repair`,
          impact: [clean(row.v[title]) || `Asset row ${row.row}`, clean(row.v[location])].filter(Boolean).join(' · '),
          route: href('aset', { gid: sheet.gid, v: 'att', row: String(row.row) }),
        });
      }
    }
    this.reconcile('assets', findings, now.toISOString());
    this.db.prepare(`INSERT INTO ops_trends(day,asset_added,asset_repaired,asset_pending) VALUES (?,0,0,?)
      ON CONFLICT(day) DO UPDATE SET asset_added=COALESCE(asset_added,0), asset_repaired=COALESCE(asset_repaired,0),
      asset_pending=excluded.asset_pending`).run(dayFormat.format(now), findings.length);
  }

  assetWrite(body: Record<string, unknown>, now = new Date()) {
    if (!this.records.ready() || body.action === 'delete') return;
    const added = Number(body.action === 'add');
    const sheet = this.records.assetList(String(body.gid ?? ''));
    if (!sheet.ok) return;
    const col = heading(sheet, /^status$/i);
    const repaired = Number(body.action === 'update' && col >= 0 && Array.isArray(body.orig) && Array.isArray(body.data) &&
      assetAttentionStatus.test(clean(body.orig[col])) && serviceComplete.test(clean(body.data[col])));
    if (!added && !repaired) return;
    this.db.prepare(`INSERT INTO ops_trends(day,asset_added,asset_repaired) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE SET
      asset_added=COALESCE(asset_added,0)+excluded.asset_added,
      asset_repaired=COALESCE(asset_repaired,0)+excluded.asset_repaired`).run(dayFormat.format(now), added, repaired);
  }

  openings(now = new Date()) {
    if (!this.records.ready()) return;
    const { source, changes } = this.records.outletData();
    const overrides = new Map(changes.map(change => [change.code, change.fields]));
    const header = source.info.findIndex(row => row.includes('Outlet') && row.includes('Alamat'));
    const column = source.info[header];
    const info = new Map(source.info.slice(header + 1).map(row => [outletCode(row[column.indexOf('Outlet')] || ''), row]));
    const hours = new Map(source.jam.map(row => [outletCode(row[0] || ''), row.slice(1, 5)]));
    const supervisors = new Map<string, string>();
    let owner = '';
    for (const row of source.spv) {
      const group = /SPV\s*\d+\s*\/\s*(.+)/i.exec(row[0] || '');
      if (group) { owner = group[1].trim(); continue; }
      if (meaningful(row[4]) && !/^nama sa$/i.test(row[4])) owner = row[4].trim();
      const code = outletCode(row[3] || '');
      if (code && owner) supervisors.set(code, owner);
    }
    const findings: Finding[] = [];
    const today = dayFormat.format(now);
    let upcoming = 0;
    let ready = 0;
    for (const [code, outlet] of this.records.outlets()) {
      const date = parseOutletDate(outlet.open);
      if (outletOperatingStatus(outlet.status, date, today) !== 'Upcoming') continue;
      const days = (Date.parse(date) - Date.parse(today)) / dayMs;
      if (date && (days < 1 || days > 14)) continue;
      if (date) upcoming++;
      const fields = overrides.get(code) || {};
      const address = fields.alamat ?? info.get(code)?.[column.indexOf('Alamat')];
      const schedule = fields.jam as { wd: string[]; we: string[] } | null | undefined;
      const values = schedule ? [...schedule.wd, ...schedule.we] :
        Object.hasOwn(fields, 'jam') ? [] : hours.get(code) || [];
      const hasHours = (index: number) => /24\s*jam/i.test(values[index] || '') ||
        [values[index], values[index + 1]].every(value => /^(?:[01]?\d|2[0-4]):[0-5]\d/.test(clean(value)));
      const pic = clean(String(fields.sa ?? supervisors.get(code) ?? ''));
      const gaps = [!date && 'opening date', !meaningful(String(address ?? '')) && 'address',
        !(hasHours(0) && hasHours(2)) && 'operating hours', !meaningful(pic) && 'area supervisor'].filter(Boolean);
      if (date && !gaps.length) ready++;
      findings.push({ id: `outlet:opening:${code}`, source: 'Outlets', pic: meaningful(pic) ? pic : '',
        severity: gaps.length ? 'warning' : 'planned', problem: outlet.name + ' · Opening readiness',
        impact: [date ? `Opens in ${days} day${days === 1 ? '' : 's'}` : 'Opening date needed',
          gaps.length ? `Missing: ${gaps.join(', ')}` : 'Readiness details complete'].join(' · '),
        route: href('outlet', { code }),
      });
    }
    this.reconcile('outlets', findings, now.toISOString());
    this.db.prepare(`INSERT INTO ops_trends(day,upcoming,ready) VALUES (?,?,?) ON CONFLICT(day)
      DO UPDATE SET upcoming=excluded.upcoming, ready=excluded.ready`).run(today, upcoming, ready);
  }

  updateAttention(id: string, pic: string, status?: HandlingStatus, notes?: string, version?: number, picId?: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare("SELECT * FROM ops_attention WHERE id=? AND state<>'closed' AND handling<>'Done'").get(id);
      if (!row || (version !== undefined && row.version !== version)) {
        this.db.exec('COMMIT');
        return row ? 'conflict' : 'missing';
      }
      const next = { ...row, assigned: picId === undefined ? pic || null : picId ? `it:${picId}` : '',
        handling: status ?? String(row.handling), notes: notes ?? String(row.notes), version: Number(row.version) + 1 };
      this.db.prepare("UPDATE ops_attention SET assigned=?,handling=?,notes=?,version=? WHERE id=?")
        .run(next.assigned, next.handling, next.notes, next.version, id);
      if (next.handling === 'Done') this.archive(this.readItem(next, this.organization.read().members), new Date().toISOString(), false);
      this.db.exec('COMMIT');
      return 'saved';
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  history(before?: number) {
    const rows = this.db.prepare('SELECT * FROM ops_attention_history WHERE seq<? ORDER BY seq DESC LIMIT 21')
      .all(before ?? Number.MAX_SAFE_INTEGER);
    const entries: AttentionHistory[] = rows.slice(0, 20).map(row => ({
      item: JSON.parse(String(row.item)), completedAt: String(row.completed_at), automatic: Boolean(row.automatic),
    }));
    return { entries, next: rows.length > 20 ? Number(rows[19].seq) : null };
  }

  attention(members = this.organization.read().members): AttentionItem[] {
    return this.db.prepare("SELECT * FROM ops_attention WHERE state<>'closed' AND handling<>'Done'").all().map(row => this.readItem(row, members))
      .sort((a, b) => ['critical', 'warning', 'planned'].indexOf(a.severity) - ['critical', 'warning', 'planned'].indexOf(b.severity) ||
      Number(a.stale) - Number(b.stale) || a.firstSeen.localeCompare(b.firstSeen));
  }

  trends(now = new Date()): OperationsDay[] {
    const days = Array.from({ length: 30 }, (_, index) => dayFormat.format(now.getTime() - (29 - index) * dayMs));
    const rows = this.db.prepare('SELECT * FROM ops_trends WHERE day BETWEEN ? AND ?').all(days[0], days.at(-1)!);
    const byDay = new Map(rows.map(row => [row.day, row]));
    const count = (value: unknown) => typeof value === 'number' ? value : null;
    return days.map(day => {
      const row = byDay.get(day);
      return {
        day, disruptionMinutes: row?.network_ms == null ? null : Math.round(Number(row.network_ms) / 6000) / 10,
        failovers: count(row?.failovers), assetsAdded: count(row?.asset_added), assetsRepaired: count(row?.asset_repaired),
        assetsPending: count(row?.asset_pending), upcoming: count(row?.upcoming), ready: count(row?.ready),
      };
    });
  }
}
