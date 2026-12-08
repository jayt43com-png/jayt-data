// Đưa gói ưu đãi Đà Nẵng (dao-keo/goi.json) vào dòng snapshot D1 mà trang đọc: snapshot.dnKeo. Không đổi bảng, chỉ ghi khi dòng chưa đổi lúc đang sửa.
// Dùng: node scripts/dn-keo-d1.mjs <goi.json> [--dry-run]
import {readFile} from 'node:fs/promises';
import {packPayload} from '../lib/payload-compact.mjs';
const MAX = 8.5 * 1024 * 1024;
export function goiDat(g, now = Date.now()) {
 if (!g || !Array.isArray(g.items) || g.items.length < 6 || !g.cua) return 'it uu dai';
 if (!(now - Date.parse(g.luc) < 3 * 864e5)) return 'goi cu';
 if (!g.items.every(o => o.id && o.name && o.val && o.line)) return 'thieu truong';
 if (Buffer.byteLength(JSON.stringify(g)) > 120e3) return 'goi qua nang';
 return '';
}
export function ganGoi(payload, g) {
 const snap = payload.snapshot ?? payload;
 if (snap.dnKeo && Date.parse(snap.dnKeo.luc) >= Date.parse(g.luc)) return false;
 snap.dnKeo = g; return true;
}
async function main() {
 const dry = process.argv.includes('--dry-run'), g = JSON.parse(await readFile(process.argv[2], 'utf8')), loi = goiDat(g);
 if (loi) { console.log(JSON.stringify({status: 'HELD', loi})); process.exitCode = 2; return; }
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 const row = ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1')).results || [])[0];
 if (!row || typeof row.payload !== 'string') { console.log(JSON.stringify({status: 'NO_ROW'})); process.exitCode = 2; return; }
 const payload = packPayload(JSON.parse(row.payload));
 if (!ganGoi(payload, g)) { console.log(JSON.stringify({status: 'SAME'})); return; }
 const text = JSON.stringify(payload), bytes = Buffer.byteLength(text);
 if (bytes > MAX) { console.log(JSON.stringify({status: 'HELD_SIZE', bytes})); process.exitCode = 2; return; }
 if (dry) { console.log(JSON.stringify({status: 'DRY_RUN', bytes, items: g.items.length})); return; }
 const res = await query('UPDATE site_snapshot_current SET payload = ? WHERE id = 1 AND generated_at = ?', [text, row.generated_at]);
 console.log(JSON.stringify({status: Number(res?.meta?.changes ?? res?.changes) === 0 ? 'SKIPPED_NEWER' : 'PUBLISHED', bytes, items: g.items.length}));
}
if (process.argv[1]?.endsWith('dn-keo-d1.mjs')) main().catch(e => { console.error('dn-keo-d1 FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });