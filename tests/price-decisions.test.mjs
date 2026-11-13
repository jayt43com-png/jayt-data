import test from 'node:test';
import assert from 'node:assert/strict';
import {priceDecisionSamples, now} from '../fixtures/price-decisions.sample.mjs';
import {listPriceEvidence, priceObservationsFor} from '../lib/list-price-evidence.mjs';
import {decide, validatePriceHonesty} from '../lib/decide.mjs';
import {packagePdp, packageCatalog} from '../lib/pdp-packager.mjs';
import {collectFinalPrices, validatePricePayload} from '../scripts/final-price-job.mjs';
import {buildDailyPicks, eligibleDailyOffers} from '../lib/daily-picks.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const samples = await priceDecisionSamples();
const sample = name => structuredClone(samples.find(row => row.name === name));
const settings = row => ({now, priceObservations: row.priceObservations, coupons: row.coupons});
const DAY = 86400000, HOUR = 3600000;

assert.deepEqual(new Set(samples.map(row => row.name.replace(/-\d+$/, ''))), new Set([
 'falling', 'rising', 'flat', 'raised-then-discounted', 'one-point', 'no-listing',
 'proven-20-percent', 'applicable-coupon', 'unsourced-listing', 'old-listing-proof'
]));
assert.equal(new Set(samples.map(row => row.name)).size, samples.length);
for (const row of samples) test(`synthetic price series: ${row.name}`, () => {
 const options = settings(row), evidence = listPriceEvidence(row.item, options), decision = decide(row.item, options);
 assert.equal(evidence.strikePrice, row.expected.strikePrice);
 assert.equal(decision.label, row.expected.label);
 assert.equal(decision.canClaimLowest, row.name.startsWith('flat-') || row.name.startsWith('falling-'));
 const payload = JSON.parse(packagePdp(row.item, options).pdp_payload_json);
 assert.equal(payload.offer.strikePrice, row.expected.strikePrice);
 assert.deepEqual(payload.decision, decision);
 assert.equal(validatePricePayload(payload), true);
 if (payload.offer.strikePrice) assert.equal(payload.offer.listPriceEvidence.sourceUrl, row.item.aff_link);
 assert.ok(!JSON.stringify(payload).includes(row.item.product_url), 'All customer source links use affiliate');
});

test('only fresh, matching feed/API evidence can produce a strike price', () => {
 const {item, priceObservations} = sample('proven-20-percent-1');
 const opts = {now, priceObservations};
 const mutations = [
  {discountEvidence: null}, {discountEvidence: {...item.discountEvidence, provider: 'EDITORIAL'}},
  {discountEvidence: {...item.discountEvidence, observedPrice: 99999}},
  {discountEvidence: {...item.discountEvidence, listingPrice: 999999}},
  {discountEvidence: {...item.discountEvidence, sourceUrl: 'https://unrelated.example/'}},
  {discountEvidence: {...item.discountEvidence, sourceUrl: 'http://shopee.vn/insecure'}},
  {discountEvidence: {...item.discountEvidence, observedAt: '2026-11-31T03:00:00Z'}},
  {discountEvidence: {...item.discountEvidence, observedAt: new Date(now + 1).toISOString()}},
  {listingPrice: item.observedPrice}, {listingPrice: item.observedPrice - 1}, {listingPrice: '125000'},
  {priceKind: 'VARIANT_RANGE'}, {historical: true}, {expires_at: new Date(now).toISOString()},
  {source_updated_at: new Date(now - 73 * HOUR).toISOString()},
  {priceSource: {...item.priceSource, source_url: null}},
  {priceSource: {...item.priceSource, source_updated_at: new Date(now - 73 * HOUR).toISOString()}},
  {listingPrice: Number.MAX_SAFE_INTEGER + 1}
 ];
 for (const patch of mutations) assert.equal(listPriceEvidence({...item, ...patch}, opts).strikePrice, null, JSON.stringify(patch));
 for (const age of [72 * HOUR - 1, 72 * HOUR, 72 * HOUR + 1]) {
  const observedAt = new Date(now - age).toISOString();
  const row = {...item, observedAt, source_updated_at: observedAt,
   priceSource: {...item.priceSource, observed_at: observedAt, source_updated_at: observedAt},
   discountEvidence: {...item.discountEvidence, observedAt}};
  assert.equal(listPriceEvidence(row, {now}).strikePrice, age <= 72 * HOUR ? item.listingPrice : null);
 }
});

test('listing observations can provide source proof without an invented discount object', () => {
 const {item, priceObservations} = sample('proven-20-percent-1');
 item.discountEvidence = null;
 const point = {...priceObservations[0], observed_at: item.observedAt, price_vnd: item.observedPrice,
  listing_price_vnd: item.listingPrice};
 assert.equal(listPriceEvidence(item, {now, priceObservations: [point]}).strikePrice, item.listingPrice);
 assert.equal(listPriceEvidence(item, {now, priceObservations: [{...point, source_kind: 'EDITORIAL'}]}).strikePrice, null);
});

test('listing source observation clock cannot be renewed by a fresh capture', () => {
 const row = sample('proven-20-percent-1');
 for (const age of [72 * HOUR - 1, 72 * HOUR, 72 * HOUR + 1, 80 * HOUR]) {
  const item = {...row.item, priceSource: {...row.item.priceSource, observed_at: new Date(now - age).toISOString()}};
  const expected = age <= 72 * HOUR ? item.listingPrice : null;
  assert.equal(listPriceEvidence(item, settings(row)).strikePrice, expected);
  const result = collectFinalPrices({records: [item], priceObservations: row.priceObservations}, {now});
  assert.equal(result.honestyGate.status, 'PASS');
  assert.equal(result.records[0].strikePrice, expected);
  assert.equal(result.ranked[0].strikePrice, expected);
  const payload = JSON.parse(result.records[0].pdp_payload_json);
  assert.equal(payload.offer.strikePrice, expected);
  assert.equal(validatePricePayload(payload), true);
 }
 for (const time of ['invalid', new Date(now + 1).toISOString(), row.item.observedAt.replace('Z', '')]) {
  const item = {...row.item, priceSource: {...row.item.priceSource, observed_at: time}};
  assert.equal(listPriceEvidence(item, settings(row)).strikePrice, null);
 }
});

test('history needs independent, matching, sourced instants; N never drops below two', () => {
 const row = sample('falling-1'), point = row.priceObservations[0];
 const bad = [{...point, item_id: 'other'}, {...point, variant_key: 'other'}, {...point, source_kind: ''},
  {...point, source_url: ''}, {...point, source_url: 'javascript:alert(1)'}, {...point, price_vnd: -1},
  {...point, observed_at: '2026-11-31T00:00:00Z'}, {...point, observed_at: '2026-11-06T00:00:00'},
  {...point, observed_at: new Date(now + 1).toISOString()}, {...point, platform: 'lazada'}, {...point, seller_key: 'other'}];
 assert.equal(priceObservationsFor(row.item, {now, priceObservations: bad}).length, 0);
 assert.equal(decide(row.item, {now, priceObservations: [point, point, {...point, source_kind: 'FEED'}]}).label, 'Chưa đủ căn cứ');
 const conflicting = [point, {...point, price_vnd: point.price_vnd + 1}, ...row.priceObservations.slice(1)];
 assert.equal(decide(row.item, {now, priceObservations: conflicting}).label, 'Chưa đủ căn cứ');
 const offset = {...point, observed_at: new Date(Date.parse(point.observed_at) + 7 * HOUR).toISOString().replace('Z', '+07:00')};
 assert.equal(priceObservationsFor(row.item, {now, priceObservations: [point, offset]}).length, 1);
 assert.equal(decide(row.item, {...settings(row), minObservations: 4}).label, 'Chưa đủ căn cứ');
 assert.equal(decide(row.item, {...settings(row), minObservations: 2}).label, 'Nên mua');
 for (const minimum of [0, 1, 2.5, NaN]) assert.throws(() => decide(row.item, {...settings(row), minObservations: minimum}), /MIN_OBSERVATIONS/);
 const real = {...row.item, fixtureOnly: false};
 assert.equal(decide(real, settings(row)).label, 'Chưa đủ căn cứ', 'Synthetic history never proves a real product claim');
});

test('30-day low uses all observations before the sale, independently of the ten display points', () => {
 const row = sample('rising-1'), point = row.priceObservations[0];
 row.priceObservations = Array.from({length: 12}, (_, index) => ({...point, price_vnd: index ? 150000 : 50000,
  observed_at: new Date(now - (20 - index) * DAY).toISOString()}));
 const payload = JSON.parse(packagePdp(row.item, settings(row)).pdp_payload_json);
 assert.equal(payload.priceHistory.length, 10);
 assert.equal(payload.decision.pointCount, 12); assert.equal(payload.decision.low30d, 50000);
 assert.equal(payload.decision.label, 'Nên đợi');
 for (const age of [30 * DAY, 30 * DAY + 1]) {
  const priceObservations = [...row.priceObservations.slice(-2), {...point, observed_at: new Date(now - age).toISOString()}];
  assert.equal(decide(row.item, {now, priceObservations}).pointCount, age === 30 * DAY ? 3 : 2);
 }
 const laterThanSale = {...point, observed_at: new Date(now - HOUR / 2).toISOString(), price_vnd: 1};
 assert.equal(decide(row.item, {...settings(row), priceObservations: [...row.priceObservations, laterThanSale]}).low30d, 50000);
});

test('14-day listing spike detection is bounded, same variant, and inclusive at 20%', () => {
 const row = sample('proven-20-percent-1'), captured = Date.parse(row.item.observedAt), point = row.priceObservations[0];
 for (const age of [14 * DAY, 14 * DAY + 1]) {
  const priceObservations = [{...point, listing_price_vnd: 100000, price_vnd: 80000,
   observed_at: new Date(captured - age).toISOString()}];
  assert.equal(listPriceEvidence(row.item, {now, priceObservations}).suspectedInflation, age <= 14 * DAY);
  assert.equal(listPriceEvidence(row.item, {now, priceObservations: priceObservations.map(point => ({...point, variant_key: 'other'}))}).suspectedInflation, false);
 }
 for (const listing of [119999, 120000]) {
  const item = {...row.item, listingPrice: listing, discountEvidence: {...row.item.discountEvidence, listingPrice: listing}};
  const priceObservations = [{...point, price_vnd: 80000, listing_price_vnd: 100000}];
  assert.equal(listPriceEvidence(item, {now, priceObservations}).suspectedInflation, listing === 120000);
 }
});

test('20% requires source proof and eligible coupons use the V2-255 matcher', () => {
 const row = sample('proven-20-percent-1');
 for (const listing of [124999, 125000]) {
  const item = {...row.item, listingPrice: listing, discountEvidence: {...row.item.discountEvidence, listingPrice: listing}};
  assert.equal(decide(item, settings(row)).label, listing === 125000 ? 'Nên mua' : 'Nên đợi');
 }
 const couponRow = sample('applicable-coupon-1'), coupon = couponRow.coupons[0];
 for (const patch of [{expires_at: new Date(now).toISOString()}, {platform: 'tiki'}, {validation: 'HELD'},
  {classification: {...coupon.classification, minimum_spend: couponRow.item.observedPrice + 1}},
  {classification: {...coupon.classification, new_customer_only: true}}, {affiliate_url: couponRow.item.product_url}]) {
  assert.equal(decide(couponRow.item, {...settings(couponRow), coupons: [{...coupon, ...patch}]}).label, 'Nên đợi');
 }
});

test('fresh page capture cannot renew a stale feed clock or an expired current price', () => {
 const row = sample('falling-1');
 for (const patch of [{source_updated_at: new Date(now - 73 * HOUR).toISOString()},
  {priceSource: {...row.item.priceSource, source_updated_at: new Date(now - 73 * HOUR).toISOString()}},
  {observedAt: new Date(now + 1).toISOString()}, {expires_at: new Date(now).toISOString()},
  {expiresAt: new Date(now).toISOString()}, {historical: true}]) {
  assert.equal(decide({...row.item, ...patch}, settings(row)).label, 'Chưa đủ căn cứ');
 }
});

test('catalog shelves and local job share decisions, zero writes and an enforced honesty gate', () => {
 const row = sample('raised-then-discounted-1');
 const result = collectFinalPrices({records: [row.item], priceObservations: row.priceObservations}, {now});
 assert.equal(result.honestyGate.status, 'PASS'); assert.equal(result.writes, 0);
 for (const item of [...result.records, ...result.ranked]) {
  assert.equal(item.strikePrice, null); assert.equal(item.listingPrice, null); assert.equal(item.discountEvidence, null);
  assert.equal(item.decision.label, 'Nên đợi'); assert.equal(item.listPriceEvidence.sourceUrl, item.aff_link);
 }
 const single = sample('one-point-1');
 const payload = JSON.parse(packagePdp(single.item, settings(single)).pdp_payload_json);
 payload.offer.decision.canClaimLowest = true;
 assert.throws(() => validatePricePayload(payload), /LOWEST_CLAIM/);
 const noProof = JSON.parse(packagePdp(sample('unsourced-listing-1').item, settings(row)).pdp_payload_json).offer;
 noProof.strikePrice = noProof.listingPrice = 300000;
 assert.throws(() => validatePriceHonesty(noProof), /UNSOURCED_STRIKE/);
 const missing = packageCatalog([row.item], {...settings(row), minObservations: 4});
 assert.equal(missing.ranked[0].decision.label, 'Nên đợi');
 assert.equal(missing.ranked[0].decision.code, 'SALE_PRICE_ABOVE_30_DAY_MEDIAN');
});

test('daily shelf keeps buy action, hides unsupported savings and uses only affiliate source URLs', () => {
 const row = sample('raised-then-discounted-1'), item = row.item;
 item.redirectEvidence = {affiliate_url: item.aff_link, final_url: item.product_url + '?test_tracking=synthetic-only',
  publisher_id: permissions.publisherId, observed_at: item.observedAt,
  tracking: {parameter: 'test_tracking', value: 'synthetic-only'}};
 const result = buildDailyPicks({fixtureOnly: true, deals: [item], priceObservations: row.priceObservations}, {now});
 assert.equal(result.page.deal, null); // No daily evidence: retain the eligible action, skip hero.
 const eligible = eligibleDailyOffers({deals: [item], priceObservations: row.priceObservations}, {now}).deals[0];
 assert.equal(eligible.href, item.aff_link); assert.equal(eligible.savingVnd, null);
 assert.equal(eligible.strikePrice, null); assert.equal(eligible.decision.label, 'Nên đợi');
 assert.equal(eligible.listPriceEvidence.sourceUrl, item.aff_link);
});

test('daily shelf decisions merge every supported coupon source and container', () => {
 const row = sample('applicable-coupon-1'), item = row.item;
 item.redirectEvidence = {affiliate_url: item.aff_link, final_url: item.product_url + '?test_tracking=synthetic-only',
  publisher_id: permissions.publisherId, observed_at: item.observedAt,
  tracking: {parameter: 'test_tracking', value: 'synthetic-only'}};
 for (const field of ['coupons', 'liveCoupons', 'shopeeShopCoupons']) for (const container of ['array', 'items']) {
  const coupon = row.coupons[0];
  const input = {fixtureOnly: true, deals: [item], priceObservations: row.priceObservations,
   coupons: [{...coupon, expires_at: new Date(now).toISOString()}],
   [field]: container === 'array' ? [coupon] : {items: [coupon]}};
  const deal = eligibleDailyOffers(input, {now}).deals[0];
  assert.equal(deal.decision.label, 'Mua được, có mã', `${field}/${container}`);
  assert.equal(deal.decision.code, 'APPLICABLE_COUPON');
  assert.equal(deal.href, item.aff_link);
  input[field] = [{...coupon, expires_at: new Date(now).toISOString()}];
  assert.equal(eligibleDailyOffers(input, {now}).deals[0].decision.label, 'Nên đợi');
 }
});
