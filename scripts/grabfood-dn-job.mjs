// 11/12 M5: máy GrabFood Đà Nẵng -> state/out/grabfood-dn.json -> D1 jayt_kv 'uu-dai:grabfood-dn'.
// node scripts/grabfood-dn-job.mjs [--dry-run] [--max 180]
// Cần Playwright (PW_ROOT = thư mục có node_modules/playwright; PW_CHANNEL=chrome khi chạy máy nhà).
// Tôn trọng robots.txt food.grab.com (Crawl-delay 2): mỗi trang cách nhau >= 2 giây. Chặn 403/captcha 3 lần liền thì DỪNG, báo LỖI.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { readFile } from 'node:fs/promises';
import { SITEMAP, sitemapLinks, quanTuTrangMon, quanDayDu, congGoi, CONG_QUAN } from '../lib/grabfood-dn.mjs';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const DRY = process.argv.includes('--dry-run'), MAX = Number(arg('--max') || 180), OUT = 'state/out/grabfood-dn.json', KEY = 'uu-dai:grabfood-dn';
const UA_BOT = 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)';
const sleep = ms => new Promise(r => setTimeout(r, ms)), loi = [], t0 = Date.now();
const get = async u => { try { const r = await fetch(u, { headers: { 'user-agent': UA_BOT, 'accept-language': 'vi-VN,vi;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(30000) }); return { s: r.status, t: r.ok ? await r.text() : '' }; } catch (e) { return { s: 0, t: '', e: e.cause?.code || e.message }; } };

// 1. Danh sách quán từ sitemap + trang món (fetch thường, trang dựng sẵn)
const sm = await get(SITEMAP);
const trang = sitemapLinks(sm.t);
if (!trang.length) { console.error('GRABFOOD_LOI sitemap http=' + sm.s + ' 0 trang'); process.exit(2); }
const bat = (Math.floor(Date.now() / 36e5) * 7) % trang.length; // xoay điểm bắt đầu mỗi giờ để phủ đủ 150 trang qua các lượt
const cand = new Map(); let doc = 0, chanLien = 0;
for (let k = 0; k < trang.length && cand.size < MAX * 1.6; k++) {
 const u = trang[(bat + k) % trang.length]; const r = await get(u); doc++; await sleep(2100);
 if (r.s === 403 || r.s === 429) { loi.push({ u, s: r.s }); if (r.s === 429) await sleep(60000); if (++chanLien >= 3) break; continue; }
 chanLien = 0;
 const qs = quanTuTrangMon(r.t); if (!qs) { loi.push({ u, s: r.s, loi: 'khong doc duoc __NEXT_DATA__' }); continue; }
 for (const q of qs) if (q.co_uu_dai && !cand.has(q.id)) cand.set(q.id, q);
}
console.log(`trang mon doc ${doc}/${trang.length} (bat dau ${bat}), quan co co uu dai ${cand.size}, loi ${loi.length}`);

// 2. Món giảm từng quán: mở trang quán bằng trình duyệt thật, lấy dữ liệu trang tự tải
const req = createRequire(path.join(process.env.PW_ROOT || process.cwd(), 'package.json'));
const { chromium } = req('playwright');
const br = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, headless: true });
const c0 = await br.newContext(); const ua = (await (await c0.newPage()).evaluate(() => navigator.userAgent)).replace('HeadlessChrome', 'Chrome') + ' JayTDealBot/1.0 (+https://jayt43.com)'; await c0.close();
const ctx = await br.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 }, userAgent: ua });
await ctx.route('**/*', r => /^(image|font|media)$/.test(r.request().resourceType()) ? r.abort() : r.continue());
const ds = [...cand.values()].sort((a, b) => b.sao - a.sao).slice(0, MAX), quan = []; let chan = '', mo = 0; chanLien = 0;
// 3 trang song song, nhưng mỗi lần MỞ trang cách lần trước >= 2,1 giây (Crawl-delay 2). Đủ cổng + dư 20% thì dừng sớm.
let ke = 0, moCuoi = 0, dung = false;
const GIAN = Number(process.env.GF_GIAN || 2100), THO = Number(process.env.GF_THO || 3); // GitHub: GF_THO=1, GF_GIAN=5000
const luotMo = async () => { const cho = moCuoi + GIAN - Date.now(); moCuoi = Math.max(Date.now(), moCuoi + GIAN); if (cho > 0) await sleep(cho); };
async function tho() { while (!dung && ke < ds.length) { const q = ds[ke++]; await moQuan(q); } }
async function moQuan(q) {
 if (Date.now() - t0 > 22 * 60e3) { if (!dung) loi.push({ loi: 'het gio 22 phut', con: ds.length - mo }); dung = true; return; }
 if (quan.length >= CONG_QUAN * 1.2) { dung = true; return; }
 await luotMo(); if (dung) return;
 const p = await ctx.newPage(); mo++;
 try {
  // trang tự gọi dữ liệu quán (có lần đầu rỗng): ghi mọi phản hồi, chờ lặng mạng, lấy bản lớn nhất
  const got = []; p.on('response', async r => { if (r.url().includes('/foodweb/guest/v2/merchants/' + q.id)) { const t = await r.text().catch(() => ''); got.push({ s: r.status(), t }); } });
  const nav = await p.goto(`https://food.grab.com/vn/vi/restaurant/online-delivery/${encodeURIComponent(q.id)}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
  for (let w = 0; w < 40 && !got.some(x => x.t.length > 100 || x.s >= 400); w++) await p.waitForTimeout(500);
  const best = got.filter(x => x.s === 200 && x.t.length > 100).sort((a, b) => b.t.length - a.t.length)[0]; let j = null;
  if (best) { try { j = JSON.parse(best.t).merchant || null; } catch {} }
  const st = got.find(x => x.s >= 400)?.s ?? nav?.status() ?? 0, body = j ? '' : await p.content().catch(() => '');
  if (!j && (st === 403 || st === 429 || /captcha|are you a robot|access denied/i.test(body))) { loi.push({ id: q.id, s: st, loi: 'chan' }); if (st === 429) { moCuoi = Date.now() + 60000; } /* 429: nghi 60 giay roi moi mo trang tiep (khong vuot) */ if (++chanLien >= 3) { chan = `3 lan lien ${st || 'captcha'} o trang quan`; dung = true; } }
  else if (!j) loi.push({ id: q.id, s: st, loi: 'khong co du lieu quan' });
  else { chanLien = 0; const d = quanDayDu(q, j); if (d.so_mon_giam) quan.push(d); }
 } finally { await p.close(); }
}
await Promise.all(Array.from({ length: THO }, tho));
await br.close();
quan.sort((a, b) => b.bot_nhieu_nhat - a.bot_nhieu_nhat || b.sao - a.sao);
const g = { luc: new Date().toISOString(), nguon: 'food.grab.com (trang quán công khai, Crawl-delay 2)', khu_vuc: 'Đà Nẵng', trang_mon: { doc, tong: trang.length, bat_dau: bat }, quan_mo: mo, chan: chan || undefined, loi: loi.slice(0, 40), quan };
fs.mkdirSync('state/out', { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(g, null, 1));
const so = quan.length, mon = quan.reduce((a, q) => a + q.so_mon_giam, 0);
console.log(`GRABFOOD quan_mo=${mo} quan_co_mon_giam=${so} mon_giam=${mon} loi=${loi.length} giay=${Math.round((Date.now() - t0) / 1000)}`);
quan.slice(0, 8).forEach(q => console.log(' ', q.ten, '|', q.quan_huyen, '|', q.mon_giam[0]?.ten, q.mon_giam[0]?.gia, '->', q.mon_giam[0]?.gia_giam, q.mon_giam[0]?.nhan));
const ly = congGoi(g);
if (ly) { console.error('GRABFOOD_LOI ' + ly); process.exit(2); }
if (DRY) { console.log('DRY_RUN khong ghi D1'); process.exit(0); }

// 3. Ghi D1 jayt_kv: không ghi bản ít hơn 70% bản trước còn mới (< 24 giờ)
const { d1Client } = await import('./price-feed-job.mjs');
const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
const query = d1Client({ ...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN });
const prev = ((await query('SELECT payload, generated_at FROM jayt_kv WHERE key = ?', [KEY])).results || [])[0];
let prevN = 0; try { prevN = JSON.parse(prev?.payload || '{}').quan?.length || 0; } catch {}
if (prev && prevN && so < prevN * 0.7 && Date.now() - Date.parse(prev.generated_at) < 864e5) { console.log(`GIU_BAN_CU moi ${so} < 70% cu ${prevN}`); process.exit(0); }
const payload = JSON.stringify({ ...g, loi: undefined });
if (payload.length > 950000) { console.error('GRABFOOD_LOI may: payload qua 950 KB'); process.exit(1); }
const now = new Date().toISOString();
await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at', [KEY, payload, g.luc, 'grabfood-dn-job', now]);
console.log(JSON.stringify({ status: 'PUBLISHED', key: KEY, quan: so, mon, bytes: payload.length, truoc: prevN }));
