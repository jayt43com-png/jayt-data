// 12/12 M4 (TĐH): flash sale các sàn ngoài Shopee cho /san, chạy GitHub Actions 30 phút/lần, ghi MỘT dòng D1
// health_state monitor='san-flash-multi'; Worker jayt-san-live trả ở GET /flash. Chỉ trang/API công khai, không đăng nhập;
// 403/429/captcha thì ghi lý do và bỏ sàn đó lượt này, không vượt. Sàn chưa có nguồn: ghi rõ, không bịa.
// Ngân sách D1: 48 lượt ghi 1 dòng/ngày. Khóa Cloudflare đọc từ biến môi trường, không in ra.
import {parseLazadaFlash, buildFlashMulti} from '../lib/flash-multi.mjs';

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const BLOCK_RE = /punish|x5sec|_____tmd_____|slide to verify|captcha/i;
export const MONITOR = 'san-flash-multi';

async function get(url) {
  const r = await fetch(url, {headers: {'user-agent': UA, 'accept-language': 'vi-VN', accept: 'text/html,application/json'}, signal: AbortSignal.timeout(20000)});
  const t = await r.text();
  if ([403, 429].includes(r.status)) return {blocked: 'HTTP_' + r.status};
  if (r.status !== 200) return {err: 'HTTP_' + r.status};
  return {text: t};
}

async function lazada(now) {
  const source = 'lazada.vn trang Flash Sale (JSON nhúng)';
  const g = await get('https://www.lazada.vn/wow/i/vn/LandingPage/flashsale');
  if (g.blocked || g.err) return {status: g.blocked ? 'BLOCKED' : 'ERROR', source, reason: g.blocked || g.err};
  const r = parseLazadaFlash(g.text, now);
  if (!r.items.length && BLOCK_RE.test(g.text) && !r.found) return {status: 'BLOCKED', source, reason: 'captcha'};
  return {source, items: r.items, found: r.found, drops: r.drops, reason: r.items.length ? null : 'trang trả 0 món flash'};
}

// Tiki: API deal công khai (đo 12/12 00:05 trả 0 món); món flash do trình duyệt tải, chưa có API đọc được.
async function tiki() {
  const source = 'tiki.vn/api/v2/widget/deals/collection';
  const g = await get('https://tiki.vn/api/v2/widget/deals/collection?page=1&per_page=40');
  if (g.blocked || g.err) return {status: g.blocked ? 'BLOCKED' : 'ERROR', source, reason: g.blocked || g.err};
  let j = null; try { j = JSON.parse(g.text); } catch {}
  const n = Array.isArray(j?.data) ? j.data.length : 0;
  return {status: 'NO_SOURCE', source, reason: n ? `API deal trả ${n} dòng, chưa đối chiếu được giờ và suất flash` : 'API deal công khai trả 0 món; món flash Tiki do trình duyệt tải, chưa có nguồn đọc được'};
}

// browser: kết quả scripts/flash-browser-job.mjs (Chromium chạy ngầm) cho Tiki và CellphoneS, nếu có.
export async function run(now = Date.now(), browser = null) {
  const parts = {
    lazada: await lazada(now).catch((e) => ({status: 'ERROR', reason: String(e.message || e).slice(0, 80)})),
    tiki: browser?.tiki?.items?.length ? browser.tiki : (browser?.tiki?.status === 'BLOCKED' ? browser.tiki : await tiki().catch((e) => ({status: 'ERROR', reason: String(e.message || e).slice(0, 80)}))),
    cellphones: browser?.cellphones || {status: 'NO_SOURCE', source: 'cellphones.com.vn', reason: 'chưa chạy trình duyệt chạy ngầm lượt này'},
    tiktok: {status: 'NO_SOURCE', source: 'tiktok.com', reason: 'trang TikTok trả captcha cho máy đọc 12/12; không vượt'},
  };
  return buildFlashMulti(parts, now);
}

async function d1Upsert(doc) {
  const TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
  const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1';
  const DB = process.env.JAYT_D1_ID || 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f';
  if (!TOKEN) throw new Error('NO_CF_TOKEN');
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${DB}/query`, {
    method: 'POST', headers: {Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json'},
    body: JSON.stringify({sql: 'INSERT INTO health_state (monitor, details, checked_at) VALUES (?, ?, ?) ON CONFLICT (monitor) DO UPDATE SET details = excluded.details, checked_at = excluded.checked_at', params: [MONITOR, JSON.stringify(doc), doc.observed_at]}),
  });
  const j = await r.json().catch(() => null);
  if (!j?.success) throw new Error('D1_' + r.status);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('flash-multi-job.mjs')) {
  const bi = process.argv.indexOf('--browser-file');
  let browser = null;
  if (bi > 0) { try { browser = JSON.parse((await import('node:fs')).readFileSync(process.argv[bi + 1], 'utf8')); } catch (e) { console.error('Không đọc được tệp trình duyệt: ' + e.message); } }
  const doc = await run(Date.now(), browser);
  const sum = Object.fromEntries(Object.entries(doc.platforms).map(([p, v]) => [p, {status: v.status, count: v.count, deep30: v.deep30 ?? 0, reason: v.reason || null}]));
  console.log('FLASH_MULTI_SUMMARY ' + JSON.stringify({at: doc.observed_at, platforms: sum}));
  if (process.argv.includes('--write')) {
    if (!doc.platforms.lazada.count) { console.error('Lazada 0 món: không ghi đè bản tốt cũ'); process.exit(1); }
    // 16/12 M2 (TĐH): trần ghi D1 ngày/giờ; hoãn thì giữ bản cũ, có ::warning và tóm tắt lượt.
    const {xetGhi} = await import('../lib/tran-ghi-d1.mjs');
    const ghi = await xetGhi({job: 'flash-multi', accountId: process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1'});
    if (ghi.ghi === false) console.log('FLASH_MULTI_D1 hoan ' + ghi.ly);
    else { await d1Upsert(doc); console.log('FLASH_MULTI_D1 ok'); }
  }
}
