import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {classifyCoupon} from '../lib/coupon-benefits.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {VOUCHER_PLATFORMS, platformKey, voucherFunnelKey, voucherFunnelReason} from '../lib/voucher-funnel-reasons.mjs';

const blank = () => ({raw: 0, qua_precheck: 0, con_han: 0, len_ke: 0,
 loai: {duplicate: 0, expired: 0, min_spend_over_price: 0, checked_over_24h: 0, missing_scope: 0, missing_expiry: 0, missing_checked_at: 0, not_on_shelf: 0}, dieu_kien_khong_dat: {}, chenh: 0});
const rows = value => Array.isArray(value) ? value : value?.records ?? [];

export function buildVoucherShelfFunnel(records, snapshot, {now = Date.now()} = {}) {
 if (!Array.isArray(records) || !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('VOUCHER_FUNNEL_INPUT_INVALID');
 const per_marketplace = Object.fromEntries(VOUCHER_PLATFORMS.map(platform => [platform, blank()]));
 const shelfKeys = new Set(), accounted = new Set(), seen = new Set();
 for (const shelf of snapshot?.shelves ?? []) {
  const platform = platformKey(shelf.id?.startsWith('vouchers-') ? shelf.id.slice(9) : null);
  if (!VOUCHER_PLATFORMS.includes(platform)) continue;
  for (const row of shelf.items ?? []) if (typeof row?.code === 'string' && row.code.trim()) {
   const key = voucherFunnelKey(row, platform, true);
   if (key) shelfKeys.add(key);
  }
 }
 let unknown_platform = 0;
 for (const row of records) {
  const supplied = platformKey(row?.platform ?? row?.merchant);
  const platform = VOUCHER_PLATFORMS.includes(supplied) ? supplied : 'unknown';
  if (platform === 'unknown') unknown_platform++;
  if (!per_marketplace[platform]) per_marketplace[platform] = blank();
  const stats = per_marketplace[platform], key = voucherFunnelKey(row, platform);
  stats.raw++;
  if (key && seen.has(key)) { stats.loai.duplicate++; continue; }
  if (key) seen.add(key);
  const onShelf = shelfKeys.has(key), decision = voucherFunnelReason(row, {now, onShelf});
  stats.qua_precheck += Number(decision.qua_precheck);
  stats.con_han += Number(decision.con_han);
  // Snapshot presence is observed independently of eligibility diagnostics.
  if (onShelf) {
   stats.len_ke++;
   if (decision.reason) stats.dieu_kien_khong_dat[decision.reason] = (stats.dieu_kien_khong_dat[decision.reason] ?? 0) + 1;
   else accounted.add(key);
  } else if (decision.reason) stats.loai[decision.reason] = (stats.loai[decision.reason] ?? 0) + 1;
 }
 const totals = blank();
 for (const stats of Object.values(per_marketplace)) {
  stats.chenh = stats.raw - stats.len_ke - Object.values(stats.loai).reduce((sum, value) => sum + value, 0);
  for (const field of ['raw', 'qua_precheck', 'con_han', 'len_ke', 'chenh']) totals[field] += stats[field];
  for (const [reason, count] of Object.entries(stats.loai)) totals.loai[reason] = (totals.loai[reason] ?? 0) + count;
  for (const [reason, count] of Object.entries(stats.dieu_kien_khong_dat)) totals.dieu_kien_khong_dat[reason] = (totals.dieu_kien_khong_dat[reason] ?? 0) + count;
 }
 return {schema: 'jayt-voucher-shelf-funnel-v1', as_of: new Date(now).toISOString(), per_marketplace, totals,
  unknown_platform, shelf_without_eligible_raw: [...shelfKeys].filter(key => !accounted.has(key)).length};
}

// Read captured API rows BEFORE collection gates, including expired/held codes.
// A capture's per-code id follows parseCoupon, rather than merging by code.
export function funnelInputRecords(document) {
 const records = [...rows(document?.couponRecords), ...rows(document?.feeds?.coupons)];
 const input = document?.couponInput ?? document;
 const captures = input?.snapshots ?? (input?.accessTrade ? [input.accessTrade] : []);
 const all = [...captures, ...(document?.couponSnapshot ? [document.couponSnapshot] : []),
  ...(document?.data && !document?.couponInput ? [document] : [])];
 for (const capture of all) for (const row of rows(capture?.data?.data ?? capture?.data)) {
  const platform = platformKey(row?.platform ?? row?.merchant ?? capture.merchant);
  for (const coupon of row?.coupons?.length ? row.coupons : [null]) {
   const code = coupon?.coupon_code ?? row?.code;
   const id = row?.voucher_id ?? (row?.id != null && code ? `${platform}:ACCESSTRADE:${row.id}:${code}` : row?.id);
   const classification = classifyCoupon(row ?? {}, coupon ?? {});
   const shop = coupon?.shop_id ?? row?.shop_id;
   records.push({...row, id, voucher_id: id, platform, code, classification,
    scope: row?.scope ?? (shop != null ? String(shop) === '0' ? 'toan_san' : 'shop' : null), shop_id: shop,
    minimum_spend: classification.minimum_spend, expires_at: coupon?.end_time ?? row?.end_time,
    observed_at: row?.observed_at ?? capture.observed_at});
  }
 }
 if (document?.schema === 'jayt-coupons-optimized-v1') records.push(...rows(document.coupons));
 return records;
}

export async function runVoucherShelfFunnel({directory = 'state', now = Date.now(), dryRun = false} = {}) {
 const input_files = [], missing_files = [], unreadable_files = [];
 async function read(name) {
  try { return JSON.parse((await readFile(join(directory, name), 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) {
   (error.code === 'ENOENT' ? missing_files : unreadable_files).push(name);
   return null;
  }
 }
 let snapshot = null, snapshot_file = null;
 for (const name of ['cloud/site-snapshot.json', 'site-snapshot.json']) {
  const document = await read(name);
  if (Array.isArray(document?.shelves)) { snapshot = document; snapshot_file = name; break; }
 }
 const records = [], covered = new Set(), input_stage = {};
 // Prefer the current build input, then standalone captures. Never add mirrored
 // optimized projections to an already measured platform's raw denominator.
 for (const name of ['cloud/snapshot-input.json', 'cloud/coupons-accesstrade.json', 'inbox/coupon-multi.json',
  'inbox/coupons-accesstrade.json', 'feed-jobs.status.json', 'out/coupons-optimized.json', 'coupons-optimized.json']) {
  const document = await read(name);
  if (!document) continue;
  const candidates = funnelInputRecords(document), selected = candidates.filter(row => !covered.has(platformKey(row?.platform ?? row?.merchant)));
  if (!selected.length) continue;
  records.push(...selected); input_files.push(name);
  for (const row of selected) {
   const platform = platformKey(row?.platform ?? row?.merchant);
   covered.add(platform);
   input_stage[platform ?? 'unknown'] = document.schema === 'jayt-coupons-optimized-v1' ? 'optimized_fallback' : 'raw';
  }
 }
 const report = {...buildVoucherShelfFunnel(records, snapshot, {now}),
  status: snapshot && records.length && !unreadable_files.length && Object.values(input_stage).every(stage => stage === 'raw') ? 'OK' : 'PARTIAL',
  snapshot_file, input_files, input_stage, missing_files, unreadable_files};
 if (!dryRun) {
  const output = join(directory, 'out/voucher-shelf-funnel.json');
  await mkdir(join(directory, 'out'), {recursive: true});
  await writeFile(output, JSON.stringify(report, null, 1) + '\n');
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2), seen = new Set();
  for (let index = 0; index < args.length; index++) {
   const flag = args[index];
   if (seen.has(flag)) throw Error('VOUCHER_FUNNEL_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   const value = args[++index];
   if (!['--directory', '--now'].includes(flag) || !value || value.startsWith('--')) throw Error('VOUCHER_FUNNEL_ARGUMENT_INVALID');
   options[flag === '--now' ? 'now' : 'directory'] = flag === '--now' ? sourceTime(value) : value;
  }
  const report = await runVoucherShelfFunnel(options);
  console.table(Object.entries(report.per_marketplace).map(([san, stats]) => ({san, ...stats, loai: JSON.stringify(stats.loai)})));
  console.log(JSON.stringify(report));
  if (report.totals.chenh !== 0) process.exitCode = 1;
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
