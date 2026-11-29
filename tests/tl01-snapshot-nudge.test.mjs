import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000;
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };

async function fixture(metrics = {sold: 1234, rating_avg: 4.8, review_count: 100}) {
 const input = await snapshotSample(), row = input.catalog.records[0];
 const productUrl = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
 const proof = ratingFields(metrics, row.platform, {sourceUrl: productUrl, productUrl,
  observedAt: new Date(now - HOUR).toISOString(), provider: 'FIXTURE'});
 Object.assign(row, {...proof, source: 'fixture', fieldEvidence: {...row.fieldEvidence, ...proof.fieldEvidence}});
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 // Synthetic host captures stay in memory, following the existing snapshot API fixtures.
 snapshot.fixtureOnly = false;
 const links = structuredClone(input.links).map(link => ({...link, fixtureOnly: false,
  redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 return {snapshot, links, id: row.platform + ':' + row.id};
}
const deal = (snapshot, id) => snapshot.shelves.find(shelf => shelf.id === 'deals').items.find(item => item.id === id);
const project = ({snapshot, links}, clock = now) => currentSnapshot(snapshot, {now: clock, links});

test('TL-01: số bán có nguồn -> API trả đúng một gợi ý, giữ lý do và đường mua', async () => {
 const f = await fixture(), original = structuredClone(f.snapshot);
 const response = await snapshotFetch(new Request('https://jayt.local/studio-api/snapshot'),
  {data: f.snapshot, routes: f.links, now});
 assert.equal(response.status, 200);
 const output = await response.json(), item = deal(output, f.id);
 assert.equal(output.copy.cards[f.id].reason, 'Sàn ghi 1234 lượt bán');
 assert.equal(item.sold, 1234);
 assert.equal(item.reason, deal(original, f.id).reason);
 assert.equal(item.goPath, deal(original, f.id).goPath);
 assert.equal(item.source.goPath, item.goPath);
 assert.equal(validateSnapshot(output, schema, {now, links: f.links}).status, 'PASS');
 assert.deepEqual(f.snapshot, original);
});

test('TL-01: lượt bán dưới ngưỡng, đủ đánh giá -> dùng đúng số đánh giá', async () => {
 const f = await fixture({sold: 99, rating_avg: 4.8, review_count: 50});
 assert.equal(project(f).copy.cards[f.id].reason, 'Sàn ghi 50 lượt đánh giá');
});

test('TL-01: thiếu hoặc lệch bằng chứng -> giữ câu cũ, không tạo gợi ý', async () => {
 const f = await fixture();
 for (const change of [
  item => { delete item.marketplaceEvidence; },
  item => { item.marketplaceEvidence.productId = 'shopee:khac'; },
  item => { delete item.marketplaceEvidence.sourceUrl; },
  item => { item.marketplaceEvidence.sold = 999; delete item.rating_count; },
  item => { delete item.sold; item.marketplaceEvidence.rating.count = 999; }
 ]) {
  const candidate = {...f, snapshot: structuredClone(f.snapshot)};
  change(deal(candidate.snapshot, f.id));
  assert.equal(project(candidate).copy.cards[f.id].reason, f.snapshot.copy.cards[f.id].reason);
 }
});

test('TL-01: ngưỡng số bán và đánh giá -> không làm tròn hay dùng số không hợp lệ', async () => {
 const f = await fixture();
 for (const [sold, count, expected] of [[100, 50, 'Sàn ghi 100 lượt bán'], [99, 50, 'Sàn ghi 50 lượt đánh giá'],
  [99, 49, null], [0, 0, null], [-1, -1, null], [100.5, 50.5, null], ['100', '50', null]]) {
  const candidate = {...f, snapshot: structuredClone(f.snapshot)}, item = deal(candidate.snapshot, f.id);
  item.sold = sold; item.rating_count = count;
  item.marketplaceEvidence.sold = sold; item.marketplaceEvidence.rating.count = count;
  assert.equal(project(candidate).copy.cards[f.id].reason, expected ?? f.snapshot.copy.cards[f.id].reason);
 }
});

test('TL-01: số liệu chạm 72 giờ hoặc ở tương lai -> gợi ý vắng, món vẫn còn', async () => {
 const f = await fixture();
 for (const [age, expected] of [[72 * HOUR - 1, 'Sàn ghi 1234 lượt bán'], [72 * HOUR, null], [-1, null]]) {
  const candidate = {...f, snapshot: structuredClone(f.snapshot)};
  deal(candidate.snapshot, f.id).marketplaceEvidence.observedAt = new Date(now - age).toISOString();
  const output = project(candidate);
  assert.ok(deal(output, f.id));
  assert.equal(output.copy.cards[f.id].reason, expected ?? f.snapshot.copy.cards[f.id].reason);
 }
});

test('TL-01: đường affiliate lỗi hoặc mục ngoài kệ deal -> giữ câu và thông báo cũ', async () => {
 const f = await fixture(), noLinks = project({...f, links: []});
 assert.equal(deal(noLinks, f.id).status, 'NEEDS_AFFILIATE');
 assert.equal(noLinks.copy.cards[f.id].reason, f.snapshot.copy.cards[f.id].reason);
 const candidate = {...f, snapshot: structuredClone(f.snapshot)};
 const item = deal(candidate.snapshot, f.id);
 candidate.snapshot.shelves.find(shelf => shelf.id === 'deals').items = [];
 candidate.snapshot.shelves.find(shelf => shelf.id === 'books').items.push(item);
 assert.equal(project(candidate).copy.cards[f.id].reason, f.snapshot.copy.cards[f.id].reason);
});

test('TL-01: nhiều mục lỗi trước mục đúng và kệ rỗng -> vẫn xử lý hết, không sửa bản gốc', async () => {
 const f = await fixture(), item = deal(f.snapshot, f.id), shelf = f.snapshot.shelves.find(shelf => shelf.id === 'deals');
 const invalid = Array.from({length: 100}, (_, index) => ({...structuredClone(item), id: 'shopee:invalid-' + index}));
 for (const row of invalid) f.snapshot.copy.cards[row.id] = {...f.snapshot.copy.cards[f.id]};
 shelf.items = [...invalid, item];
 const original = structuredClone(f.snapshot), output = project(f);
 assert.equal(output.copy.cards[f.id].reason, 'Sàn ghi 1234 lượt bán');
 assert.ok(invalid.every(row => output.copy.cards[row.id].reason === f.snapshot.copy.cards[row.id].reason));
 assert.deepEqual(f.snapshot, original);
 shelf.items = [];
 assert.deepEqual(project(f).shelves.find(s => s.id === 'deals').items, []);
});
