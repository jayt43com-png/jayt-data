// publish-d1-enrich.mjs (03/12 TĐH, V2-11673 phần 2): vòng dữ liệu gọi ngay sau export-studio-bundle.
// Đọc dòng snapshot D1 (site_snapshot_current id=1), gắn mã ghép/giá sau mã/so sàn từ gói vừa export theo id + cùng giá
// (lib/d1-enrich-from-bundle.mjs), ghi lại ĐÚNG dòng đó, chỉ khi generated_at chưa đổi (không đè bản đẩy mới hơn). Không đổi bảng.
// Dùng: node scripts/publish-d1-enrich.mjs <site-snapshot-bundle.json> [--dry-run] [--d1-file <payload.json>]
// Env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID; database_id đọc từ wrangler.toml. Không in khóa.
import {readFile} from 'node:fs/promises';
import {enrichSnapshotFromBundle} from '../lib/d1-enrich-from-bundle.mjs';
import {attachReviews} from '../lib/review-ledger.mjs';
import {fillD1FromBundle} from '../lib/d1-fill-from-bundle.mjs';

const MAX_PAYLOAD = 9 * 1024 * 1024;
async function main() {
 const args = process.argv.slice(2), file = args[0], dry = args.includes('--dry-run');
 const fi = args.indexOf('--d1-file'), d1File = fi > 0 ? args[fi + 1] : null;
 if (!file) { console.error('usage: node scripts/publish-d1-enrich.mjs <bundle.json> [--dry-run] [--d1-file <payload.json>]'); process.exit(64); }
 const bundle = JSON.parse(await readFile(file, 'utf8'));
 let query = null, row;
 if (d1File) row = {generated_at: null, payload: await readFile(d1File, 'utf8')};
 else {
  const {d1Client} = await import('./price-feed-job.mjs');
  const config = await readFile('wrangler.toml', 'utf8');
  const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  row = ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1')).results || [])[0];
 }
 if (!row || typeof row.payload !== 'string') { console.log(JSON.stringify({status: 'NO_ROW'})); process.exitCode = 2; return; }
 const payload = JSON.parse(row.payload);
 const snap = payload.snapshot ?? payload;
 const before = (snap.shelves || []).find(s => s?.id === 'deals')?.items?.filter(x => x?.best_coupon).length ?? 0;
 const r = enrichSnapshotFromBundle(snap, bundle.snapshot ?? bundle, {now: Date.now()});
 // 03/12: đánh giá thật (sách Tiki, quán Foody, phim Moveek) vào D1 cùng lượt
 let rv = {books: 0, venues: 0, films: 0};
 try { rv = attachReviews(snap, JSON.parse(await readFile('state/out/review-ledger.json', 'utf8')), {now: Date.now()}); } catch {}
 r.items += rv.books + rv.venues + rv.films;
 // 06/12 TĐH (V2-11717): mã vouchers-* 4 sàn + mẹo của gói chưa có trên D1 -> mang sang kèm route /go (ngân sách 7,5 MB), khách production thấy đủ 5 sàn
 const fill = fillD1FromBundle(payload, bundle, {now: Date.now()});
 r.items += Object.values(fill.vouchers).reduce((a, b) => a + b, 0) + fill.tips;
 const after = (snap.shelves || []).find(s => s?.id === 'deals')?.items?.filter(x => x?.best_coupon).length ?? 0;
 const text = JSON.stringify(payload);
 const info = {items: r.items, coupons: r.coupons, cross: r.cross, reviews: rv, fill, dealsWithCoupon: `${before}->${after}`, bytes: text.length, generatedAt: snap.generatedAt};
 if (!r.items) { console.log(JSON.stringify({status: 'NOTHING', ...info})); return; }
 if (text.length > MAX_PAYLOAD) { console.log(JSON.stringify({status: 'HELD_SIZE', ...info})); process.exitCode = 2; return; }
 if (dry || !query) { console.log(JSON.stringify({status: 'DRY_RUN', ...info})); return; }
 const res = await query('UPDATE site_snapshot_current SET payload = ? WHERE id = 1 AND generated_at = ?', [text, row.generated_at]);
 const changed = Number(res?.meta?.changes ?? res?.changes ?? NaN);
 console.log(JSON.stringify({status: changed === 0 ? 'SKIPPED_NEWER' : 'PUBLISHED', changes: Number.isFinite(changed) ? changed : null, ...info}));
}
main().catch(e => { console.error('publish-d1-enrich FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });
