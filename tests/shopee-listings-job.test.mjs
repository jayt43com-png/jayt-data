import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, stat, utimes, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {collectShopeeListings, runShopeeListingsJob, argumentsFor} from '../scripts/shopee-listings-job.mjs';

// Structural fixtures only; these values are never published as a real capture.
const observed_at = '2026-11-19T02:00:00.000Z';
const row = (patch = {}) => ({item_id: '10', shop_id: '20', name: 'Sách tiếng Việt mẫu', price: 80000,
 image: 'https://cf.shopee.vn/file/fixture.jpg', source: 'fixture', observed_at, ...patch});
const feed = data => ({source: 'fixture', observed_at, data});
const select = rows => collectShopeeListings(feed(rows));
async function sandbox(t) {
 const directory = await mkdtemp(join(tmpdir(), 'shopee-listings-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 return {directory, feedFile: join(directory, 'feed.json'), outFile: join(directory, 'shopee-listings.json')};
}

test('niêm yết: đủ dữ liệu và tiếng Việt -> đúng giá, nhãn và schema', () => {
 assert.deepEqual(select([row()]), [{item_id: '10', shop_id: '20', name: 'Sách tiếng Việt mẫu', price: 80000,
  image: row().image, fetched_at: observed_at, label: 'LISTING_NOT_DEAL'}]);
});

function checkDealBoundary(collect) {
 const result = collect(feed([row({item_id: '1', price_before: 80001}), row({item_id: '2', price_before: 80000}),
  row({item_id: '3', price_before: 79999}), row({item_id: '4'})]));
 assert.deepEqual(result.map(item => item.item_id), ['2', '3', '4']);
}
test('deal: giá trước lớn hơn bị loại; bằng, thấp hơn hoặc thiếu -> giữ', () => checkDealBoundary(collectShopeeListings));

test('giá: 0, âm, thiếu, rỗng, vô hạn và sai kiểu -> loại; số dương -> giữ', () => {
 for (const price of [0, -1, undefined, '', null, true, [], {}, Infinity, NaN, 'không rõ']) assert.deepEqual(select([row({price})]), []);
 assert.deepEqual(select([row({price: '1'})]).map(item => item.price), [1]);
});

test('trường bắt buộc: thiếu mã món, mã shop, tên hoặc ảnh -> loại', () => {
 for (const key of ['item_id', 'shop_id', 'name', 'image']) {
  for (const value of [undefined, null, '', '   ', {}, false]) assert.deepEqual(select([row({[key]: value})]), [], key);
 }
 for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.deepEqual(select([row({item_id: value})]), []);
 assert.deepEqual(select([row({item_id: 10, shop_id: 20})]).map(item => item.item_id), ['10']);
});

test('trùng item_id: giữ bản hợp lệ đầu tiên, kể cả mã dạng số và khác shop', () => {
 const result = select([row({price: 0}), row(), row({item_id: 10, shop_id: '30', price: 90000})]);
 assert.deepEqual(result.map(item => [item.item_id, item.shop_id, item.price]), [['10', '20', 80000]]);
});

test('giới hạn: sắp mã số trước khi cắt; đúng 500 và hơn 500 -> tối đa 500', () => {
 const rows = Array.from({length: 505}, (_, index) => row({item_id: String(505 - index)}));
 const expected = Array.from({length: 500}, (_, index) => String(index + 1));
 assert.deepEqual(select(rows).map(item => item.item_id), expected);
 assert.deepEqual(select(rows.slice(5)).map(item => item.item_id), expected);
 assert.deepEqual(select([row({item_id: '9007199254740993'}), row({item_id: '9007199254740992'})]).map(item => item.item_id),
  ['9007199254740992', '9007199254740993']);
});

test('feed: rỗng hoặc toàn bản lỗi -> mảng rỗng; sai cấu trúc -> lỗi', () => {
 for (const input of [[], {data: []}, {data: {data: []}}, {items: []}, feed([null, {}, row({price: 0})])]) assert.deepEqual(collectShopeeListings(input), []);
 for (const input of [null, {}, {data: {}}, {success: false, data: []}]) assert.throws(() => collectShopeeListings(input), /SHOPEE_FEED_INVALID/);
});

test('thời gian: giữ giờ nguồn; thiếu hoặc sai giờ -> loại, không dùng giờ chạy', () => {
 assert.equal(collectShopeeListings({fetched_at: observed_at, data: [row({observed_at: undefined})]})[0].fetched_at, observed_at);
 for (const fetched_at of ['sai', '', 123]) assert.deepEqual(select([row({fetched_at})]), []);
 assert.deepEqual(collectShopeeListings([row({observed_at: undefined})]), []);
 assert.equal(select([row({fetched_at: '2026-11-19T09:00:00+07:00'})])[0].fetched_at, observed_at);
});

test('schema: không có price_before, discount hay phần trăm giảm ở đầu ra', () => {
 const input = feed([row({price_before: 80000, discount: 0, discount_rate: 99, discount_percent: 50, label: 'DEAL'})]);
 const before = JSON.stringify(input), result = collectShopeeListings(input);
 assert.deepEqual(Object.keys(result[0]).sort(), ['item_id', 'shop_id', 'name', 'price', 'image', 'fetched_at', 'label'].sort());
 assert.equal(JSON.stringify(input), before);
});

test('nguồn: sàn khác -> loại; Shopee và dữ liệu riêng của feed -> giữ', () => {
 assert.deepEqual(select([row({domain: 'tiki.vn'}), row({platform: 'lazada'})]), []);
 assert.equal(select([row({domain: 'shopee.vn', platform: 'shopee'})])[0].label, 'LISTING_NOT_DEAL');
});

test('discount đầu vào: không suy diễn phần trăm hay thay giá niêm yết', () => {
 for (const discount of [50, 80000, 0, undefined]) assert.equal(select([row({discount})])[0].price, 80000);
});

test('ghi tệp: hai lần chạy và đảo thứ tự feed -> giữ nguyên byte và mtime', async t => {
 const options = await sandbox(t), rows = [row(), row({item_id: '2'})];
 await writeFile(options.feedFile, JSON.stringify(feed(rows)));
 assert.deepEqual(await runShopeeListingsJob(options), {listings: 2, total_feed: 2, changed: true});
 await utimes(options.outFile, 1000000000, 1000000000);
 const before = await readFile(options.outFile, 'utf8'), modified = (await stat(options.outFile)).mtimeMs;
 assert.deepEqual(await runShopeeListingsJob(options), {listings: 2, total_feed: 2, changed: false});
 await writeFile(options.feedFile, JSON.stringify(feed(rows.reverse())));
 assert.equal((await runShopeeListingsJob(options)).changed, false);
 assert.equal(await readFile(options.outFile, 'utf8'), before);
 assert.equal((await stat(options.outFile)).mtimeMs, modified);
});

test('ghi tệp: giá đổi -> cập nhật; feed rỗng -> xuất mảng rỗng ổn định', async t => {
 const options = await sandbox(t);
 for (const price of [80000, 90000]) {
  await writeFile(options.feedFile, JSON.stringify(feed([row({price})])));
  assert.equal((await runShopeeListingsJob(options)).changed, true);
  assert.equal(JSON.parse(await readFile(options.outFile, 'utf8'))[0].price, price);
 }
 await writeFile(options.feedFile, JSON.stringify(feed([])));
 assert.deepEqual(await runShopeeListingsJob(options), {listings: 0, total_feed: 0, changed: true});
 assert.deepEqual(JSON.parse(await readFile(options.outFile, 'utf8')), []);
 assert.equal((await runShopeeListingsJob(options)).changed, false);
});

test('nguồn thiếu hoặc hỏng: báo lỗi và giữ nguyên tệp đích', async t => {
 const options = await sandbox(t);
 await writeFile(options.outFile, 'previous\n');
 await assert.rejects(runShopeeListingsJob(options), {code: 'ENOENT'});
 for (const content of ['{', '{}', '{"success":false,"data":[]}']) {
  await writeFile(options.feedFile, content);
  await assert.rejects(runShopeeListingsJob(options));
 }
 assert.equal(await readFile(options.outFile, 'utf8'), 'previous\n');
});

test('chạy độc lập: đọc feed cục bộ -> ghi đúng đích và báo listing/tổng feed', async t => {
 const options = await sandbox(t);
 await writeFile(options.feedFile, JSON.stringify(feed([row(), row({item_id: '2', price_before: 90000})])));
 const result = spawnSync(process.execPath, ['scripts/shopee-listings-job.mjs', '--feed', options.feedFile, '--out', options.outFile], {encoding: 'utf8', timeout: 10000});
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), {listings: 1, total_feed: 2, changed: true});
 assert.equal(JSON.parse(await readFile(options.outFile, 'utf8'))[0].label, 'LISTING_NOT_DEAL');
});

test('tham số: feed/đích hợp lệ -> nhận; thiếu, lặp hoặc lạ -> lỗi', () => {
 assert.deepEqual(argumentsFor([]), {});
 assert.deepEqual(argumentsFor(['--feed', 'state/feed.json', '--out', 'state/listings.json']), {feedFile: 'state/feed.json', outFile: 'state/listings.json'});
 for (const args of [['--feed'], ['--feed', '--out'], ['--unknown', 'x'], ['--out', 'x', '--out', 'y']]) assert.throws(() => argumentsFor(args), /ARGUMENT_INVALID/);
});

test('đột biến: phá điều kiện loại deal -> bộ kiểm bắt được lỗi', async () => {
 const source = await readFile(new URL('../scripts/shopee-listings-job.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('Number(row.price_before) > price', 'Number(row.price_before) >= price');
 assert.notEqual(mutated, source);
 const module = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
 assert.throws(() => checkDealBoundary(module.collectShopeeListings), assert.AssertionError);
});
