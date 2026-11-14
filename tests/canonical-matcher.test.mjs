import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalIdentity, matchCanonicalProducts} from '../lib/canonical-matcher.mjs';

const row = (id, platform, fields = {}) => ({id, platform, source: 'fixture', observed_at: '2026-01-01T00:00:00Z', ...fields});
const together = (a, b) => matchCanonicalProducts([a, b]).some(group => group.records.length === 2);

test('GTIN: mã hợp lệ khác cách viết -> ghép cùng sản phẩm', () => {
 assert.equal(together(row('a', 'shopee', {gtin: '4006381333931'}), row('b', 'tiki', {gtin14: '04006381333931'})), true);
});
test('GTIN: mã thiếu hoặc sai số kiểm -> không ghép', () => {
 const a = row('a', 'shopee', {gtin: '4006381333931'});
 assert.equal(together(a, row('b', 'tiki')), false);
 assert.equal(together(a, row('b', 'tiki', {gtin: '4006381333932'})), false);
 assert.equal(canonicalIdentity(row('b', 'tiki', {gtin: '4006381333932'})).key, null);
});
test('GTIN: mã xung đột hoặc toàn số không -> loại danh tính', () => {
 assert.equal(canonicalIdentity(row('a', 'shopee', {gtin: '4006381333931', gtin12: '036000291452'})).key, null);
 assert.equal(canonicalIdentity(row('a', 'shopee', {gtin: '00000000'})).key, null);
});
test('mã sản phẩm: thương hiệu và mã chuẩn hóa -> ghép', () => {
 assert.equal(together(row('a', 'shopee', {brand: ' Điện Quang ', product_code: ' ABC 123 '}),
  row('b', 'lazada', {brand: 'điện quang', productCode: 'abc123'})), true);
});
test('mã sản phẩm: thiếu thương hiệu hoặc nhiều mã -> không ghép', () => {
 assert.equal(canonicalIdentity(row('a', 'tiki', {product_code: 'ABC123'})).key, null);
 assert.equal(canonicalIdentity(row('a', 'tiki', {brand: 'A', product_code: 'ABC123', model: 'XYZ'})).key, null);
});
test('matcher: nhiều bản ghi thiếu danh tính -> không tạo cặp', () => {
 const records = Array.from({length: 100}, (_, i) => row(String(i), i % 2 ? 'tiki' : 'shopee'));
 assert.equal(matchCanonicalProducts(records).filter(group => group.records.length > 1).length, 0);
});

test('ISBN: ISBN-10 and ISBN-13 -> match', () => {
 assert.equal(together(row('a', 'shopee', {isbn: '0-306-40615-2'}), row('b', 'tiki', {isbn: '9780306406157'})), true);
 assert.equal(together(row('a', 'shopee', {isbn: '0-306-40615-2'}), row('b', 'tiki', {gtin: '9780306406157'})), true);
 assert.equal(together(row('a', 'shopee', {isbn: '9780306406157'}), row('b', 'tiki', {gtin14: '09780306406157'})), true);
 assert.equal(together(row('a', 'shopee', {isbn: '9780306406157'}), row('b', 'tiki', {gtin: '9780131103627'})), false);
});
test('ISBN: invalid code with model -> reject', () => {
 const fields = {brand: 'A', model: 'B123'};
 assert.equal(together(row('a', 'shopee', {...fields, isbn: '9780306406158'}), row('b', 'tiki', fields)), false);
});
test('ISBN: conflicting identifiers -> reject', () => {
 assert.equal(canonicalIdentity(row('a', 'tiki', {isbn: '9780306406157', book: {isbn: '9780131103627'}})).key, null);
 assert.equal(canonicalIdentity(row('a', 'tiki', {isbn: '9780306406157', gtin: '4006381333931'})).key, null);
 assert.notEqual(canonicalIdentity(row('a', 'tiki', {isbn: '9780306406157', gtin: '9780306406157'})).key, null);
});
test('ISBN: many invalid records -> no pairs', () => {
 const records = Array.from({length: 100}, (_, i) => row(String(i), i % 2 ? 'tiki' : 'shopee', {isbn: '9780306406158', brand: 'A', model: 'B123'}));
 assert.equal(matchCanonicalProducts(records).filter(group => group.records.length > 1).length, 0);
});
