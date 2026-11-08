import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {packageCatalog} from '../lib/pdp-packager.mjs';
import {matchCanonicalProducts} from '../lib/canonical-matcher.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {validatePriceHonesty} from '../lib/decide.mjs';

const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const need = (condition, reason) => { if (!condition) throw Error(reason); };
// Schema checks for the additive pricing fields on the existing jayt-pdp-v1 contract.
export function validatePricePayload(payload) {
 need(payload?.schema === 'jayt-pdp-v1' && Array.isArray(payload.finalPriceTable) && payload.crossPlatform, 'PDP_PRICE_SCHEMA_INVALID');
 for (const offer of payload.comparison || []) validatePriceHonesty(offer);
 validatePriceHonesty(payload.offer);
 const table = payload.finalPriceTable, cross = payload.crossPlatform;
 const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
 for (const row of table) {
  need(row && row.id != null && typeof row.platform === 'string' && typeof row.aff_link === 'string' &&
   Array.isArray(row.steps) && Array.isArray(row.applicableCoupons) && row.priceScope === 'ITEM_PRICE_EXCLUDING_SHIPPING', 'PDP_PRICE_ROW_INVALID');
  if (row.price === null) need(row.finalPrice === null && row.steps.length === 0, 'PDP_UNPRICED_ROW_INVALID');
  else {
   need([row.price, row.couponDiscount, row.paymentDiscount, row.finalPrice].every(nonnegative) &&
    row.price - row.couponDiscount - row.paymentDiscount === row.finalPrice, 'PDP_PRICE_ARITHMETIC_INVALID');
   let balance = row.price;
   need(row.steps[0]?.kind === 'SALE_PRICE' && row.steps[0].amount === balance, 'PDP_PRICE_STEPS_INVALID');
   for (const [index, step] of row.steps.entries()) {
    need(nonnegative(step.amount) && typeof step.sourceUrl === 'string' && Number.isFinite(sourceTime(step.observedAt)), 'PDP_PRICE_STEP_SOURCE_INVALID');
    if (index) { need(['COUPON', 'PAYMENT'].includes(step.kind), 'PDP_PRICE_STEPS_INVALID'); balance -= step.amount; }
    need(step.balance === balance, 'PDP_PRICE_STEPS_INVALID');
   }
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
 const batches = input.batches ?? [{records: input.records ?? [], fixtureOnly: input.fixtureOnly}];
 need(Array.isArray(batches) && batches.every(batch => batch && Array.isArray(batch.records)), 'FINAL_PRICE_BATCHES_INVALID');
 const records = batches.flatMap(batch => batch.records.map(record => ({...record,
  fixtureOnly: input.fixtureOnly === true || batch.fixtureOnly === true || record.fixtureOnly === true})));
 const couponBatch = input.coupons, coupons = Array.isArray(couponBatch) ? couponBatch : couponBatch?.records ?? [];
 need(Array.isArray(coupons), 'FINAL_PRICE_COUPONS_INVALID');
 const normalizedCoupons = coupons.map(coupon => ({...coupon, fixtureOnly: input.fixtureOnly === true ||
  couponBatch?.fixtureOnly === true || coupon.fixtureOnly === true}));
 const result = packageCatalog(records, {...options, now, coupons: normalizedCoupons,
  priceObservations: options.priceObservations ?? input.priceObservations ?? [],
  minObservations: options.minObservations ?? input.minObservations});
 for (const record of result.records) validatePricePayload(JSON.parse(record.pdp_payload_json));
 const groups = matchCanonicalProducts(result.records).map(group => ({canonical_group_key: group.canonical_group_key,
  ...JSON.parse(group.records[0].pdp_payload_json).crossPlatform,
  fixtureOnly: group.records.some(record => record.fixtureOnly === true)}));
 const realGroups = groups.filter(group => !group.fixtureOnly && group.status === 'COMPARED');
 const realPlatforms = [...new Set(realGroups.flatMap(group => group.platforms))];
 const accepted = realGroups.length >= 10 && platforms.every(platform => realPlatforms.includes(platform));
 return {schema: 'jayt-final-price-v1', mode: 'DRY_RUN', ...result, groups,
  honestyGate: {status: result.records.length ? 'PASS' : 'NO_DATA', scope: 'LOCAL_SOURCE_TIME_AND_PRICE_ARITHMETIC'},
  affiliateGate: {status: 'HELD', redirectVerification: 'NOT_CHECKED_OFFLINE'},
  acceptance: {status: accepted ? 'PASS' : 'MISSING_REAL_COMPARISONS', realGroups: realGroups.length,
   requiredGroups: 10, realPlatforms, missingPlatforms: platforms.filter(platform => !realPlatforms.includes(platform))}};
}

export async function runFinalPriceJob({inputFile, now = Date.now()} = {}) {
 need(typeof inputFile === 'string' && inputFile.length > 0, 'FINAL_PRICE_INPUT_REQUIRED');
 return collectFinalPrices(JSON.parse((await readFile(inputFile, 'utf8')).replace(/^\uFEFF/, '')), {now});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2), flags = {'--input': 'inputFile', '--now': 'now'};
  for (let index = 0; index < args.length; index++) {
   if (args[index] === '--dry-run') continue;
   const key = flags[args[index]], value = args[++index];
   need(key && !Object.hasOwn(options, key) && value && !value.startsWith('--'), 'FINAL_PRICE_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  process.stdout.write(JSON.stringify(await runFinalPriceJob(options)) + '\n');
 } catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
}
