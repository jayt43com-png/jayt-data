// 10/12 M3-A buoc 5: doi soat hang ngay don AccessTrade (order-list) voi luot bam /go cua JayT (D1 click_daily).
// Chi ghi so DEM theo ngay/san (khong ma don, khong tien, khong ten mon): kho jayt-data cong khai.
// Canh bao: (a) click_daily ngung ghi > 2 ngay = khong do duoc khach bam; (b) san chinh 0 don 7 ngay;
// (c) ty le don bi tu choi > 50% khi >= 3 don; (d) khong goi duoc AccessTrade = loi (exit 2).
import {writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

export const SAN = {shopee: 'Shopee', lazada: 'Lazada', tiki: 'Tiki', tiktok: 'TikTok', cellphones: 'CellphoneS'};
const DAY = 86400000, VN = 7 * 3600000;
export const vnDay = ms => new Date(ms + VN).toISOString().slice(0, 10);
export const sanOf = m => { const s = String(m || '').toLowerCase(); const k = Object.keys(SAN).find(x => s.includes(x)); return k ? SAN[k] : 'khac:' + s.slice(0, 40); };

export async function fetchOrders({token, since, until, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms))}) {
  const out = [];
  for (let page = 1; page <= 40; page++) {
    let r;
    for (let k = 0; k < 5; k++) {
      await sleep(k ? 2500 * k : 1200);
      r = await fetchImpl(`https://api.accesstrade.vn/v1/order-list?since=${since}&until=${until}&limit=50&page=${page}`, {headers: {authorization: 'Token ' + token, accept: 'application/json'}});
      if (![429, 500, 502, 503, 504].includes(r.status)) break;
    }
    if (r.status !== 200) throw new Error('AccessTrade order-list http ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j.data)) throw new Error('AccessTrade order-list khong co data');
    out.push(...j.data);
    if (!j.data.length || out.length >= Number(j.total || 0)) return {orders: out, total: Number(j.total || out.length), pages: page};
  }
  throw new Error('AccessTrade order-list qua 40 trang');
}

export function reconcile({orders, clicks, days, now}) {
  const by = {};
  const cell = (d, s) => ((by[d] ??= {})[s] ??= {don: 0, duyet: 0, cho: 0, huy: 0, bam: 0});
  for (const o of orders) {
    const d = vnDay(Date.parse(o.sales_time || o.click_time)); if (!days.includes(d)) continue;
    const c = cell(d, sanOf(o.merchant)); c.don++;
    if (Number(o.order_reject) > 0) c.huy++; else if (Number(o.order_approved) > 0) c.duyet++; else c.cho++;
  }
  let lastClick = null;
  for (const k of clicks) { if (!lastClick || k.day > lastClick) lastClick = k.day; if (k.platform !== 'x' && days.includes(k.day)) cell(k.day, SAN[String(k.platform).toLowerCase()] || k.platform).bam += Number(k.clicks) || 0; }
  const tong = {};
  for (const d of days) for (const [s, c] of Object.entries(by[d] || {})) { const t = (tong[s] ??= {don: 0, duyet: 0, cho: 0, huy: 0, bam: 0}); for (const f in t) t[f] += c[f]; }
  const canhBao = [];
  const today = vnDay(now);
  const stale = !lastClick || (Date.parse(today) - Date.parse(lastClick)) / DAY > 2;
  if (stale) canhBao.push(`khong do duoc luot bam JayT: click_daily ghi lan cuoi ${lastClick || 'chua bao gio'} (bat STUDIO_CLICK_COUNT_ENABLED o Worker)`);
  for (const s of Object.values(SAN)) if (!(tong[s]?.don > 0)) canhBao.push(`${s}: 0 don ${days.length} ngay${tong[s]?.bam ? ' du co ' + tong[s].bam + ' luot bam' : ''}`);
  for (const [s, t] of Object.entries(tong)) if (t.don >= 3 && t.huy / t.don > 0.5) canhBao.push(`${s}: ${t.huy}/${t.don} don bi huy`);
  return {theoNgay: by, tong, lastClickDay: lastClick, canhBao};
}

async function main() {
  const out = process.argv[2] || 'state/cloud/at-doi-soat.json';
  const {readToken} = await import('./deal-feed-job.mjs');
  if (!process.env.ACCESSTRADE_ENV_FILE) { console.error('thieu khoa AccessTrade'); process.exit(2); }
  const token = await readToken(process.env.ACCESSTRADE_ENV_FILE);
  const now = Date.now(), days = Array.from({length: 7}, (_, i) => vnDay(now - (i + 1) * DAY)).reverse();
  const since = new Date(Date.parse(days[0]) - VN).toISOString().slice(0, 19) + 'Z';
  const until = new Date(Date.parse(days.at(-1)) - VN + DAY - 1000).toISOString().slice(0, 19) + 'Z';
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client({...process.env, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const [{orders, total, pages}, clickRes, lastRes] = await Promise.all([
    fetchOrders({token, since, until}),
    query('SELECT day, platform, SUM(clicks) AS clicks FROM click_daily WHERE day >= ? GROUP BY day, platform', [days[0]]),
    query('SELECT MAX(day) AS day, \'x\' AS platform, 0 AS clicks FROM click_daily', [])]);
  const clicks = [...(clickRes.results || []), ...((lastRes.results || []).filter(r => r.day))];
  const r = reconcile({orders, clicks, days, now});
  const report = {schema: 'jayt-at-doi-soat-v1', generatedAt: new Date(now).toISOString(), days, nguon: {orderList: {total, pages}}, ...r};
  await mkdir(dirname(out), {recursive: true});
  await writeFile(out, JSON.stringify(report, null, 1));
  const line = Object.entries(r.tong).map(([s, t]) => `${s} ${t.don} don (duyet ${t.duyet}, cho ${t.cho}, huy ${t.huy}) / ${t.bam} bam`).join('; ') || '0 don';
  console.log(`at-doi-soat ${days[0]}..${days.at(-1)}: ${line} | click_daily cuoi ${r.lastClickDay} | canh bao ${r.canhBao.length}: ${r.canhBao.join(' ; ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error('at-doi-soat loi:', e.message); process.exit(2); });
