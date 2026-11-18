import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const MAX_AGE = 72 * 3600000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const time = value => typeof value === 'string' && text(value) ? Date.parse(value) : NaN;
const fresh = (value, now) => time(value) <= now && now - time(value) <= MAX_AGE;

// Read the published order and comparison bindings; never join products by title.
export function top8PlatformEvidence(snapshot, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(snapshot?.shelves)) throw Error('TOP8_SNAPSHOT_INVALID');
 const shelf = snapshot.shelves.find(row => row?.id === 'deals');
 const items = Array.isArray(shelf?.items) ? shelf.items.slice(0, 8) : [];
 const rows = Array.from({length: 8}, (_, index) => {
  const item = items[index];
  const missingItem = !item ? (shelf ? 'Thiếu thẻ ở vị trí này' : 'Thiếu kệ deals') : null;
  const blocked = missingItem ?? (!text(item.evidence_tier) ? 'Thiếu evidence_tier' :
   !(time(item.expiresAt) > now) ? 'Giá thẻ hết hạn hoặc thiếu hạn' :
   item.status && item.status !== 'AVAILABLE' ? 'Thẻ chưa sẵn sàng' : null);
  const accepted = new Set(), rejected = new Map();
  const candidates = !item ? [] : [{platform: item.platform, price_vnd: item.priceVnd,
   source: item.source, expiresAt: item.expiresAt}, ...(Array.isArray(item.price_by_platform) ? item.price_by_platform : [])];
  // productDetails supplies explicit same-product keys. Similar products do not count.
  for (const detail of snapshot.productDetails ?? []) {
   if (!item || !text(item.id) || detail.itemId !== item.id || !text(detail.canonical_group_key)) continue;
   for (const row of detail.platform_prices ?? []) {
    if (row.canonical_group_key !== detail.canonical_group_key) continue;
    const deadline = Math.min(time(detail.expiresAt), time(row.expiresAt));
    candidates.push({...row, source: {label: row.source, checkedAt: row.observed_at},
     expiresAt: Number.isFinite(deadline) ? new Date(deadline).toISOString() : ''});
   }
  }
  if (!blocked) for (const row of candidates) {
   if (!PLATFORMS.includes(row?.platform)) continue;
   // price_by_platform has no expiry in v1: cap by the card and the source's 72h window.
   const expiry = row.expiresAt === undefined ? item.expiresAt : row.expiresAt;
   const reason = !(Number.isFinite(row.price_vnd) && row.price_vnd > 0) ? 'Giá không hợp lệ' :
    !text(row.source?.label) ? 'Thiếu nguồn giá' :
    !fresh(row.source?.checkedAt, now) ? 'Giờ kiểm thiếu, ở tương lai hoặc quá 72 giờ' :
    !(time(expiry) > now) ? 'Giá hết hạn hoặc thiếu hạn' : null;
   if (reason) rejected.set(row.platform, reason);
   else accepted.add(row.platform);
  }
  const platforms_missing = PLATFORMS.filter(platform => !accepted.has(platform));
  return {rank: index + 1, sku: text(item?.id) ? item.id : null,
   platforms_with_evidence: accepted.size, platforms_missing,
   ly_do_thieu: Object.fromEntries(platforms_missing.map(platform =>
    [platform, blocked ?? rejected.get(platform) ?? 'Chưa có giá đối chiếu cùng sản phẩm']))};
 });
 const passing = rows.filter(row => row.platforms_with_evidence >= 3).length;
 return {rows, passing, exitCode: passing < 8 ? 1 : 0};
}

export async function runTop8PlatformEvidence({snapshotFile = 'state/site-snapshot.json', now = Date.now(), log = console.log} = {}) {
 const snapshot = JSON.parse(await readFile(snapshotFile, 'utf8'));
 const result = top8PlatformEvidence(snapshot, {now});
 log('rank\tsku\tplatforms_with_evidence\tplatforms_missing\tly_do_thieu');
 for (const row of result.rows) log([row.rank, JSON.stringify(row.sku), row.platforms_with_evidence,
  row.platforms_missing.join(', '), JSON.stringify(row.ly_do_thieu)].join('\t'));
 log(`${result.passing}/8 the dat >= 3 san`);
 log('Phân bố số sàn theo thẻ: ' + result.rows.map(row => `${row.rank}:${row.platforms_with_evidence}${row.sku === null ? ' (thiếu thẻ)' : ''}`).join(', '));
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 2) {
   const key = {'--snapshot': 'snapshotFile', '--now': 'now'}[args[index]], value = args[index + 1];
   if (!key || !value || value.startsWith('--') || Object.hasOwn(options, key)) throw Error('TOP8_ARGUMENT_INVALID');
   options[key] = key === 'now' ? time(value) : value;
  }
  process.exitCode = (await runTop8PlatformEvidence(options)).exitCode;
 } catch (error) {
  console.error('TOP8_FAILED: ' + error.message);
  process.exitCode = 1;
 }
}
