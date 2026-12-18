// Đưa gói Đà Nẵng vào dòng snapshot D1 mà trang đọc. Không đổi bảng, chỉ ghi khi dòng chưa đổi lúc đang sửa.
// Dùng: node scripts/dn-keo-d1.mjs <goi.json> [--key dnKeo|dnQuan] [--dry-run]
//  dnKeo  = ưu đãi quán, rạp, app (dao-keo/goi.json)
//  dnUuDaiChuoi = 11/12 M5: uu dai chuoi con han + duong JayT (state/out/venue-promos.json)
//  dnQuan = 10/12 M5: <= 30 quán chọn lọc đã qua cổng chất lượng (data/danang/foody_quan.json)
import {snapshotTooLarge, fitSnapshotBudget} from '../lib/snapshot-size-budget.mjs';
import {readFile} from 'node:fs/promises';
import {packPayload} from '../lib/payload-compact.mjs';
import {assertSnapshotWrite} from '../lib/snapshot-write-gate.mjs';
import {giaDaSoat} from '../lib/danang-menu.mjs';
import {ganKe, giaTuCafe28, boDiemFoody, quanConGiu, GIU_QUA_HAN_NGAY} from '../lib/dn-ke-hop-tui.mjs';
const MAX = 8.5 * 1024 * 1024;
export function goiDat(g, now = Date.now()) {
 if (!g || !Array.isArray(g.items) || g.items.length < 6 || !g.cua) return 'it uu dai';
 // 14/12 M5: goi dao cu (nguon chan IP) van ghi duoc khi the thuong hieu (id th-) vua kiem trong ngay; web chi in the th- khi goi qua 3 ngay
 if (!(now - Date.parse(g.luc) < 3 * 864e5) && !(now - Date.parse(g.thuong_hieu_luc) < 864e5 && g.items.some(o => /^th-/.test(o.id)))) return 'goi cu';
 if (!g.items.every(o => o.id && o.name && o.val && o.line)) return 'thieu truong';
 if (Buffer.byteLength(JSON.stringify(g)) > 120e3) return 'goi qua nang';
 return '';
}
const https = u => /^https:\/\//.test(String(u ?? ''));
export function quanDat(g, now = Date.now()) {
 if (!g || !Array.isArray(g.items) || g.items.length < 12) return 'it quan';
 if (g.items.length > 30) return 'qua 30 quan';
 // 18/12 M5: qua han doc lai thi con 30 ngay khong kem gia (lib/dn-ke-hop-tui.mjs quanConGiu); qua nua thi la goi cu
 if (!(now - Date.parse(g.luc) < (7 + GIU_QUA_HAN_NGAY) * 864e5)) return 'goi cu';
 const bad = g.items.map(o => quanConGiu(o, now) ?? o).find(o => !o.id || !o.name || !/^danang-(places|coffee)$/.test(o.shelf) || !https(o.image) || !https(o.imageSource) ||
  !(o.price_range?.min_vnd > 0 || o.gia_qua_han) || !Array.isArray(o.hours) || !o.hours.length || !o.district || !(Date.parse(o.expires_at) > now));
 if (bad) return 'thieu truong ' + (bad.id || '?');
 if (Buffer.byteLength(JSON.stringify(g)) > 120e3) return 'goi qua nang';
 return '';
}
export function ganGoi(payload, g, key = 'dnKeo') {
 const snap = payload.snapshot ?? payload;
 const moc = o => Math.max(Date.parse(o.luc) || 0, Date.parse(o.thuong_hieu_luc) || 0);
 if (snap[key] && moc(snap[key]) >= moc(g)) return false;
 snap[key] = g; return true;
}
export function layGoi(payload, key = 'dnKeo') { const snap = payload?.snapshot ?? payload; return snap && snap[key] && Array.isArray(snap[key].items) ? snap[key] : null; }
async function d1() {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 return d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
}
async function main() {
 // 10/12 M5: --lay <key> <out.json>: chép gói đang có trên D1 ra tệp TRƯỚC khi vòng dựng lại snapshot (ưu đãi chỉ máy nhà ở Việt Nam đào được, vouchersan chặn IP nước ngoài)
 const li = process.argv.indexOf('--lay');
 if (li > 0) {
  const key = process.argv[li + 1], out = process.argv[li + 2], query = await d1();
  const row = ((await query('SELECT payload FROM site_snapshot_current WHERE id = 1')).results || [])[0];
  const g = row && typeof row.payload === 'string' ? layGoi(JSON.parse(row.payload), key) : null;
  if (!g) { console.log(JSON.stringify({status: 'NONE', key})); process.exitCode = 2; return; }
  const {writeFile} = await import('node:fs/promises'); await writeFile(out, JSON.stringify(g));
  console.log(JSON.stringify({status: 'SAVED', key, luc: g.luc, items: g.items.length})); return;
 }
 const ki = process.argv.indexOf('--key'), key = ki > 0 ? process.argv[ki + 1] : 'dnKeo';
 if (!['dnKeo', 'dnQuan', 'dnUuDaiChuoi'].includes(key)) throw new Error('key la ' + key);
 const dry = process.argv.includes('--dry-run'), raw = JSON.parse(await readFile(process.argv[2], 'utf8'));
 // dnUuDaiChuoi: dau vao la state/out/venue-promos.json, loc qua lib/dn-uu-dai-chuoi.mjs (con han, chi nhanh Da Nang, duong JayT)
 const g = key === 'dnQuan' ? {luc: raw.luc, nguon: raw.nguon, items: (raw.items || []).map(boDiemFoody)} : key === 'dnUuDaiChuoi' ? (raw?.luc && Array.isArray(raw?.items) && !raw?.generated_at ? raw : (await import('../lib/dn-uu-dai-chuoi.mjs')).dnUuDaiChuoiKhoi(raw)) : raw;
 const loi = key === 'dnQuan' ? quanDat(g) : key === 'dnUuDaiChuoi' ? (g ? '' : 'khong co uu dai chuoi con han') : goiDat(g);
 if (loi) { console.log(JSON.stringify({status: 'HELD', key, loi})); process.exitCode = 2; return; }
 // 11/12 TĐH P0: --payload <tep>: gắn vào gói ứng viên TRƯỚC bước ghi D1 (cùng lượt), không đọc/ghi D1.
 const pi = process.argv.indexOf('--payload'), pfile = pi > 0 ? process.argv[pi + 1] : '';
 const query = pfile ? null : await d1();
 const row = pfile ? {generated_at: null, payload: await readFile(pfile, 'utf8')} : ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1')).results || [])[0];
 if (!row || typeof row.payload !== 'string') { console.log(JSON.stringify({status: 'NO_ROW'})); process.exitCode = 2; return; }
 const payload = packPayload(JSON.parse(row.payload));
 const doiGoi = ganGoi(payload, g, key);
 // 11/12 M5: gan quan chon loc co gia + uu dai chuoi vao shelves (giao dien go-live-1 chi doc shelves)
 let giaSoat = new Map(); try { giaSoat = giaDaSoat(JSON.parse(await readFile('data/danang/quan_an_60.json', 'utf8'))); } catch (e) { console.error('GIA_SOAT_LOI ' + String(e?.message || e).slice(0, 120)); }
 let giaChuoi = []; try { giaChuoi = giaTuCafe28(JSON.parse(await readFile('data/danang/cafe_28.json', 'utf8'))); } catch {}
 const doiKe = ganKe(payload.snapshot ?? payload, Date.now(), {giaChuoi, giaSoat});
 if (!doiGoi && !doiKe) { console.log(JSON.stringify({status: 'SAME', key})); return; }
 const keDem = ['danang-places', 'danang-coffee'].map(id => { const sh = (payload.snapshot ?? payload).shelves; const k = Array.isArray(sh) ? sh.find(r => r?.id === id) : sh?.[id]; return k?.items ? `${id}=${k.items.length}(dnq ${k.items.filter(i => i.dn_quan).length}, menu ${k.items.filter(i => i.dn_menu).length}, gia ${k.items.filter(i => +i.priceVnd > 0 || +i.price_range?.min_vnd > 0).length})` : id + '=0'; }).join(' ');
 console.log('DN_KE ' + keDem);
 // 11/12 M5: qua tran 3,3 MiB thi dung bac cat chung (lich su gia, catalog; giu mon dang tren ke), khong bo goi Da Nang
 if (snapshotTooLarge(JSON.stringify(payload))) { const f = fitSnapshotBudget(payload); console.log('DN_FIT ' + JSON.stringify({before: f.before, after: f.after, steps: f.steps})); }
 const text = JSON.stringify(payload), bytes = Buffer.byteLength(text);
 if (bytes > MAX) { console.log(JSON.stringify({status: 'HELD_SIZE', bytes})); process.exitCode = 2; return; }
 if (dry) { console.log(JSON.stringify({status: 'DRY_RUN', key, bytes, items: g.items.length})); return; }
 if (snapshotTooLarge(text)) throw Object.assign(Error('SNAPSHOT_PAYLOAD_TOO_LARGE'), {code: 'SNAPSHOT_PAYLOAD_TOO_LARGE'});
 if (pfile) { const {writeFile, rename} = await import('node:fs/promises'); await writeFile(pfile + '.tmp', text); await rename(pfile + '.tmp', pfile); console.log(JSON.stringify({status: 'PAYLOAD_FILE', key, bytes, items: g.items.length})); return; }
 assertSnapshotWrite({next: payload, nextText: text, current: JSON.parse(row.payload), currentText: row.payload, checkCoupons: true}, 'dn-keo-d1 ' + key);
 const res = await query('UPDATE site_snapshot_current SET payload = ? WHERE id = 1 AND generated_at = ?', [text, row.generated_at]);
 console.log(JSON.stringify({status: Number(res?.meta?.changes ?? res?.changes) === 0 ? 'SKIPPED_NEWER' : 'PUBLISHED', key, bytes, items: g.items.length}));
}
if (process.argv[1]?.endsWith('dn-keo-d1.mjs')) main().catch(e => { console.error('dn-keo-d1 FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });
