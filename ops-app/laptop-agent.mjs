import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const agentGroup = 'windows-laptop-agents';
const agentName = 'Windows Laptop Agents';
const headers = ['Hostname', 'Manufacturer', 'Model', 'Serial Number', 'Operating System',
  'Windows Build', 'Processor', 'RAM (GB)', 'Storage (GB)', 'Last Report (WIB)', 'MAC Address'];
const reportClock = new Intl.DateTimeFormat('en-GB', {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'});
const text = (value, length) => typeof value === 'string' && value.length <= length;
const capacity = value => Number.isSafeInteger(value) && value >= 0;

export function agentPortal(value) {
  const url = new URL(value);
  const privateIp = /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|127\.)/.test(url.hostname)
    && /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && privateIp)) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use a portal origin with HTTPS, or a private IPv4 address with HTTP.');
  }
  return url.origin;
}

function reportedCells(data, receivedAt) {
  if (data?.schemaVersion !== 1 || !text(data.hostname,63) || !text(data.manufacturer,160) ||
      !text(data.model,160) || !text(data.serialNumber,160) || !text(data.os?.name,160) ||
      !text(data.os?.version,48) || !text(data.os?.build,24) || !capacity(data.memoryBytes) ||
      !Array.isArray(data.processors) || data.processors.length > 16 || !data.processors.every(v=>text(v,220)) ||
      !Array.isArray(data.storage) || data.storage.length > 32 ||
      !data.storage.every(d=>d && text(d.model,200) && capacity(d.sizeBytes))) return null;
  const gb = bytes => String(Math.round(bytes / 2 ** 30 * 10) / 10);
  return [
    data.hostname.toUpperCase(), data.manufacturer, data.model, data.serialNumber, data.os.name,
    [data.os.version,data.os.build].filter(Boolean).join(' / '), data.processors.join(' / '),
    gb(data.memoryBytes), data.storage.map(d=>[d.model,gb(d.sizeBytes)].filter(Boolean).join(' · ')).join(' / '),
    reportClock.format(receivedAt),
    Array.isArray(data.macAddresses)?data.macAddresses.filter(m=>typeof m==='string'&&/^(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(m)).slice(0,8).join(', '):'',
  ];
}

export class LaptopAgents {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS laptop_agent (
      id TEXT UNIQUE NOT NULL, hostname TEXT UNIQUE NOT NULL, secret TEXT NOT NULL,
      last_signed INTEGER NOT NULL DEFAULT 0, received INTEGER, cells TEXT
    ) STRICT`);
  }

  enroll(hostname, portal) {
    const host = hostname.trim().toUpperCase();
    if (!/^[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?$/.test(host)) throw new Error('Invalid Windows computer name.');
    const origin = agentPortal(portal);
    const secret = randomBytes(32).toString('hex');
    const {id} = this.db.prepare(`INSERT INTO laptop_agent(id,hostname,secret) VALUES(?,?,?)
      ON CONFLICT(hostname) DO UPDATE SET secret=excluded.secret,last_signed=0 RETURNING id`).get(randomUUID(),host,secret);
    return {id,hostname:host,secret,portal:origin};
  }

  accept({id, stamp, signature, payload}, now = Date.now()) {
    if (typeof id !== 'string' || !/^[a-f\d-]{36}$/.test(id) || typeof stamp !== 'string' ||
        !/^\d{13}$/.test(stamp) || typeof signature !== 'string' || !/^[a-f\d]{64}$/.test(signature) ||
        !text(payload,64_000) || !payload || Math.abs(now-Number(stamp))>300_000) return 401;
    const device=this.db.prepare('SELECT hostname,secret,last_signed FROM laptop_agent WHERE id=?').get(id);
    if (!device) return 401;
    const expected = createHmac('sha256', Buffer.from(device.secret,'hex')).update(id+'\n'+stamp+'\n'+payload).digest();
    if (!timingSafeEqual(expected,Buffer.from(signature,'hex'))) return 401;
    if (Number(stamp)<=device.last_signed) return 409;
    let data;
    try { data=JSON.parse(payload); } catch { return 400; }
    const cells=reportedCells(data,now);
    if (!cells || cells[0]!==device.hostname) return 400;
    const change=this.db.prepare(`UPDATE laptop_agent SET last_signed=?, received=?, cells=?
      WHERE id=? AND last_signed<? AND secret=?`).run(Number(stamp),now,JSON.stringify(cells),id,Number(stamp),device.secret);
    return change.changes ? 200 : 409;
  }

  summary() {
    const {count}=this.db.prepare('SELECT COUNT(*) AS count FROM laptop_agent WHERE cells IS NOT NULL').get();
    return {gid:agentGroup,name:agentName,count};
  }

  list(previous) {
    const data=this.db.prepare('SELECT rowid AS row,cells,received FROM laptop_agent WHERE cells IS NOT NULL ORDER BY hostname').all();
    const rev=createHash('sha256').update(JSON.stringify(data)).digest('hex');
    return {ok:true,name:agentName,headers,calc:headers.map(()=>true),readonly:true,rev,unchanged:rev===previous,
      rows:rev===previous?[]:data.map(r=>({row:r.row,v:headers.map((_,i)=>JSON.parse(r.cells)[i]||'')}))};
  }
}
