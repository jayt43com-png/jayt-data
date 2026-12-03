import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseCellphonesRating, cellphonesPdpUrl, applyCellphonesRatings} from '../lib/cellphones-rating.mjs';
import {runCellphonesRating} from '../scripts/cellphones-rating-job.mjs';

test('JSON-LD aggregateRating hợp lệ -> sao + số đánh giá', () => {
  assert.deepEqual(parseCellphonesRating('<script>{"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.9","reviewCount":"7"}}</script>'), {rating_avg: 4.9, review_count: 7});
  assert.deepEqual(parseCellphonesRating('{"aggregateRating":{"ratingValue":5,"reviewCount":120}}'), {rating_avg: 5, review_count: 120});
});

test('sao sai / 0 đánh giá / không có -> null', () => {
  assert.equal(parseCellphonesRating('{"aggregateRating":{"ratingValue":"6","reviewCount":"3"}}'), null);
  assert.equal(parseCellphonesRating('{"aggregateRating":{"ratingValue":"4.5","reviewCount":"0"}}'), null);
  assert.equal(parseCellphonesRating('{"aggregateRating":{"ratingValue":"4.5","reviewCount":"2.5"}}'), null);
  assert.equal(parseCellphonesRating('<html>không có</html>'), null);
});

test('link trang lấy từ url= của link affiliate, chỉ cellphones.com.vn .html', () => {
  assert.equal(cellphonesPdpUrl({affiliate_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fcellphones.com.vn%2Fa-b.html%3Fx%3D1'}), 'https://cellphones.com.vn/a-b.html');
  assert.equal(cellphonesPdpUrl({affiliate_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fevil.com%2Fa.html'}), '');
  assert.equal(cellphonesPdpUrl({}), '');
});

test('gắn sao cho thẻ CellphoneS thiếu, còn mới; bỏ bản cũ > 7 ngày, giữ sao sẵn có', () => {
  const now = Date.parse('2026-12-03T04:00:00Z');
  const snap = {shelves: [{id: 'deals', items: [
    {id: 'cellphones:cellphones.com.vn:1', platform: 'cellphones'},
    {id: 'cellphones:cellphones.com.vn:2', platform: 'cellphones'},
    {id: 'cellphones:cellphones.com.vn:3', platform: 'cellphones', rating_avg: 4.2, review_count: 9},
    {id: 'tiki:tiki.vn:1', platform: 'tiki'}]}]};
  const file = {ratings: {
    'cellphones:cellphones.com.vn:1': {rating_avg: 4.9, review_count: 7, sourceUrl: 'https://cellphones.com.vn/a.html', observedAt: '2026-12-03T03:00:00Z'},
    'cellphones:cellphones.com.vn:2': {rating_avg: 4.0, review_count: 3, sourceUrl: 'https://cellphones.com.vn/b.html', observedAt: '2026-11-20T03:00:00Z'},
    'cellphones:cellphones.com.vn:3': {rating_avg: 1.0, review_count: 1, sourceUrl: 'https://cellphones.com.vn/c.html', observedAt: '2026-12-03T03:00:00Z'}}};
  assert.equal(applyCellphonesRatings(snap, file, now), 1);
  const [a, b, c] = snap.shelves[0].items;
  assert.equal(a.rating_avg, 4.9); assert.equal(a.review_count, 7); assert.equal(a.ratingSource.provider, 'CELLPHONES_PDP_JSONLD');
  assert.equal(b.rating_avg, undefined);
  assert.equal(c.rating_avg, 4.2);
});

test('job: đọc trang, ghi tệp, giữ bản cũ còn hạn, 0 sao -> EMPTY', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cps-rating-'));
  await mkdir(join(root, 'state/cloud/results'), {recursive: true});
  await writeFile(join(root, 'state/cloud/results/deal-cellphones-gates.json'), JSON.stringify({acceptedRecords: [
    {product_id: 'p1', discount_rate: 30, affiliate_url: 'https://go.isclix.com/d/1?url=https%3A%2F%2Fcellphones.com.vn%2Fp1.html'},
    {product_id: 'p2', discount_rate: 10, affiliate_url: 'https://go.isclix.com/d/1?url=https%3A%2F%2Fcellphones.com.vn%2Fp2.html'}]}));
  const pages = {'https://cellphones.com.vn/p1.html': '{"aggregateRating":{"ratingValue":"4.8","reviewCount":"21"}}', 'https://cellphones.com.vn/p2.html': '<html></html>'};
  const fetchImpl = async url => ({ok: true, text: async () => pages[url] || ''});
  const r = await runCellphonesRating({root, fetchImpl, now: Date.parse('2026-12-03T04:00:00Z'), delayMs: 0});
  assert.equal(r.found, 1); assert.equal(r.total, 1);
  const out = JSON.parse(await readFile(join(root, 'state/out/cellphones-ratings.json'), 'utf8'));
  assert.deepEqual(out.ratings['cellphones:cellphones.com.vn:p1'].review_count, 21);
  const r2 = await runCellphonesRating({root, fetchImpl: async () => ({ok: false}), now: Date.parse('2026-12-04T04:00:00Z'), delayMs: 0});
  assert.equal(r2.total, 1, 'bản cũ còn hạn được giữ');
  const r3 = await runCellphonesRating({root, fetchImpl: async () => ({ok: false}), now: Date.parse('2026-12-20T04:00:00Z'), delayMs: 0});
  assert.equal(r3.status, 'EMPTY');
});

test('job: món chưa có đánh giá được nhớ 3 ngày, lượt sau thử món khác (không kẹt ở 80 món đầu)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cps-none-'));
  await mkdir(join(root, 'state/cloud/results'), {recursive: true});
  const u = id => `https://go.isclix.com/d/1?url=https%3A%2F%2Fcellphones.com.vn%2F${id}.html`;
  await writeFile(join(root, 'state/cloud/results/deal-cellphones-gates.json'), JSON.stringify({acceptedRecords: [
    {product_id: 'a', discount_rate: 50, affiliate_url: u('a')}, {product_id: 'b', discount_rate: 10, affiliate_url: u('b')}]}));
  const seen = [];
  const fetchImpl = async url => { seen.push(url); return {ok: true, text: async () => /b\.html/.test(url) ? '{"aggregateRating":{"ratingValue":"4.5","reviewCount":"9"}}' : '<html></html>'}; };
  const t0 = Date.parse('2026-12-03T04:00:00Z');
  const r1 = await runCellphonesRating({root, fetchImpl, now: t0, limit: 1, delayMs: 0});
  assert.equal(r1.found, 0); assert.equal(r1.none, 1);
  const r2 = await runCellphonesRating({root, fetchImpl, now: t0 + 3600000, limit: 1, delayMs: 0});
  assert.equal(r2.found, 1, 'lượt 2 thử món b, không thử lại a');
  assert.match(seen[1], /b\.html/);
  const r3 = await runCellphonesRating({root, fetchImpl, now: t0 + 4 * 24 * 3600000, limit: 1, delayMs: 0});
  assert.equal(r3.tried, 1, 'quá 3 ngày thì thử lại a');
  assert.match(seen[2], /a\.html/);
});
