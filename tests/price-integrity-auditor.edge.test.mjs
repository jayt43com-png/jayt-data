import test from 'node:test';
import assert from 'node:assert/strict';
import {auditPriceIntegrity} from '../lib/price-integrity-auditor.mjs';
import {priceIntegritySample, now} from '../fixtures/price-integrity.sample.mjs';

const DAY = 86400000;
const sample = await priceIntegritySample();
const record = sample.records[30];
const history = sample.priceObservations.filter(point => point.item_id === record.id);
const audit = (row = record, points = history, time = now) =>
 auditPriceIntegrity(row, {now: time, priceObservations: points});

test('gia hien tai: hop le va thieu gia -> chi tinh lich su khi co gia', () => {
 assert.equal(audit().medianSalePrice30d, 1200000);
 const missing = {...record, observedPrice: undefined, price_vnd: undefined, priceVnd: undefined, salePrice: undefined};
 assert.equal(audit(missing).code, 'INSUFFICIENT_PRICE_HISTORY');
 assert.equal(audit({...missing, observedPrice: 0}).observationDays, 0);
 assert.equal(audit({...missing, observedPrice: Number.MAX_SAFE_INTEGER + 1}).observationDays, 0);
});

test('do moi: dung ba ngay duoc tinh, qua ranh gioi va het han thi khong', () => {
 const captured = Date.parse(record.observed_at);
 assert.equal(audit(record, history, captured + 3 * DAY).medianSalePrice30d, 1200000);
 assert.equal(audit(record, history, captured + 3 * DAY + 1).observationDays, 0);
 assert.equal(audit({...record, expires_at: new Date(now).toISOString()}).observationDays, 0);
 assert.equal(audit({...record, expires_at: new Date(now + 1).toISOString()}).medianSalePrice30d, 1200000);
 assert.equal(audit({...record, historical: true}).observationDays, 0);
});

test('trung thoi diem: ban sao khong doi ket qua, gia mau thuan bi loai', () => {
 const original = audit();
 assert.equal(audit(record, [...history, history[0]]).medianSalePrice30d, original.medianSalePrice30d);
 const conflicting = [...history, {...history[0], price_vnd: history[0].price_vnd + 1}];
 const result = audit(record, conflicting);
 assert.equal(result.observationDays, original.observationDays - 1);
 assert.equal(result.priceIntegrityBadge, undefined);
 assert.equal(audit(record, []).observationDays, 0);
});

test('lich su loi: nhieu ban ghi sai khong che duoc bang chung hop le', () => {
 const invalid = Array.from({length: 200}, (_, i) => ({...history[i % history.length], source_url: null}));
 assert.equal(audit(record, invalid).observationDays, 0);
 const result = audit(record, [...invalid, ...history]);
 assert.equal(result.observationDays, audit().observationDays);
 assert.equal(result.medianSalePrice30d, 1200000);
 assert.equal(result.minSalePrice30d, 900000);
});

test('nhom du phong: ten khong nhan dien dung nhom san pham va gia san', () => {
 const row = {...record, name: 'San pham', title: '', productGroup: 'air-fryer', category_name: ''};
 assert.equal(audit({...row, observedPrice: 298999}, []).code, 'SUSPECTED_BAIT_VARIANT');
 assert.equal(audit({...row, observedPrice: 299000}, []).eligible, true);
 assert.equal(audit({...row, productGroup: '', category_name: ''}, []).group, null);
});

test('gio kiem: thieu, tuong lai hoac khong hop le khong tao bang chung lich su', () => {
 assert.equal(audit().observationDays, 3);
 for (const row of [
  {...record, observed_at: undefined, observedAt: undefined},
  {...record, observed_at: new Date(now + 1).toISOString()},
  {...record, observed_at: 'invalid'}
 ]) {
  const result = audit(row);
  assert.equal(result.code, 'INSUFFICIENT_PRICE_HISTORY');
  assert.equal(result.observationDays, 0);
  assert.equal(result.medianSalePrice30d, null);
 }
 assert.equal(audit(record, history, NaN).observationDays, 0);
});
