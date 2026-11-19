import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const integer = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const time = value => typeof value === 'string' && text(value) ? Date.parse(value) : NaN;
const counter = () => ({total: 0, valid: 0, invalid: 0, errors: {}});

// Audit each displayed claim, including repeated deals on different shelves.
// Snapshot v1 best_coupon contains a computed discount, not the original terms.
// Missing terms must remain an error; discount_vnd cannot prove its own calculation.
export function auditPriceAfterCoupon(snapshot, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('PRICE_AUDIT_CLOCK_INVALID');
 if (!Array.isArray(snapshot?.shelves)) throw Error('PRICE_AUDIT_SNAPSHOT_INVALID');
 const claims = [];
 for (const [i, shelf] of snapshot.shelves.entries()) {
  if (!Array.isArray(shelf?.items)) throw Error('PRICE_AUDIT_ITEMS_INVALID');
  shelf.items.forEach((deal, j) => claims.push({deal, path: `shelves[${i}].items[${j}]`}));
 }
 for (const key of ['listingOffers', 'deals']) {
  if (snapshot[key] === undefined) continue;
  if (!Array.isArray(snapshot[key])) throw Error('PRICE_AUDIT_ITEMS_INVALID');
  snapshot[key].forEach((deal, i) => claims.push({deal, path: `${key}[${i}]`}));
 }
 const report = {...counter(), by_platform: Object.fromEntries(
  ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].map(platform => [platform, counter()])), failures: []};
 for (const {deal, path} of claims) {
  if (!deal || !(Object.hasOwn(deal, 'price_after_coupon') || Object.hasOwn(deal, 'best_coupon'))) continue;
  const platform = text(deal.platform) ? deal.platform : 'unknown';
  if (!Object.hasOwn(report.by_platform, platform)) {
   Object.defineProperty(report.by_platform, platform, {value: counter(), enumerable: true});
  }
  const errors = new Set(), add = error => errors.add(error);
  const price = deal.priceVnd ?? deal.price_vnd ?? deal.price;
  const stored = deal.price_after_coupon, coupon = deal.best_coupon;
  if (!integer(price) || price <= 0) add('INVALID_PRICE');
  if (!integer(stored) || stored <= 0) add('INVALID_PRICE_AFTER_COUPON');
  if (integer(price) && integer(stored) && stored > price) add('PRICE_ABOVE_ORIGINAL');
  let expected = null;
  if (!coupon || typeof coupon !== 'object' || Array.isArray(coupon)) add('MISSING_BEST_COUPON');
  else {
   if (!text(coupon.voucher_id) || !text(coupon.code)) add('MISSING_COUPON_ID_OR_CODE');
   const source = coupon.source;
   const sourced = typeof source === 'object' && source !== null ?
    text(source.label) && Number.isFinite(time(source.checkedAt)) : text(source) && Number.isFinite(time(coupon.observed_at));
   if (!sourced) add('MISSING_COUPON_SOURCE');
   const expiry = time(coupon.expires_at);
   if (!Number.isFinite(expiry)) add('MISSING_COUPON_EXPIRY');
   else if (expiry <= now) add('EXPIRED_COUPON');
   // Accept the repository's normalized classification or explicit monetary terms.
   const terms = coupon.classification ?? coupon;
   const minimum = Object.hasOwn(terms, 'minimum_spend') ? terms.minimum_spend : terms.min_spend;
   const kind = String(terms.kind ?? terms.discount_type ?? '').toUpperCase();
   const value = kind === 'PERCENT' ? terms.discount_percentage ?? terms.value : terms.discount_value ?? terms.value;
   const cap = Object.hasOwn(terms, 'max_value') ? terms.max_value : terms.max_discount;
   if (!integer(minimum)) add('MISSING_OR_INVALID_MIN_SPEND');
   else if (integer(price) && minimum > price) add('MIN_SPEND_ABOVE_PRICE');
   const percent = kind === 'PERCENT', amount = kind === 'AMOUNT';
   const validCap = cap == null ? !percent : integer(cap) && cap > 0;
   if (!validCap) add('MISSING_OR_INVALID_CAP');
   if ((!percent && !amount) || !integer(value) || value <= 0 || percent && value > 100) add('INVALID_DISCOUNT_TERMS');
   else if (integer(price) && price > 0 && validCap) {
    const rawDiscount = percent ? Number(BigInt(price) * BigInt(value) / 100n) : value;
    const discount = Math.min(rawDiscount, cap ?? rawDiscount);
    expected = Math.max(0, price - discount);
    if (expected <= 0) add('NON_POSITIVE_PRICE_AFTER_COUPON');
    if (integer(stored) && Math.abs(stored - expected) > 1) add('PRICE_MISMATCH');
    if (coupon.discount_vnd !== undefined && (!integer(coupon.discount_vnd) || Math.abs(coupon.discount_vnd - discount) > 1)) add('DISCOUNT_MISMATCH');
    if (integer(cap) && (integer(stored) && price - stored > cap || integer(coupon.discount_vnd) && coupon.discount_vnd > cap)) add('DISCOUNT_ABOVE_CAP');
   }
  }
  for (const counts of [report, report.by_platform[platform]]) {
   counts.total++;
   counts[errors.size ? 'invalid' : 'valid']++;
   for (const error of errors) counts.errors[error] = (counts.errors[error] ?? 0) + 1;
  }
  if (errors.size) report.failures.push({id: deal.id ?? null, platform, path,
   expected_price_after_coupon: expected, errors: [...errors]});
 }
 return report;
}

export async function runPriceAfterCouponAudit({snapshotFile = 'state/site-snapshot.json',
 outputFile = 'state/out/price-after-coupon-audit.json', now = Date.now()} = {}) {
 if (resolve(snapshotFile) === resolve(outputFile)) throw Error('PRICE_AUDIT_OUTPUT_OVERWRITES_SOURCE');
 const snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
 const report = auditPriceAfterCoupon(snapshot, {now});
 const payload = JSON.stringify(report, null, 1) + '\n';
 let previous;
 try { previous = await readFile(outputFile, 'utf8'); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (previous !== payload) {
  await mkdir(dirname(outputFile), {recursive: true});
  await writeFile(outputFile, payload);
 }
 return report;
}

// Standalone entry point for V2-10770; automatic scheduling is a separate item.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2), seen = new Set();
  const keys = {'--snapshot': 'snapshotFile', '--output': 'outputFile', '--now': 'now'};
  for (let i = 0; i < args.length; i += 2) {
   const flag = args[i], value = args[i + 1];
   if (!Object.hasOwn(keys, flag) || seen.has(flag) || !value || value.startsWith('--')) throw Error('PRICE_AUDIT_ARGUMENT_INVALID');
   seen.add(flag);
   options[keys[flag]] = flag === '--now' ? time(value) : value;
  }
  const report = await runPriceAfterCouponAudit(options);
  console.log(JSON.stringify({total: report.total, valid: report.valid, invalid: report.invalid, by_platform: report.by_platform}));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
