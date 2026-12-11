// tiki-vouchers-at-job.mjs (11/12 M2): rebuild state/raw-feed-samples/vouchers-tikivn.json on the cloud runner.
// Why: export-studio-bundle reads Tiki copy-codes from that file, which only existed on the home machine,
// so the cloud loop shipped 2 Tiki vouchers instead of ~22. GET-only AccessTrade promo data, no tracker calls.
// Usage: node scripts/tiki-vouchers-at-job.mjs [out.json]   (token: ACCESSTRADE_API_TOKEN)
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export const AT_COUPON_API = 'https://api.accesstrade.vn/v1/offers_informations/coupon';
export const DEFAULT_OUT = 'state/raw-feed-samples/vouchers-tikivn.json';
const LIMIT = 50;

const isTiki = r => /^tiki(vn)?$/i.test(String(r?.merchant ?? r?.domain ?? '').replace(/\.vn$/i, '').trim());
const codeOf = r => String(Array.isArray(r?.coupons) ? r.coupons[0]?.coupon_code ?? '' : '').trim();

export function pickTikiRows(rows) {
 const seen = new Set();
 const out = [];
 for (const r of Array.isArray(rows) ? rows : []) {
  const code = codeOf(r);
  if (!isTiki(r) || !code || seen.has(code.toUpperCase())) continue;
  seen.add(code.toUpperCase());
  out.push(r);
 }
 return out;
}

// "Dá»¯ liá»‡u khĂ´ng tá»‡ hÆ¡n": a run that loses more than half of the previous rows keeps the old file.
export function decideWrite(prevCount, newCount) {
 if (!(newCount > 0)) return {write: false, why: 'ZERO_ROWS'};
 if (prevCount > 0 && newCount * 2 < prevCount) return {write: false, why: 'DROP_OVER_HALF'};
 return {write: true, why: 'OK'};
}

export async function runTikiVouchersAtJob({token, fetchImpl = fetch, pauseMs = 300, deadlineMs = 330000, maxPages = 400, outPath = DEFAULT_OUT, readPrev, write} = {}) {
 const t0 = Date.now();
 const all = [];
 let pages = 0, errors = 0, stop = 'END';
 for (let p = 1; p <= maxPages; p++) {
  if (Date.now() - t0 > deadlineMs) { stop = 'DEADLINE'; break; }
  let data = null;
  for (let attempt = 0; attempt < 4 && data === null; attempt++) {
   if (attempt && pauseMs) await new Promise(res => setTimeout(res, 2000 * attempt));
   try {
    const r = await fetchImpl(`${AT_COUPON_API}?is_next_day_coupon=false&limit=${LIMIT}&page=${p}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
    if (!r.ok) throw new Error('HTTP_' + r.status);
    const j = await r.json();
    data = Array.isArray(j?.data) ? j.data : [];
   } catch { errors++; }
  }
  if (data === null) { stop = 'ERROR'; break; }
  pages++;
  all.push(...data);
  if (data.length < LIMIT) break;
  if (pauseMs) await new Promise(res => setTimeout(res, pauseMs));
 }
 const rows = pickTikiRows(all);
 const prev = readPrev ? await readPrev(outPath) : null;
 const prevCount = Array.isArray(prev?.rows) ? prev.rows.length : 0;
 const d = decideWrite(prevCount, rows.length);
 if (d.write) {
  await write(outPath, {
   query: {endpoint: `${AT_COUPON_API}?is_next_day_coupon=false&limit=${LIMIT}&page=1..${pages}`, note: 'cloud runner; Tiki rows with a code only; token redacted'},
   generatedAt: new Date().toISOString(),
   merchantTotal: rows.length,
   rows
  });
 }
 return {job: 'tiki-vouchers-at', status: d.write ? 'OK' : 'HELD', why: d.why, pages, scanned: all.length, rows: rows.length, prev_rows: prevCount, errors, stop, secs: Math.round((Date.now() - t0) / 1000)};
}

async function readJson(path) {
 try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

async function writeAtomic(path, body) {
 await mkdir(dirname(path), {recursive: true});
 await writeFile(path + '.tmp', JSON.stringify(body) + '\n');
 await rename(path + '.tmp', path);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const token = String(process.env.ACCESSTRADE_API_TOKEN || '').trim();
 if (!token) { console.log('TIKI_VOUCHERS ' + JSON.stringify({status: 'NO_TOKEN'})); process.exit(1); }
 const r = await runTikiVouchersAtJob({token, outPath: process.argv[2] || DEFAULT_OUT, readPrev: readJson, write: writeAtomic});
 console.log('TIKI_VOUCHERS ' + JSON.stringify(r));
 process.exit(r.rows > 0 ? 0 : 1);
}
