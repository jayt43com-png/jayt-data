// review-ledger-job.mjs (03/12 TĐH): lấy đánh giá thật cho sách (Tiki API), quán (Foody), phim (Moveek) -> state/out/review-ledger.json.
// Phim: sitemap Moveek (phim đang chiếu Đà Nẵng) -> % khán giả; phim mới: tên gốc+năm -> Rotten Tomatoes + Letterboxd.
// Dùng: node scripts/review-ledger-job.mjs [snapshot-hoặc-bundle.json ...]  (mặc định state/cloud/site-snapshot.json)
// Giữ bản cũ <= 7 ngày khi nguồn lỗi; exit 2 khi sổ rỗng (job nguồn 0 dòng = LỖI).
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {filmKey, filmMatch, foldVi, foodyReviewQuotes, letterboxdRating, moveekCommunityQuotes, tikiReviewQuotes, moveekDanangSlugs, moveekMeta, moveekRating, moveekReviewPost, pickFoody, postMeta, REVIEW_MAX_AGE_MS, rtCount, rtPick, rtSameDirector} from '../lib/review-ledger.mjs';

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
const st = {books: [0, books.size], venues: [0, venues.size], films: [0, films.size], kept: 0, fail: 0, filmMiss: [], quotes: {books: 0, venues: 0, films: 0}};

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
  // 04/12: lời người đã mua (Tiki reviews, sắp theo hữu ích)
  const rv = await get(`https://tiki.vn/api/v2/reviews?limit=8&sort=score%7Cdesc,id%7Cdesc,stars%7Call&page=1&product_id=${pid}`, {json: true, headers: {Accept: 'application/json'}});
  const qs = rv && tikiReviewQuotes(rv);
  if (qs) { (rec ??= {rating_avg: 0, review_count: 0, sold: 0, url: `https://tiki.vn/p${pid}.html`, observedAt: obs}).quotes = qs; st.quotes.books++; }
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
 if (hit) { const pg = await get(hit.url); await sleep(350); const qv = pg && foodyReviewQuotes(pg); if (qv) { hit.quotes = qv; st.quotes.venues++; } }
 if (hit) { out.venues[id] = {...hit, observedAt: obs}; st.venues[0]++; } else if (keep('venues', id)) { out.venues[id] = keep('venues', id); st.kept++; }
}
// Trang Moveek của các phim đang chiếu Đà Nẵng (sitemap), đọc một lần, dùng chung cho mọi suất
const mvPages = new Map();
const loadMv = async sl => {
 if (mvPages.has(sl)) return mvPages.get(sl);
 const page = await get('https://moveek.com' + sl); await sleep(300);
 const nm = page && page.match(/"@type":"Movie"[^]*?"name":"([^"]+)"/)?.[1];
 const v = nm ? {sl, page, nm, meta: moveekMeta(page)} : null; mvPages.set(sl, v); return v;
};
const smXml = films.size ? await get('https://moveek.com/sitemap-movies.xml') : null;
const dnSlugs = smXml ? moveekDanangSlugs(smXml) : [];
if (films.size && !dnSlugs.length) st.fail++;
for (const sl of dnSlugs) await loadMv(sl);
const postsXml = films.size ? await get('https://moveek.com/sitemap-posts.xml') : null; // bài review biên tập cho phim mới
for (const [key, title] of films) {
 const q = String(title).replace(/^\([^)]*\)\s*/u, '').replace(/\s*\((?:P|K|T\d+|C\d+)\)\s*$/iu, '');
 const q1 = q.split(/\s+\/\s+/)[0].replace(/\s*\((?:EUFF|[A-Z]{2,6})\)\s*$/u, '');
 let rec = null, meta = null;
 let hit = [...mvPages.values()].find(v => v && filmMatch(q1, v.nm, v.meta.orig));
 if (!hit) { const v = await loadMv('/phim/' + foldVi(q1).replace(/ /g, '-') + '/'); if (v && filmMatch(q1, v.nm, v.meta.orig)) hit = v; }
 if (hit) {
  meta = hit.meta;
  const r = moveekRating(hit.page);
  rec = {...(r ? {...r, url: 'https://moveek.com' + hit.sl} : {}), observedAt: obs};
  const qm = moveekCommunityQuotes(hit.page);
  if (qm) { rec.quotes = qm; rec.quotesUrl = 'https://moveek.com' + hit.sl; st.quotes.films++; }
 }
 // phim mới ra rạp: điểm phê bình (Rotten Tomatoes) + khán giả quốc tế (Letterboxd) theo tên gốc + năm
 const orig = meta?.orig || (/[a-z]/i.test(q.split(/\s+\/\s+/)[1] || '') ? q.split(/\s+\/\s+/)[1].replace(/\s*\([^)]*\)\s*$/, '') : null);
 // không năm: chỉ nhận bản RT duy nhất trùng tên VÀ trùng đạo diễn (vd Kings of the Road 1976, Wenders)
 if (orig && (meta?.year || meta?.director) && foldVi(orig) !== foldVi(q1)) {
  const sh = await get('https://www.rottentomatoes.com/search?search=' + encodeURIComponent(orig)); await sleep(400);
  const pick = sh && rtPick(sh, orig, meta?.year);
  let filmYear = meta.year;
  if (pick) {
   const pg = await get(pick.url); await sleep(400);
   // phim chiếu lại (bản RT cũ hơn): chỉ nhận khi trùng đạo diễn Moveek
   if (pg && (!pick.reissue || rtSameDirector(pg, meta.director))) { (rec ??= {observedAt: obs}).critic = {pct: pick.pct, count: rtCount(pg), url: pick.url}; filmYear = pick.year || meta.year; }
  }
  const slug = foldVi(orig).replace(/ /g, '-');
  for (const s of filmYear ? [slug + '-' + filmYear, slug] : []) {
   const lp = await get('https://letterboxd.com/film/' + s + '/'); await sleep(400);
   const lb = lp && letterboxdRating(lp, filmYear);
   if (lb) { (rec ??= {observedAt: obs}).lb = {...lb, url: 'https://letterboxd.com/film/' + s + '/'}; break; }
  }
 }
 if (hit && postsXml) {
  const pu = moveekReviewPost(postsXml, hit.sl);
  const pm = pu && postMeta(await get(pu)); if (pu) await sleep(300);
  if (pm) (rec ??= {observedAt: obs}).post = {url: pu, ...pm};
 }
 if (rec && !rec.url && !rec.critic && !rec.lb && !rec.post && !rec.quotes) rec = null;
 if (!rec) st.filmMiss.push(q1.slice(0, 40));
 if (rec) { out.films[key] = rec; st.films[0]++; } else if (keep('films', key)) { out.films[key] = keep('films', key); st.kept++; }
 await sleep(300);
}

await mkdir('state/out', {recursive: true});
await writeFile(OUT + '.tmp', JSON.stringify(out, null, 1) + '\n'); await rename(OUT + '.tmp', OUT);
const total = Object.keys(out.books).length + Object.keys(out.venues).length + Object.keys(out.films).length;
console.log('REVIEW_LEDGER', JSON.stringify({books: st.books.join('/'), venues: st.venues.join('/'), films: st.films.join('/'), kept: st.kept, quotes: st.quotes, sourceFail: st.fail, total, filmsNoScore: st.filmMiss}));
if (!total) process.exitCode = 2;
