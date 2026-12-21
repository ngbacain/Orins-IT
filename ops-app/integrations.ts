import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { formatOutletPhone, outletCode } from './records.ts';
import type { OutletChange } from './records.ts';

export const files: Record<string, string> = {
  infrastruktur: 'ops-app/infrastructure/index.html',
  aset: 'Asset Data.html',
  outlet: 'Outlet/Outlet.html',
  telekomunikasi: 'Form Permintaan Nomor Telekomunikasi.html',
  tagihan: 'Generator Tagihan.html',
  label: 'Label_Aset_Orins_TnJ107.html',
  shift: 'Generator_Jadwal_Support.html',
};

export async function legacyPage(root: string, id: string, sqlite = false) {
  let html = await readFile(join(root, files[id]), 'utf8');
  const replace = (before: string | RegExp, after: string) => {
    if (!html.match(typeof before === 'string' ? new RegExp(escapeRegex(before)) : before)) {
      throw new Error('Kontrak modul berubah: ' + id);
    }
    html = html.replace(before, () => after);
  };
  const localized = id === 'telekomunikasi' || id === 'tagihan' || id === 'label';
  html = html.replace(/<html\b([^>]*)>/i, (_, attributes: string) =>
    `<html${attributes.replace(/\s+lang\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')} lang="${id==='shift'?'id':'en'}" data-module="${id}">`);
  html = html.replace(/<link\b[^>]*\brel\s*=\s*["'](?:shortcut )?icon["'][^>]*>/gi, '');
  replace(/<head(?:\s[^>]*)?>/i, '<head><script src="/bridge.js"></script>' +
    (localized ? '<script type="module" src="/module-language.js"></script>' : ''));
  replace('</head>', '<link rel="icon" type="image/png" sizes="64x64" href="/static/favicon.png?v=2">' +
    '<link rel="stylesheet" href="/module-theme.css"></head>');
  switch (id) {
    case 'infrastruktur':
      html = html
        .replace('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js', '/ui/gsap.js')
        .replace('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/ScrollTrigger.min.js', '/ui/scroll-trigger.js')
        .replace('https://cdn.jsdelivr.net/npm/lenis@1.1.20/dist/lenis.min.js', '/ui/lenis.js')
        .replace('<script type="module" src="/static/motion.js">', '<script src="/ui/motion.js"></script><script type="module" src="/static/motion.js">');
      break;
    case 'aset':
      html = html
        .replace('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js', '/ui/gsap.js')
        .replace('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/ScrollTrigger.min.js', '/ui/scroll-trigger.js')
        .replace('https://cdn.jsdelivr.net/npm/lenis@1.1.13/dist/lenis.min.js', '/ui/lenis.js')
        .replace('https://cdn.jsdelivr.net/npm/motion@11.11.17/dist/motion.js', '/ui/motion.js');
      replace(/const API_URL[^\r\n]+/, "const API_URL='/api/assets';");
      replace(/const TOKEN[^\r\n]+/, "const TOKEN='';");
      if (sqlite) {
        replace('Row deleted from Google Sheet', 'Row deleted from database');
        html = html.replaceAll('Add a header with that exact name in Google Sheets; it appears here after the next sync.', 'Contact an administrator to add that column to the database.');
      }
      break;
    case 'outlet':
      html = html
        .replace('https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js', '/ui/gsap.js')
        .replace('https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/ScrollTrigger.min.js', '/ui/scroll-trigger.js')
        .replace('https://cdn.jsdelivr.net/npm/lenis@1.1.14/dist/lenis.min.js', '/ui/lenis.js')
        .replace('https://cdn.jsdelivr.net/npm/motion@11.11.13/dist/motion.js', '/ui/motion.js');
      break;
    case 'telekomunikasi':
      html = html.replace('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js', '/ui/gsap.js')
        .replace('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/ScrollTrigger.min.js', '/ui/scroll-trigger.js')
        .replace('https://cdn.jsdelivr.net/npm/lenis@1.1.18/dist/lenis.min.js', '/ui/lenis.js');
      replace("P.save('permintaan-nomor-'+nm+'.pdf')",
        "P.save('permintaan-nomor-'+nm+'.pdf');window.opsEvent('form_pdf')");
      break;
    case 'tagihan':
      replace("toast('PDF dibuat: ' + safeName(b.form.label));",
        "window.opsEvent('billing_pdf');toast('PDF dibuat: ' + safeName(b.form.label));");
      replace(/ \+ '\.xlsx'\);(?=\r?\n  await publishBills)/, " + '.xlsx');window.opsEvent('billing_xlsx');");
      break;
    case 'label':
      replace("fit($('pages'));window.print()", "fit($('pages'));window.opsEvent('label_print');window.print()");
      break;
  }
  return html;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function csvRows(input: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      if (quoted && input[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && ch === ',') {
      row.push(field);
      field = '';
    } else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      rows.push([...row, field]);
      row = [];
      field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('CSV tidak lengkap');
  if (row.length || field) rows.push([...row, field]);
  return rows;
}

export async function phoneDirectory(root: string) {
  const result = summarizePhoneDirectory(csvRows((await readFile(join(root, 'Outlet/Phone_Numbers.csv'), 'utf8')).replace(/^\uFEFF/, '')));
  if (!result) throw new Error('Kolom direktori tidak lengkap');
  return result;
}

export function summarizePhoneDirectory(tab: string[][], outletCodes?: ReadonlySet<string>, changes: OutletChange[] = []) {
  const index = tab.findIndex(row => row.includes('Outlet Code') && row.includes('Phone Number'));
  if (index < 0) return null;
  const head = tab[index];
  const code = head.indexOf('Outlet Code');
  const number = head.indexOf('Phone Number');
  const review = head.indexOf('Review');
  if (review < 0) return null;
  const changed = changes.filter(change => change.fields.phones);
  const replacedCodes = new Set(changed.map(change => change.code));
  const records = tab.slice(index + 1).flatMap(row => {
    const key = outletCodes ? outletCode(row[code] || '') : row[code]?.trim();
    if (!row[number]?.trim() || replacedCodes.has(key) || (outletCodes && !outletCodes.has(key))) return [];
    return [{ code: key, num: row[number], review: /check/i.test(row[review] || '') }];
  });
  for (const change of changed) {
    if (!outletCodes || outletCodes.has(change.code)) {
      for (const phone of change.fields.phones || []) records.push({ code: change.code, num: phone.num, review: phone.review });
    }
  }
  return {
    numbers: new Set(records.map(row => formatOutletPhone(row.num).replace(/\D/g, '').replace(/^62/, '0')).filter(Boolean)).size,
    outlets: new Set(records.map(row => row.code).filter(Boolean)).size,
    review: records.filter(row => row.review).length,
  };
}
