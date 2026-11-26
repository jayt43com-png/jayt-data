import test from 'node:test';
import assert from 'node:assert/strict';
import {
 restoreDanangNames,
 restoreDanangNameFile,
 UNACCENTED_VI_BLOCKLIST,
 isBlockedUnaccentedVenueName,
 filterBlockedUnaccentedVenues
} from '../lib/danang-name-vi-restore.mjs';
import {osmVenues} from '../scripts/danang-osm-job.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';
import {decide, DECISION_LABELS, validatePriceHonesty} from '../lib/decide.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {priceDecisionSamples, now as priceNow} from '../fixtures/price-decisions.sample.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';

const SIX_ASCII_VENUES = [
 'Bua No Nhau',
 'Hanh Phuc BookCoffee',
 'Banh Canh Ca Loc Be Hue',
 'Tue Tam Quan Chay',
 'Banh canh ca loc hue be',
 'Com tam mien tay'
];

const osmNode = (id, name, extraTags = {}, coords = {lat: 16.05, lon: 108.24}) => ({
 type: 'node',
 id,
 lat: coords.lat,
 lon: coords.lon,
 tags: {amenity: 'restaurant', name, opening_hours: 'Mo-Su 08:00-22:00', ...extraTags}
});

test('V2-11371 I9: 6 quán ASCII mất dấu trên state/out/danang-osm-venues.json về 0 sau khôi phục + chặn', async () => {
 const {data, stats} = await restoreDanangNameFile('state/out/danang-osm-venues.json');
 assert.ok(stats.total > 0);
 assert.ok(stats.restored >= 1, 'phải khôi phục ít nhất 1 quán từ donor <30m');
 const filteredVenues = filterBlockedUnaccentedVenues(data.venues);
 const filteredCinemas = filterBlockedUnaccentedVenues(data.cinemas ?? []);
 assert.equal(filteredVenues.blocked.length, 6, 'chặn đúng 6 quán ASCII mất dấu không có nguồn');
 assert.equal(filteredCinemas.blocked.length, 0);
 const remainingNames = new Set([...filteredVenues.venues, ...filteredCinemas.venues].map(v => v.name.toLowerCase()));
 for (const name of SIX_ASCII_VENUES) {
  assert.equal(remainingNames.has(name.toLowerCase()), false, `còn sót quán mất dấu: ${name}`);
 }
 const projected = projectDanangVenues(data, {now: Date.parse(data.venues[0].hours.observed_at) + 1000});
 const projectedNames = new Set(projected.venues.map(v => v.name.toLowerCase()));
 for (const name of SIX_ASCII_VENUES) {
  assert.equal(projectedNames.has(name.toLowerCase()), false, `projectDanangVenues còn sót: ${name}`);
 }
 assert.equal(projected.held.filter(row => row.reason === 'VENUE_NAME_UNACCENTED_NO_SOURCE').length, 6);
});

test('V2-11371 I9: osmVenues nối restoreDanangNames, chặn 6 quán ASCII thiếu nguồn, giữ bản có name:vi hoặc donor <30m', () => {
 const now = Date.parse('2026-11-24T03:00:00Z');
 const elements = [];
 SIX_ASCII_VENUES.forEach((name, idx) => {
  elements.push(osmNode(100 + idx, name));
 });
 elements.push(osmNode(200, 'Bua No Nhau', {'name:vi': 'Bữa No Nhau'}, {lat: 16.07, lon: 108.25}));
 elements.push(osmNode(201, 'Quan Ngon', {}, {lat: 16.06, lon: 108.22}));
 elements.push(osmNode(202, 'Quán Ngon', {}, {lat: 16.06005, lon: 108.22}));
 elements.push(osmNode(203, 'Highlands Coffee', {amenity: 'cafe'}));

 const out = osmVenues({elements}, {now});
 assert.equal(out.held.unaccented_no_source, 6);
 assert.equal(out.venues.some(v => isBlockedUnaccentedVenueName(v.name)), false);
 const restoredByTag = out.venues.find(v => v.id === 'osm-node-200');
 assert.equal(restoredByTag?.name, 'Bữa No Nhau');
 assert.equal(restoredByTag?.tags?.['name:vi'], 'Bữa No Nhau');
 assert.equal(restoredByTag?.tags?.opening_hours, 'Mo-Su 08:00-22:00');
 const restoredByDonor = out.venues.find(v => v.id === 'osm-node-201');
 assert.equal(restoredByDonor?.name, 'Quán Ngon');
 assert.equal(restoredByDonor?.name_source, 'osm:name:vi');
 assert.ok(out.venues.some(v => v.name === 'Highlands Coffee'));
 assert.equal(UNACCENTED_VI_BLOCKLIST.length, 6);
 assert.equal(isBlockedUnaccentedVenueName('  COM  TAM  MIEN  TAY '), true);
 assert.equal(isBlockedUnaccentedVenueName('Cơm tấm miền tây'), false);
 assert.equal(isBlockedUnaccentedVenueName('Bữa No Nhau'), false);
});

test('V2-11371 decide: toàn bộ chuỗi reason sạch copyGate, không còn từ nhé và validatePriceHonesty chặn reason bẩn', async () => {
 const samples = await priceDecisionSamples();
 const seenCodes = new Set();
 for (const row of samples) {
  const decision = decide(row.item, {now: priceNow, priceObservations: row.priceObservations, coupons: row.coupons});
  seenCodes.add(decision.code);
  assert.ok(DECISION_LABELS.includes(decision.label));
  assert.equal(copyGate(decision.label), true, `label không qua copyGate: ${decision.label}`);
  assert.equal(copyGate(decision.reason), true, `reason không qua copyGate (${decision.code}): ${decision.reason}`);
  assert.equal(/\bnhé\b/iu.test(decision.reason), false, `còn chữ nhé: ${decision.reason}`);
 }
 const sample = structuredClone(samples.find(r => r.name === 'falling-1'));
 const noSource = decide({...sample.item, product_url: null, source_url: null, sourceUrl: null, priceSource: null}, {now: priceNow, priceObservations: sample.priceObservations});
 assert.equal(noSource.code, 'CURRENT_SOURCE_REQUIRED');
 assert.equal(copyGate(noSource.reason), true);
 const bait = decide({...sample.item, name: 'Tai nghe Bluetooth', observedPrice: 10000, salePrice: 10000, price_vnd: 10000}, {now: priceNow, priceObservations: sample.priceObservations});
 assert.equal(bait.code, 'SUSPECTED_BAIT_VARIANT');
 assert.equal(copyGate(bait.reason), true);
 const couponSample = structuredClone(samples.find(r => r.name === 'applicable-coupon-1'));
 const aboveLow = decide(couponSample.item, {now: priceNow, priceObservations: couponSample.priceObservations, coupons: []});
 assert.equal(aboveLow.code, 'ABOVE_OBSERVED_30_DAY_LOW');
 assert.equal(copyGate(aboveLow.reason), true);
 assert.equal(/\bnhé\b/iu.test(aboveLow.reason), false);
 const inflatedSample = structuredClone(samples.find(r => r.name === 'proven-20-percent-1'));
 const inflatedObs = inflatedSample.priceObservations.map(p => ({...p, listing_price_vnd: 100000}));
 const jump = decide(inflatedSample.item, {now: priceNow, priceObservations: inflatedObs});
 assert.equal(jump.code, 'LISTING_JUMP_WITHIN_14_DAYS');
 assert.equal(copyGate(jump.reason), true);
 assert.equal(/\bnhé\b/iu.test(jump.reason), false);
 assert.ok(seenCodes.has('AT_OBSERVED_30_DAY_LOW'));
 assert.ok(seenCodes.has('SOURCED_DISCOUNT_AT_LEAST_20'));
 assert.ok(seenCodes.has('APPLICABLE_COUPON'));
 assert.ok(seenCodes.has('MORE_OBSERVATIONS_REQUIRED'));
 assert.throws(() => validatePriceHonesty({
  price: 100000,
  strikePrice: null,
  listingPrice: null,
  decision: {label: 'Nên đợi', reason: 'Bạn đợi thêm nhé.', code: 'ABOVE_OBSERVED_30_DAY_LOW', pointCount: 3, minObservations: 3, low30d: 90000, canClaimLowest: false}
 }), /PRICE_DECISION_REQUIRED/);
});

test('V2-11371 snapshot (ca dương): mọi thẻ deal có decision_label 4 bậc và mã freeship có free_ship_label Miễn phí ship sạch copyGate', async () => {
 const input = await snapshotSample();
 const firstCoupon = input.feeds.coupons.records[0];
 firstCoupon.classification = {...firstCoupon.classification, freeship: true};
 const secondCoupon = input.feeds.coupons.records[1];
 if (secondCoupon) {
  secondCoupon.classification = {...secondCoupon.classification, freeship: false};
  secondCoupon.is_freeship = true;
 }
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now: snapshotNow, links: input.links, allowFixtures: true}).status, 'PASS');

 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 assert.ok(deals.length > 0);
 for (const item of deals) {
  assert.ok(DECISION_LABELS.includes(item.decision_label), `thiếu/sai decision_label trên ${item.id}`);
  assert.equal(item.decision_label, item.decision.label);
  assert.equal(copyGate(item.decision_label), true);
  assert.equal(copyGate(item.decision.reason), true);
 }

 const vouchers = snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items);
 const fsItem = vouchers.find(v => v.id === firstCoupon.platform + ':' + firstCoupon.id);
 assert.equal(fsItem.freeshipHighlight, true);
 assert.equal(fsItem.free_ship_label, 'Miễn phí ship');
 assert.equal(copyGate(fsItem.free_ship_label), true);
 if (secondCoupon) {
  const fsByFlag = vouchers.find(v => v.id === secondCoupon.platform + ':' + secondCoupon.id);
  if (fsByFlag) assert.equal(fsByFlag.free_ship_label, 'Miễn phí ship');
 }
});

test('V2-11371 snapshot (ca âm): voucher không freeship không có free_ship_label; mục không có decision không có decision_label', async () => {
 const input = await snapshotSample();
 for (const coupon of input.feeds.coupons.records) {
  delete coupon.is_freeship;
  delete coupon.freeshipHighlight;
  if (coupon.classification) {
   coupon.classification.freeship = false;
   if (coupon.classification.kind === 'FREESHIP') coupon.classification.kind = 'AMOUNT';
  }
 }
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 const vouchers = snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items);
 assert.ok(vouchers.length > 0);
 for (const voucher of vouchers) {
  assert.equal(Object.hasOwn(voucher, 'free_ship_label'), false);
  assert.equal(Object.hasOwn(voucher, 'decision_label'), false);
 }
 const places = snapshot.shelves.find(s => s.id === 'danang-places').items;
 for (const place of places) {
  assert.equal(Object.hasOwn(place, 'decision_label'), false);
  assert.equal(Object.hasOwn(place, 'free_ship_label'), false);
 }
});

test('V2-11371 snapshot (ca biên): giá trị truthy kiểu chuỗi không tạo free_ship_label; WAIT_FOR_SALE hết hạn tự gỡ decision_label ở currentSnapshot', async () => {
 const input = await snapshotSample();
 for (const coupon of input.feeds.coupons.records) {
  coupon.is_freeship = 'true';
  coupon.freeshipHighlight = 'true';
  if (coupon.classification) {
   coupon.classification.freeship = false;
   if (coupon.classification.kind === 'FREESHIP') coupon.classification.kind = 'AMOUNT';
  }
 }
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 const vouchers = snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items);
 assert.ok(vouchers.length > 0);
 assert.ok(vouchers.every(v => !Object.hasOwn(v, 'free_ship_label')));

 const live = structuredClone(snapshot);
 live.fixtureOnly = false;
 const deal = live.shelves.find(s => s.id === 'deals').items[0];
 deal.decision = {
  label: 'Nên đợi',
  reason: 'Khoan mua hôm nay · Đợi 0h 11.11. Giá hiện giảm dưới 15% theo nguồn; bạn so lại khi sale mở.',
  code: 'WAIT_FOR_SALE',
  waitForSale: {verifiedExpiresAt: new Date(snapshotNow - 1000).toISOString()}
 };
 deal.decision_label = 'Nên đợi';
 const runtime = currentSnapshot(live, {now: snapshotNow, links: input.links});
 const runtimeDeal = runtime.shelves.find(s => s.id === 'deals').items.find(i => i.id === deal.id);
 assert.equal(runtimeDeal.decision, null);
 assert.equal(Object.hasOwn(runtimeDeal, 'decision_label'), false);
});

test('V2-11371 schema + gate: từ chối decision_label/free_ship_label sai nhãn hoặc lệch với decision.label', async () => {
 const input = await snapshotSample();
 input.feeds.coupons.records[0].classification = {...input.feeds.coupons.records[0].classification, freeship: true};
 const snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});

 const badDecisionSchema = structuredClone(snapshot);
 badDecisionSchema.shelves.find(s => s.id === 'deals').items[0].decision_label = 'Mua ngay nhé';
 assert.ok(schemaErrors(badDecisionSchema, schema).some(e => e.includes('decision_label:enum')));

 const mismatchDecision = structuredClone(snapshot);
 const deal = mismatchDecision.shelves.find(s => s.id === 'deals').items[0];
 deal.decision_label = DECISION_LABELS.find(l => l !== deal.decision.label);
 const gateDecision = validateSnapshot(mismatchDecision, schema, {now: snapshotNow, links: input.links, allowFixtures: true});
 assert.equal(gateDecision.status, 'FAIL');
 assert.ok(gateDecision.errors.includes('DECISION_LABEL_INVALID'));

 const badShip = structuredClone(snapshot);
 badShip.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items)[0].free_ship_label = 'Mien phi ship';
 assert.ok(schemaErrors(badShip, schema).some(e => e.includes('free_ship_label:const')));
});
