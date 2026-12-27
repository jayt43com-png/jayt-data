// jayt-kiem-nhanh (09/12 TDH): Cloudflare cron, khong can may nha. Moi 5 phut kiem lai vai mon khach dang thay (Tiki, CellphoneS):
// het hang / het ban / gia tang > 5% o HAI luot lien tiep thi an ngay. San chan may doc thi nghi 2 gio, khong tim cach vuot.
// Ngan sach goi mien phi: 288 luot/ngay, moi luot <= PER_RUN trang + 3-5 cau D1. Trang thai nam o health_state (monitor = kiem-nhanh).
import {readTikiOffer,tikiKey} from '../lib/radar-tiki.mjs';
import {refreshAll} from '../workers/jayt-kv-cron/worker.mjs';
export const MONITOR = 'kiem-nhanh', PER_RUN = 4, COOL_MS = 2 * 3600000, MAX_AGE_MS = 6 * 3600000, TOLERANCE = 0.05;
export const HIDDEN_AT = '1970-01-01T00:00:00.000Z';
const MAX_BYTES = 600000;

export function targetOf(d) {
 const s = String(d.sourceUrl || '');
 if (d.platform === 'Tiki') {
  const m = /^https:\/\/tiki\.vn\/.*-p(\d+)\.html/.exec(s); if (!m) return null;
  const sp = /[?&]spid=(\d+)/.exec(s);
  return `https://tiki.vn/api/v2/products/${m[1]}${sp ? '?spid=' + sp[1] : ''}`;
 }
 return d.platform === 'CellphoneS' && /^https:\/\/cellphones\.com\.vn\//.test(s) ? s : null;
}
export function parseTiki(text) {
 const price = /"price":(\d+)/.exec(text), stock = /"inventory_status":"([a-z_]+)"/.exec(text);
 return price && stock ? {price: Number(price[1]), inStock: stock[1] === 'available'} : null;
}
// Tra ket qua ngay khi thay khoi Product, khong doc het trang (gioi han thoi gian tinh cua Cloudflare).
export function parseCellphones(text) {
 for (let i = text.indexOf('application/ld+json'); i >= 0; i = text.indexOf('application/ld+json', i + 1)) {
  const end = text.indexOf('</script>', i); if (end < 0) return null;
  const b = text.slice(i, end), o = b.indexOf('"offers"'); if (o < 0) continue;
  const p = /"(?:price|lowPrice)"\s*:\s*"?(\d+)/.exec(b.slice(o)), a = /"availability"\s*:\s*"[^"]*?(InStock|PreOrder|LimitedAvailability|OutOfStock|SoldOut|Discontinued)/i.exec(b.slice(o));
  if (p && a) return {price: Number(p[1]), inStock: /InStock|PreOrder|Limited/i.test(a[1])};
 }
 return null;
}
export function judge(d, obs) {
 if (!obs) return 'khong-doc-duoc';
 if (obs.gone) return 'het-ban';
 if (!obs.inStock) return 'het-hang';
 return obs.price > Number(d.priceVnd) * (1 + TOLERANCE) ? 'gia-tang' : 'dung';
}
async function observe(d, fetchImpl) {
 const url = targetOf(d); if (!url || d.platform==='Tiki'&&!tikiKey(d.sourceUrl)) return null;
 try {
  const r = await fetchImpl(url, {...(d.platform==='Tiki'?{redirect:'error'}:{}),headers: {'accept-language': 'vi-VN,vi;q=0.9', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'}, signal: AbortSignal.timeout(12000)});
  if (r.status === 404 || r.status === 410) { await r.body?.cancel(); return {gone: true}; }
  if (r.status !== 200) { await r.body?.cancel(); return null; }
  const parse = d.platform === 'Tiki' ? raw=>{const obs=readTikiOffer(d.sourceUrl,raw);return obs.state==='read'?obs:null} : parseCellphones, dec = new TextDecoder(), reader = r.body.getReader();
  let text = '', next = 0;
  for (;;) {
   const {done, value} = await reader.read();
   if (value) text += dec.decode(value, {stream: true});
   if (done || text.length >= MAX_BYTES) { await reader.cancel().catch(() => {}); return parse(text); }
   if (d.platform!=='Tiki' && text.length >= next) { next = text.length + 60000; const hit = parse(text); if (hit) { await reader.cancel().catch(() => {}); return hit; } }
  }
 } catch { return null; }
}

// One conditional write for at most PER_RUN exact readings. If any source row
// changed while awaiting the seller, leave that row alone.
export async function recordOffers(db,rows,iso) {
 const entries=rows.filter(x=>x.v==='dung' && x.d.platform==='Tiki' && x.obs.offerKey &&
  x.obs.price===x.d.priceVnd && !x.d.hiddenReason && !x.d.hidden && x.d.id===x.id &&
  String(x.d.status_discount)!=='0' && (!x.d.verifiedAt || Date.parse(x.d.verifiedAt)<Date.parse(iso)) &&
  [x.d.expiresAt,x.d.expires_at,x.d.het_han].every(v=>v==null||Date.parse(v)>Date.parse(iso)));
 if(!entries.length)return 0;
 if(entries.length>PER_RUN)throw Error('OFFER_LIMIT');
 const args=entries.flatMap(x=>[x.id,x.prior,x.obs.offerKey,x.obs.stockLeft,x.d.sourceUrl]);
 const stmt=`WITH proof(pid,prior,tag,qty,url) AS (VALUES ${entries.map(()=>'(?,?,?,?,?)').join(',')})
 UPDATE live_deals_multi AS d SET payload=json_set(d.payload,'$.verifiedBasis','trang-san',
 '$.verifiedAt',?,'$.stock_read_at',?,'$.stock_source',proof.url,'$.stock_left',proof.qty,'$.radarTiki',proof.tag)
 FROM proof WHERE d.id=proof.pid AND d.platform='Tiki' AND d.payload=proof.prior AND d.observed_at>?`;
 const res=await db.prepare(stmt).bind(...args,iso,iso,HIDDEN_AT).run();
 return res?.meta?.changes ?? null;
}
export async function run({db, hide, now = Date.now(), fetchImpl = fetch, clock=Date.now}) {
 const iso = new Date(now).toISOString(), saved = await db.prepare('SELECT details FROM health_state WHERE monitor = ?').bind(MONITOR).first();
 let st = {}; try { st = JSON.parse(saved?.details || '{}'); } catch {}
 const cool = st.cool || {}, sus = st.sus || {};
 const active = ['Tiki', 'CellphoneS'].filter(p => !(cool[p] > now));
 const out = {luc: iso, cursor: st.cursor || '', cool, sus: {}, doc: {}, an: [], giu: null};
 if (active.length) {
  const marks = active.map(() => '?').join(','), cut = new Date(now - MAX_AGE_MS).toISOString(), susIds = Object.keys(sus).slice(0, 2);
  const pick = async (extra, args, limit) => (await db.prepare(`SELECT id, payload FROM live_deals_multi WHERE observed_at > ? AND platform IN (${marks}) ${extra} ORDER BY id LIMIT ?`).bind(cut, ...active, ...args, limit).all()).results || [];
  let rows = susIds.length ? await pick(`AND id IN (${susIds.map(() => '?').join(',')})`, susIds, 2) : [];
  const more = await pick('AND id > ?', [out.cursor], PER_RUN - rows.length);
  out.cursor = more.length === PER_RUN - rows.length ? more[more.length - 1].id : ''; // het vong thi quay lai dau
  const seen = new Set(rows.map(r => r.id)); rows = rows.concat(more.filter(r => !seen.has(r.id)));
  const res = await Promise.all(rows.map(async r => { let d; try { d = JSON.parse(r.payload); } catch { return null; } const obs = await observe(d, fetchImpl); return {id: r.id, prior:r.payload, d, obs, v: judge(d, obs)}; }));
  const ok = res.filter(Boolean);
  if(hide)out.tikiExactSaved=await recordOffers(db,ok,new Date(clock()).toISOString());
  for (const x of ok) { const s = out.doc[x.d.platform] ??= {n: 0, dung: 0, hong: 0, chan: 0}; s.n++; s[x.v === 'dung' ? 'dung' : x.v === 'khong-doc-duoc' ? 'chan' : 'hong']++; }
  for (const [p, s] of Object.entries(out.doc)) if (s.n >= 2 && s.chan / s.n > 0.5) cool[p] = now + COOL_MS;
  const bad = ok.filter(x => x.v !== 'dung' && x.v !== 'khong-doc-duoc');
  if (ok.length >= 4 && bad.length > ok.length / 2 + susIds.length) out.giu = 'qua nhieu mon hong mot luot, nghi bo doc sai'; // khong an
  else for (const x of bad) {
   // chi an khi cung luot do co mon cung san doc ra 'dung' (bo doc dang chay tot)
   if (sus[x.id] !== x.v || !out.doc[x.d.platform].dung) { out.sus[x.id] = x.v; continue; }
   out.an.push(x.id + ':' + x.v);
   if (!hide) continue;
   const payload = JSON.stringify({...x.d, hiddenReason: x.v, hiddenAt: iso, ...(x.v === 'gia-tang' ? {hiddenPriceVnd: x.obs.price} : {})});
   const saved=await db.prepare('UPDATE live_deals_multi SET observed_at = ?, payload = ? WHERE id = ? AND observed_at > ? AND payload = ?').bind(HIDDEN_AT, payload, x.id, HIDDEN_AT,x.prior).run();
   if(saved?.meta?.changes===0)out.an.pop();
  }
  if (hide && out.an.length) await db.prepare('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)').bind(iso).run();
 }
 out.luot = (st.luot || 0) + 1; out.tongAn = (st.tongAn || 0) + (hide ? out.an.length : 0);
 await db.prepare('INSERT INTO health_state (monitor, lease_token, lease_until, details, checked_at) VALUES (?, NULL, 0, ?, ?) ON CONFLICT (monitor) DO UPDATE SET details = excluded.details, checked_at = excluded.checked_at').bind(MONITOR, JSON.stringify(out), iso).run();
 return out;
}

export default {
 async scheduled(event, env, ctx) {
  // 10 phut mot lan goi may lay deal trong jayt-data (src/gom-deal.js); loi ben do khong lam hong kiem nhanh.
  if (env.GOM && Math.floor(event.scheduledTime / 60000) % 10 < 5) ctx.waitUntil(env.GOM.gom(event.scheduledTime).catch(e => console.log('gom-deal', String(e?.message || e).slice(0, 120))));
  // 11/12 M1 (TĐH): lịch GitHub bỏ lượt và gói miễn phí hết cron (5/5) -> cò dự phòng ở đây: phút :05 và :35 dựng lại
  // jayt_kv deals:<sàn> trong D1 (workers/jayt-kv-cron/worker.mjs, cổng không ít hơn theo sàn trong SQL), tuổi khóa <= 30 phút.
  // 11/12 P0 TĐH: /mua 0 món sau lượt ghi 10:05Z -> TẮT tới khi M6 xác nhận gốc; bật lại bằng var KV_CRON = "1".
  if (env.KV_CRON === '1' && Math.floor(event.scheduledTime / 60000) % 30 === 5) ctx.waitUntil(refreshAll(env.JAYT_DATA_DB, event.scheduledTime).then(r => console.log('KV_CRON ' + JSON.stringify(r))).catch(e => console.log('kv-cron', String(e?.message || e).slice(0, 120))));
  await run({db: env.JAYT_DATA_DB, hide: env.HIDE === '1', now: event.scheduledTime});
 }
};