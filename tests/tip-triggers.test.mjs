import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy, copyVariant} from '../scripts/copy-engine.mjs';
import {validateSnapshot, schemaErrors} from '../lib/site-snapshot.mjs';
import {validateCopy} from '../lib/copy-gate.mjs';
import {templateBank} from '../lib/copy-bank.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000, iso = time => new Date(time).toISOString();
async function fixture() {
 const input = await snapshotSample();
 for (const coupon of input.feeds.coupons.records) {
  delete coupon.product_url;
  Object.assign(coupon, {validation: 'PUBLISHED', scope: 'toan_san', not_before: iso(now - HOUR),
   stop_display_at: iso(now + HOUR), classification: {kind: 'AMOUNT', discount_value: 20000,
    minimum_spend: 0, all_categories: true, new_customer_only: false}});
 }
 return input;
}
const build = input => buildSnapshot(input, {now, allowFixtures: true});
const tips = snapshot => snapshot.copy.tips.filter(tip => tip.template === 'tip-v2:platformCoupons');
const shopee = snapshot => tips(snapshot).find(tip => tip.id.endsWith(':shopee'));

test('trigger: đủ nguồn và số -> đầu ra đúng số, qua schema và cổng chữ', async () => {
 const input = await fixture(), snapshot = build(input), tip = shopee(snapshot);
 const ids = new Set(input.feeds.coupons.records.filter(row => row.platform === 'shopee').map(row => row.id));
 assert.equal(tip.values.n, String(ids.size));
 assert.equal(tip.values.max, '20.000đ');
 assert.ok(tip.text.includes(tip.values.n) && tip.text.includes('20.000đ'));
 assert.equal(tip.variant, copyVariant(now, tip.id, templateBank(tip.template).length));
 assert.equal(validateCopy(snapshot.copy, {snapshot, links: input.links, now}), true);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('trigger: thiếu từng trường bắt buộc -> không sinh mẹo sàn', async () => {
 for (const remove of [c => delete c.classification.discount_value, c => delete c.classification.minimum_spend,
  c => delete c.observed_at, c => delete c.expires_at, c => delete c.classification.all_categories]) {
  const input = await fixture();
  input.feeds.coupons.records.forEach(remove);
  assert.deepEqual(tips(build(input)), []);
 }
});

test('trigger: sàn không mã, giảm 0, hết hạn đúng ranh giới -> không có câu', async () => {
 for (const change of [input => { input.feeds.coupons.records = []; },
  input => input.feeds.coupons.records.forEach(c => c.classification.discount_value = 0),
  input => input.feeds.coupons.records.forEach(c => c.expires_at = iso(now)),
  input => { input.links = []; }]) {
  const input = await fixture(); change(input);
  assert.deepEqual(tips(build(input)), []);
 }
 const input = await fixture();
 input.feeds.coupons.records = input.feeds.coupons.records.filter(c => c.platform === 'shopee');
 assert.ok(tips(build(input)).every(tip => tip.values.platform === 'Shopee'));
});

test('trigger: trùng id không đếm hai lần, trùng code khác id vẫn được đếm', async () => {
 const input = await fixture(), snapshot = build(input), coupon = input.feeds.coupons.records.find(c => c.platform === 'shopee');
 const baseline = Number(shopee(snapshot).values.n);
 const duplicated = {...input, feeds: {...input.feeds, coupons: {records: [...input.feeds.coupons.records, coupon]}}};
 assert.equal(shopee({copy: generateCopy(duplicated, {snapshot, now})}).values.n, String(baseline));
 const extra = {...coupon, id: 'TESTONLY-other-id'};
 const shelf = snapshot.shelves.find(s => s.id === 'vouchers-shopee');
 shelf.items.push({...shelf.items.find(i => i.id === 'shopee:' + coupon.id), id: 'shopee:' + extra.id});
 duplicated.feeds.coupons.records.push(extra);
 assert.equal(shopee({copy: generateCopy(duplicated, {snapshot, now})}).values.n, String(baseline + 1));
});

test('trigger: phần trăm thiếu trần hoặc sai tỷ lệ -> không sinh; đủ trần -> đúng tiền', async () => {
 for (const [percentage, cap, expected] of [[10, null, null], [0, 30000, null], [101, 30000, null], [10, 30000, '30.000đ']]) {
  const input = await fixture();
  for (const coupon of input.feeds.coupons.records) Object.assign(coupon.classification,
   {kind: 'PERCENT', discount_value: null, discount_percentage: percentage, max_value: cap});
  const result = tips(build(input));
  if (expected) assert.ok(result.length && result.every(tip => tip.values.max === expected));
  else assert.deepEqual(result, []);
 }
});

test('trigger: nhiều bản ghi sai không chặn mã đúng; mọi bản ghi sai -> rỗng', async () => {
 const input = await fixture(), snapshot = build(input), original = shopee(snapshot);
 const bad = Array.from({length: 2000}, (_, id) => ({id: 'TESTONLY-bad-' + id, platform: 'shopee'}));
 const coupons = [...bad, ...input.feeds.coupons.records];
 assert.deepEqual(shopee({copy: generateCopy(input, {snapshot, coupons, now})}), original);
 assert.deepEqual(tips({copy: generateCopy(input, {snapshot, coupons: bad, now})}), []);
});

test('trigger: xoay ngày và id tái lập được; schema bắt giá trị mẹo sai', async () => {
 const input = await fixture(), snapshot = build(input), tip = shopee(snapshot);
 assert.equal(new Set(Array.from({length: 5}, (_, index) => copyVariant(now + index * 24 * HOUR, tip.id))).size, 5);
 for (let variant = 0; variant < 5; variant++) {
  input.copyVariants = {[tip.id]: variant};
  const selected = shopee(build(input));
  assert.equal(selected.variant, variant);
  assert.ok(selected.text.trim().split(/\s+/u).length <= 22);
 }
 snapshot.copy.tips[0].variant = 5;
 assert.ok(schemaErrors(snapshot, schema).length);
});
