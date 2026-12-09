import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {normalizeVoucherConditions, voucherConditionCoverage} from '../lib/voucher-conditions.mjs';

const text = value => typeof value === 'string' && value.trim() !== '';
const shopee = row => String(row?.platform ?? row?.merchant ?? '').trim().toLowerCase() === 'shopee';
function shopId(value) {
 if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return null;
 const id = String(value ?? '').trim();
 return /^[1-9]\d{0,29}$/.test(id) ? id : null;
}
function voucherId(row) {
 const id = row.voucher_id ?? row.id;
 return text(id) ? id.trim() : Number.isSafeInteger(id) && id >= 0 ? String(id) : null;
}
function dealShopId(row) {
 const direct = shopId(row.shop_id);
 if (direct) return direct;
 // Match the existing Shopee datafeed adapter's explicit product URL identity.
 for (const url of [row.url, row.product_url, row.source_url]) {
  const match = /^https:\/\/shopee\.vn\/product\/(\d+)\/\d+(?:[/?#]|$)/.exec(String(url ?? ''));
  if (match) return shopId(match[1]);
 }
 return null;
}

// Inventory coverage, not voucher eligibility or a promise of a discounted price.
// Retain expired codes in the captured inventory; never calculate a coupon saving.
export function buildShopeeShopVoucherCoverage(coupons, deals, {now = Date.now()} = {}) {
 if (!Array.isArray(coupons) || !Array.isArray(deals) || !Number.isFinite(now) ||
  !Number.isFinite(new Date(now).getTime())) throw Error('SHOP_COVERAGE_INPUT_INVALID');
 const shops = new Map(), seen = new Map(), conflicts = new Set();
 let rejected_vouchers = 0, unresolved_deals = 0;
 for (const row of coupons) {
  if (!shopee(row)) continue;
  const shop = shopId(row.shop_id), id = voucherId(row);
  if (row.scope !== 'shop' || !shop || !id || !text(row.code)) { rejected_vouchers++; continue; }
  if (!seen.has(id)) seen.set(id, shop);
  else if (seen.get(id) !== shop) conflicts.add(id);
 }
 // An ambiguous voucher identity must not inflate either shop's inventory.
 for (const [id, shop] of seen) {
  if (conflicts.has(id)) continue;
  shops.set(shop, (shops.get(shop) ?? 0) + 1);
 }
 const covered = new Set();
 for (const row of deals) {
  if (!shopee(row) || row.is_deal === false) continue;
  const shop = dealShopId(row);
  if (!shop) { unresolved_deals++; continue; }
  if (shops.has(shop)) covered.add(shop);
 }
 const missing = [...shops].filter(([shop]) => !covered.has(shop));
 missing.sort(([a, n], [b, m]) => m - n || (a < b ? -1 : a > b ? 1 : 0));
 const shopVouchers = coupons.filter(row => shopee(row) && row.scope === 'shop' && shopId(row.shop_id) && voucherId(row) && text(row.code));
 const conditionRows = coupons.filter(row => shopee(row)).map(row => row.conditions ? row.conditions : normalizeVoucherConditions(row).conditions);
 return {schema: 'jayt-shopee-shop-voucher-coverage-v1', generated_at: new Date(now).toISOString(),
  shops_with_vouchers: shops.size, shops_with_vouchers_and_deals: covered.size,
  shops_with_vouchers_without_deals: shops.size - covered.size,
  coverage_ratio: shops.size ? covered.size / shops.size : 0,
  top_missing_shops: missing.slice(0, 20).map(([shop_id, voucher_count]) => ({shop_id, voucher_count})),
  rejected_vouchers, conflicting_voucher_ids: conflicts.size, unresolved_deals,
  shop_voucher_records: shopVouchers.length,
  unique_shop_voucher_shops: shops.size,
  shops_with_vouchers_not_in_deals: missing.length,
  condition_coverage: voucherConditionCoverage(conditionRows)};
}

function couponRows(document) {
 const rows = Array.isArray(document) ? document : document?.feeds?.coupons?.records ??
  document?.couponRecords ?? (document?.schema === 'jayt-coupons-optimized-v1' ? document.coupons : document?.records);
 if (!Array.isArray(rows)) throw Error('SHOP_COVERAGE_COUPONS_INVALID');
 return rows;
}
function dealRows(document) {
 const catalog = document?.catalog ?? document;
 const rows = Array.isArray(catalog) ? catalog : catalog?.batches !== undefined ?
  (Array.isArray(catalog.batches) ? catalog.batches.flatMap(batch => {
   if (!Array.isArray(batch?.records)) throw Error('SHOP_COVERAGE_DEALS_INVALID');
   return batch.records;
  }) : null) : catalog?.records ?? catalog?.items;
 if (!Array.isArray(rows)) throw Error('SHOP_COVERAGE_DEALS_INVALID');
 return rows;
}

export async function runShopeeShopVoucherCoverage({couponFile = 'state/out/coupons-optimized.json',
 dealFile = 'state/cloud/snapshot-input.json', outputFile = 'state/out/shopee-shop-voucher-coverage.json',
 now = Date.now(), dryRun = false} = {}) {
 // Never overwrite either input, including through a relative path alias.
 if ([couponFile, dealFile].some(file => resolve(file) === resolve(outputFile))) throw Error('SHOP_COVERAGE_OUTPUT_IS_INPUT');
 const [coupons, deals] = await Promise.all([couponFile, dealFile].map(async file =>
  JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))));
 const report = {...buildShopeeShopVoucherCoverage(couponRows(coupons), dealRows(deals), {now}),
  input_files: {coupons: couponFile, deals: dealFile}};
 // Missing or malformed inputs throw before touching the previous report.
 if (!dryRun) {
  await mkdir(dirname(outputFile), {recursive: true});
  await writeFile(outputFile + '.tmp', JSON.stringify(report, null, 1) + '\n');
  await rename(outputFile + '.tmp', outputFile);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  const keys = {'--coupons': 'couponFile', '--deals': 'dealFile', '--output': 'outputFile', '--now': 'now'};
  for (let index = 0; index < args.length; index++) {
   const flag = args[index];
   if (seen.has(flag)) throw Error('SHOP_COVERAGE_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   const key = Object.hasOwn(keys, flag) && keys[flag], value = args[++index];
   if (!key || !value || value.startsWith('--')) throw Error('SHOP_COVERAGE_ARGUMENT_INVALID');
   options[key] = flag === '--now' ? Date.parse(value) : value;
  }
  console.log(JSON.stringify(await runShopeeShopVoucherCoverage(options)));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
