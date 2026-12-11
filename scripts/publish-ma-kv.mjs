// publish-ma-kv.mjs (11/12 M2, TĐH + Chủ tịch duyệt bảng jayt_kv 12:25): ghi đủ kệ mã từng sàn vào D1 jayt_kv
// với khóa ma:<sàn> để /ma (M6) đọc thẳng, bỏ trần 24 mã của gói lite. Không cắt mã (luật 22).
// Kệ một sàn rơi quá 1/2 so với dòng đang có thì giữ dòng cũ. Payload < 1 MB. Một câu đọc (5 dòng) mỗi lượt.
// Usage: node scripts/publish-ma-kv.mjs <bundle.json>   Env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID. Không in khóa.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export const MA_KEYS = Object.freeze([
 ['ma:shopee', 'vouchers-shopee'],
 ['ma:lazada', 'vouchers-lazada'],
 ['ma:tiktok', 'vouchers-tiktokshop'],
 ['ma:tiki', 'vouchers-tiki'],
 ['ma:cellphones', 'vouchers-cellphones']
]);
const MAX_BYTES = 1000000;

export function maPayloads(bundle) {
 const snap = bundle?.snapshot ?? bundle ?? {};
 const shelves = Array.isArray(snap.shelves) ? snap.shelves : [];
 const generatedAt = bundle?.generatedAt ?? snap.generatedAt ?? null;
 const routeList = Array.isArray(bundle?.routes) ? bundle.routes : Array.isArray(snap.routes) ? snap.routes : [];
 const out = {};
 for (const [key, shelfId] of MA_KEYS) {
  const sh = shelves.find(s => s?.id === shelfId);
  const items = Array.isArray(sh?.items) ? sh.items : [];
  // Kèm bản ghi routes của chính các mã này để nút /go không phụ thuộc gói snapshot có đủ routes hay không.
  const paths = new Set(items.map(i => i?.goPath).filter(Boolean));
  const routes = routeList.filter(r => paths.has(r?.goPath));
  out[key] = {schema: 'jayt-ma-kv-v1', shelf: shelfId, title: sh?.title ?? null, generatedAt, count: items.length, items, routes, missing_routes: paths.size - new Set(routes.map(r => r.goPath)).size};
 }
 return out;
}

export function decideMaWrite(prevCount, newCount) {
 if (!(newCount > 0)) return {write: false, why: 'EMPTY'};
 if (prevCount > 0 && newCount * 2 < prevCount) return {write: false, why: 'DROP_OVER_HALF'};
 return {write: true, why: 'OK'};
}

export async function publishMaKv(bundle, {query, now = Date.now(), source = 'jayt-data/publish-ma-kv'} = {}) {
 const payloads = maPayloads(bundle);
 const keys = Object.keys(payloads);
 const prevRows = (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${keys.map(() => '?').join(',')})`, keys)).results || [];
 const prevCount = {};
 for (const r of prevRows) { try { prevCount[r.key] = (JSON.parse(r.payload)?.items || []).length; } catch { prevCount[r.key] = 0; } }
 const written = {}, held = {};
 const nowIso = new Date(now).toISOString();
 for (const key of keys) {
  const p = payloads[key];
  const d = decideMaWrite(prevCount[key] || 0, p.items.length);
  if (!d.write) { held[key] = d.why; continue; }
  let body = JSON.stringify(p);
  if (Buffer.byteLength(body) >= MAX_BYTES) { held[key] = 'OVER_1MB'; continue; }
  await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
   [key, body, p.generatedAt || nowIso, source, nowIso]);
  written[key] = p.items.length;
  if (p.missing_routes) held[key + ':missing_routes'] = p.missing_routes;
 }
 return {job: 'ma-kv', status: Object.keys(written).length ? 'OK' : 'HELD', written, held, prev: prevCount};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const file = process.argv[2];
 if (!file) { console.error('usage: node scripts/publish-ma-kv.mjs <bundle.json>'); process.exit(64); }
 const bundle = JSON.parse(await readFile(file, 'utf8'));
 const {d1Client} = await import('./price-feed-job.mjs');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 const r = await publishMaKv(bundle, {query});
 console.log('MA_KV ' + JSON.stringify(r));
 process.exit(r.status === 'OK' ? 0 : 1);
}
