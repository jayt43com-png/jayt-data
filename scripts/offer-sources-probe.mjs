// 11/12 M2: thử từng nguồn mã TikTok/Lazada (trang ưu đãi công khai) trên máy đang chạy — chỉ GET, không tracker.
// In HTTP, số byte, có chữ chặn bot hay không; để quyết nguồn nào bật trên GitHub, nguồn nào giao Worker Cloudflare.
import {TIKTOK_OFFER_SOURCES as TT} from './tiktok-offers-job.mjs';
import {LAZADA_OFFER_SOURCES as LZ} from './lazada-offers-job.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const BLOCK_RE = /cf-chl|challenge-platform|Just a moment|Attention Required|captcha|Access denied/i;
const rows = [];
for (const [plat, src] of [['tiktok', TT], ['lazada', LZ]]) {
 for (const [name, url] of Object.entries(src ?? {})) {
  if (typeof url !== 'string' || !/^https?:/.test(url)) continue;
  const t0 = Date.now();
  let status = 0, bytes = 0, blocked = false, err = '';
  try {
   const r = await fetch(url, {headers: {'User-Agent': UA, Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'vi-VN,vi;q=0.9'}, signal: AbortSignal.timeout(20000)});
   const body = await r.text();
   status = r.status; bytes = body.length; blocked = BLOCK_RE.test(body.slice(0, 20000));
  } catch (e) { err = String(e?.cause?.code || e?.name || e).slice(0, 40); }
  rows.push({plat, name, status, bytes, blocked, ms: Date.now() - t0, err});
  await new Promise(r => setTimeout(r, 800));
 }
}
for (const r of rows) console.log('PROBE ' + JSON.stringify(r));
