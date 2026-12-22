import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { userInfo } from 'node:os';
import { Access, asActor } from './access.ts';
import { baseOutlets, Records } from './records.ts';
import type { AssetSheet, OutletDataset } from './records.ts';

const app = import.meta.dirname;
const database = process.env.OPS_DB || join(app, 'data', 'ops.sqlite');
if (database === ':memory:') throw new Error('Impor memerlukan file SQLite.');
mkdirSync(dirname(database), { recursive: true });
const db = new DatabaseSync(database);
db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
const records = new Records(db, database);
const access=new Access(db);

async function fetchSource(url: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (response.ok) return response;
    } catch {
      // Retry once before treating the import as incomplete.
    }
  }
  throw new Error('Salah satu sumber impor tidak merespons.');
}

async function assets() {
  if(!process.env.OPS_ASSETS_URL)throw Error('Isi OPS_ASSETS_URL untuk impor aset, atau pulihkan backup SQLite.');
  const source=async(params:Record<string,string>)=>{
    const url=new URL(process.env.OPS_ASSETS_URL!);
    url.searchParams.set('token',process.env.OPS_ASSETS_TOKEN||'');
    for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
    return fetchSource(url.href);
  };
  const list = await (await source({action:'sheets'})).json();
  if (!list.ok || !Array.isArray(list.sheets) || !list.sheets.length) throw new Error('Daftar kategori aset tidak dapat dimuat.');
  const result: AssetSheet[] = [];
  for (let i = 0; i < list.sheets.length; i += 3) {
    const batch = await Promise.all(list.sheets.slice(i, i + 3).map(async (entry: { gid: string; name: string; count?: number }) => {
      const gid = String(entry.gid);
      const file = await source({action:'list',gid,rev:''});
      const sheet = await file.json();
      if (!sheet.ok || !Array.isArray(sheet.headers) || !Array.isArray(sheet.rows) ||
          (typeof entry.count === 'number' && entry.count !== sheet.rows.length)) throw new Error('Jumlah baris kategori aset tidak sesuai.');
      return {
        gid, name: String(sheet.name ?? entry.name), headers: sheet.headers.map(String),
        calc: sheet.headers.map((_: unknown, index: number) => Boolean(sheet.calc?.[index])),
        readonly: Boolean(sheet.readonly),
        rows: sheet.rows.map((row: { row: string | number; v: unknown[] }) => ({
          row: Number(row.row), v: row.v.map(value => String(value ?? '')),
        })),
      } satisfies AssetSheet;
    }));
    result.push(...batch);
  }
  return result;
}

async function outlets(): Promise<OutletDataset> {
  if (!process.env.OPS_OUTLET_URL) throw new Error('Isi OPS_OUTLET_URL untuk impor pertama, atau pulihkan backup SQLite.');
  const url = new URL(process.env.OPS_OUTLET_URL);
  url.searchParams.set('action','read');
  const data = await (await fetchSource(url.href)).json();
  if (!data.ok || !['info','jam','spv','phone','pos'].every(key => Array.isArray(data[key]))) {
    throw new Error('Sumber impor Outlet tidak mengembalikan seluruh data.');
  }
  const { info, jam, spv, phone, pos, posLocked } = data;
  return { info, jam, spv, phone, pos, posLocked };
}

try {
  if (records.ready()) throw new Error('SQLite sudah menjadi sumber utama. Impor ulang dibatalkan.');
  const [assetData, outletData] = await Promise.all([assets(), outlets()]);
  const outletCount = baseOutlets(outletData).size;
  const assetCount = assetData.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  if (!assetCount || !outletCount) throw new Error('Data impor kosong.');
  if (!outletData.jam.length || !outletData.spv.length || !outletData.phone.length || !outletData.pos.length) {
    throw new Error('Tab pendukung Outlet kosong; periksa kelengkapannya sebelum memindahkan sumber data.');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = database + '.before-import-' + stamp;
  await backup(db, backupFile);
  asActor({id:0,username:'windows:'+userInfo().username},()=>records.import(assetData,outletData,()=>{
    access.audit('aset','import','Initial inventory',{assets:assetCount,categories:assetData.length});
    access.audit('outlet','import','Initial outlet master',{outlets:outletCount});
  }));
  console.log(`Impor terverifikasi: ${assetCount} aset dalam ${assetData.length} kategori dan ${outletCount} outlet. SQLite sekarang menjadi sumber utama.`);
  console.log(`Cadangan sebelum impor: ${backupFile}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Impor gagal.');
  process.exitCode = 1;
} finally { db.close(); }
