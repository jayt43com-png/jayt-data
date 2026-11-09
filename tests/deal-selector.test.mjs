import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {dealSelectorSample, now} from '../fixtures/deal-selector.sample.mjs';
import {selectDeals, honestyGate, runDealSelector, PLATFORMS} from '../scripts/deal-selector.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const sample = await dealSelectorSample(), options = {now, allowFixtures: true};
const seed = sample.records[0];
const input = (record, extra = {}) => ({fixtureOnly: true, records: [record], ...extra});
const pick = record => selectDeals(input(record), options);

test('fixtures are held and cannot enter production ranking or acceptance counts', () => {
 const held = selectDeals(sample, {now});
 assert.equal(held.ranking.length, 0);
 assert.equal(held.metrics.deep30Count, 0);
 assert.equal(held.metrics.excludedByReason.FIXTURE_NOT_REAL, 75);
 const result = selectDeals(sample, options);
 assert.equal(result.publication, 'HELD_FIXTURE');
 assert.equal(result.affiliateGate.redirectVerification, 'NOT_CHECKED_OFFLINE');
 assert.equal(result.honestyGate.status, 'PASS');
});

test('missing, contradictory, unrelated or different-listing proof is excluded', () => {
 const mutations = [
  {discountEvidence: null}, {listingPrice: null}, {listingPrice: seed.salePrice},
  {discountEvidence: {...seed.discountEvidence, observedPrice: seed.salePrice + 1}},
  {discountEvidence: {...seed.discountEvidence, observedAt: new Date(now).toISOString()}},
  {discountEvidence: {...seed.discountEvidence, sourceUrl: 'https://example.test/unrelated'}},
  {discountEvidence: {...seed.discountEvidence, sourceKind: 'EDITORIAL'}},
  {discountEvidence: {...seed.discountEvidence, basis: 'HISTORICAL_PRICE'}},
  {discountEvidence: {...seed.discountEvidence, item_id: 'ANOTHER-LISTING'}},
  {priceKind: 'VARIANT_RANGE'}, {historical: true},
  {source_updated_at: new Date(now - 73 * 3600000).toISOString()}
 ];
 for (const patch of mutations) assert.equal(pick({...seed, ...patch}).ranking.length, 0, JSON.stringify(patch));
});

test('72-hour boundary uses captured price and source times, not job execution time', () => {
 for (const age of [0, 72 * 3600000, 72 * 3600000 + 1, -1]) {
  const captured = new Date(now - age).toISOString();
  const row = {...seed, observed_at: captured, observedAt: captured, source_updated_at: captured,
   priceSource: {...seed.priceSource, observed_at: captured, source_updated_at: captured},
   discountEvidence: {...seed.discountEvidence, observedAt: captured}};
  assert.equal(pick(row).ranking.length, age >= 0 && age <= 72 * 3600000 ? 1 : 0);
 }
 assert.equal(pick({...seed, expires_at: new Date(now).toISOString()}).ranking.length, 0);
 assert.equal(pick({...seed, observedAt: '2026-11-31T04:00:00Z', observed_at: '2026-11-31T04:00:00Z'}).ranking.length, 0);
});

test('balanced rounds reserve top N for each of five platforms and remain stable', () => {
 const result = selectDeals(sample, {...options, topN: 3});
 assert.equal(result.ranking.length, 15);
 for (let round = 0; round < 3; round++) {
  assert.deepEqual(result.ranking.slice(round * 5, round * 5 + 5).map(row => row.platform).sort(), [...PLATFORMS].sort());
 }
 for (const platform of PLATFORMS) {
  assert.equal(result.shelves.byPlatform[platform].length, 3);
  assert.equal(result.metrics.byPlatform[platform].deep30, 15);
  assert.equal(result.metrics.byPlatform[platform].missingFor12Deep, 0);
 }
 assert.deepEqual(selectDeals({...sample, records: [...sample.records].reverse()}, {...options, topN: 3}), result);
 const missing = selectDeals({...sample, records: sample.records.filter(row => row.platform !== 'tiki')}, options);
 assert.deepEqual(missing.metrics.missingPlatforms, ['tiki']);
 assert.equal(missing.metrics.byPlatform.tiki.missingFor12Deep, 12);
 assert.equal(missing.ranking.some(row => row.platform === 'tiki'), false);
});

test('ranking rewards true discount, saving, freshness and penalizes missing supplemental proof', () => {
 const base = pick(seed).ranking[0];
 const listingPrice = 300000;
 const deeper = pick({...seed, listingPrice, discountEvidence: {...seed.discountEvidence, listingPrice}}).ranking[0];
 assert.ok(deeper.score > base.score);
 const missingUpdate = pick({...seed, source_updated_at: null, priceSource: {...seed.priceSource, source_updated_at: null}}).ranking[0];
 assert.equal(base.score - missingUpdate.score, 25);
 const older = new Date(now - 24 * 3600000).toISOString();
 const stale = pick({...seed, observedAt: older, observed_at: older, source_updated_at: older,
  priceSource: {...seed.priceSource, observed_at: older, source_updated_at: older},
  discountEvidence: {...seed.discountEvidence, observedAt: older}}).ranking[0];
 assert.ok(base.score > stale.score);
 assert.match(base.reason, /Giảm 50% · tiết kiệm 100\.000đ · kiểm 1 giờ trước/);
 assert.equal(base.evidence.basis, 'SAME_LISTING_SAME_OBSERVATION');
 assert.equal(base.publicLinks.source, base.aff_link);
});

test('coupons use verified eligibility; unknown, expired or mismatching codes never lower price', () => {
 const coupon = sample.coupons[0];
 const result = selectDeals(input(seed, {coupons: [coupon]}), options).ranking[0];
 assert.equal(result.finalPrice, 80000);
 assert.equal(result.couponDiscount, 20000);
 assert.equal(result.totalSavingVnd, 120000);
 assert.match(result.couponReason, /xem điều kiện/);
 assert.ok(result.score > pick(seed).ranking[0].score);
 for (const patch of [
  {expires_at: new Date(now).toISOString()}, {platform: 'tiki'}, {validation: 'HELD'},
  {classification: {...coupon.classification, minimum_spend: 999999}},
  {classification: {...coupon.classification, new_customer_only: true}}
 ]) assert.equal(selectDeals(input(seed, {coupons: [{...coupon, ...patch}]}), options).ranking[0].finalPrice, 100000);
 const noProof = selectDeals(input({...seed, discountEvidence: null}, {coupons: [coupon]}), options);
 assert.equal(noProof.ranking.length, 0);
});

test('weak discounts stay out of deep shelves even if a conditional coupon crosses 30%', () => {
 const listingPrice = 125000, row = {...seed, listingPrice, discountEvidence: {...seed.discountEvidence, listingPrice}};
 const result = selectDeals(input(row, {coupons: sample.coupons}), options);
 assert.equal(result.ranking.length, 1);
 assert.equal(result.metrics.deep30Count, 0);
 assert.equal(result.shelves.dealToday.length, 0);
 assert.equal(result.shelves.dealOfDay.length, 0);
 const boundary = {...seed, salePrice: 140000, observedPrice: 140000,
  discountEvidence: {...seed.discountEvidence, observedPrice: 140000}};
 assert.equal(pick(boundary).metrics.deep30Count, 1);
});

test('dedupe preserves newest truth, excludes conflicts, and cannot revive an older discount', () => {
 const latest = {...seed, observed_at: new Date(now).toISOString(), observedAt: new Date(now).toISOString(), discountEvidence: null};
 const result = selectDeals(input(seed, {records: [seed, latest]}), options);
 assert.equal(result.ranking.length, 0);
 assert.equal(result.metrics.excludedByReason.SUPERSEDED_OBSERVATION, 1);
 const conflict = {...seed, salePrice: 99999};
 assert.equal(selectDeals(input(seed, {records: [seed, conflict]}), options).ranking.length, 0);
 assert.equal(selectDeals(input(seed, {records: [seed, seed]}), options).ranking.length, 1);
});

test('unwrapped buy and source links are held; output cannot pass honesty after price tampering', () => {
 assert.equal(pick({...seed, aff_link: seed.product_url}).ranking.length, 0);
 assert.equal(pick({...seed, publicLinks: {source: 'https://shopee.vn/unwrapped'}}).ranking.length, 0);
 const result = pick(seed);
 result.ranking[0].savingVnd++;
 assert.equal(honestyGate(result, input(seed), options).status, 'FAIL');
 const withCoupon = selectDeals(input(seed, {coupons: sample.coupons}), options);
 withCoupon.ranking[0].couponConditions.sourceUrl = 'https://shopee.vn/unwrapped';
 assert.equal(honestyGate(withCoupon, input(seed, {coupons: sample.coupons}), options).status, 'FAIL');
});

test('normalized job batches, catalog items, observations, and fixture flags survive ingestion', () => {
 assert.equal(selectDeals({fixtureOnly: true, batches: [{records: [seed]}]}, options).ranking.length, 1);
 assert.equal(selectDeals({items: [seed]}, options).ranking.length, 1);
 assert.equal(selectDeals([seed], options).ranking.length, 1);
 assert.throws(() => selectDeals({}, options), /DEAL_RECORDS_INVALID/);
 assert.throws(() => selectDeals(sample, {...options, topN: 0}), /DEAL_TOP_N_INVALID/);
 const records = [{...seed, fixtureOnly: false}];
 const result = selectDeals({batches: [{fixtureOnly: true, records}]}, {now});
 assert.equal(result.ranking.length, 0);
});

test('CLI runner marks missing real catalog as unmeasured and never overwrites its input', async () => {
 const folder = await mkdtemp(join(process.cwd(), '.tmp-deal-selector-'));
 try {
  const inputFile = join(folder, 'catalog.json'), outputFile = join(folder, 'ranking.json'), reportFile = join(folder, 'report.md');
  const result = await runDealSelector({inputFile, outputFile, reportFile, now});
  assert.equal(result.status, 'NEEDS_DATA');
  assert.equal(result.metrics.byPlatform.tiki.deep30, null);
  assert.equal(result.honestyGate.status, 'NOT_RUN_MISSING_INPUT');
  assert.equal(result.honestyGate.checked, null);
  assert.equal(result.metrics.excludedByReason, null);
  assert.equal(result.contractFixture.honestyGate.status, 'PASS');
  assert.equal(result.contractFixture.inputCount, 75);
  assert.equal(result.contractFixture.publication, 'HELD_FIXTURE');
  assert.equal(result.ranking.length, 0);
  assert.equal(result.metrics.inputCount, null);
  const statusFile = join(folder, 'V2-267.status.json');
  const status = JSON.parse(await readFile(statusFile, 'utf8'));
  assert.equal(status.status, 'DONE');
  assert.equal(status.realCatalog.status, 'NEEDS_DATA');
  assert.match(status.assumption, /GIẢ ĐỊNH/);
  assert.equal(status.realCatalog.metrics.deep30Count, null);
  assert.deepEqual(status.realCatalog.metrics, result.metrics);
  assert.deepEqual(status.realCatalog.honestyGate, result.honestyGate);
  const savedRanking = JSON.parse(await readFile(outputFile, 'utf8'));
  assert.deepEqual(savedRanking.metrics, result.metrics);
  assert.deepEqual(savedRanking.honestyGate, result.honestyGate);
  assert.equal(status.contractFixture.honestyGate.status, 'PASS');
  assert.match(await readFile(reportFile, 'utf8'), /chưa đo/);
  assert.match(await readFile(reportFile, 'utf8'), /honesty-gate PASS/);
  assert.match(await readFile(reportFile, 'utf8'), /NOT_RUN_MISSING_INPUT; chưa đo lượt kiểm/);
  const summary = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/deal-selector.mjs', import.meta.url)),
   '--input', inputFile, '--output', outputFile, '--report', reportFile, '--now', new Date(now).toISOString()], {encoding: 'utf8'}));
  assert.equal(summary.status, 'DONE');
  assert.equal(summary.realCatalog, 'NEEDS_DATA');
  assert.equal(summary.fixtureHonestyGate, 'PASS');
  await assert.rejects(runDealSelector({inputFile, outputFile, reportFile, now, topN: 0}), /DEAL_TOP_N_INVALID/);
  await assert.rejects(runDealSelector({inputFile, outputFile, reportFile, now: NaN}), /DEAL_CLOCK_INVALID/);
  await writeFile(inputFile, JSON.stringify(sample));
  const actual = await runDealSelector({inputFile, outputFile, reportFile, now});
  assert.equal(actual.status, 'NEEDS_DATA');
  assert.equal(actual.metrics.deep30Count, null);
  assert.equal(actual.ranking.length, 0);
  assert.equal(JSON.parse(await readFile(statusFile, 'utf8')).realCatalog.status, 'NEEDS_DATA');
  assert.equal(JSON.parse(await readFile(statusFile, 'utf8')).contractFixture.inputCount, 75);
  await assert.rejects(runDealSelector({inputFile, outputFile, reportFile, statusFile: inputFile, now}), /DEAL_OUTPUT_PATH_COLLISION/);
  await assert.rejects(runDealSelector({inputFile, outputFile: inputFile, reportFile, now}), /DEAL_OUTPUT_PATH_COLLISION/);
  assert.equal(JSON.parse(await readFile(inputFile, 'utf8')).records.length, 75);
  for (const fixtureInput of [
   {publication: 'HELD_FIXTURE', records: []},
   {batches: [{fixtureOnly: true, records: []}]},
   {batches: [{publication: 'HELD_FIXTURE', records: []}]},
   {batches: [{fixtureOnly: true, records: [{...seed, fixtureOnly: false}]}]},
   {batches: [{records: [{...seed, fixtureOnly: false}]}, {fixtureOnly: true, records: []}]},
   [seed]
  ]) {
   await writeFile(inputFile, JSON.stringify(fixtureInput));
   const held = await runDealSelector({inputFile, outputFile, reportFile, now});
   assert.equal(held.ranking.length, 0);
   assert.equal(held.status, 'NEEDS_DATA');
   assert.equal(held.publication, 'HELD_FIXTURE');
   assert.equal(held.honestyGate.status, 'NOT_RUN_FIXTURE_INPUT');
   assert.equal(held.contractFixture.honestyGate.status, 'PASS');
   assert.equal(held.metrics.inputCount, null);
   assert.equal(held.metrics.eligibleCount, null);
   assert.equal(held.metrics.deep30Count, null);
   assert.equal(held.metrics.medianAgeHours, null);
   assert.equal(held.metrics.missingFor12DeepPerPlatform, null);
   assert.equal(held.metrics.excludedByReason, null);
   for (const platform of PLATFORMS) {
    assert.ok(Object.values(held.metrics.byPlatform[platform]).every(value => value === null));
   }
   const saved = JSON.parse(await readFile(statusFile, 'utf8'));
   assert.equal(saved.realCatalog.status, 'NEEDS_DATA');
   assert.deepEqual(saved.realCatalog.metrics, held.metrics);
   assert.deepEqual(saved.realCatalog.honestyGate, held.honestyGate);
   assert.deepEqual(JSON.parse(await readFile(outputFile, 'utf8')).metrics, held.metrics);
   const report = await readFile(reportFile, 'utf8');
   assert.match(report, /Trạng thái: NEEDS_DATA/);
   assert.match(report, /Đầu vào: chưa đo món; hợp lệ: chưa đo/);
   assert.match(report, /\| tiki \| chưa đo \| chưa đo \| chưa đo \| chưa đo \|/);
   assert.match(report, /NOT_RUN_FIXTURE_INPUT; chưa đo lượt kiểm/);
  }
  await writeFile(inputFile, JSON.stringify({records: []}));
  await runDealSelector({inputFile, outputFile, reportFile, now});
  assert.equal(JSON.parse(await readFile(statusFile, 'utf8')).realCatalog.status, 'MEASURED_OFFLINE');
  await writeFile(inputFile, '{invalid');
  await assert.rejects(runDealSelector({inputFile, outputFile, reportFile, now}), SyntaxError);
 } finally { await rm(folder, {recursive: true, force: true}); }
});
