import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {savedPriceCandidates, savedAlertInsert, alertDay, ALERT_TABLES} from '../lib/saved-price-alerts.mjs';

const DAY = 86400000;
const input = await snapshotSample();
const snapshot = buildSnapshot(input, {now, allowFixtures: true});
snapshot.fixtureOnly = false;
for (const route of input.links) { route.fixtureOnly = false; route.redirect_report.fixtureOnly = false; route.redirect_report.mode = 'HOST'; }
const item = snapshot.shelves.flatMap(shelf => shelf.items).find(row => row.status === 'AVAILABLE' && row.priceVnd);
item.bestCouponInline = undefined;
const seed = JSON.parse(await readFile('tests/fixtures/V2-324/prices.json', 'utf8'));
snapshot.productDetails = [{itemId: item.id, observed_at: item.source.checkedAt,
 price_series: seed.multipliers.map((multiple, i) => ({price_vnd: Math.round(item.priceVnd * multiple),
  source: seed.source, observed_at: new Date(now - (i + 1) * DAY).toISOString(), goPath: item.goPath}))}];
const base = {snapshot, routes: input.links};
function fixture() {
 const bundle = structuredClone(base);
 return {bundle, item: bundle.snapshot.shelves.flatMap(shelf => shelf.items).find(row => row.id === item.id),
  series: bundle.snapshot.productDetails[0].price_series};
}
const selected = bundle => savedPriceCandidates(bundle, {now}).find(row => row.item_id === item.id);

test('ngày Việt Nam: trước nửa đêm -> giữ ngày cũ', () => {
 assert.equal(alertDay(Date.parse('2026-01-01T16:59:59.999Z')), '2026-01-01');
});

test('ngày Việt Nam: đúng nửa đêm -> sang ngày mới', () => {
 assert.equal(alertDay(Date.parse('2026-01-01T17:00:00.000Z')), '2026-01-02');
});

test('ghi hàng đợi: món đã lưu -> ghi đúng người, nội dung và hạn', () => {
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(ALERT_TABLES);
  db.prepare('INSERT INTO saved_push_channels VALUES (?,?)').run('token', '{}');
  db.prepare('INSERT INTO saved_push_items VALUES (?,?,?)').run('token', item.id, item.priceVnd + 1);
  const candidate = selected(fixture().bundle), plan = savedAlertInsert(candidate, '2026-01-02');
  db.prepare(plan.sql).run(...plan.params);
  const row = db.prepare('SELECT * FROM saved_push_outbox').get();
  assert.deepEqual({...row}, {token: 'token', item_id: item.id, day: '2026-01-02',
   payload: JSON.stringify(candidate.payload), expires_at: candidate.expires_at, status: 'pending'});
 } finally {db.close();}
});

test('ghi hàng đợi: món chưa lưu hoặc ghi trùng -> không thêm bản ghi', () => {
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(ALERT_TABLES);
  db.prepare('INSERT INTO saved_push_channels VALUES (?,?)').run('token', '{}');
  const candidate = selected(fixture().bundle), plan = savedAlertInsert(candidate, '2026-01-02');
  assert.equal(Number(db.prepare(plan.sql).run(...plan.params).changes), 0);
  db.prepare('INSERT INTO saved_push_items VALUES (?,?,?)').run('token', item.id, item.priceVnd + 1);
  assert.equal(Number(db.prepare(plan.sql).run(...plan.params).changes), 1);
  assert.equal(Number(db.prepare(plan.sql).run(...plan.params).changes), 0);
 } finally {db.close();}
});

test('giá thấp nhất: đủ lịch sử -> giá và nguồn đúng', () => {
 const {bundle, item: row} = fixture(), result = selected(bundle);
 assert.equal(result.event, 'min30');
 assert.equal(result.price_vnd, row.priceVnd);
 assert.equal(result.payload.data.price_min_30d, row.priceVnd);
 assert.equal(result.payload.data.url, row.goPath);
});

function queuedForPrice(candidate, savedPrice, insert = savedAlertInsert) {
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(ALERT_TABLES);
  db.prepare('INSERT INTO saved_push_channels VALUES (?,?)').run('token', '{}');
  db.prepare('INSERT INTO saved_push_items VALUES (?,?,?)').run('token', candidate.item_id, savedPrice);
  const plan = insert(candidate, alertDay(now));
  db.prepare(plan.sql).run(...plan.params);
  return db.prepare('SELECT * FROM saved_push_outbox').all();
 } finally {db.close();}
}

test('giảm so với lúc lưu: giảm một đồng -> xếp đúng tin và đường mua', () => {
 const candidate = selected(fixture().bundle);
 const rows = queuedForPrice(candidate, candidate.price_vnd + 1);
 assert.deepEqual(rows.map(row => row.item_id), [candidate.item_id]);
 assert.deepEqual(JSON.parse(rows[0].payload), candidate.payload);
 assert.equal(rows[0].expires_at, candidate.expires_at);
});

test('giảm so với lúc lưu: giá tăng hoặc bằng giá đã lưu -> không xếp tin', () => {
 const candidate = selected(fixture().bundle);
 for (const savedPrice of [candidate.price_vnd - 1, candidate.price_vnd]) {
  assert.deepEqual(queuedForPrice(candidate, savedPrice), []);
 }
});

test('mã áp được: giá tăng, bằng hoặc giảm -> giữ nhánh báo mã', () => {
 const {bundle, item: row} = fixture();
 const voucher = bundle.snapshot.shelves.find(shelf => shelf.id === 'vouchers-' + row.platform).items.find(item => item.code && item.goPath);
 row.bestCouponInline = {couponId: voucher.id, code: voucher.code, discountVnd: 1, remainingVnd: row.priceVnd - 1,
  terms: voucher.terms, source: {...voucher.source}, expiresAt: voucher.expiresAt};
 const candidate = selected(bundle);
 assert.equal(candidate.event, 'coupon');
 assert.equal(candidate.payload.data.best_coupon, voucher.id);
 assert.equal(candidate.expires_at, voucher.expiresAt);
 for (const savedPrice of [candidate.price_vnd - 1, candidate.price_vnd, candidate.price_vnd + 1]) {
  const queued = queuedForPrice(candidate, savedPrice);
  assert.deepEqual(queued.map(row => row.item_id), [candidate.item_id]);
  assert.deepEqual(JSON.parse(queued[0].payload), candidate.payload);
 }
 row.bestCouponInline.expiresAt = new Date(now).toISOString();
 const withoutCoupon = selected(bundle);
 assert.equal(withoutCoupon.event, 'min30');
 for (const savedPrice of [row.priceVnd - 1, row.priceVnd]) {
  assert.deepEqual(queuedForPrice(withoutCoupon, savedPrice), []);
 }
 assert.equal(queuedForPrice(withoutCoupon, row.priceVnd + 1).length, 1);
});

test('đột biến ưu tiên mã: ưu tiên đáy giá hoặc bắt mã phải giảm giá -> test bắt lỗi', async () => {
 const {bundle, item: row} = fixture();
 const voucher = bundle.snapshot.shelves.find(shelf => shelf.id === 'vouchers-' + row.platform).items.find(item => item.code && item.goPath);
 row.bestCouponInline = {couponId: voucher.id, code: voucher.code, discountVnd: 1, remainingVnd: row.priceVnd - 1,
  terms: voucher.terms, source: {...voucher.source}, expiresAt: voucher.expiresAt};
 const location = pathToFileURL(resolve('lib/saved-price-alerts.mjs'));
 const original = await readFile(location, 'utf8');
 const mutations = [
  ["best_coupon ? 'coupon' : price_min_30d !== null && item.priceVnd <= price_min_30d ? 'min30' : null",
   "price_min_30d !== null && item.priceVnd <= price_min_30d ? 'min30' : best_coupon ? 'coupon' : null"],
  ["? = 'coupon' OR (? = 'min30' AND saved_price_vnd > ?)",
   "(? = 'coupon' OR ? = 'min30') AND saved_price_vnd > ?"]
 ];
 for (const [before, after] of mutations) {
  assert.ok(original.includes(before));
  const mutantSource = original.replace(before, after)
   .replace(/from '(\.[^']+)'/g, (_, specifier) => `from '${new URL(specifier, location).href}'`);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(mutantSource).toString('base64'));
  for (const savedPrice of [row.priceVnd - 1, row.priceVnd]) {
   const verify = (select, insert) => {
    const candidate = select(bundle, {now}).find(candidate => candidate.item_id === row.id);
    const queued = queuedForPrice(candidate, savedPrice, insert);
    assert.deepEqual(queued.map(record => JSON.parse(record.payload).data.event), ['coupon']);
   };
   verify(savedPriceCandidates, savedAlertInsert);
   assert.throws(() => verify(mutant.savedPriceCandidates, mutant.savedAlertInsert), {code: 'ERR_ASSERTION'});
  }
 }
});

test('giảm so với lúc lưu: nhiều món không giảm -> không chiếm hạn mức của món giảm', () => {
 const db = new DatabaseSync(':memory:'), candidate = selected(fixture().bundle);
 try {
  db.exec(ALERT_TABLES);
  db.prepare('INSERT INTO saved_push_channels VALUES (?,?)').run('token', '{}');
  for (let i = 0; i < 20; i++) {
   const invalid = {...candidate, item_id: 'unchanged-' + i};
   db.prepare('INSERT INTO saved_push_items VALUES (?,?,?)').run('token', invalid.item_id, candidate.price_vnd);
   const plan = savedAlertInsert(invalid, alertDay(now));
   assert.equal(Number(db.prepare(plan.sql).run(...plan.params).changes), 0);
  }
  db.prepare('INSERT INTO saved_push_items VALUES (?,?,?)').run('token', candidate.item_id, candidate.price_vnd + 1);
  const plan = savedAlertInsert(candidate, alertDay(now));
  db.prepare(plan.sql).run(...plan.params);
  assert.deepEqual(db.prepare('SELECT item_id FROM saved_push_outbox').all().map(row => row.item_id), [candidate.item_id]);
 } finally {db.close();}
});

test('đột biến giảm giá: đổi lớn hơn thành lớn hơn hoặc bằng -> test bắt lỗi', async () => {
 const location = pathToFileURL(resolve('lib/saved-price-alerts.mjs'));
 const original = await readFile(location, 'utf8');
 assert.ok(original.includes('saved_price_vnd > ?'));
 const mutantSource = original.replace('saved_price_vnd > ?', 'saved_price_vnd >= ?')
  .replace(/from '(\.[^']+)'/g, (_, specifier) => `from '${new URL(specifier, location).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(mutantSource).toString('base64'));
 const candidate = selected(fixture().bundle);
 assert.deepEqual(queuedForPrice(candidate, candidate.price_vnd), []);
 assert.throws(() => assert.deepEqual(queuedForPrice(candidate, candidate.price_vnd, mutant.savedAlertInsert), []),
  {code: 'ERR_ASSERTION'});
});

test('giá thấp nhất: thiếu bằng chứng hoặc đường mua -> không chọn', () => {
 for (const change of [f => delete f.series[0].source, f => delete f.series[0].goPath,
  f => f.bundle.snapshot.productDetails[0].observed_at = '', f => f.bundle.routes = []]) {
  const f = fixture(); change(f); assert.equal(selected(f.bundle), undefined);
 }
});

test('lịch sử: bảy và ba mươi điểm hợp lệ, ngoài giới hạn -> không chọn', () => {
 for (const count of [6, 7, 30, 31]) {
  const f = fixture();
  f.bundle.snapshot.productDetails[0].price_series = Array.from({length: count}, (_, i) => ({
   ...f.series[i % f.series.length], price_vnd: f.item.priceVnd,
   observed_at: new Date(now - (i + 1) * 23 * 3600000).toISOString()}));
  assert.equal(Boolean(selected(f.bundle)), count >= 7 && count <= 30, `count=${count}`);
 }
});

test('độ mới: sát ba ngày được chọn, đúng ba ngày hoặc hết hạn -> không chọn', () => {
 for (const age of [3 * DAY - 1, 3 * DAY, 3 * DAY + 1]) {
  const f = fixture(); f.bundle.snapshot.generatedAt = new Date(now - age).toISOString();
  assert.equal(Boolean(selected(f.bundle)), age < 3 * DAY);
 }
 const f = fixture(); f.item.expiresAt = new Date(now).toISOString();
 assert.equal(selected(f.bundle), undefined);
});

test('tải và trùng khóa: nhiều mục lỗi không che mục hợp lệ, một id chỉ ra một lần', () => {
 const f = fixture(), shelf = f.bundle.snapshot.shelves.find(row => row.items.some(x => x.id === item.id));
 shelf.items = [...Array.from({length: 100}, (_, i) => ({...f.item, id: `invalid-${i}`, priceVnd: 0})), f.item, {...f.item}];
 const results = savedPriceCandidates(f.bundle, {now});
 assert.equal(results.filter(row => row.item_id === item.id).length, 1);
 assert.equal(results.some(row => row.item_id.startsWith('invalid-')), false);
});

test('đột biến độ mới: đổi nhỏ hơn thành nhỏ hơn hoặc bằng -> test bắt lỗi', async () => {
 const location = pathToFileURL(resolve('lib/saved-price-alerts.mjs'));
 const original = await readFile(location, 'utf8');
 const mutantSource = original.replace('now - Date.parse(at) < age', 'now - Date.parse(at) <= age')
  .replace(/from '(\.[^']+)'/g, (_, specifier) => `from '${new URL(specifier, location).href}'`);
 assert.notEqual(mutantSource, original);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(mutantSource).toString('base64'));
 const f = fixture(); f.bundle.snapshot.generatedAt = new Date(now - 3 * DAY).toISOString();
 assert.equal(selected(f.bundle), undefined);
 assert.throws(() => assert.equal(mutant.savedPriceCandidates(f.bundle, {now}).find(row => row.item_id === item.id), undefined),
  {code: 'ERR_ASSERTION'});
});
