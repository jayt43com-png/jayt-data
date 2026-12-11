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

export async function runTikiVouchersAtJob({token, fetchImpl = fetch, pauseMs = 300, deadlineMs = 280000, maxPages = 400, outPath = DEFAULT_OUT, readPrev, write, readState, writeState, clock = Date.now, tryMerchantFilter = false} = {}) {
 // Luat 16: scan every page, but cap each loop at deadlineMs (291 s); a cursor in the cached state file
 // carries the next page to the next loop, so a full lap completes across loops within 24 h.
 const t0 = clock();
 const state = (readState ? await readState() : null) || {};
 const startPage = Number.isSafeInteger(state.next_page) && state.next_page > 0 ? state.next_page : 1;
 const acc = state.rows_by_code && typeof state.rows_by_code === 'object' ? {...state.rows_by_code} : {};
 const all = [];
 let pages = 0, errors = 0, stop = 'END', total = state.total ?? null, nextPage = 1, lapDone = false;
 // 11/12 M2 (TĐH: mã Tiki <= 60 phút): thử lọc thẳng merchant ở API. Chỉ dùng khi MỌI dòng trả về là Tiki
 // (API thật sự lọc); khi đó đọc đủ mã Tiki trong vài trang -> seen_at mới cho mọi mã còn sống. Không lọc được thì quét nối như cũ.
 const fast = {used: false, pages: 0, rows: 0, why: null};
 for (const m of tryMerchantFilter ? ['tikivn', 'tiki'] : []) {
  const got = [];
  let ok = true;
  for (let fp = 1; fp <= 20; fp++) {
   let j = null;
   try { const r = await fetchImpl(`${AT_COUPON_API}?is_next_day_coupon=false&merchant=${m}&limit=${LIMIT}&page=${fp}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)}); if (r.ok) j = await r.json(); } catch {}
   const data = Array.isArray(j?.data) ? j.data : null;
   if (data === null || (data.length && !data.every(isTiki))) { ok = false; fast.why = data === null ? 'FETCH_FAIL' : 'NOT_FILTERED'; break; }
   got.push(...data); fast.pages++;
   if (data.length < LIMIT) break;
  }
  if (ok && got.length) { all.push(...got); fast.used = m; fast.rows = got.length; break; }
 } let p = startPage;
 for (; !fast.used && p < startPage + maxPages; p++) {
  if (clock() - t0 >= deadlineMs) { stop = 'DEADLINE'; break; }
  let data = null;
  for (let attempt = 0; attempt < 4 && data === null; attempt++) {
   if (attempt && pauseMs) await new Promise(res => setTimeout(res, 2000 * attempt));
   try {
    const r = await fetchImpl(`${AT_COUPON_API}?is_next_day_coupon=false&limit=${LIMIT}&page=${p}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
    if (!r.ok) throw new Error('HTTP_' + r.status);
    const j = await r.json();
    data = Array.isArray(j?.data) ? j.data : [];
    if (Number.isFinite(Number(j?.total)) && Number(j.total) > 0) total = Number(j.total);
   } catch { errors++; }
  }
  if (data === null) { stop = 'ERROR'; break; }
  pages++;
  all.push(...data);
  if (data.length < LIMIT) { lapDone = true; break; }
  if (pauseMs) await new Promise(res => setTimeout(res, pauseMs));
 }
 nextPage = fast.used ? startPage : (lapDone ? 1 : p);
 const nowIso = new Date().toISOString();
 const nowMs = Date.now();
 for (const r of pickTikiRows(all)) acc[codeOf(r).toUpperCase()] = {row: r, seen_at: nowIso};
 // Drop codes not seen for 26 h (one full lap fits in 24 h).
 for (const [k, v] of Object.entries(acc)) if (!(nowMs - Date.parse(v?.seen_at) < 26 * 3600e3)) delete acc[k];
 const rows = Object.values(acc).map(v => ({...v.row, seen_at: v.seen_at})); // seen_at = gio AT tra ma nay lan cuoi (tuoi nguon that)
 if (writeState) await writeState({next_page: nextPage, total, rows_by_code: acc, updated_at: nowIso, last_lap_done_at: lapDone ? nowIso : (state.last_lap_done_at ?? null)});
 const prev = readPrev ? await readPrev(outPath) : null;
 const prevCount = Array.isArray(prev?.rows) ? prev.rows.length : 0;
 const d = decideWrite(prevCount, rows.length);
 if (d.write) {
  await write(outPath, {
   query: {endpoint: `${AT_COUPON_API}?is_next_day_coupon=false&limit=${LIMIT}&page=${startPage}..${startPage + pages - 1}`, note: 'cloud runner; Tiki rows with a code only, merged across loops; token redacted'},
   generatedAt: nowIso,
   merchantTotal: rows.length,
   rows
  });
 }
 return {fast, job: 'tiki-vouchers-at', status: d.write ? 'OK' : 'HELD', why: d.why, start_page: startPage, pages, next_page: nextPage, lap_done: lapDone, total, total_pages: total ? Math.ceil(total / LIMIT) : null, scanned: all.length, rows: rows.length, prev_rows: prevCount, errors, stop, secs: Math.round((clock() - t0) / 1000)};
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
 const statePath = process.argv[3] || 'state/cloud/tiki-vouchers-scan.json';
 const r = await runTikiVouchersAtJob({token, tryMerchantFilter: process.env.TIKI_MERCHANT_FILTER !== '0', ...(Number(process.env.TIKI_DEADLINE_MS) > 0 ? {deadlineMs: Number(process.env.TIKI_DEADLINE_MS)} : {}), outPath: process.argv[2] || DEFAULT_OUT, readPrev: readJson, write: writeAtomic, readState: () => readJson(statePath), writeState: s => writeAtomic(statePath, s)});
 console.log('TIKI_VOUCHERS ' + JSON.stringify(r));
 process.exit(r.rows > 0 ? 0 : 1);
}
