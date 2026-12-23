import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { AssetSheet } from './records.ts';

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
export const computerCategory = (name: string) => /^(?:pc(?:and)?laptops?|pc|laptops?)$/.test(key(name));
export function macKey(value = '') {
  const mac = value.trim().toLowerCase().replace(/[:.\-]/g, '');
  return /^[0-9a-f]{12}$/.test(mac) && mac !== '000000000000' && !(parseInt(mac[1], 16) & 1) ? mac : '';
}
export const macColumn = (headers: string[]) => headers.findIndex(name => /^(?:mac|macaddress|alamatmac)$/.test(key(name)));
export const serialColumn = (headers: string[]) => headers.findIndex(name => /^(?:serialnumber|serial|sn|nomorseri)$/.test(key(name)));
export const hostnameColumn = (headers: string[]) => headers.findIndex(name => /^(?:hostname|computername|compname|pcname|namakomputer|namapc)$/.test(key(name)));
export const assetUserField = (name: string) => /^(?:user|username|namauser|pengguna|namapengguna)$/.test(key(name));
export const assetDepartmentField = (name: string) => /^(?:department|departemen|departement)$/.test(key(name));
export const assetIdentity = (name: string) => name.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase();
export type AssetUser = { name: string; departments: Map<string,string> };
export function assetUserColumns(headers: string[]) {
  return {
    users: headers.flatMap((name,index)=>assetUserField(name)?[index]:[]),
    departments: headers.flatMap((name,index)=>assetDepartmentField(name)?[index]:[]),
  };
}
export function collectAssetUsers(users: Map<string,AssetUser>, cells: string[], columns: ReturnType<typeof assetUserColumns>) {
  const read = (column: number) => {
    const value = cells[column]?.trim().replace(/\s+/g, ' ') || '';
    return /^(?:[-–—]+|n\/?a|none|null|unknown|unassigned)$/i.test(value) ? '' : value;
  };
  const departments = columns.departments.map(read).filter(Boolean);
  for (const column of columns.users) {
    const name = read(column);
    if (!name) continue;
    const id = assetIdentity(name);
    const user = users.get(id) ?? { name, departments: new Map<string,string>() };
    for (const department of departments) {
      const normalized = assetIdentity(department);
      if (!user.departments.has(normalized)) user.departments.set(normalized,department);
    }
    users.set(id,user);
  }
}
export const omadaIpColumn = 'Omada IP';
export const omadaMacColumn = 'Omada MAC';
export const omadaColumns = new Set([omadaIpColumn, omadaMacColumn]);

export function normalizeHostname(value: unknown) {
  if (typeof value !== 'string') return '';
  const hostname = value.trim().toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname.length > 253 || isIP(hostname) ||
      /^(?:unknown|none|null|localhost|default|na|n\/a)$/.test(hostname)) return '';
  return hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? hostname : '';
}

export function computerColumns(name: string, headers: string[], calc: boolean[]) {
  if (!computerCategory(name)) return;
  const add = (label: string, index: number, calculated = false) => {
    if (index !== -1) return;
    headers.push(label);
    calc.push(calculated);
  };
  add('Serial Number', serialColumn(headers));
  add('User', headers.findIndex(assetUserField));
  add('Department', headers.findIndex(assetDepartmentField));
  add('MAC Address', macColumn(headers));
  const host = hostnameColumn(headers);
  if (host < 0) add('Hostname', host);
  else headers[host] = 'Hostname';
  for (const name of omadaColumns) add(name, headers.indexOf(name), true);
}

type OmadaClient = { hostname: string; ip: string; mac: string };
const shortHostname = (value: string) => value.split('.', 1)[0];

export function omadaClientsByHostname(clients: unknown) {
  const addresses = new Map<string, OmadaClient | null>();
  if (!Array.isArray(clients)) return addresses;
  for (const client of clients) {
    const hostname = normalizeHostname(client?.hostname) || normalizeHostname(client?.hostName);
    if (!hostname) continue;
    const mac = typeof client?.mac === 'string' ? macKey(client.mac) : '';
    const ip = typeof client?.ip === 'string' && isIP(client.ip.trim()) ? client.ip.trim() : '';
    const name = shortHostname(hostname);
    const previous = addresses.get(name);
    // Duplicate entries across sites are acceptable only for the same client and addresses.
    if (previous === undefined) addresses.set(name, {hostname, ip, mac});
    else if (!previous || !mac || previous.mac !== mac || previous.ip !== ip ||
        (previous.hostname.includes('.') && hostname.includes('.') && previous.hostname !== hostname)) addresses.set(name, null);
    else if (hostname.includes('.')) addresses.set(name, {hostname, ip, mac});
  }
  return addresses;
}

export function withOmadaAddresses<T extends Pick<AssetSheet, 'headers' | 'rows'> & { rev: string; unchanged: boolean }>(
  sheet: T, clients: ReturnType<typeof omadaClientsByHostname>, previous?: string,
) {
  const host = hostnameColumn(sheet.headers), ip = sheet.headers.indexOf(omadaIpColumn), mac = sheet.headers.indexOf(omadaMacColumn);
  const hostnames = sheet.rows.map(row => normalizeHostname(row.v[host]));
  const counts = new Map<string, number>();
  for (const hostname of hostnames) {
    if (!hostname) continue;
    const name = shortHostname(hostname);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const addresses = hostnames.map(hostname => {
    const name = shortHostname(hostname);
    const client = counts.get(name) === 1 && clients.get(name);
    if (!client || (hostname.includes('.') && client.hostname.includes('.') && hostname !== client.hostname)) return ['', ''];
    return [client.ip, client.mac.match(/../g)?.join(':').toUpperCase() || ''];
  });
  const rev = sheet.rev + ':' + createHash('sha256').update(JSON.stringify(addresses)).digest('hex');
  return { ...sheet, rev, unchanged: rev === previous, rows: rev === previous ? [] : sheet.rows.map((row, index) => {
    const v = [...row.v];
    v[ip] = addresses[index][0];
    v[mac] = addresses[index][1];
    return { ...row, v };
  }) };
}
