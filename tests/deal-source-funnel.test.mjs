import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {buildDealSourceFunnel} from '../scripts/deal-source-funnel.mjs';
import {harvestImages} from '../scripts/image-auto-harvester.mjs';
import {imageFixture, fixtureDiscover, fixtureTransport} from '../fixtures/image-auto-harvester.sample.mjs';

const root = 'tests/fixtures/V2-10723';
const fixture = name => JSON.parse(readFileSync(`${root}/${name}.json`, 'utf8'));
const input = fixture('snapshot-input');
const snapshot = fixture('site-snapshot');
const [sample] = input.catalog.records;
const count = (records, registry = input.imageRegistry) => buildDealSourceFunnel({catalog: {records}, imageRegistry: registry}, snapshot).per_marketplace.shopee;

test('phễu theo sàn: đủ bốn bước, cùng mã trên hai sàn -> đếm riêng và giữ mọi bước rớt đồng hạng', () => {
 const report = buildDealSourceFunnel(input, snapshot);
 const {shopee, tiktokshop, lazada, tiki, cellphones} = report.per_marketplace;
 assert.equal(report.input_stage, 'snapshot_catalog_before_selection');
 assert.deepEqual(shopee, {raw: 4, with_sale_price: 3, with_valid_image: 2, in_snapshot: 1,
  snapshot_total: 1, snapshot_outside_funnel: 0, drops: {with_sale_price: 1, with_valid_image: 1, in_snapshot: 1},
  biggest_drop: {count: 1, steps: ['with_sale_price', 'with_valid_image', 'in_snapshot']}});
 assert.deepEqual(tiktokshop.biggest_drop, {count: 1, steps: ['with_valid_image']});
 assert.deepEqual(lazada.biggest_drop, {count: 1, steps: ['with_sale_price']});
 assert.equal(tiki.snapshot_total, 1);
 assert.equal(tiki.snapshot_outside_funnel, 1);
 assert.equal(tiki.in_snapshot, 0);
 assert.equal(cellphones.biggest_drop, null);
});

test('giá bán: thiếu nguồn, thiếu giờ, chỉ có giá niêm yết hoặc khoảng giá -> dừng ở bước đầu', () => {
 const changes = [{source: undefined}, {observed_at: undefined}, {priceKind: 'LISTING'}, {priceKind: 'VARIANT_RANGE'},
  {price_vnd: undefined, listingPrice: 90000}, {price_vnd: 0}, {price_vnd: -1}];
 const rows = changes.map((change, i) => ({...sample, ...change, id: `price-${i}`}));
 const result = count(rows);
 assert.equal(result.raw, rows.length);
 assert.equal(result.with_sale_price, 0);
 assert.equal(result.with_valid_image, 0);
 assert.deepEqual(result.biggest_drop, {count: rows.length, steps: ['with_sale_price']});
});

test('giá bán: một đồng, đúng giờ kiểm, đã hết hạn hoặc tròn 72 giờ -> chỉ giữ giá và cửa sổ hợp lệ', () => {
 const now = Date.parse(snapshot.generatedAt), at = offset => new Date(now + offset).toISOString();
 const old = -72 * 3600000;
 const changes = [{price_vnd: 1, observed_at: at(0)}, {observed_at: at(1)}, {expires_at: at(0)},
  {refresh_by: at(0)}, {observed_at: at(old)}, {observed_at: at(old + 1), expires_at: at(1)}];
 const rows = changes.map((change, i) => ({...sample, ...change, id: `window-${i}`}));
 assert.equal(count(rows).with_sale_price, 2);
});

test('danh tính: trùng món, bản mới thiếu giá, nhiều dòng sai -> đếm mỗi món một lần và không phục hồi giá cũ', () => {
 const newer = {...sample, observed_at: snapshot.generatedAt, price_vnd: 0};
 const many = Array.from({length: 2000}, () => ({...sample, id: undefined, item_id: undefined}));
 const report = buildDealSourceFunnel({catalog: {records: [newer, sample, ...many]}}, snapshot);
 const result = report.per_marketplace.shopee;
 assert.equal(report.missing_identity, many.length);
 assert.equal(result.raw, 1);
 assert.equal(result.with_sale_price, 0);
 assert.equal(result.snapshot_outside_funnel, 1);
});

test('danh tính: hai giá khác nhau cùng giờ hoặc giờ bị thiếu -> không chọn giá theo thứ tự dòng', () => {
 const conflict = {...sample, price_vnd: 123};
 for (const records of [[sample, conflict], [conflict, sample], [sample, {...sample, observed_at: undefined}]]) {
  const result = count(records);
  assert.equal(result.raw, 1);
  assert.equal(result.with_sale_price, 0);
 }
 assert.equal(count([sample, {...sample}]).with_sale_price, 1);
 assert.equal(count([sample, conflict, {...sample, observed_at: snapshot.generatedAt}]).with_sale_price, 1);
});

test('ảnh: URL lạ, thiếu phép hoặc thiếu biến thể WebP -> không đếm ảnh', () => {
 const [entry] = input.imageRegistry.images;
 const variants = [{...entry, license: undefined}, {...entry, derivatives: {'1x': '/img/test.webp'}},
  {...entry, derivatives: {'1x': '/img/test.webp', '2x': '/img/test.webp'}}, {...entry, aiGenerated: true}];
 for (const image of variants) assert.equal(count([sample], {images: [image]}).with_valid_image, 0);
 assert.equal(count([{...sample, image: 'https://fixture.invalid/unregistered'}]).with_valid_image, 0);
 assert.equal(count([sample], {...input.imageRegistry, rejections: [{kind: 'deal', platform: 'shopee', itemId: sample.id,
  media: {rejected: [{}]}}]}).with_valid_image, 0);
});

test('ảnh: 2000 món có giá nhưng thiếu hồ sơ ảnh -> toàn bộ rớt cùng bước', () => {
 const rows = Array.from({length: 2000}, (_, i) => ({...sample, id: `image-${i}`}));
 const result = count(rows, {});
 assert.equal(result.with_sale_price, rows.length);
 assert.equal(result.with_valid_image, 0);
 assert.deepEqual(result.biggest_drop, {count: rows.length, steps: ['with_valid_image']});
});

test('ảnh: ảnh CDN đã qua cổng thu ảnh -> đếm đúng sàn, giữ số rớt khi hồ sơ ảnh bị gỡ', async () => {
 const now = Date.parse(snapshot.generatedAt), source = imageFixture(now);
 const item = source.items.find(value => value.kind === 'deal');
 const imageHarvest = {...source, items: [item]};
 const {registry, gate} = await harvestImages(imageHarvest, {now, registry: {schema: 'jayt-image-registry-v1', images: []},
  transport: fixtureTransport, discover: fixtureDiscover, decoder: null});
 assert.equal(gate.status, 'PASS');
 const records = [{...sample, id: item.id, image: undefined}, {...sample, id: item.id, platform: 'tiki', image: undefined}];
 const report = imageRegistry => buildDealSourceFunnel({catalog: {records}, imageHarvest, imageRegistry}, snapshot).per_marketplace;
 assert.equal(report(registry).shopee.with_valid_image, 1);
 assert.equal(report(registry).tiki.with_valid_image, 0);
 assert.equal(report({...registry, images: []}).shopee.with_valid_image, 0);
});

test('snapshot: catalog rỗng, tệp thiếu hoặc sàn chỉ có trong snapshot -> phân biệt số không và chưa đo', () => {
 const empty = buildDealSourceFunnel({catalog: []}, snapshot).per_marketplace.shopee;
 assert.deepEqual([empty.raw, empty.in_snapshot, empty.snapshot_total, empty.snapshot_outside_funnel], [0, 0, 1, 1]);
 const noCatalog = buildDealSourceFunnel(null, snapshot).per_marketplace.shopee;
 assert.deepEqual([noCatalog.raw, noCatalog.in_snapshot, noCatalog.snapshot_total, noCatalog.snapshot_outside_funnel], [null, null, 1, null]);
 const noSnapshot = buildDealSourceFunnel(input, null).per_marketplace.shopee;
 assert.deepEqual([noSnapshot.raw, noSnapshot.in_snapshot, noSnapshot.biggest_drop], [4, null, null]);
});

test('snapshot: kệ deal rỗng sau khi mọi món có ảnh -> rớt ở bước cuối', () => {
 const records = Array.from({length: 2000}, (_, i) => ({...sample, id: `held-${i}`}));
 const result = buildDealSourceFunnel({...input, catalog: {records}}, {...snapshot, shelves: [{id: 'deals', items: []}]}).per_marketplace.shopee;
 assert.equal(result.with_valid_image, records.length);
 assert.equal(result.in_snapshot, 0);
 assert.deepEqual(result.biggest_drop, {count: records.length, steps: ['in_snapshot']});
});

test('lệnh báo cáo: hai tệp nguồn hợp lệ hoặc thiếu giá trị cờ -> JSON hoặc mã lỗi', () => {
 const cli = (...args) => spawnSync(process.execPath, ['scripts/deal-source-funnel.mjs', ...args], {encoding: 'utf8'});
 const result = cli('--input', `${root}/snapshot-input.json`, '--snapshot', `${root}/site-snapshot.json`);
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), buildDealSourceFunnel(input, snapshot));
 assert.equal(cli('--input').status, 1);
});
