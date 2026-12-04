#!/usr/bin/env node
// 04/12 TĐH: quán Đà Nẵng trên pasgo.vn -> state/out/pasgo-venues.json (ưu đãi đặt bàn thật + món đặc sắc + giá + giờ).
// Lần theo liên kết giữa các trang nhà hàng (danh sách Pasgo tải thêm bằng mã trang), chỉ giữ trang Đà Nẵng, tối đa 120 trang, nghỉ 800ms.
// Ít hơn 10 quán đọc được hoặc 0 ưu đãi = LỖI (exit 1), không ghi đè bản cũ.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parsePasgoVenue, isDaNangPasgoPage} from '../lib/pasgo-venues.mjs';

const UA = 'JayTDataBot/1.0 (+https://jayt43.com)';
const SEEDS = ['https://pasgo.vn/da-nang', 'https://pasgo.vn/tim-kiem?tinh=da-nang&uu-dai=1', 'https://pasgo.vn/da-nang/giam-gia-nhieu-nhat',
  'https://pasgo.vn/da-nang/nha-hang-uy-tin', 'https://pasgo.vn/da-nang/diem-den-moi-nhat', 'https://pasgo.vn/da-nang/kham-pha', 'https://pasgo.vn/da-nang/bo-suu-tap'];
const LINK_RE = /href="(https:\/\/pasgo\.vn\/nha-hang\/[^"?#]+)"/gi;

async function get(url, fetchImpl, timeoutMs) {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetchImpl(url, {headers: {'user-agent': UA, 'accept-language': 'vi'}, signal: ac.signal}); return {ok: r.ok, status: r.status, text: r.ok ? await r.text() : ''}; }
  finally { clearTimeout(tm); }
}

export async function runPasgoVenuesJob({root = '.', outFile = 'state/out/pasgo-venues.json', fetchImpl = fetch, now = Date.now(), maxPages = 120, delayMs = 800, timeoutMs = 15000, minVenues = 10} = {}) {
  const queue = [], seen = new Set(), venues = [], errors = [];
  const enqueue = (html) => { for (const m of html.matchAll(LINK_RE)) if (!seen.has(m[1])) { seen.add(m[1]); queue.push(m[1]); } };
  for (const s of SEEDS) { try { const r = await get(s, fetchImpl, timeoutMs); if (r.ok) enqueue(r.text); else errors.push(`${s} ${r.status}`); } catch (e) { errors.push(`${s} ${e.message}`); } }
  let pages = 0;
  while (queue.length && pages < maxPages) {
    const url = queue.shift(); pages++;
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    try {
      const r = await get(url, fetchImpl, timeoutMs);
      if (!r.ok) { errors.push(`${url} ${r.status}`); continue; }
      if (!isDaNangPasgoPage(r.text)) continue;
      enqueue(r.text);
      const v = parsePasgoVenue(r.text, {pageUrl: url, now});
      if (v) venues.push(v);
    } catch (e) { errors.push(`${url} ${e.message}`); }
  }
  const promos = venues.reduce((n, v) => n + v.venue_promos.length, 0);
  const stats = {pages, venues: venues.length, withPromo: venues.filter((v) => v.venue_promos.length).length, promos, withDishes: venues.filter((v) => v.dishes.length).length, errors: errors.length};
  const ok = venues.length >= minVenues && promos > 0;
  if (ok) {
    const out = resolve(root, outFile); await mkdir(dirname(out), {recursive: true});
    const doc = {schema: 'jayt-pasgo-venues-v1', generated_at: new Date(now).toISOString(), source: 'pasgo.vn', stats, venues};
    await writeFile(out + '.tmp', JSON.stringify(doc, null, 1)); await rename(out + '.tmp', out);
  }
  return {ok, stats, errors: errors.slice(0, 10)};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const r = await runPasgoVenuesJob({});
  console.log('PASGO_VENUES ' + JSON.stringify(r.stats));
  if (!r.ok) { console.error('PASGO_VENUES LOI: ít hơn 10 quán hoặc 0 ưu đãi', r.errors); process.exit(1); }
}
