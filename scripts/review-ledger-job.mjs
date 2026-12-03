// review-ledger-job.mjs (03/12 TĐH): lấy đánh giá thật cho sách (Tiki API), quán (Foody), phim (Moveek) -> state/out/review-ledger.json.
// Dùng: node scripts/review-ledger-job.mjs [snapshot-hoặc-bundle.json ...]  (mặc định state/cloud/site-snapshot.json)
// Giữ bản cũ <= 7 ngày khi nguồn lỗi; exit 2 khi sổ rỗng (job nguồn 0 dòng = LỖI).
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {filmKey, foldVi, moveekRating, pickFoody, REVIEW_MAX_AGE_MS} from '../lib/review-ledger.mjs';

const OUT = 'state/out/review-ledger.json';
const UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', 'Accept-Language': 'vi-VN,vi;q=0.9'};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = async f => { try { return JSON.parse((await readFile(f, 'utf8')).replace(/^﻿/, '')); } catch { return null; } };
async function get(url, {json = false, headers = {}} = {}) {
 for (let i = 0; i < 2; i++) {
  try {
   const r = await fetch(url, {headers: {...UA, ...headers}, signal: AbortSignal.timeout(20000)});
   if (r.status === 429 || r.status >= 500) { await sleep(1500); continue; }
   if (!r.ok) return null;
   return json ? await r.json() : await r.text();
  } catch { await sleep(800); }
 }
 return null;
}

const now = Date.now(), obs = new Date(now).toISOString();
const files = process.argv.slice(2).length ? process.argv.slice(2) : ['state/cloud/site-snapshot.json'];
const books = new Map(), venues = new Map(), films = new Map();
const routes = new Map();
for (const r of (await readJson('state/cloud/snapshot-routes.json')) ?? []) if (r?.goPath) routes.set(r.goPath, r.destination_url);
for (const f of files) {
 const j = await readJson(f); if (!j) continue;
 const s = j.snapshot ?? j;
 for (const r of j.routes ?? []) if (r?.goPath && !routes.has(r.goPath)) routes.set(r.goPath, r.destination_url);
 for (const sh of s.shelves ?? []) for (const it of sh?.items ?? []) {
  if (!it?.id) continue;
  if (sh.id === 'books' || /^tiki:book-/.test(it.id)) { if (!books.has(it.id)) books.set(it.id, it); }
  else if (/^danang-(places|coffee)$/.test(sh.id || '') && it.address && !venues.has(it.id)) venues.set(it.id, it);
 }
 for (const c of s.movieShowtimes ?? []) for (const d of c?.days ?? []) for (const mv of d?.movies ?? []) if (mv?.title) films.set(filmKey(mv.title), mv.title);
}
const msRaw = await readJson('state/out/movie-showtimes.json');
const msArr = Array.isArray(msRaw) ? msRaw : (msRaw?.cinemas ?? msRaw?.items ?? msRaw?.movieShowtimes ?? Object.values(msRaw ?? {}).find(Array.isArray) ?? []);
for (const c of msArr) for (const d of c?.days ?? []) for (const mv of d?.movies ?? []) if (mv?.title) films.set(filmKey(mv.title), mv.title);

const prev = (await readJson(OUT)) ?? {};
const keep = (sec, id) => { const p = prev[sec]?.[id]; return p && now - Date.parse(p.observedAt) <= REVIEW_MAX_AGE_MS ? p : null; };
const out = {schema: 'jayt-review-ledger-v1', generatedAt: obs, books: {}, venues: {}, films: {}};
const st = {books: [0, books.size], venues: [0, venues.size], films: [0, films.size], kept: 0, fail: 0};

for (const [id, it] of books) {
 const dest = routes.get(it.goPath) || it.source?.url || '';
 const pid = String(dest).match(/-p(\d+)\.html/)?.[1];
 let rec = null;
 if (pid) {
  const j = await get(`https://tiki.vn/api/v2/products/${pid}`, {json: true, headers: {Accept: 'application/json'}});
  if (j && j.id) {
   const ra = Number(j.rating_average), rc = Number(j.review_count), sold = Number(j.quantity_sold?.value);
   if ((ra > 0 && rc > 0) || sold > 0) rec = {rating_avg: ra > 0 && rc > 0 ? Math.round(ra * 10) / 10 : 0, review_count: ra > 0 && rc > 0 ? rc : 0, sold: sold > 0 ? sold : 0, url: `https://tiki.vn/p${pid}.html`, observedAt: obs};
  } else st.fail++;
  await sleep(250);
 }
 if (rec) { out.books[id] = rec; st.books[0]++; } else if (keep('books', id)) { out.books[id] = keep('books', id); st.kept++; }
}

const FH = {'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*'};
for (const [id, v] of venues) {
 const full = String(v.name_vi || v.title || v.name || '').trim(), head = full.split(/\s+[—–-]\s+/)[0];
 const words = head.split(/\s+/), brand = words[0].length >= 4 ? words[0] : words.slice(0, 2).join(' ');
 const street = (foldVi(v.address).match(/\d+[a-z]?\s+([a-z]+\s[a-z]+(?:\s[a-z]+)?)/) || [])[1] || '';
 const qs = [...new Set([head, full, `${brand} ${street}`.trim(), brand].filter(q => q && q.length >= 3))];
 let hit = null, anyOk = false;
 for (const q of qs) {
  const d = await get(`https://www.foody.vn/da-nang/dia-diem?q=${encodeURIComponent(q)}&ss=header_search_form`, {json: true, headers: FH});
  if (d) anyOk = true;
  hit = d ? pickFoody(d.searchItems, v) : null;
  await sleep(350);
  if (hit) break;
 }
 if (!anyOk) st.fail++;
 if (hit) { out.venues[id] = {...hit, observedAt: obs}; st.venues[0]++; } else if (keep('venues', id)) { out.venues[id] = keep('venues', id); st.kept++; }
}
for (const [key, title] of films) {
 const q = String(title).replace(/^\([^)]*\)\s*/u, '').replace(/\s*\((?:P|K|T\d+|C\d+)\)\s*$/iu, '');
 const q1 = q.split(/\s+\/\s+/)[0].replace(/\s*\((?:EUFF|[A-Z]{2,6})\)\s*$/u, '');
 const direct = '/phim/' + foldVi(q1).replace(/ /g, '-') + '/';
 const html = await get(`https://moveek.com/tim-kiem/?s=${encodeURIComponent(q1)}`);
 let rec = null;
 const slugs = [direct, ...(html ? [...new Set([...html.matchAll(/href="(\/phim\/[a-z0-9-]+\/)"/g)].map(m => m[1]))] : [])].filter((x, i, a) => a.indexOf(x) === i).slice(0, 5);
 for (const sl of slugs) {
  const page = await get('https://moveek.com' + sl); await sleep(300);
  const nm = page && page.match(/"@type":"Movie"[^]*?"name":"([^"]+)"/)?.[1];
  if (!nm || (filmKey(nm) !== key && filmKey(nm) !== filmKey(q1))) continue;
  const r = moveekRating(page);
  if (r) rec = {...r, url: 'https://moveek.com' + sl, observedAt: obs};
  break;
 }
 if (!html) st.fail++;
 if (rec) { out.films[key] = rec; st.films[0]++; } else if (keep('films', key)) { out.films[key] = keep('films', key); st.kept++; }
 await sleep(300);
}

await mkdir('state/out', {recursive: true});
await writeFile(OUT + '.tmp', JSON.stringify(out, null, 1) + '\n'); await rename(OUT + '.tmp', OUT);
const total = Object.keys(out.books).length + Object.keys(out.venues).length + Object.keys(out.films).length;
console.log('REVIEW_LEDGER', JSON.stringify({books: st.books.join('/'), venues: st.venues.join('/'), films: st.films.join('/'), kept: st.kept, sourceFail: st.fail, total}));
if (!total) process.exitCode = 2;
