// 09/12: doc lai trang nguon cua quan Da Nang (quan_an_60, cafe_40_argon). Ten quan VA (cau trich hoac dia chi) con tren trang thi gia han ngay doc;
// khong con thi giu ngay cu, menuShelfRows tu bo sau 14 ngay. 05/12 ca 75 quan roi khoi web vi khong ai doc lai nguon tu 21/11.
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {runDanangToolAudit} from './danang-tool-audit.mjs';

const CAFE_DAYS = 30;
export const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const pageText = html => fold(String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(+code)).replace(/&amp;/g, '&'));
const has = (page, part) => part.length >= 5 && page.includes(part);

export function stillListed(row, page) {
 const name = fold(String(row.name).replace(/\(.*?\)/g, ' ').split(/ [–-] /)[0]);
 const address = fold(String(row.address ?? row.address_approx ?? '').split(',')[0].replace(/^Số /, ''));
 return has(page, name) && (has(page, fold(row.source_quote)) || has(page, address));
}

// 18/12 M5 (P0): ten va dia chi con tren trang KHONG chung minh gia con dung. Tim gia thap nhat (va cao nhat neu co) trong doan
// toi da 1500 chu ke tu ten quan va DUNG truoc ten quan khac cung trang; so phai kem don vi (25.000, 25k, 25 nghin) hoac la dau khoang
// "25 - 40.000", nen so nha khong tinh la gia. Thay du thi ghi price_checked_at = gio doc that; khong thay thi bo moc, quan khong len ke kem gia.
const tenTim = row => fold(String(row.name).replace(/\(.*?\)/g, ' ').split(/ [–-] /)[0]);
export function giaTrenTrang(row, page, khac = []) {
 const min = row.price_per_person_min_vnd, max = row.price_per_person_max_vnd, name = tenTim(row);
 if (!Number.isSafeInteger(min) || min < 1000 || min % 1000 || name.length < 5) return false;
 const DV = '( 000|000|k| k| ngan| nghin)', co = (doan, v) => new RegExp('(^| )' + v / 1000 + DV + '( |$|d)').test(doan);
 for (let i = page.indexOf(name); i >= 0; i = page.indexOf(name, i + name.length)) {
  let het = i + 1500;
  for (const t of khac) if (t.length >= 5 && !name.includes(t) && !t.includes(name)) { const j = page.indexOf(t, i + name.length); if (j > 0 && j < het) het = j; }
  const doan = page.slice(i, het);
  if (max == null ? co(doan, min) : co(doan, max) && (co(doan, min) || new RegExp('(^| )' + min / 1000 + ' (den |toi )?' + max / 1000 + DV + '( |$|d)').test(doan))) return true;
 }
 return false;
}

export function refresh(rows, pages, now = Date.now()) {
 let renewed = 0;
 const tenTheoNguon = new Map(); for (const r of rows) tenTheoNguon.set(r.source_url, [...(tenTheoNguon.get(r.source_url) ?? []), tenTim(r)]);
 const out = rows.map(row => {
  const usable = row.verified === true || row.verification_status === 'DA_XAC_MINH';
  if (!usable || !stillListed(row, pages.get(row.source_url) ?? '')) return row;
  renewed++;
  const at = new Date(now).toISOString();
  return row.verification_status ? {...row, verified_at: at, expires_at: new Date(now + CAFE_DAYS * 86400000).toISOString()} : (({price_checked_at: _, ...con}) => ({...con, observed_at: at, ...(giaTrenTrang(row, pages.get(row.source_url) ?? '', tenTheoNguon.get(row.source_url)) ? {price_checked_at: at} : {})}))(row);
 });
 const districts = ['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ', 'Hòa Vang'];
 const districtCounts = Object.fromEntries(districts.map(district => [district, rows.filter(row => String(row.address ?? row.address_approx ?? '').includes(district)).length]));
 const sources = [...new Set(rows.map(row => row.source_url).filter(Boolean))].sort();
 const missing = rows.filter(row => !row.source_url || !String(row.source_quote ?? '').trim() || !String(row.address ?? row.address_approx ?? '').trim())
  .map(row => row.id ?? row.name ?? 'không có tên');
 return {rows: out, renewed, total: rows.length, read_pct: rows.length ? Math.round(renewed / rows.length * 100) : 0,
  districts: districtCounts, sources: sources.length, source_urls: sources, missing_count: missing.length, missing: missing.slice(0, 40)};
}

async function read(url) {
 try {
  const res = await fetch(url, {headers: {'user-agent': 'Mozilla/5.0 (compatible; JayT-data)'}, signal: AbortSignal.timeout(25000)});
  return res.ok ? pageText(await res.text()) : '';
 } catch { return ''; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
 const files = [['quan_an_60', rows => '[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + '\n]\n'], ['cafe_40_argon', rows => JSON.stringify(rows, null, 2) + '\n']];
 let food = 0;
 for (const [name, print] of files) {
  const path = fileURLToPath(new URL(`../data/danang/${name}.json`, import.meta.url)), rows = JSON.parse(readFileSync(path, 'utf8')), pages = new Map();
  for (const url of new Set(rows.map(row => row.source_url).filter(url => /^https:/.test(url ?? '')))) pages.set(url, await read(url));
  const done = refresh(rows, pages);
  console.log(`${name}: đọc lại ${done.renewed}/${done.total} (${done.read_pct}%); quận ${JSON.stringify(done.districts)}; nguồn ${done.sources}; bỏ sót ${done.missing_count}; trang đọc được ${[...pages.values()].filter(Boolean).length}/${pages.size}`);
  if (name === 'quan_an_60') console.log(`GIA_TREN_TRANG ${done.rows.filter(r => r.price_checked_at).length}/${rows.filter(r => r.price_per_person_min_vnd > 0).length}; khong thay: ${done.rows.filter(r => r.price_per_person_min_vnd > 0 && !r.price_checked_at).map(r => r.name).join(' | ')}`);
  if (done.renewed) writeFileSync(path, print(done.rows));
  if (name === 'quan_an_60') food = done.renewed;
 }
 const audit = await runDanangToolAudit();
 console.log('DANANG_TOOL_AUDIT ' + JSON.stringify({readback: {read: audit.tools.readback.read, total: audit.tools.readback.total,
  reviewed: audit.tools.readback.reviewed, districts: audit.tools.readback.district_count, sources: audit.tools.readback.sources.length,
  missing: audit.tools.readback.missing}, offers: audit.tools.venue_promos, pasgo: audit.tools.pasgo_venues,
  cinema: audit.tools.cinema_showtimes, live: audit.tools.danang_live, overall: audit.overall}));
 if (food < 40) { console.error(`LOI: chi ${food} quan an con doc lai duoc (can 40)`); process.exitCode = 1; }
}
