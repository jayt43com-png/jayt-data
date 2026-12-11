// cps-link-probe.mjs (11/12 M2, TĐH 22:30): link mua CellphoneS có tới được trang sản phẩm không.
// Chuỗi thật: /go -> isclix -> click.accesstrade.vn -> cellphones.com.vn (đủ tham số AccessTrade) -> 302 link.cps.onl/open-app -> 403.
// Dò từ 2 nguồn IP: runner GitHub (gọi thẳng) và Worker jayt-offers-cron /cps-probe (Cloudflare). Mỗi URL 1 lần, không dồn dập.
// Kết luận: OK khi ÍT NHẤT một nguồn tới được trang sản phẩm (link.cps.onl không 403, hoặc cellphones.com.vn trả 200 không chuyển sang link.cps.onl).
import {CPS_PROBES, CPS_UA} from '../workers/jayt-offers-cron/worker.mjs';

const WORKER = 'https://jayt-offers-cron.jaytran1009.workers.dev/cps-probe';

export async function probeDirect(fetchImpl = globalThis.fetch) {
 const calls = [];
 for (const [ua, target] of CPS_PROBES) {
  let status = 0, location = '', body = '';
  try {
   const r = await fetchImpl(target, {redirect: 'manual', headers: {'user-agent': CPS_UA[ua], accept: 'text/html,application/json'}, signal: AbortSignal.timeout(20000)});
   status = r.status; location = (r.headers.get('location') || '').slice(0, 160); body = (await r.text()).replace(/\s+/g, ' ').slice(0, 120);
  } catch (e) { body = 'FETCH_ERROR ' + String(e?.message || e).slice(0, 80); }
  calls.push({ua, target: target.slice(0, 120), status, location, body});
  await new Promise(r => setTimeout(r, 1500));
 }
 return {source: 'github', calls};
}

export async function probeWorker({fetchImpl = globalThis.fetch, key = String(process.env.JAYT_OFFER_KEY || '').trim()} = {}) {
 if (!key) return {source: 'cloudflare', error: 'KEY_MISSING', calls: []};
 try {
  const r = await fetchImpl(WORKER, {headers: {'x-jayt-key': key}, signal: AbortSignal.timeout(60000)});
  if (!r.ok) return {source: 'cloudflare', error: 'HTTP_' + r.status, calls: []};
  const j = await r.json();
  return {source: 'cloudflare', colo: j.colo, calls: j.calls || []};
 } catch (e) { return {source: 'cloudflare', error: 'FETCH_ERROR', calls: []}; }
}

// Một nguồn "tới được" khi: trang đích cellphones (có tham số AT) trả 200, hoặc chuyển tới link.cps.onl và open-app không 403/5xx.
export function sourceReaches(src) {
 const calls = src.calls || [];
 if (!calls.length) return null; // không đo được -> không tính
 const landing = calls.filter(c => c.target.startsWith('https://cellphones.com.vn/'));
 const openApp = calls.filter(c => c.target.startsWith('https://link.cps.onl/open-app'));
 const landingOk = landing.some(c => c.status === 200);
 const openAppOk = openApp.some(c => c.status > 0 && c.status < 400);
 return landingOk || openAppOk;
}

export function verdict(sources) {
 const measured = sources.filter(s => sourceReaches(s) !== null);
 if (!measured.length) return {status: 'UNKNOWN', reachable: null, measured: 0};
 const reach = measured.filter(s => sourceReaches(s));
 return {status: reach.length ? 'OK' : 'CPS_LINK_HONG', reachable: reach.map(s => s.source), measured: measured.length};
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('cps-link-probe.mjs')) {
 const sources = [await probeDirect(), await probeWorker()];
 const v = verdict(sources);
 for (const s of sources) console.log('CPS_PROBE ' + JSON.stringify(s));
 console.log('CPS_VERDICT ' + JSON.stringify({at: new Date().toISOString(), ...v}));
 if (process.env.GITHUB_OUTPUT) (await import('node:fs')).appendFileSync(process.env.GITHUB_OUTPUT, `status=${v.status}\n`);
}
