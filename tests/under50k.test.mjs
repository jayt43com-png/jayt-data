import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {under50Sample, now} from './fixtures/V2-313/under50k.mjs';
import {selectUnder50k, smallDealCategory, writeUnder50Report} from '../lib/under50k.mjs';
import {observationVariantKey} from '../lib/list-price-evidence.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {Readable} from 'node:stream';
import {collectFeed} from '../scripts/price-feed-job.mjs';
const options = {now, allowFixtures: true};
const input = await under50Sample();
const select = records => selectUnder50k(records, options);

test('under50k: đủ nguồn -> ít nhất 12 id có bằng chứng, đúng thứ tự', () => {
 const selected = select(input.catalog.records), snapshot = buildSnapshot(input, options);
 assert.ok(snapshot.under50k.length >= 12);
 assert.deepEqual(snapshot.under50k, selected.map(row => row.id));
 for (const [i, row] of selected.entries()) {
  assert.equal(row.savingVnd, row.record.listingPrice - row.price);
  assert.equal(row.evidence, 'original');
  if (i) assert.ok(selected[i - 1].savingVnd >= row.savingVnd);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});
test('under50k: mất giá, nguồn, giờ, bằng chứng hoặc affiliate -> bị loại', () => {
 const seed = input.catalog.records[0];
 for (const patch of [{discountEvidence: null}, {discountEvidence: {...seed.discountEvidence, item_id: 'another'}},
  {discountEvidence: {...seed.discountEvidence, basis: 'OTHER'}}, {observed_at: null, observedAt: null}, {aff_link: null, affiliate_url: null},
  {category: null}, {priceKind: 'VARIANT_RANGE'}, {stock: 0}, {expires_at: new Date(now).toISOString()}]) {
  assert.equal(select([{...seed, ...patch}]).length, 0, JSON.stringify(patch));
 }
 assert.equal(selectUnder50k([seed], {now}).length, 0);
});
test('under50k: cùng tiền tiết kiệm -> giá rẻ trước dù nguồn đến ngược thứ tự', () => {
 const records = input.catalog.records.slice(0, 3).map(row => ({...row, listingPrice: row.salePrice + 50000,
  discountEvidence: {...row.discountEvidence, listingPrice: row.salePrice + 50000}}));
 const selected = select([...records].reverse());
 assert.deepEqual(selected.map(row => row.price), records.map(row => row.salePrice));
 assert.ok(selected.every(row => row.savingVnd === 50000));
});
test('under50k: 0, 49.999, 50.000 và giá âm -> chỉ nhận 49.999', () => {
 const seed = input.catalog.records[0];
 for (const price of [0, -1, 49999, 50000, 50001]) {
  const record = {...seed, observedPrice: price, salePrice: price,
   discountEvidence: {...seed.discountEvidence, observedPrice: price, salePrice: price}};
  assert.equal(select([record]).length, price === 49999 ? 1 : 0);
 }
});
test('under50k: 7 và 8 món -> ẩn dưới 8, giữ đúng biên 8', async () => {
 for (const count of [0, 7, 8]) {
  const snapshot = buildSnapshot({...input, catalog: {...input.catalog, records: input.catalog.records.slice(0, count)}}, options);
  assert.equal(snapshot.under50k.length, count >= 8 ? count : 0);
 }
 const directory = await mkdtemp(join(tmpdir(), 'under50-'));
 try {
  const snapshot = buildSnapshot({}, {now});
  await writeUnder50Report(snapshot, {root: directory});
  assert.match(await readFile(join(directory, 'state/NEEDS_COVAN.md'), 'utf8'), /thiếu nguồn deal nhỏ/);
  assert.match(await readFile(join(directory, 'state/V2-313.report.md'), 'utf8'), /shopee: 0/);
  await writeFile(join(directory, 'state/NEEDS_COVAN.md'), '- Mục khác: giữ lại\n- V2-313: cũ\n');
  await writeUnder50Report(buildSnapshot(input, options), {root: directory});
  assert.equal(await readFile(join(directory, 'state/NEEDS_COVAN.md'), 'utf8'), '- Mục khác: giữ lại\n');
 } finally { await rm(directory, {recursive: true, force: true}); }
});
test('under50k: trùng id, xung đột và tất cả lỗi -> không nhân bản hay hồi sinh', () => {
 const seed = input.catalog.records[0];
 assert.equal(select([seed, seed]).length, 1);
 assert.equal(select([seed, {...seed, stock: 0}]).length, 0);
 assert.deepEqual(select(Array.from({length: 6000}, (_, i) => ({...seed, id: String(i), discountEvidence: null}))), []);
});
test('under50k: giá đáy 30 ngày -> cần ít nhất 7 ngày cùng biến thể', () => {
 const seed = {...input.catalog.records[0], discountEvidence: null};
 const history = Array.from({length: 7}, (_, i) => ({item_id: seed.id, platform: seed.platform, variant_key: observationVariantKey(seed),
  price_vnd: seed.salePrice, observed_at: new Date(now - (i + 1) * 86400000).toISOString(),
  source: 'fixture', source_kind: 'TEST_API', source_url: seed.product_url ?? new URL(seed.aff_link).searchParams.get('url'), fixtureOnly: true}));
 assert.equal(selectUnder50k([seed], {...options, priceObservations: history})[0].evidence, 'min30');
 for (const points of [history.slice(1), history.map(p => ({...p, variant_key: 'other'})), history.map(p => ({...p, source_url: 'https://example.test/other'})), []])
  assert.deepEqual(selectUnder50k([seed], {...options, priceObservations: points}), []);
});
test('under50k: hỏng giá hoặc id snapshot -> cổng bắt lỗi; hết hạn -> ẩn', () => {
 const snapshot = buildSnapshot(input, options), changed = structuredClone(snapshot);
 changed.shelves[0].items.find(item => item.id === changed.under50k[0]).priceVnd = 50000;
 assert.equal(validateSnapshot(changed, schema, {...options, links: input.links}).status, 'FAIL');
 changed.under50k[0] = 'missing';
 assert.equal(validateSnapshot(changed, schema, {...options, links: input.links}).status, 'FAIL');
 assert.deepEqual(currentSnapshot(snapshot, {now: now + 80 * 3600000, links: input.links}).under50k, []);
 assert.ok(schemaErrors({...snapshot, under50k: [42]}, schema).length);
});
test('truy vấn ngành: có dấu, phân cấp và ngành lạ -> chỉ nhóm món nhỏ', () => {
 for (const category of ['Sách', 'Nhà sách > Văn phòng phẩm', 'Đồ ăn vặt', 'Phụ kiện', 'Books', 'Snacks']) assert.equal(smallDealCategory(category), true);
 for (const category of ['', null, 'Điện thoại', 'TPCN', 'Bookshelf']) assert.equal(smallDealCategory(category), false);
});
test('feed nhỏ: truy vấn giá và ngành -> giữ đúng món mới, không nới giá', async () => {
 const header = 'sku,name,url,price,discount,image,desc,category\n';
 const rows = [[1, 49999, 'Văn phòng phẩm'], [2, 50000, 'Phụ kiện'], [3, 20000, 'Điện thoại'], [4, 12000, 'Đồ ăn vặt']];
 const csv = header + rows.map(([id, price, category]) => `${id},Món ${id},https://tiki.vn/mon-p${id}.html,${price},${price},https://img.example.test/a.jpg,,${category}`).join('\n');
 const result = await collectFeed(Readable.from([Buffer.from(csv)]), {spids: [], previousRows: 1, lastModified: new Date(now).toUTCString(), now: () => now});
 assert.deepEqual(result.items.map(item => item.spid), ['1', '4']);
 assert.ok(result.items.every(item => item.salePrice < 50000 && item.observedAt && item.priceSource.source_url));
});
