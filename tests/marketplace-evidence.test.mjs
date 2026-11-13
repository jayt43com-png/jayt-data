import assert from 'node:assert/strict';
import {test} from 'node:test';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {ratingFields, snapshotRatingFields} from '../lib/product-ratings.mjs';
import {currentSnapshot, schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {metrics, source} from './fixtures/V2-10044/evidence.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
async function project(values = metrics, platform = 'shopee', change = () => {}) {
 const input = await snapshotSample(), row = input.catalog.records.find(r => r.platform === platform);
 const productUrl = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
 const fields = ratingFields(values, platform, {sourceUrl: productUrl, productUrl,
  observedAt: new Date(now).toISOString(), provider: source});
 Object.assign(row, fields, {fieldEvidence: {...row.fieldEvidence, ...fields.fieldEvidence}});
 change(row);
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 return {input, row, snapshot, item: snapshot.shelves.flatMap(s => s.items).find(i => i.id === platform + ':' + row.id)};
}
const validate = ({input, snapshot}) => validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});

test('marketplaceEvidence: bốn sàn có nguồn -> đúng số, danh tính và qua cổng snapshot', async () => {
 for (const platform of ['shopee', 'lazada', 'tiktokshop', 'tiki']) {
  const result = await project(metrics, platform), {item} = result;
  assert.ok(item);
  assert.deepEqual(item.marketplaceEvidence, {productId: item.id,
   sourceUrl: result.row.product_url ?? new URL(result.row.aff_link).searchParams.get('url'),
   observedAt: new Date(now).toISOString(), rating: {value: 4.8, max: 5, count: 42}, sold: 1101});
  assert.equal(validate(result).status, 'PASS', JSON.stringify(validate(result)));
  assert.match(item.goPath, /^\/go\/snapshot-/);
 }
});
test('marketplaceEvidence: nguồn thiếu số -> trường vắng và vẫn giữ hành động', async () => {
 const {item} = await project({});
 assert.ok(!Object.hasOwn(item, 'marketplaceEvidence'));
 assert.match(item.goPath, /^\/go\/snapshot-/);
});
test('marketplaceEvidence: sao ngoài khoảng -> không xuất sao và vẫn giữ số bán thật', async () => {
 for (const rating_avg of [-1, 6, Infinity, '4.8k']) {
  const {item} = await project({...metrics, rating_avg});
  assert.ok(!Object.hasOwn(item.marketplaceEvidence, 'rating'));
  assert.equal(item.marketplaceEvidence.sold, 1101);
 }
});
test('marketplaceEvidence: biên 5 sao, 0 lượt và thiếu count -> không tự điền', async () => {
 const {item} = await project({rating_avg: 5, sold: 0});
 assert.deepEqual(item.marketplaceEvidence.rating, {value: 5, max: 5});
 assert.equal(item.marketplaceEvidence.sold, 0);
 const zero = await project({rating_avg: 5, review_count: 0, sold: 0});
 assert.equal(zero.item.marketplaceEvidence.rating.count, 0);
});
test('marketplaceEvidence: thiếu chứng cứ và mốc đúng 72 giờ -> không xuất', async () => {
 const {row} = await project();
 delete row.fieldEvidence.rating_avg;
 assert.equal(snapshotRatingFields(row, '/go/fixture', {now}).marketplaceEvidence?.rating, undefined);
 assert.deepEqual(snapshotRatingFields(row, '/go/fixture', {now: now + 72 * 3600000}), {});
 for (const field of ['rating_avg', 'review_count', 'sold']) delete row.fieldEvidence[field];
 assert.deepEqual(snapshotRatingFields(row, '/go/fixture', {now}), {});
});
test('marketplaceEvidence: nhiều số lỗi và nguồn tương lai -> không hồi sinh giá trị', async () => {
 const invalid = await project({rating_avg: 6, review_count: -1, sold: '1.1k'});
 for (let i = 0; i < 200; i++) {
  assert.deepEqual(snapshotRatingFields({...invalid.row, id: invalid.row.id + i}, '/go/fixture', {now}), {});
 }
 assert.ok(!Object.hasOwn(invalid.item, 'marketplaceEvidence'));
 const {row} = await project();
 for (const proof of Object.values(row.fieldEvidence)) proof.observed_at = new Date(now + 1).toISOString();
 assert.deepEqual(snapshotRatingFields(row, '/go/fixture', {now}), {});
});
test('marketplaceEvidence: đột biến productId -> cổng bắt sai món', async () => {
 const result = await project();
 result.item.marketplaceEvidence.productId = 'tiki:wrong';
 assert.ok(validate(result).errors.includes('MARKETPLACE_EVIDENCE_INVALID'));
});
test('marketplaceEvidence: đột biến sourceUrl HTTP -> cổng bắt nguồn không an toàn', async () => {
 const result = await project();
 result.item.marketplaceEvidence.sourceUrl = 'http://shopee.vn/product/1/2';
 assert.equal(validate(result).status, 'FAIL');
 assert.ok(schemaErrors(result.snapshot, schema).some(e => e.includes('sourceUrl')));
});
test('marketplaceEvidence: schema sai max, số âm hoặc thời gian -> bị loại', async () => {
 for (const change of [p => {p.rating.max = 10;}, p => {p.rating.value = 6;},
  p => {p.rating.count = -1;}, p => {p.sold = -1;}, p => {p.observedAt = 'bad';}]) {
  const result = await project();
  change(result.item.marketplaceEvidence);
  assert.equal(validate(result).status, 'FAIL');
 }
});
test('marketplaceEvidence: thời gian đọc quá hạn -> xóa bằng chứng cùng các số cũ', async () => {
 const result = await project(metrics, 'shopee', row => {
  for (const proof of Object.values(row.fieldEvidence)) if (proof.provider === source) proof.observed_at = new Date(now - 71 * 3600000).toISOString();
 });
 assert.ok(result.item.marketplaceEvidence);
 result.snapshot.fixtureOnly = false;
 const current = currentSnapshot(result.snapshot, {now: now + 2 * 3600000,
  links: result.input.links.map(link => ({...link, fixtureOnly: false}))});
 const visible = current.shelves.flatMap(s => s.items).find(item => item.id === result.item.id);
 assert.ok(visible);
 assert.ok(!Object.hasOwn(visible, 'marketplaceEvidence'));
});
