import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {copyGate, honestyGate} from '../lib/copy-gate.mjs';
import {normalizeClickHistory, recordLocalClick, detectPostClickBetterDeal, recordLocalLookup,
 buildMonthlySmartRecap, createLocalRetention, adaptSnapshotForPersonalization} from '../lib/post-click-retention.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
const require = createRequire(import.meta.url);
const {computeReturnDiff, rankShelvesByLocalPrefs, recordPotentialSaving, calculateBillSplit} = require('../lib/client-personalization-core.cjs');
const {fixture} = require('../fixtures/client-personalization.sample.cjs');
const rows = snapshot => snapshot.shelves.flatMap(shelf => shelf.items);
const row = (snapshot, id) => rows(snapshot).find(item => item.id === id);
const event = (data, id = 1, state) => ({now: data.now, occurredAt: data.now, type: 'coupon-copy', eventId: `click-${id}`,
 couponId: `coupon-${id}`, basketVnd: 400000, basketItems: [{itemId: 'product-3', quantity: 1}, {itemId: 'product-4', quantity: 1}],
 snapshot: data.current, state});

test('generated fixtures conform to site-snapshot-v1 with sourced optional facts', () => {
 const data = fixture();
 assert.deepEqual(schemaErrors(data.initial, schema), []);
 assert.deepEqual(schemaErrors(data.current, schema), []);
 row(data.current, 'coupon-4').personalization.voucher.value = '60000';
 assert.ok(schemaErrors(data.current, schema).length);
});

test('five saved products, three saved coupons: two new codes and two price drops', () => {
 const data = fixture(), before = structuredClone(data);
 const first = computeReturnDiff({savedIds: data.savedIds}, data.initial, {now: data.now});
 assert.equal(first.newCouponCount, 0);
 assert.equal(first.reason, 'NO_EARLIER_BASELINE');
 const diff = computeReturnDiff(JSON.parse(JSON.stringify(first.nextState)), data.current, {now: data.now});
 assert.deepEqual(diff.newCouponIds, ['coupon-4', 'coupon-5']);
 assert.deepEqual(diff.priceDropIds, ['product-1', 'product-2']);
 assert.equal(diff.text, 'Từ lần trước: 2 mã mới cho món bạn lưu, 2 món vừa giảm giá');
 assert.ok(copyGate(diff.text));
 assert.deepEqual(data, before);
 let state = JSON.parse(JSON.stringify(diff.nextState));
 for (let read = 0; read < 3; read++) {
  const repeated = computeReturnDiff(state, data.current, {now: data.now});
  assert.deepEqual(repeated.newCouponIds, diff.newCouponIds);
  assert.deepEqual(repeated.priceDropIds, diff.priceDropIds);
  assert.equal(repeated.text, diff.text);
  state = JSON.parse(JSON.stringify(repeated.nextState));
 }
 const returned = computeReturnDiff(state, data.current, {now: data.now, newVisit: true});
 assert.equal(returned.newCouponCount, 0);
 assert.equal(returned.priceDropCount, 0);
 assert.equal(computeReturnDiff(returned.nextState, data.current, {now: data.now}).priceDropCount, 0);
 const newer = structuredClone(data.current);
 newer.generatedAt = new Date(data.now + 1000).toISOString();
 row(newer, 'product-1').priceVnd -= 10000;
 const next = computeReturnDiff(state, newer, {now: data.now + 1000});
 assert.equal(next.newCouponCount, 0);
 assert.deepEqual(next.priceDropIds, ['product-1']);
});

test('diff never guesses applicability from platform, expiry, unpriced or held items', () => {
 const data = fixture();
 const first = computeReturnDiff({savedIds: data.savedIds}, data.initial, {now: data.now});
 delete row(data.current, 'coupon-4').personalization;
 row(data.current, 'coupon-5').expiresAt = new Date(data.now).toISOString();
 row(data.current, 'product-1').priceVnd = null;
 row(data.current, 'product-2').status = 'NEEDS_AFFILIATE';
 const result = computeReturnDiff(first.nextState, data.current, {now: data.now});
 assert.equal(result.newCouponCount, 0);
 assert.equal(result.priceDropCount, 0);
 assert.equal(computeReturnDiff({savedIds: 'broken'}, data.current, {now: data.now}).nextState.savedIds.length, 0);
 assert.equal(computeReturnDiff(first.nextState, data.initial, {now: data.now}).reason, 'NO_EARLIER_BASELINE');
});

test('local shelf ranking uses platform, basket, district and tastes; preserves every action and empty reason', () => {
 const {current, now} = fixture(), original = structuredClone(current);
 const ranked = rankShelvesByLocalPrefs({platforms: {partner: 2}, districts: {'hai-chau': 3}, tastes: {'ít ngọt': 4}, basketVnd: 300000}, current, {now});
 assert.equal(ranked[0].id, 'danang-coffee');
 const platformRank = rankShelvesByLocalPrefs({platforms: {shopee: 10}}, current, {now});
 assert.equal(platformRank[0].id, 'deals');
 const budgetRank = rankShelvesByLocalPrefs({basketVnd: 300000}, current, {now});
 assert.equal(budgetRank[0].id, 'deals');
 assert.deepEqual(rankShelvesByLocalPrefs({}, current, {now}), original.shelves);
 assert.deepEqual([...ranked].sort((a, b) => a.id.localeCompare(b.id)).map(shelf => ({...shelf, items: shelf.items.sort((a, b) => a.id.localeCompare(b.id))})),
  [...original.shelves].sort((a, b) => a.id.localeCompare(b.id)).map(shelf => ({...shelf, items: shelf.items.sort((a, b) => a.id.localeCompare(b.id))})));
 assert.deepEqual(current, fixture().current);
});

test('basket preference promotes eligible item vouchers without guessing applicability or group size', () => {
 const {current, now} = fixture();
 const coupons = current.shelves.find(shelf => shelf.id === 'vouchers-shopee');
 row(current, 'coupon-1').personalization.voucher.minSpendVnd = 500000;
 row(current, 'coupon-2').personalization.applicableItemIds = ['missing'];
 row(current, 'coupon-3').personalization.voucher.scope = 'group';
 row(current, 'coupon-5').personalization.voucher.minPeople = 2;
 const original = structuredClone(current);
 const ranked = rankShelvesByLocalPrefs({basketVnd: 300000}, current, {now});
 const rankedCoupons = ranked.find(shelf => shelf.id === coupons.id);
 assert.deepEqual(rankedCoupons.items.map(item => item.id), ['coupon-4', 'coupon-1', 'coupon-2', 'coupon-3', 'coupon-5']);
 // Equally relevant shelves keep source order, including empty branches.
 assert.equal(ranked[0].id, 'deals');
 assert.deepEqual(current, original);
 assert.deepEqual(rankShelvesByLocalPrefs({}, current, {now}), original.shelves);
 row(current, 'coupon-4').personalization.applicableItemIds = ['product-1'];
 row(current, 'product-1').status = 'NEEDS_AFFILIATE';
 assert.deepEqual(rankShelvesByLocalPrefs({basketVnd: 300000}, current, {now})
  .find(shelf => shelf.id === coupons.id), coupons);
});

test('voucher shelves rise above unaffordable products for the local basket', () => {
 const {current, now} = fixture();
 const coffee = row(current, 'coffee');
 coffee.priceVnd = 100000;
 for (const item of rows(current)) if (!item.code && item.id !== coffee.id) item.priceVnd = 500000;
 const coupon = row(current, 'coupon-4');
 coupon.platform = coffee.platform;
 coupon.personalization.applicableItemIds = [coffee.id];
 const ranked = rankShelvesByLocalPrefs({basketVnd: 300000}, current, {now});
 assert.equal(ranked[0].id, 'vouchers-shopee');
 assert.equal(ranked[1].id, 'danang-coffee');
 assert.equal(ranked[2].id, 'deals');
});

test('unknown voucher scope never creates a return notification or personal saving', () => {
 const data = fixture();
 const baseline = computeReturnDiff({savedIds: data.savedIds}, data.initial, {now: data.now}).nextState;
 for (const scope of [undefined, 'unknown']) {
  for (const id of ['coupon-4', 'coupon-5']) row(data.current, id).personalization.voucher.scope = scope;
  assert.equal(computeReturnDiff(baseline, data.current, {now: data.now}).newCouponCount, 0);
  assert.throws(() => recordPotentialSaving(event(data, 4)), /SAVING_AMOUNT_UNVERIFIED/);
 }
});

test('four personal copies total exactly 180K potential; repeated copies do not inflate', () => {
 const data = fixture();
 let state;
 for (let id = 1; id <= 4; id++) state = recordPotentialSaving(event(data, id, state));
 assert.equal(state.count, 4);
 assert.equal(state.totalPotentialVnd, 180000);
 assert.equal(state.text, 'Tháng này bạn đã lấy 4 mã, giảm tiềm năng 180.000đ');
 assert.ok(copyGate(state.text));
 const old = structuredClone(state);
 assert.deepEqual(recordPotentialSaving(event(data, 4, state)), old);
 assert.deepEqual(recordPotentialSaving({...event(data, 4, state), eventId: 'another-copy'}), old);
 assert.deepEqual(state, old);
 const injected = recordPotentialSaving({...event(data), potentialVnd: 99999999});
 assert.equal(injected.totalPotentialVnd, 30000);
 assert.equal(injected.count, 1); // inventory's five coupons are never a personal count
});

test('savings validate event, snapshot, ledger and eligibility with rollback on failure', () => {
 const data = fixture(), state = recordPotentialSaving(event(data)), original = structuredClone(state);
 for (const change of [{type: 'view'}, {occurredAt: data.now + 1}, {basketVnd: 100}, {couponId: 'missing'}, {eventId: ''}]) {
  assert.throws(() => recordPotentialSaving({...event(data, 2, state), ...change}));
  assert.deepEqual(state, original);
 }
 row(data.current, 'coupon-2').status = 'NEEDS_AFFILIATE';
 assert.throws(() => recordPotentialSaving(event(data, 2, state)));
 assert.deepEqual(state, original);
 assert.throws(() => recordPotentialSaving({...event(fixture()), state: {entries: [{...state.entries[0], label: 'đã tiết kiệm'}]}}));
 assert.throws(() => recordPotentialSaving({...event(fixture()), state: {entries: [...state.entries, ...state.entries]}}));
});

test('savings require a verified basket and discount only applicable items', () => {
 const data = fixture(), state = recordPotentialSaving(event(data)), before = structuredClone(state);
 for (const change of [
  {basketItems: undefined}, {basketItems: []}, {basketItems: [{itemId: 'missing', quantity: 2}]},
  {basketItems: [{itemId: 'product-3', quantity: 0}]},
  {basketItems: [{itemId: 'product-3', quantity: 1.5}]},
  {basketItems: [{itemId: 'product-3', quantity: 1}, {itemId: 'product-3', quantity: 1}]},
  {basketVnd: 999999}
 ]) {
  assert.throws(() => recordPotentialSaving({...event(data, 2, state), ...change}));
  assert.deepEqual(state, before);
 }
 const coupon = row(data.current, 'coupon-2');
 coupon.personalization.applicableItemIds = ['product-1'];
 assert.throws(() => recordPotentialSaving(event(data, 2, state)), /SAVING_AMOUNT_UNVERIFIED/);
 delete coupon.personalization.applicableItemIds;
 assert.throws(() => recordPotentialSaving(event(data, 2, state)), /SAVING_AMOUNT_UNVERIFIED/);
 coupon.personalization.applicableItemIds = ['product-3'];
 coupon.personalization.voucher = {scope: 'item', kind: 'percent', value: 10, maxDiscountVnd: 100000, minSpendVnd: 100000, minPeople: 1};
 assert.equal(recordPotentialSaving(event(data, 2)).totalPotentialVnd, 20000);
 coupon.personalization.voucher.minSpendVnd = 300000;
 assert.throws(() => recordPotentialSaving(event(data, 2)), /SAVING_AMOUNT_UNVERIFIED/);
 coupon.personalization.voucher.minSpendVnd = 100000;
 row(data.current, 'product-3').platform = 'tiki';
 assert.throws(() => recordPotentialSaving(event(data, 2)), /SAVING_BASKET_INVALID/);
 assert.deepEqual(state, before);
});

test('month uses Vietnam midnight and retains history without counting last month', () => {
 const data = fixture(), state = recordPotentialSaving(event(data));
 state.entries[0].occurredAt = '2026-10-31T16:59:59Z';
 const result = recordPotentialSaving(event(data, 2, state));
 assert.equal(result.count, 1);
 assert.equal(result.totalPotentialVnd, 40000);
 assert.equal(result.entries.length, 2);
 assert.throws(() => recordPotentialSaving({...event(data), occurredAt: '2026-10-31T16:59:59Z'}));
});

test('a later snapshot cannot supply evidence for an earlier personal copy', () => {
 const data = fixture(), state = recordPotentialSaving(event(data)), before = structuredClone(state);
 const occurredAt = data.now - 600000;
 // coupon-4 only appears in current, which was generated after this click.
 assert.throws(() => recordPotentialSaving({...event(data, 4, state), occurredAt}), /SAVING_EVENT_INVALID/);
 assert.deepEqual(state, before);
 // A delayed event may still use the snapshot actually available at click time.
 const result = recordPotentialSaving({...event(data, 2, state), occurredAt, snapshot: data.initial});
 assert.equal(result.totalPotentialVnd, 70000);
 assert.ok(copyGate(result.text));
 assert.deepEqual(state, before);
});

test('row evidence checked after snapshot generation is never used', () => {
 const data = fixture();
 const baseline = computeReturnDiff({savedIds: data.savedIds}, data.initial, {now: data.now}).nextState;
 data.current.generatedAt = new Date(data.now - 1800000).toISOString();
 baseline.baseline.generatedAt = new Date(data.now - 3600000).toISOString();
 for (const item of rows(data.current)) item.source.checkedAt = new Date(data.now - 600000).toISOString();
 const diff = computeReturnDiff({savedIds: data.savedIds, baseline: baseline.baseline}, data.current, {now: data.now});
 assert.equal(diff.newCouponCount, 0);
 assert.equal(diff.priceDropCount, 0);
 assert.throws(() => recordPotentialSaving(event(data)), /SAVING_COUPON_INVALID/);
 const split = calculateBillSplit(data.bill, data.current);
 assert.equal(split.discountVnd, 0);
 assert.equal(split.coffeeId, null);
 assert.ok(copyGate(split.shareText));
 assert.deepEqual(rankShelvesByLocalPrefs({platforms: {partner: 100}}, data.current, {now: data.now}), data.current.shelves);
});

test('650K bill for five: automatic group voucher gives 110K each and open cafe same district', () => {
 const {current, bill} = fixture(), before = structuredClone(current);
 const result = calculateBillSplit(bill, current);
 assert.equal(result.discountVnd, 100000);
 assert.equal(result.payableVnd, 550000);
 assert.deepEqual(result.shares.map(person => person.payVnd), Array(5).fill(110000));
 assert.equal(result.coffeeId, 'coffee');
 assert.match(result.shareText, /tiềm năng 100\.000đ/);
 assert.match(result.shareText, /Tăng 2: Cà phê mẫu thử, đang mở cùng quận/);
 assert.match(result.shareText, /Tính nhanh trên jayt43\.com\./);
 assert.ok(copyGate(result.shareText));
 for (const action of result.actions) {
  assert.match(action.goPath, /^\/go\/snapshot-/);
  assert.equal(action.sourceGoPath, action.goPath);
 }
 assert.deepEqual(current, before);
});

test('split by items allocates discount proportionally and conserves every dong', () => {
 const {current, bill} = fixture();
 const people = Array.from({length: 5}, (_, i) => ({id: String(i), name: `Bạn ${i}`}));
 const amounts = [200000, 150000, 100000, 100000, 100000];
 const result = calculateBillSplit({...bill, mode: 'items', people, items: people.map((person, i) => ({personId: person.id, amountVnd: amounts[i]}))}, current);
 assert.deepEqual(result.shares.map(person => person.payVnd), [169231, 126923, 84616, 84615, 84615]);
 assert.equal(result.shares.reduce((sum, row) => sum + row.payVnd, 0), 550000);
 assert.ok(copyGate(result.shareText));
 for (let totalVnd = 1; totalVnd <= 101; totalVnd++) {
  const split = calculateBillSplit({...bill, totalVnd, people: 5}, current);
  assert.equal(split.shares.reduce((sum, row) => sum + row.payVnd, 0), totalVnd);
  assert.ok(Math.max(...split.shares.map(row => row.payVnd)) - Math.min(...split.shares.map(row => row.payVnd)) <= 1);
  assert.ok(copyGate(split.shareText));
 }
});

test('group voucher thresholds, scope, percent cap and best single coupon', () => {
 const {current, bill} = fixture();
 assert.equal(calculateBillSplit({...bill, people: 4}, current).discountVnd, 0);
 assert.equal(calculateBillSplit({...bill, totalVnd: 599999}, current).discountVnd, 0);
 const group = row(current, 'group');
 group.personalization.voucher = {scope: 'group', kind: 'percent', value: 20, maxDiscountVnd: 120000, minSpendVnd: 600000, minPeople: 5};
 assert.equal(calculateBillSplit(bill, current).discountVnd, 120000);
 const second = structuredClone(group);
 second.id = 'second'; second.personalization.voucher = {...group.personalization.voucher, kind: 'fixed', value: 150000};
 current.shelves[1].items.push(second);
 assert.equal(calculateBillSplit(bill, current).discountVnd, 150000);
 second.personalization.voucher.scope = 'item';
 assert.equal(calculateBillSplit(bill, current).discountVnd, 120000);
 group.personalization.voucher.value = 101;
 assert.equal(calculateBillSplit(bill, current).discountVnd, 0);
});

test('missing metadata preserves bill with explicit reasons; stale or closed cafe never claimed open', () => {
 for (const change of [
  cafe => { cafe.personalization.district = 'son-tra'; },
  cafe => { cafe.openingHours.schedule.week[1] = []; },
  cafe => { cafe.openingHours.expiresAt = '2026-11-08T00:00:00Z'; },
  cafe => { cafe.openingHours.schedule.exceptions = {'2026-11-09': []}; },
  cafe => { cafe.goPath = 'https://shopee.vn/raw'; },
  cafe => { cafe.title = 'Đảm bảo rẻ nhất'; }
 ]) {
  const {current, bill} = fixture();
  change(row(current, 'coffee'));
  const result = calculateBillSplit(bill, current);
  assert.equal(result.coffeeId, null);
  assert.equal(result.coffeeReason, 'NO_VERIFIED_OPEN_SAME_DISTRICT_COFFEE');
  assert.match(result.shareText, /Tính nhanh trên jayt43\.com\./);
  assert.ok(copyGate(result.shareText));
 }
 const {current, bill} = fixture();
 for (const item of rows(current)) delete item.personalization;
 const result = calculateBillSplit(bill, current);
 assert.equal(result.discountVnd, 0);
 assert.equal(result.coffeeId, null);
 assert.equal(result.voucherReason, 'NO_VERIFIED_ELIGIBLE_GROUP_VOUCHER');
 assert.ok(copyGate(result.shareText));
});

test('coffee hours must have been checked by snapshot generation, including the exact boundary', () => {
 const {current, bill, now} = fixture();
 current.generatedAt = new Date(now - 1800000).toISOString();
 const coffee = row(current, 'coffee');
 for (const checkedAt of [now - 600000, now + 1]) {
  coffee.openingHours.checkedAt = new Date(checkedAt).toISOString();
  const before = structuredClone(current), result = calculateBillSplit(bill, current);
  assert.equal(result.coffeeId, null);
  assert.equal(result.coffeeReason, 'NO_VERIFIED_OPEN_SAME_DISTRICT_COFFEE');
  assert.equal(result.discountVnd, 100000);
  assert.deepEqual(result.shares.map(person => person.payVnd), Array(5).fill(110000));
  assert.deepEqual(result.actions.map(action => action.itemId), ['group']);
  assert.ok(copyGate(result.shareText));
  assert.deepEqual(current, before);
 }
 coffee.openingHours.checkedAt = current.generatedAt;
 assert.equal(calculateBillSplit(bill, current).coffeeId, 'coffee');
});

test('coupon records cannot stand in for a bill venue or a second-stop cafe', () => {
 const {current, bill} = fixture();
 row(current, 'coffee').code = 'CAFE20';
 let result = calculateBillSplit(bill, current);
 assert.equal(result.coffeeId, null);
 assert.equal(result.discountVnd, 100000);
 assert.ok(copyGate(result.shareText));
 row(current, 'restaurant').code = 'AN20';
 result = calculateBillSplit(bill, current);
 assert.equal(result.discountVnd, 0);
 assert.equal(result.voucherReason, 'NO_VERIFIED_ELIGIBLE_GROUP_VOUCHER');
 assert.equal(result.coffeeId, null);
 assert.equal(result.shares.reduce((sum, person) => sum + person.payVnd, 0), bill.totalVnd);
 assert.ok(copyGate(result.shareText));
});

test('invalid bill input and bad copy fail without changing supplied state', () => {
 const {current, bill} = fixture(), before = structuredClone(current);
 for (const change of [{people: 0}, {people: 21}, {totalVnd: -1}, {totalVnd: 1.5}, {totalVnd: NaN}, {mode: 'unknown'},
  {people: [{id: '1', name: 'https://example.com'}]}, {people: [{id: '1', name: 'A'}, {id: '1', name: 'B'}]},
  {mode: 'items', items: [{personId: '1', amountVnd: 1}]}]) {
  assert.throws(() => calculateBillSplit({...bill, ...change}, current));
  assert.deepEqual(current, before);
 }
});

test('explicit clock and snapshot guards reject future, wrong schema and duplicate identity', () => {
 const {current, now} = fixture();
 assert.throws(() => computeReturnDiff({}, current));
 assert.throws(() => rankShelvesByLocalPrefs({}, {...current, schema: 'raw-feed'}, {now}));
 assert.throws(() => computeReturnDiff({}, {...current, generatedAt: new Date(now + 1).toISOString()}, {now}));
 current.shelves[0].items.push(structuredClone(current.shelves[0].items[0]));
 assert.throws(() => computeReturnDiff({}, current, {now}), /DUPLICATE/);
});

test('cross-shelf repeated IDs are valid in all four functions without inflating counts or ranking held copies', () => {
 const data = fixture();
 const first = computeReturnDiff({savedIds: data.savedIds}, data.initial, {now: data.now});
 const quick = data.current.shelves.find(shelf => shelf.id === 'quick-picks');
 quick.status = 'READY'; quick.emptyReason = null;
 quick.items = ['product-1', 'coupon-4'].map((id, i) => ({...structuredClone(row(data.current, id)), rank: i + 1}));
 assert.deepEqual(schemaErrors(data.current, schema), []);
 const diff = computeReturnDiff(first.nextState, data.current, {now: data.now});
 assert.deepEqual(diff.newCouponIds, ['coupon-4', 'coupon-5']);
 assert.deepEqual(diff.priceDropIds, ['product-1', 'product-2']);
 assert.equal(recordPotentialSaving(event(data)).totalPotentialVnd, 30000);
 assert.equal(calculateBillSplit(data.bill, data.current).discountVnd, 100000);
 for (const item of quick.items) { item.status = 'NEEDS_AFFILIATE'; item.personalization = {district: 'son-tra'}; }
 const ranked = rankShelvesByLocalPrefs({districts: {'son-tra': 100}, platforms: {partner: 1}}, data.current, {now: data.now});
 assert.equal(ranked[0].id, 'danang-places');
 assert.deepEqual(ranked.find(shelf => shelf.id === quick.id), quick);
 // A same-ID row in another shelf must not masquerade as the coffee record.
 const impostor = {...structuredClone(row(data.current, 'coffee')), title: 'Quán ngoài kệ cà phê'};
 data.current.shelves[0].items.push(impostor);
 assert.doesNotMatch(calculateBillSplit(data.bill, data.current).shareText, /Quán ngoài kệ cà phê/);
});

test('CI gate runs on pushes and pull requests and has no publication step', async () => {
 const workflow = await readFile(new URL('../.github/workflows/client-personalization.yml', import.meta.url), 'utf8');
 assert.match(workflow, /pull_request:/);
 assert.match(workflow, /push:/);
 assert.match(workflow, /node --test tests\/client-personalization-core\.test\.mjs/);
 assert.doesNotMatch(workflow, /wrangler|git push|secrets\./);
});

// Synthetic post-click facts only: no live feeds or redirects in these tests.
function retentionFixture() {
 const data = fixture(), clickedAt = data.now - 86400000;
 const old = structuredClone(data.current);
 old.generatedAt = new Date(clickedAt).toISOString();
 for (const shelf of old.shelves) for (const item of shelf.items) {
  item.source.checkedAt = old.generatedAt;
  item.expiresAt = new Date(clickedAt + 3600000).toISOString();
 }
 old.shelves[1].items = [];
 row(old, 'product-1').priceVnd = 400000;
 row(data.current, 'product-1').priceVnd = 400000;
 const coupon = row(data.current, 'coupon-4');
 coupon.personalization.applicableItemIds = ['product-1'];
 const history = recordLocalClick([], row(old, 'product-1').goPath, old, {now: clickedAt});
 return {...data, history, old, clickedAt};
}

test('post-click: 400K yesterday, new 60K voucher today gives exactly 340K and 60K potential', () => {
 const {current, history, now} = retentionFixture(), before = structuredClone({current, history});
 const alerts = detectPostClickBetterDeal(history, current, {now});
 assert.equal(alerts.length, 1);
 assert.equal(alerts[0].finalPrice, 340000);
 assert.equal(alerts[0].previousFinalPrice, 400000);
 assert.equal(alerts[0].differenceVnd, 60000);
 assert.equal(alerts[0].couponGoPath, row(current, 'coupon-4').goPath);
 assert.equal(alerts[0].goPath, row(current, 'product-1').goPath);
 assert.match(alerts[0].text, /60\.000đ/);
 assert.match(alerts[0].text, /ước tính|tiềm năng/);
 assert.ok(copyGate(alerts[0].text));
 const entry = {...alerts[0], kind: 'post-click'}, options = {snapshot: current, localState: {localClickHistory: history}, now};
 assert.ok(honestyGate(entry, options));
 assert.ok(honestyGate({kind: 'post-click', ...alerts[0]}, options));
 for (const patch of [{differenceVnd: 70000}, {text: 'Tiết kiệm tiềm năng 90.000đ'}, {goPath: '/go/snapshot-forged'}, {expiresAt: '2099-01-01T00:00:00Z'}])
  assert.equal(honestyGate({...entry, ...patch}, options), false);
 assert.deepEqual({current, history}, before);
});

test('post-click aggregate check time uses the older price or coupon evidence', () => {
 for (const olderId of ['product-1', 'coupon-4']) {
  const {current, history, now, clickedAt} = retentionFixture();
  const older = new Date(clickedAt).toISOString(), newer = new Date(now - 60000).toISOString();
  for (const id of ['product-1', 'coupon-4']) row(current, id).source.checkedAt = id === olderId ? older : newer;
  const [alert] = detectPostClickBetterDeal(history, current, {now});
  assert.equal(alert.differenceVnd, 60000);
  assert.equal(alert.checkedAt, older);
  assert.equal(alert.sourceLabel, row(current, 'product-1').source.label);
  assert.ok(copyGate(alert.text));
  const options = {snapshot: current, localState: {localClickHistory: history}, now};
  assert.ok(honestyGate({...alert, kind: 'post-click'}, options));
  assert.equal(honestyGate({...alert, kind: 'post-click', checkedAt: newer}, options), false);
 }
});

test('post-click thresholds use OR, include 72h boundary and choose latest click', () => {
 const {current, history, now} = retentionFixture();
 current.shelves[1].items = [];
 for (const [baseline, finalPrice, expected] of [[400000, 380000, 1], [100000, 92000, 1], [100000, 92001, 0], [400000, 380001, 0], [400000, 400000, 0]]) {
  row(current, 'product-1').priceVnd = finalPrice;
  const click = {...history[0], finalPrice: baseline};
  assert.equal(detectPostClickBetterDeal([click], current, {now}).length, expected);
 }
 row(current, 'product-1').priceVnd = 340000;
 const boundary = {...history[0], clickedAt: new Date(now - 3 * 86400000).toISOString(), checkedAt: new Date(now - 3 * 86400000).toISOString()};
 assert.equal(detectPostClickBetterDeal([boundary], current, {now}).length, 1);
 assert.equal(detectPostClickBetterDeal([boundary], current, {now: now + 1}).length, 0);
 assert.equal(detectPostClickBetterDeal([history[0], {...history[0], finalPrice: 345000, clickedAt: new Date(now - 10000).toISOString()}], current, {now}).length, 0);
});

test('post-click honesty: stale, held, wrong identity, unwrapped sources and inapplicable coupons cannot alert', () => {
 for (const mutate of [
  data => { row(data.current, 'product-1').expiresAt = new Date(data.now).toISOString(); },
  data => { row(data.current, 'product-1').status = 'NEEDS_AFFILIATE'; },
  data => { row(data.current, 'product-1').source.goPath = 'https://shopee.vn/raw'; },
  data => { row(data.current, 'product-1').platform = 'tiki'; },
  data => { data.current.generatedAt = new Date(data.now + 1).toISOString(); },
  data => { row(data.current, 'product-1').priceVnd = '340000'; },
  data => { data.current.shelves[0].items.push({...row(data.current, 'product-1'), priceVnd: 1}); }
 ]) {
  const data = retentionFixture(); mutate(data);
  assert.deepEqual(detectPostClickBetterDeal(data.history, data.current, {now: data.now}), []);
 }
 for (const patch of [{applicableItemIds: []}, {applicableItemIds: {}}, {voucher: {scope: 'group', kind: 'fixed', value: 60000, minSpendVnd: 0, minPeople: 1}}]) {
  const {current, history, now} = retentionFixture();
  current.shelves[1].items = [row(current, 'coupon-4')];
  Object.assign(current.shelves[1].items[0].personalization, patch);
  assert.deepEqual(detectPostClickBetterDeal(history, current, {now}), []);
 }
});

test('history keeps only 50 clicks for 30 days and strips unexpected customer fields', () => {
 const {history, now} = retentionFixture();
 const clicks = Array.from({length: 60}, (_, i) => ({...history[0], clickedAt: new Date(now - i * 1000).toISOString(), email: 'must-not-persist'}));
 const recent = normalizeClickHistory(clicks, {now});
 assert.equal(recent.length, 50);
 assert.equal('email' in recent[0], false);
 assert.deepEqual(normalizeClickHistory([{...history[0], clickedAt: new Date(now - 30 * 86400000).toISOString()},
  {...history[0], clickedAt: new Date(now + 1).toISOString()}], {now}), []);
 for (const bad of [null, 'broken', {}, [null, {}, {clickedAt: 'bad'}]]) {
  assert.deepEqual(normalizeClickHistory(bad, {now}), []);
  assert.deepEqual(detectPostClickBetterDeal(bad, {}, {now}), []);
 }
});

test('monthly recap uses local lookups and V2-284 potential ledger without inventing avoided purchases', () => {
 const {current, now} = retentionFixture();
 row(current, 'product-1').decision = {label: 'Nên đợi'};
 let state = recordLocalLookup({}, 'product-1', current, {now});
 state = recordLocalLookup(state, 'product-1', current, {now});
 state = recordLocalLookup(state, 'product-2', current, {now});
 state.entries = [{eventId: 'copy-1', couponId: 'coupon-4', potentialVnd: 60000, occurredAt: new Date(now).toISOString(), label: 'tiềm năng'}];
 state.entries.push({...state.entries[0]}, {...state.entries[0], couponId: 'other', occurredAt: '2026-10-31T12:00:00+07:00'});
 const recap = buildMonthlySmartRecap(state, current, {now});
 assert.equal(recap.lookedUpCount, 2);
 assert.equal(recap.waitAdviceCount, 1);
 assert.equal(recap.totalPotentialVnd, 60000);
 assert.equal(recap.equivalent, null);
 assert.equal(recap.equivalentReason, 'NO_VERIFIED_SUITABLE_UNIT');
 assert.match(recap.text, /chưa xác nhận giao dịch/);
 assert.ok(copyGate(recap.text));
 const entry = {...recap, kind: 'monthly-recap'}, options = {snapshot: current, localState: state, now};
 assert.ok(honestyGate(entry, options));
 assert.equal(honestyGate({...entry, waitAdviceCount: 100}, options), false);
 const nextMonth = buildMonthlySmartRecap(state, current, {now: Date.parse('2026-11-30T17:00:00Z')});
 assert.equal(nextMonth.lookedUpCount, 0);
 assert.equal(nextMonth.waitAdviceCount, 0);
 assert.equal(nextMonth.totalPotentialVnd, 0);
});

test('monthly conversion requires approved, fresh sourced V2-231 unit; all emitted phrases pass gates', () => {
 const {current, now} = retentionFixture();
 const state = {entries: [{eventId: 'copy', couponId: 'coupon-4', potentialVnd: 60000, occurredAt: new Date(now).toISOString(), label: 'tiềm năng'}]};
 const unit = {approved: true, label: 'phần ăn mẫu thử Đà Nẵng', priceVnd: 20000, source_label: 'Nguồn thử nghiệm',
  source_url: 'https://example.test/unit', observed_at: new Date(now - 3600000).toISOString(), expires_at: new Date(now + 3600000).toISOString()};
 const recap = buildMonthlySmartRecap(state, current, {now, savingsUnits: [unit]});
 assert.equal(recap.equivalent.count, 3);
 assert.ok(copyGate(recap.equivalent.text));
 assert.match(recap.equivalent.text, /Ước tính/);
 assert.ok(honestyGate({...recap, kind: 'monthly-recap'}, {snapshot: current, localState: state, now, savingsUnits: [unit]}));
 for (const patch of [{approved: false}, {priceVnd: 0}, {expires_at: new Date(now).toISOString()}, {observed_at: new Date(now - 7 * 86400000).toISOString()}])
  assert.equal(buildMonthlySmartRecap(state, current, {now, savingsUnits: [{...unit, ...patch}]}).equivalent, null);
 for (const broken of [null, {}, 'broken', {lookups: [null, {}], entries: [null, {}, {occurredAt: 'bad'}]}]) {
  const result = buildMonthlySmartRecap(broken, null, {now});
  assert.equal(result.totalPotentialVnd, 0);
  assert.equal(result.lookedUpCount, 0);
  assert.ok(copyGate(result.text));
 }
});

test('out-of-range stored times cannot throw during monthly recap or browser refresh', () => {
 const {current, history, now} = retentionFixture();
 for (const occurredAt of [-1e100, 1e100, -8640000000000001, 8640000000000000, null, {}, {toString: 1}]) {
  const state = {
   lookups: [{...history[0], occurredAt, checkedAt: occurredAt, decision: 'Nên đợi'}],
   entries: [{eventId: 'copy', couponId: 'coupon-4', potentialVnd: 60000, occurredAt, label: 'tiềm năng'}]
  };
  const recap = buildMonthlySmartRecap(state, current, {now});
  assert.equal(recap.lookedUpCount, 0);
  assert.equal(recap.waitAdviceCount, 0);
  assert.equal(recap.totalPotentialVnd, 0);
  assert.ok(honestyGate({...recap, kind: 'monthly-recap'}, {snapshot: current, localState: state, now}));
  const values = new Map([
   ['localClickHistory', JSON.stringify([{...history[0], clickedAt: occurredAt, checkedAt: occurredAt}])],
   ['jayt-local-smart-state-v1', JSON.stringify(state)],
   ['jayt-local-savings-v1', JSON.stringify(state)]
  ]);
  const adapter = createLocalRetention({now: () => now, storage: () => ({
   getItem: key => values.get(key), setItem: (key, value) => values.set(key, value)
  })});
  assert.doesNotThrow(() => adapter.update(current));
  assert.equal(adapter.result.recap.totalPotentialVnd, 0);
  assert.equal(adapter.result.recap.lookedUpCount, 0);
  assert.deepEqual(adapter.result.alerts, []);
  adapter.dispose();
 }
 for (const now of [-1e100, 1e100, 8640000000000000]) {
  assert.doesNotThrow(() => buildMonthlySmartRecap({}, current, {now}));
  assert.deepEqual(normalizeClickHistory(history, {now}), []);
  assert.deepEqual(recordLocalLookup({}, 'product-1', current, {now}), {lookups: []});
 }
});

test('browser adapter records /go clicks locally, refreshes automatically and survives blocked or corrupt storage', () => {
 const {current, old, now, clickedAt} = retentionFixture(), listeners = new Map(), values = new Map();
 let clock = clickedAt, updates = 0;
 const target = {addEventListener: (type, callback) => listeners.set(type, callback), removeEventListener: type => listeners.delete(type)};
 const storage = {getItem: key => values.get(key), setItem: (key, value) => values.set(key, value)};
 const adapter = createLocalRetention({storage: () => storage, target, now: () => clock, onUpdate: () => updates++});
 adapter.update(old);
 const event = {target: {closest: () => ({getAttribute: () => row(old, 'product-1').goPath})}};
 listeners.get('click')(event);
 assert.equal(JSON.parse(values.get('localClickHistory'))[0].finalPrice, 400000);
 clock = now;
 assert.equal(adapter.update(current).alerts[0].differenceVnd, 60000);
 assert.equal(adapter.result.recap.lookedUpCount, 1);
 assert.equal(updates, 2);
 adapter.dispose(); assert.equal(listeners.size, 0);
 for (const storage of [() => { throw Error('SecurityError'); }, () => ({getItem: () => '{broken', setItem: () => { throw Error('QuotaExceededError'); }}),
  () => ({getItem: () => 'null', setItem: () => {}}), () => ({getItem: () => '42', setItem: () => {}})]) {
  const local = createLocalRetention({storage, now: () => now, target});
  assert.doesNotThrow(() => local.update(current));
  assert.doesNotThrow(() => listeners.get('click')(event));
  assert.doesNotThrow(() => local.recordLookup('product-1'));
  assert.doesNotThrow(() => local.update({shelves: [null]}));
  local.dispose();
 }
});


test('post-click comparisons require the same recorded source; legacy history stays silent', () => {
 const {current, history, now} = retentionFixture();
 assert.equal(history[0].sourceLabel, row(current, 'product-1').source.label);
 const {sourceLabel, ...legacy} = history[0];
 assert.deepEqual(detectPostClickBetterDeal([legacy], current, {now}), []);
 row(current, 'product-1').source.label = 'Nguồn khác đã kiểm';
 assert.deepEqual(detectPostClickBetterDeal(history, current, {now}), []);
 assert.equal(honestyGate({...detectPostClickBetterDeal(history, retentionFixture().current, {now})[0], kind: 'post-click'},
  {snapshot: current, localState: {localClickHistory: history}, now}), false);
});

test('full-price vouchers never produce a zero final price or a false saving', () => {
 const {current, history, now, old, clickedAt} = retentionFixture();
 const coupon = row(current, 'coupon-4');
 current.shelves[1].items = [coupon];
 for (const voucher of [
  {kind: 'fixed', value: 400000}, {kind: 'fixed', value: 500000},
  {kind: 'percent', value: 100, maxDiscountVnd: 400000}
 ]) {
  Object.assign(coupon.personalization.voucher, voucher);
  assert.deepEqual(detectPostClickBetterDeal(history, current, {now}), []);
 }
 // Keep the actual product price as baseline when an invalid zero-price offer appears.
 old.shelves[1].items = [structuredClone(coupon)];
 old.shelves[1].items[0].source.checkedAt = old.generatedAt;
 old.shelves[1].items[0].expiresAt = new Date(clickedAt + 3600000).toISOString();
 assert.equal(recordLocalClick([], row(old, 'product-1').goPath, old, {now: clickedAt})[0].finalPrice, 400000);
});

test('newly checked voucher alerts retain older price time and history survives a device reload', () => {
 const {current, old, now, clickedAt} = retentionFixture(), values = new Map(), listeners = new Map();
 const storage = () => ({getItem: key => values.get(key), setItem: (key, value) => values.set(key, value)});
 const target = {addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type)};
 const first = createLocalRetention({storage, target, now: () => clickedAt});
 first.update(old);
 listeners.get('click')({target: {closest: () => ({getAttribute: () => row(old, 'product-1').goPath})}});
 first.dispose();
 row(current, 'product-1').source.checkedAt = old.generatedAt;
 const second = createLocalRetention({storage, now: () => now});
 const alert = second.update(current).alerts[0];
 assert.equal(alert.differenceVnd, 60000);
 assert.equal(alert.checkedAt, row(current, 'product-1').source.checkedAt);
 assert.ok(copyGate(alert.text));
 assert.ok(honestyGate({...alert, kind: 'post-click'}, {snapshot: current,
  localState: {localClickHistory: JSON.parse(values.get('localClickHistory'))}, now}));
 second.dispose();
});

test('the repository snapshot is consumed without filling empty shelves with fixture facts', async () => {
 const snapshot = JSON.parse(await readFile(new URL('../src/site-snapshot.json', import.meta.url), 'utf8'));
 const adapted = adaptSnapshotForPersonalization(snapshot);
 assert.deepEqual(schemaErrors(adapted, schema), []);
 assert.ok(snapshot.shelves[0].items.some(item => Object.hasOwn(item, 'deal_bucket')));
 assert.ok(snapshot.shelves[0].items.some(item => Object.hasOwn(item, 'shop_id')));
 assert.deepEqual(adapted.shelves[0].items, snapshot.shelves[0].items);
 const before = JSON.stringify(snapshot), now = Date.parse(snapshot.generatedAt);
 const adapter = createLocalRetention({storage: () => { throw Error('SecurityError'); }, now: () => now});
 const result = adapter.update(snapshot);
 assert.deepEqual(result.alerts, []);
 assert.equal(result.recap.totalPotentialVnd, 0);
 assert.equal(result.recap.equivalent, null);
 assert.ok(copyGate(result.recap.text));
 assert.ok(honestyGate({...result.recap, kind: 'monthly-recap'}, {snapshot, localState: {}, now}));
 assert.equal(JSON.stringify(snapshot), before);
 adapter.dispose();
});

test('schema and adapter accept deal_bucket, shop_id, category, unit, quantity and reject invalid or unknown deal fields', () => {
 const {current} = fixture();
 const deal = current.shelves[0].items[0];
 for (const [deal_bucket, shop_id] of [
  ['book', '293308941'], ['under65k', null], ['tech_150_600', 987654],
  ['essential_80_350', 'shop-abc'], ['other', '123456']
 ]) {
  const sample = structuredClone(current);
  Object.assign(sample.shelves[0].items[0], {deal_bucket, shop_id, category: 'Phụ kiện', unit: 'ml', quantity: 500});
  assert.deepEqual(schemaErrors(sample, schema), []);
  assert.deepEqual(schemaErrors(adaptSnapshotForPersonalization(sample), schema), []);
 }
 for (const bad of [
  {deal_bucket: 'unknown_bucket'},
  {shop_id: true},
  {shop_id: '<script>'},
  {quantity: 0},
  {category: 'https://evil.example/x'},
  {unknown_junk_field: 'nope'}
 ]) {
  const sample = structuredClone(current);
  Object.assign(sample.shelves[0].items[0], bad);
  assert.ok(schemaErrors(sample, schema).length > 0, `expected schema error for ${JSON.stringify(bad)}`);
  assert.ok(schemaErrors(adaptSnapshotForPersonalization(sample), schema).length > 0, `expected adapter schema error for ${JSON.stringify(bad)}`);
 }
 assert.equal(Object.hasOwn(deal, 'deal_bucket'), false);
});
