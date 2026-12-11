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

// 11/12 TĐH 22:50: 1 aff_link CellphoneS lấy từ D1 (không qua jayt43.com/go -> không cộng click_daily), đi từng bước tới đích.
export async function affLinkFromD1({fetchImpl = globalThis.fetch, env = process.env} = {}) {
 const token = String(env.CLOUDFLARE_API_TOKEN_V3 || env.CLOUDFLARE_API_TOKEN || '').trim(), account = env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1';
 if (!token) return null;
 const sql = "SELECT json_extract(r.value,'$.aff_link') AS a FROM site_snapshot_current s, json_each(s.payload,'$.routes') r WHERE s.id=1 AND json_extract(r.value,'$.platform')='cellphones' AND json_extract(r.value,'$.aff_link') LIKE 'https://go.isclix.com/%' LIMIT 1 OFFSET ?";
 try {
  const r = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/e96bd0b5-d582-476b-84bb-be2ab1d2bc7f/query`, {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'content-type': 'application/json'}, body: JSON.stringify({sql, params: [new Date().getUTCHours() * 7 % 200]}), signal: AbortSignal.timeout(20000)});
  return (await r.json())?.result?.[0]?.results?.[0]?.a || null;
 } catch { return null; }
}

export async function followAffLink(link, {fetchImpl = globalThis.fetch, ua = CPS_UA.android} = {}) {
 const hops = [];
 let url = link;
 for (let i = 0; i < 8 && url; i++) {
  if (!hostAllowed(url)) { hops.push({host: safeHost(url), status: -1}); break; } // TĐH 23:00: chỉ isclix / accesstrade / cellphones / cps.onl
  let r;
  try { r = await fetchImpl(url, {redirect: 'manual', headers: {'user-agent': ua, accept: 'text/html'}, signal: AbortSignal.timeout(20000)}); }
  catch (e) { hops.push({host: safeHost(url), status: 0}); break; }
  hops.push({host: safeHost(url), status: r.status});
  const loc = r.headers.get('location');
  if (r.status >= 300 && r.status < 400 && loc) { url = new URL(loc, url).href; continue; }
  if (r.status === 200 && safeHost(url) === 'click.accesstrade.vn') { // trang AT chuyển bằng JS
   const m = (await r.text()).match(/https:\/\/(?:cellphones\.com\.vn|link\.cps\.onl)[^"'\s<>]+/);
   url = m ? m[0].replace(/&amp;/g, '&') : null; continue;
  }
  break;
 }
 const last = hops[hops.length - 1] || {};
 const reached = last.status === 200 && (last.host === 'cellphones.com.vn' || last.host === 'link.cps.onl');
 return {hops: hops.map(h => h.status + ' ' + h.host).join(' > '), reached};
}
const safeHost = u => { try { return new URL(u).hostname; } catch { return ''; } };
export const CPS_HOSTS = new Set(['go.isclix.com', 'click.accesstrade.vn', 'cellphones.com.vn', 'link.cps.onl']);
export const hostAllowed = u => { try { const x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password && !x.port && CPS_HOSTS.has(x.hostname); } catch { return false; } };

// Cờ config/an-san.json: 2 lượt liền cả 2 nguồn mây đều hỏng -> an=true; một nguồn tới được -> an=false. UNKNOWN giữ nguyên.
export function nextFlag(prev = {}, v, nowIso) {
 const p = {an: false, dem_hong: 0, ...prev};
 if (v.status === 'UNKNOWN') return {flag: p, changed: false};
 if (v.status === 'OK') {
  const flag = {...p, an: false, dem_hong: 0, ly_do: 'Toi duoc san tu ' + v.reachable.join('+'), tu: p.an ? nowIso : p.tu, tu_khoi_phuc: 'cps-link-health.yml'};
  return {flag, changed: p.an === true};
 }
 const dem = (p.dem_hong || 0) + 1;
 const on = dem >= 2;
 const flag = {...p, an: on || p.an === true, dem_hong: dem, ly_do: 'link.cps.onl/open-app hong tu GitHub va Cloudflare (' + dem + ' luot lien)', tu: on && !p.an ? nowIso : p.tu, tu_khoi_phuc: 'cps-link-health.yml'};
 return {flag, changed: on && p.an !== true};
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('cps-link-probe.mjs')) {
 const fs = await import('node:fs');
 const gh = await probeDirect();
 const link = await affLinkFromD1();
 if (link) { gh.aff = await followAffLink(link); if (gh.aff.reached) gh.calls.push({ua: 'android', target: 'https://cellphones.com.vn/aff-chain', status: 200, location: '', body: 'aff chain'}); }
 const sources = [gh, await probeWorker()];
 const v = verdict(sources);
 for (const s of sources) console.log('CPS_PROBE ' + JSON.stringify(s));
 console.log('CPS_VERDICT ' + JSON.stringify({at: new Date().toISOString(), ...v, aff: gh.aff ? gh.aff.hops : 'NO_D1_LINK'}));
 if (process.argv.includes('--apply')) {
  const file = 'config/an-san.json';
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const {flag, changed} = nextFlag(cfg.cellphones, v, new Date().toISOString());
  cfg.cellphones = flag;
  fs.writeFileSync(file, JSON.stringify(cfg) + '\n');
  console.log('CPS_FLAG ' + JSON.stringify({an: flag.an, dem_hong: flag.dem_hong, changed}));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\nan=${flag.an}\n`);
 }
 if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `status=${v.status}\n`);
}