import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {couponMultiSample, sampleNow as now} from '../fixtures/coupon-multi.sample.mjs';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import {parseCoupon} from '../scripts/marketplace-coupon-job.mjs';
import {bestCouponForBasket} from '../lib/coupon-benefits.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10559/tiki-min-spend.json', import.meta.url), 'utf8'));
function inputFor(content, extra = {}) {
 const snapshot = couponMultiSample().snapshots.find(row => row.merchant === 'tiki');
 snapshot.data = [{...snapshot.data[0], source: fixture.source, observed_at: fixture.observed_at,
  minimum_spend: 0, content, ...extra}];
 return {fixtureOnly: true, snapshots: [snapshot]};
}
const collect = input => collectMultiCoupons(input, {jobs: ['coupon-tiki'], now});
function recordFor(content, extra = {}) {
 const result = collect(inputFor(content, extra));
 assert.deepEqual(result.held, []);
 assert.equal(result.records.length, 1);
 return result.records[0];
}
const choose = (record, amount) => bestCouponForBasket({coupons: [record], amount, now}, 'tiki');

for (const {content, expected} of fixture.cases) {
 test(`Tiki min_spend: content ${content} -> ${expected}`, () => {
  const record = recordFor(content);
  assert.equal(record.minimum_spend, expected);
  assert.equal(record.classification.minimum_spend, expected);
  assert.equal(record.publication, 'HELD_FIXTURE');
 });
}

test('Tiki min_spend: thiếu điều kiện hoặc số sai -> null và không áp giỏ', () => {
 for (const content of [undefined, '', 'Mã giảm 20K', 'Đơn từ 1.8đ', 'Đơn từ 1.80.000đ', 'Đơn từ 45K hoặc đơn từ 699K']) {
  const record = recordFor(content, {coupons: [{coupon_code: 'FIXTURE_ONLY', coupon_desc: 'Giảm 20K cho đơn từ 1đ'}]});
  assert.equal(record.minimum_spend, null, content);
  assert.equal(record.classification.minimum_spend, null, content);
  assert.equal(choose(record, 500000).coupon, null);
 }
});

test('Tiki min_spend: nhãn cắt ở dấu chấm và alias tikivn -> giữ 1.800.000đ từ content', () => {
 for (const merchant of ['tiki', 'tikivn']) {
  const record = recordFor('Đơn tối thiểu: 1.8 triệu. Mọi khách hàng. Áp dụng mọi ngành.', {
   merchant, name: 'Giảm 20K cho đơn từ 1đ', coupons: [{coupon_code: 'FIXTURE_ONLY', coupon_desc: 'Giảm 20K cho đơn từ 1đ'}]});
  assert.equal(record.minimum_spend, 1800000);
  assert.equal(choose(record, 1799999).coupon, null);
  assert.equal(choose(record, 1800000).discount_vnd, 20000);
 }
});

test('Tiki min_spend: ngưỡng đúng bằng giỏ và số 0 công bố -> chỉ áp khi đủ', () => {
 const terms = '. Mọi khách hàng. Áp dụng mọi ngành.';
 for (const minimum of [100000, 300000, 500000]) {
  const record = recordFor(`Đơn từ ${minimum}đ${terms}`);
  assert.equal(choose(record, minimum - 1).coupon, null);
  assert.equal(choose(record, minimum).discount_vnd, 20000);
 }
 const zero = recordFor('Đơn từ 0đ' + terms);
 assert.equal(zero.minimum_spend, 0);
 assert.equal(choose(zero, 100000).discount_vnd, 20000);
});

test('Tiki min_spend: số nguồn dương và điều kiện riêng chặt hơn -> giữ ưu tiên', () => {
 assert.equal(recordFor('Đơn từ 100K', {minimum_spend: 300000}).minimum_spend, 300000);
 assert.equal(recordFor('Đơn từ 100K', {minimum_spend: undefined, min_spend: 300000}).minimum_spend, 300000);
 assert.equal(recordFor('Đơn từ 100K', {coupons: [{coupon_code: 'FIXTURE_ONLY', min_spend: 500000}]}).minimum_spend, 500000);
 assert.equal(recordFor('Đơn từ 100K', {coupons: [{coupon_code: 'FIXTURE_ONLY', coupon_desc: 'Giảm 20K. Đơn từ 500K'}]}).minimum_spend, 500000);
});

test('Tiki min_spend: parser trực tiếp không có classification -> đọc content và giữ thiếu điều kiện', () => {
 for (const content of ['Đơn từ: 1.8 triệu', 'Đơn từ: 1.80.000đ', undefined]) {
  const snapshot = inputFor(content, {name: 'Giảm 20K cho đơn từ 1đ'}).snapshots[0], row = snapshot.data[0];
  const {record, reason} = parseCoupon(row, row.coupons[0], {provider: 'ACCESSTRADE', merchant: 'tiki',
   observedAt: snapshot.observed_at, endpoint: snapshot.endpoint, now, config: permissions});
  assert.equal(reason, undefined);
  assert.equal(record.minimum_spend, content === 'Đơn từ: 1.8 triệu' ? 1800000 : null);
 }
});

test('Tiki min_spend: tập lớn lẫn mọi dòng thiếu điều kiện -> không mất dòng hợp lệ phía sau', () => {
 const input = inputFor(''), snapshot = input.snapshots[0], template = snapshot.data[0];
 snapshot.data = Array.from({length: 500}, (_, id) => ({...template, id: `fixture-${id}`,
  content: id % 2 ? 'Đơn từ 1,8 triệu' : 'Mã chưa nêu ngưỡng',
  coupons: [{coupon_code: `FIXTURE_${id}`}]}));
 const result = collect(input);
 assert.deepEqual(result.held, []);
 assert.equal(result.records.length, snapshot.data.length);
 assert.equal(result.records.filter(row => row.minimum_spend === 1800000).length,
  snapshot.data.filter(row => row.content.includes('1,8')).length);
 assert.ok(result.records.every(row => row.classification.minimum_spend === row.minimum_spend));
 snapshot.data = snapshot.data.map(row => ({...row, content: ''}));
 assert.ok(collect(input).records.every(row => row.minimum_spend === null));
 snapshot.data = [];
 assert.deepEqual(collect(input).records, []);
});

test('Tiki min_spend: bỏ đọc content trong bản sao bộ nhớ -> phép kiểm đầu ra bắt được lỗi', async () => {
 // Mutate isolated modules in memory; the real files and other test workers stay intact.
 const modules = new Map();
 for (const path of ['lib/vouchers/voucher-normalizer.mjs', 'lib/coupon-benefits.mjs', 'scripts/coupon-multi-job.mjs']) {
  const url = new URL('../' + path, import.meta.url);
  let source = await readFile(url, 'utf8');
  if (path.endsWith('voucher-normalizer.mjs')) {
   const broken = source.replace('return amount(plain(content),', 'return null; //');
   assert.notEqual(broken, source);
   source = broken;
  }
  source = source.replace(/from '(\.[^']+)'/gu, (_, relative) => {
   const dependency = new URL(relative, url).href;
   return `from '${modules.get(dependency) ?? dependency}'`;
  }).replaceAll('import.meta.url', JSON.stringify(url.href));
  modules.set(url.href, 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 }
 const mutated = await import(modules.get(new URL('../scripts/coupon-multi-job.mjs', import.meta.url).href));
 const result = mutated.collectMultiCoupons(inputFor('Đơn từ 45K'), {jobs: ['coupon-tiki'], now});
 assert.equal(result.records[0].minimum_spend, null);
 assert.throws(() => assert.equal(result.records[0].minimum_spend, 45000), assert.AssertionError);
});
