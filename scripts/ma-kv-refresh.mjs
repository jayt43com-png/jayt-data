// ma-kv-refresh.mjs (11/12 M2, TĐH): ghi lại jayt_kv ma:<sàn> mỗi 30 phút, không chờ vòng mây (~90 phút).
// Nguồn: dòng ma:<sàn> đang có + kệ vouchers-* của gói D1 đang chạy (site_snapshot_current), hợp theo id.
// Bỏ mã hết hạn, mã không còn AVAILABLE (hết lượt), mã bị khách báo hỏng >= 2 lần trong 24 giờ.
// Cổng theo sàn: không ít hơn số mã còn dùng được của dòng cũ; rỗng hoặc rơi > 1/2 thì giữ dòng cũ.
// Một sàn lỗi không chặn sàn khác. Đọc ~7 dòng, ghi <= 5 dòng mỗi lượt.
// Usage: node scripts/ma-kv-refresh.mjs   Env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID. Không in khóa.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {MA_KEYS} from './publish-ma-kv.mjs';

const DAY = 864e5;
const itemId = it => String(it?.id ?? it?.code ?? JSON.stringify(it));

export function usable(it, now, dead = new Set()) {
 const st = String(it?.status ?? 'AVAILABLE').toUpperCase();
 if (st !== 'AVAILABLE') return false;
 const e = Date.parse(it?.expiresAt || it?.expires_at || '');
 if (Number.isFinite(e) && e <= now) return false;
 if (dead.has(itemId(it)) || (it?.code && dead.has(String(it.code)))) return false;
 return true;
}

export function refreshOne(prev, d1Shelf, {now, dead = new Set()}) {
 const prevItems = Array.isArray(prev?.items) ? prev.items : [];
 const seen = new Set(), items = [];
 for (const it of [...prevItems, ...(Array.isArray(d1Shelf?.items) ? d1Shelf.items : [])]) {
  const id = itemId(it);
  if (seen.has(id)) continue;
  seen.add(id);
  if (usable(it, now, dead)) items.push(it);
 }
 const prevUsable = prevItems.filter(it => usable(it, now, dead)).length;
 if (!items.length) return {write: false, why: 'EMPTY', items};
 if (items.length < prevUsable) return {write: false, why: 'FEWER_THAN_PREV', items};
 if (prevItems.length && items.length * 2 < prevItems.length) return {write: false, why: 'DROP_OVER_HALF', items};
 const paths = new Set(items.map(i => i?.goPath).filter(Boolean));
 const routes = (Array.isArray(prev?.routes) ? prev.routes : []).filter(r => paths.has(r?.goPath));
 return {write: true, why: 'OK', items, routes, dropped: prevItems.length - prevItems.filter(it => usable(it, now, dead)).length};
}

export async function refreshMaKv({query, now = Date.now()}) {
 const keys = MA_KEYS.map(([k]) => k);
 const nowIso = new Date(now).toISOString();
 const prevRows = (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${keys.map(() => '?').join(',')})`, keys)).results || [];
 const prev = {};
 for (const r of prevRows) { try { prev[r.key] = JSON.parse(r.payload); } catch {} }
 let d1Shelves = [];
 try {
  const row = ((await query("SELECT json_extract(payload,'$.snapshot.shelves') AS s FROM site_snapshot_current WHERE id = 1")).results || [])[0];
  const s = row?.s ? JSON.parse(row.s) : [];
  d1Shelves = Array.isArray(s) ? s.filter(x => /^vouchers-/.test(x?.id || '')) : [];
 } catch {}
 const dead = new Set();
 try {
  const rows = (await query("SELECT coupon_id FROM coupon_votes WHERE type = 'report_dead' AND created_at > ? GROUP BY coupon_id HAVING COUNT(*) >= 2", [new Date(now - DAY).toISOString()])).results || [];
  for (const r of rows) dead.add(String(r.coupon_id));
 } catch {}
 const out = {job: 'ma-kv-refresh', at: nowIso, written: {}, held: {}, dropped: {}, errors: {}};
 for (const [key, shelfId] of MA_KEYS) {
  try {
   const p = prev[key];
   const r = refreshOne(p, d1Shelves.find(s => s.id === shelfId), {now, dead});
   if (!r.write) { out.held[key] = r.why; continue; }
   const body = JSON.stringify({...(p || {}), schema: 'jayt-ma-kv-v1', shelf: shelfId, count: r.items.length, items: r.items, routes: r.routes, refreshedAt: nowIso});
   if (Buffer.byteLength(body) >= 1e6) { out.held[key] = 'OVER_1MB'; continue; }
   await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, source = excluded.source, updated_at = excluded.updated_at',
    [key, body, p?.generatedAt || nowIso, 'jayt-data/ma-kv-refresh', nowIso]);
   out.written[key] = r.items.length;
   if (r.dropped) out.dropped[key] = r.dropped;
  } catch (e) { out.errors[key] = String(e?.message || e).slice(0, 120); }
 }
 out.status = Object.keys(out.written).length === keys.length ? 'OK' : Object.keys(out.written).length ? 'PARTIAL' : 'HELD';
 return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const {d1Client} = await import('./price-feed-job.mjs');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 const r = await refreshMaKv({query});
 console.log('MA_KV_REFRESH ' + JSON.stringify(r));
 process.exit(r.status === 'HELD' ? 1 : 0);
}
