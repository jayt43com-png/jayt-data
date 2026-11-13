import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {filterPartnerOffers} from '../lib/partner-offer-filter.mjs';
import {partnerMarketplaceSample, now} from '../fixtures/partner-marketplace.sample.mjs';

const fixture = await partnerMarketplaceSample();
const row = fixture.records[0];
const run = (records, filter = filterPartnerOffers) => filter(records, {links: fixture.links, now, fixtureOnly: true});
const time = offset => new Date(now + offset).toISOString();

test('thời gian: hợp lệ và hạn sớm nhất -> giữ đúng hạn và link affiliate', () => {
 const result = run([{...row, provider_end_time: time(60000)}]);
 assert.equal(result.records[0].expires_at, time(60000));
 assert.match(result.records[0].affiliateUrl, /^\/go\/snapshot-/);
 assert.equal(result.records[0].sourceUrl, result.records[0].affiliateUrl);
 assert.deepEqual(result.held, []);
});

test('thời gian: thiếu hạn hoặc giờ quan sát -> giữ lại với lý do', () => {
 for (const patch of [{expires_at: undefined}, {observed_at: undefined, observedAt: undefined}]) {
  const result = run([{...row, ...patch}]);
  assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'OFFER_WINDOW_OR_STATUS_INVALID');
 }
});

function assertExpiryBoundary(filter) {
 assert.equal(run([{...row, expires_at: time(1)}], filter).records.length, 1);
 const result = run([{...row, expires_at: time(0)}], filter);
 assert.equal(result.records.length, 0);
 assert.equal(result.held[0].reason, 'OFFER_WINDOW_OR_STATUS_INVALID');
}
test('thời gian: hết hạn đúng thời điểm -> loại, trước một mili giây -> nhận', () => assertExpiryBoundary(filterPartnerOffers));

test('thời gian: quan sát đúng 72 giờ và bắt đầu tương lai -> loại', () => {
 for (const patch of [{observed_at: time(-72 * 3600000)}, {not_before: time(1)}]) {
  assert.equal(run([{...row, ...patch}]).held[0].reason, 'OFFER_WINDOW_OR_STATUS_INVALID');
 }
 assert.equal(run([{...row, observed_at: time(-72 * 3600000 + 1)}]).records.length, 1);
 assert.equal(run([{...row, not_before: time(0)}]).records.length, 1);
});

test('điều kiện: terms null dùng description; terms rỗng không tự thay -> đúng kết quả', () => {
 assert.equal(run([{...row, terms: null, description: row.terms}]).records.length, 1);
 const result = run([{...row, terms: '', description: row.terms}]);
 assert.equal(result.records.length, 0);
 assert.equal(result.held[0].reason, 'OFFER_TERMS_MISSING');
});

test('khóa: trùng sàn và id -> giữ một; khác id cùng mã -> giữ cả hai', () => {
 const first = {...row, code: 'TRUNG'};
 const second = {...first, id: `${first.id}-2`};
 const result = run([first, first, second]);
 assert.deepEqual(result.records.map(item => item.id), [first.id, second.id]);
});

test('tải: nhiều bản ghi sai trước bản hợp lệ -> vẫn xử lý bản cuối', () => {
 const invalid = Array.from({length: 200}, (_, i) => ({...row, id: `invalid-${i}`, stock: 0}));
 const result = run([...invalid, row]);
 assert.equal(result.held.length, invalid.length);
 assert.ok(result.held.every(item => item.reason === 'OFFER_WINDOW_OR_STATUS_INVALID'));
 assert.deepEqual(result.records.map(item => item.id), [row.id]);
 assert.deepEqual(run([]).records, []);
});

test('đột biến: cho phép hết hạn đúng thời điểm -> test biên bắt lỗi', async () => {
 let source = await readFile(new URL('../lib/partner-offer-filter.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes('expiry > now'));
 source = source.replace('expiry > now', 'expiry >= now');
 source = source.replaceAll(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, new URL('../lib/partner-offer-filter.mjs', import.meta.url)).href}'`);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 assert.throws(() => assertExpiryBoundary(mutant.filterPartnerOffers), {code: 'ERR_ASSERTION'});
});
