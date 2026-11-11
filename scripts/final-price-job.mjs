import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {packageCatalog} from '../lib/pdp-packager.mjs';
import {matchCanonicalProducts} from '../lib/canonical-matcher.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {validatePriceHonesty} from '../lib/decide.mjs';
import {readFeedPriceHistory} from '../lib/feed-price-history.mjs';

const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const need = (condition, reason) => { if (!condition) throw Error(reason); };
// Some existing offline producers mark publication without a fixtureOnly flag.
const isFixture = value => {
 need(value?.fixtureOnly === undefined || typeof value.fixtureOnly === 'boolean', 'FINAL_PRICE_FIXTURE_FLAG_INVALID');
 return value?.fixtureOnly === true || value?.publication === 'HELD_FIXTURE';
};
// Schema checks for the additive pricing fields on the existing jayt-pdp-v1 contract.
export function validatePricePayload(payload) {
 need(payload?.schema === 'jayt-pdp-v1' && Array.isArray(payload.finalPriceTable) && payload.finalPriceTable.length > 0 &&
  Array.isArray(payload.comparison) && payload.crossPlatform, 'PDP_PRICE_SCHEMA_INVALID');
 for (const offer of payload.comparison || []) validatePriceHonesty(offer);
 validatePriceHonesty(payload.offer);
 const table = payload.finalPriceTable, cross = payload.crossPlatform, seen = new Set();
 const key = row => JSON.stringify([row.platform, row.id]);
 need(table.length === payload.comparison.length && cross.scope === 'OBSERVED_ITEM_PRICES_EXCLUDING_SHIPPING' &&
  Number.isFinite(sourceTime(cross.checkedAt)), 'PDP_COMPARISON_SCHEMA_INVALID');
 const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
 for (const row of table) {
  need(row && row.id != null && typeof row.platform === 'string' && typeof row.aff_link === 'string' &&
   Array.isArray(row.steps) && Array.isArray(row.applicableCoupons) && row.priceScope === 'ITEM_PRICE_EXCLUDING_SHIPPING', 'PDP_PRICE_ROW_INVALID');
  const offer = payload.comparison.find(offer => key(offer) === key(row));
  need(!seen.has(key(row)) && offer && offer.price === row.price && offer.aff_link === row.aff_link &&
   sourceTime(row.observedAt) <= sourceTime(cross.checkedAt), 'PDP_PRICE_OFFER_MISMATCH');
  seen.add(key(row));
  if (row.price === null) need(row.finalPrice === null && row.steps.length === 0 &&
   row.couponDiscount === 0 && row.paymentDiscount === 0 && row.applicableCoupons.length === 0, 'PDP_UNPRICED_ROW_INVALID');
  else {
   need([row.price, row.couponDiscount, row.paymentDiscount, row.finalPrice].every(nonnegative) &&
    row.price - row.couponDiscount - row.paymentDiscount === row.finalPrice, 'PDP_PRICE_ARITHMETIC_INVALID');
   let balance = row.price;
   need(row.steps[0]?.kind === 'SALE_PRICE' && row.steps[0].amount === balance, 'PDP_PRICE_STEPS_INVALID');
   const kinds = new Set();
   for (const [index, step] of row.steps.entries()) {
    need(nonnegative(step.amount) && typeof step.sourceUrl === 'string' &&
     sourceTime(step.observedAt) <= sourceTime(cross.checkedAt), 'PDP_PRICE_STEP_SOURCE_INVALID');
    if (index) { need(['COUPON', 'PAYMENT'].includes(step.kind), 'PDP_PRICE_STEPS_INVALID'); balance -= step.amount; }
    need(!kinds.has(step.kind), 'PDP_PRICE_STEPS_INVALID'); kinds.add(step.kind);
    if (step.kind === 'COUPON') need(!kinds.has('PAYMENT') && step.amount === row.couponDiscount && row.applicableCoupons.some(coupon =>
     coupon.id === step.id && coupon.code === step.code && coupon.discount === step.amount &&
     coupon.sourceUrl === step.sourceUrl && coupon.expiresAt === step.expiresAt), 'PDP_COUPON_STEP_INVALID');
    else need(step.sourceUrl === row.aff_link && (step.kind !== 'PAYMENT' ||
     step.amount === row.paymentDiscount && step.paymentMethod === row.paymentMethod && step.paymentMethod), 'PDP_PRICE_STEP_SOURCE_INVALID');
    if (index) need(sourceTime(step.expiresAt) > sourceTime(cross.checkedAt), 'PDP_PRICE_STEP_EXPIRED');
    need(step.balance === balance, 'PDP_PRICE_STEPS_INVALID');
   }
   need(kinds.has('COUPON') === (row.couponDiscount > 0) && kinds.has('PAYMENT') === (row.paymentDiscount > 0), 'PDP_PRICE_STEPS_INVALID');
   need(balance === row.finalPrice, 'PDP_PRICE_STEPS_INVALID');
  }
 }
 const available = [...new Set(table.filter(row => row.finalPrice !== null).map(row => row.platform))];
 need(Array.isArray(cross.platforms) && Array.isArray(cross.lowestObserved) && cross.platforms.length === available.length &&
  available.every(platform => cross.platforms.includes(platform)), 'PDP_COMPARISON_SCHEMA_INVALID');
 need(cross.status === (available.length >= 2 ? 'COMPARED' : 'INSUFFICIENT_PLATFORMS'), 'PDP_COMPARISON_STATUS_INVALID');
 const min = Math.min(...table.filter(row => row.finalPrice !== null).map(row => row.finalPrice));
 const expected = available.length >= 2 ? table.filter(row => row.finalPrice === min) : [];
 need(cross.lowestObserved.length === expected.length && expected.every(row => cross.lowestObserved.some(low =>
  low.id === row.id && low.platform === row.platform && low.finalPrice === row.finalPrice)), 'PDP_LOWEST_CLAIM_INVALID');
 return true;
}

// Local dry-run job outputs in; complete page payloads out. No publisher or D1 client.
export function collectFinalPrices(input = {}, options = {}) {
 const now = options.now ?? Date.now();
 need(Number.isFinite(now), 'FINAL_PRICE_CLOCK_INVALID');
 need(input && typeof input === 'object' && !Array.isArray(input) &&
  (input.schema === undefined || input.schema === 'jayt-final-price-input-v1'), 'FINAL_PRICE_INPUT_SCHEMA_INVALID');
 need(input.schema === undefined || typeof input.fixtureOnly === 'boolean', 'FINAL_PRICE_FIXTURE_FLAG_INVALID');
 const inputFixture = isFixture(input);
 const batches = input.batches ?? [{records: input.records ?? [], fixtureOnly: input.fixtureOnly}];
 need(Array.isArray(batches) && batches.every(batch => batch && Array.isArray(batch.records)), 'FINAL_PRICE_BATCHES_INVALID');
 const records = batches.flatMap(batch => {
  const batchFixture = isFixture(batch) || inputFixture;
  return batch.records.map(record => ({...record, fixtureOnly: isFixture(record) || batchFixture}));
 });
 const couponBatch = input.coupons, coupons = Array.isArray(couponBatch) ? couponBatch : couponBatch?.records ?? [];
 need(Array.isArray(coupons), 'FINAL_PRICE_COUPONS_INVALID');
 const couponFixture = isFixture(couponBatch) || inputFixture;
 const normalizedCoupons = coupons.map(coupon => ({...coupon, fixtureOnly: isFixture(coupon) || couponFixture}));
 const result = packageCatalog(records, {...options, now, coupons: normalizedCoupons,
  links: options.links ?? input.links ?? [], goRoutes: options.goRoutes ?? input.goRoutes ?? {},
  priceObservations: options.priceObservations ?? input.priceObservations ?? [],
  saleCalendar: options.saleCalendar ?? input.saleCalendar,
  minObservations: options.minObservations ?? input.minObservations});
 for (const record of result.records) validatePricePayload(JSON.parse(record.pdp_payload_json));
 const groups = [false, true].flatMap(fixture => matchCanonicalProducts(result.records.filter(record => record.fixtureOnly === fixture)))
  .map(group => ({canonical_group_key: group.canonical_group_key,
  ...JSON.parse(group.records[0].pdp_payload_json).crossPlatform,
  fixtureOnly: group.records.some(record => record.fixtureOnly === true)}));
 const realGroups = groups.filter(group => !group.fixtureOnly && group.status === 'COMPARED');
 const realPlatforms = [...new Set(realGroups.flatMap(group => group.platforms))];
 const accepted = realGroups.length >= 10 && platforms.every(platform => realPlatforms.includes(platform));
 const fixtureOnly = inputFixture || result.records.some(isFixture);
 return {schema: 'jayt-final-price-v1', mode: 'DRY_RUN', ...result, fixtureOnly,
  publication: fixtureOnly ? 'HELD_FIXTURE' : result.publication, groups,
  honestyGate: {status: result.records.length ? 'PASS' : 'NO_DATA', scope: 'LOCAL_SOURCE_TIME_AND_PRICE_ARITHMETIC'},
  affiliateGate: {status: 'HELD', redirectVerification: 'NOT_CHECKED_OFFLINE'},
  acceptance: {status: accepted ? 'PASS' : 'MISSING_REAL_COMPARISONS', realGroups: realGroups.length,
   requiredGroups: 10, realPlatforms, missingPlatforms: platforms.filter(platform => !realPlatforms.includes(platform))}};
}

export async function runFinalPriceJob({inputFile, now = Date.now(), paymentMethod, historyDir} = {}) {
 need(typeof inputFile === 'string' && inputFile.length > 0, 'FINAL_PRICE_INPUT_REQUIRED');
 const input = JSON.parse((await readFile(inputFile, 'utf8')).replace(/^\uFEFF/, ''));
 const history = await readFeedPriceHistory({directory: historyDir, now});
 return collectFinalPrices(input, {now, paymentMethod, priceObservations: [...(input.priceObservations ?? []), ...history]});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2), flags = {'--input': 'inputFile', '--now': 'now', '--payment-method': 'paymentMethod'};
  for (let index = 0; index < args.length; index++) {
   if (args[index] === '--dry-run') continue;
   const key = flags[args[index]], value = args[++index];
   need(key && !Object.hasOwn(options, key) && value && !value.startsWith('--'), 'FINAL_PRICE_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  process.stdout.write(JSON.stringify(await runFinalPriceJob(options)) + '\n');
 } catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
}
