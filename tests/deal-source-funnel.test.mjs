import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildDealSourceFunnel} from '../scripts/deal-source-funnel.mjs';
import {runSourceHealthReport} from '../scripts/source-health-report.mjs';
import {harvestImages} from '../scripts/image-auto-harvester.mjs';
import {imageFixture, fixtureDiscover, fixtureTransport} from '../fixtures/image-auto-harvester.sample.mjs';

const root = 'tests/fixtures/V2-10723';
const fixture = name => JSON.parse(readFileSync(`${root}/${name}.json`, 'utf8'));
const input = fixture('snapshot-input');
const snapshot = fixture('site-snapshot');
const [sample] = input.catalog.records;
const count = (records, registry = input.imageRegistry) => buildDealSourceFunnel({catalog: {records}, imageRegistry: registry}, snapshot).per_marketplace.shopee;
const rawDealFeed = JSON.parse(readFileSync(new URL('fixtures/V2-10730/raw-deal-feed.json', import.meta.url), 'utf8'));

test('phễu theo sàn: chỉ có catalog -> báo thiếu feed thô và giữ số đo các bước sau theo sàn', () => {
 const report = buildDealSourceFunnel(input, snapshot);
 const {shopee, tiktokshop, lazada, tiki, cellphones} = report.per_marketplace;
 assert.equal(report.input_stage, 'raw_feed_missing');
 assert.deepEqual(shopee, {raw: null, with_sale_price: 3, with_valid_image: 2, in_snapshot: 1,
  snapshot_total: 1, snapshot_outside_funnel: 0, drops: {with_sale_price: null, with_valid_image: 1, in_snapshot: 1},
  biggest_drop: null});
 assert.equal(tiktokshop.drops.with_valid_image, 1);
 assert.equal(lazada.with_sale_price, 0);
 assert.equal(tiki.snapshot_total, 1);
 assert.equal(tiki.snapshot_outside_funnel, 1);
 assert.equal(tiki.in_snapshot, 0);
 assert.equal(cellphones.biggest_drop, null);
});

test('phễu feed thô: có đủ dữ liệu -> đo bốn bước và tìm chỗ rớt nhiều nhất từng sàn', () => {
 const report = buildDealSourceFunnel({...input, rawDealFeed}, snapshot);
 const {shopee, tiktokshop, tiki} = report.per_marketplace;
 assert.equal(report.input_stage, 'raw_feed');
 assert.deepEqual([shopee.raw, shopee.with_sale_price, shopee.with_valid_image, shopee.in_snapshot], [5, 3, 2, 1]);
 assert.deepEqual(shopee.drops, {with_sale_price: 2, with_valid_image: 1, in_snapshot: 1});
 assert.deepEqual(shopee.biggest_drop, {stage: 'with_sale_price', count: 2});
 assert.deepEqual(tiktokshop.biggest_drop, {stage: 'with_valid_image', count: 1});
 assert.deepEqual([tiki.raw, tiki.in_snapshot, tiki.snapshot_outside_funnel], [0, 0, 1]);
 assert.equal(tiki.biggest_drop, null);
});

test('phễu feed thô: thiếu feed một sàn hoặc thiếu snapshot -> giữ các bước chưa đo là null', () => {
 const partial = {shopee: rawDealFeed.shopee};
 const report = buildDealSourceFunnel({...input, rawDealFeed: partial}, snapshot);
 assert.equal(report.input_stage, 'raw_feed_partial');
 assert.deepEqual(report.per_marketplace.tiktokshop,
  buildDealSourceFunnel(input, snapshot).per_marketplace.tiktokshop);
 const noCatalog = buildDealSourceFunnel({rawDealFeed: partial, imageRegistry: input.imageRegistry}, snapshot);
 assert.deepEqual(noCatalog.per_marketplace.shopee, report.per_marketplace.shopee);
 assert.equal(noCatalog.per_marketplace.tiktokshop.with_sale_price, null);
 const noSnapshot = buildDealSourceFunnel({rawDealFeed: partial}, null).per_marketplace.shopee;
 assert.deepEqual([noSnapshot.raw, noSnapshot.with_sale_price, noSnapshot.biggest_drop], [5, null, null]);
});

test('phễu feed thô: sai dạng hoặc sai sàn -> từ chối thay vì báo số không', () => {
 for (const invalid of [[], {shopee: null}, {unknown: []}]) {
  assert.throws(() => buildDealSourceFunnel({...input, rawDealFeed: invalid}, snapshot), /DEAL_SOURCE_FUNNEL_RAW_FEED_INVALID/);
 }
 assert.throws(() => buildDealSourceFunnel({...input, rawDealFeed: {shopee: rawDealFeed.tiktokshop}}, snapshot),
  /DEAL_SOURCE_FUNNEL_RAW_FEED_PLATFORM_MISMATCH/);
});

test('phễu feed thô: trùng món, thiếu mã và các bước rớt bằng nhau -> đếm theo mã và chọn bước đầu', () => {
 const [first] = rawDealFeed.shopee;
 const shopee = [...rawDealFeed.shopee.slice(0, 4), {...first}, {...first, id: undefined}];
 const report = buildDealSourceFunnel({...input, rawDealFeed: {shopee}}, snapshot);
 assert.equal(report.missing_identity, 1);
 assert.equal(report.per_marketplace.shopee.raw, 4);
 assert.deepEqual(report.per_marketplace.shopee.drops, {with_sale_price: 1, with_valid_image: 1, in_snapshot: 1});
 assert.deepEqual(report.per_marketplace.shopee.biggest_drop, {stage: 'with_sale_price', count: 1});
});

test('phễu feed thô: kệ rỗng sau khi hàng nghìn món có ảnh -> rớt nhiều nhất ở bước snapshot', () => {
 const shopee = Array.from({length: 2000}, (_, i) => ({...rawDealFeed.shopee[0], id: `raw-${i}`}));
 const report = buildDealSourceFunnel({...input, rawDealFeed: {shopee}},
  {...snapshot, shelves: [{id: 'deals', items: []}]});
 const result = report.per_marketplace.shopee;
 assert.equal(result.with_valid_image, shopee.length);
 assert.deepEqual(result.drops, {with_sale_price: 0, with_valid_image: 0, in_snapshot: shopee.length});
 assert.deepEqual(result.biggest_drop, {stage: 'in_snapshot', count: shopee.length});
});

test('phễu độc lập: cùng mã món trên các sàn -> đếm riêng bốn bước và số rớt', () => {
 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const feed = Object.fromEntries(platforms.map(platform => [platform, [{...sample, platform}]]));
 feed.tiktokshop[0].price_vnd = 0;
 feed.lazada[0].image = undefined;
 const items = [{id: `shopee:${sample.id}`, platform: 'shopee'},
  {id: sample.id, platform: 'cellphones'}, {id: 'outside', platform: 'tiki'}];
 const report = buildDealSourceFunnel({...input, rawDealFeed: feed}, {...snapshot, shelves: [{id: 'deals', items}]});
 const expected = {shopee: [1, 1, 1, 1], tiktokshop: [1, 0, 0, 0], lazada: [1, 1, 0, 0],
  tiki: [1, 1, 1, 0], cellphones: [1, 1, 1, 1]};
 for (const platform of platforms) {
  const result = report.per_marketplace[platform];
  assert.deepEqual([result.raw, result.with_sale_price, result.with_valid_image, result.in_snapshot], expected[platform]);
  assert.equal(Object.values(result.drops).reduce((sum, value) => sum + value, 0), result.raw - result.in_snapshot);
 }
 assert.deepEqual(report.per_marketplace.tiktokshop.biggest_drop, {stage: 'with_sale_price', count: 1});
 assert.deepEqual(report.per_marketplace.lazada.biggest_drop, {stage: 'with_valid_image', count: 1});
 assert.deepEqual(report.per_marketplace.tiki.biggest_drop, {stage: 'in_snapshot', count: 1});
 assert.equal(report.per_marketplace.tiki.snapshot_outside_funnel, 1);
 assert.equal(report.per_marketplace.shopee.biggest_drop, null);
});

test('phễu rỗng: feed đủ các sàn nhưng không có dòng -> bốn số không và không có bước rớt', () => {
 const feed = Object.fromEntries(Object.keys(rawDealFeed).map(platform => [platform, []]));
 const report = buildDealSourceFunnel({...input, rawDealFeed: feed}, {...snapshot, shelves: [{id: 'deals', items: []}]});
 assert.equal(report.input_stage, 'raw_feed');
 for (const result of Object.values(report.per_marketplace)) {
  assert.deepEqual([result.raw, result.with_sale_price, result.with_valid_image, result.in_snapshot], [0, 0, 0, 0]);
  assert.deepEqual(result.drops, {with_sale_price: 0, with_valid_image: 0, in_snapshot: 0});
  assert.equal(result.biggest_drop, null);
 }
});

test('phễu snapshot: thiếu kệ, sai dạng items hoặc giờ kiểm không hợp lệ -> từ chối báo cáo', () => {
 for (const invalid of [{}, {...snapshot, shelves: []}, {...snapshot, shelves: [{id: 'deals', items: null}]},
  {...snapshot, generatedAt: 'invalid'}]) {
  assert.throws(() => buildDealSourceFunnel(input, invalid), /DEAL_SOURCE_FUNNEL_SNAPSHOT_INVALID/);
 }
 for (const now of [NaN, Infinity, -Infinity]) {
  assert.throws(() => buildDealSourceFunnel(input, snapshot, {now}), /DEAL_SOURCE_FUNNEL_SNAPSHOT_INVALID/);
 }
});

test('phễu danh tính: mã số không, dấu phẩy và tiếng Việt, snapshot trùng -> không gộp sai hoặc đếm lặp', () => {
 const rows = [0, 'món,đỏ', 'món', 'đỏ'].map(id => ({...sample, id}));
 const items = rows.flatMap(row => [{id: `shopee:${row.id}`, platform: 'shopee'},
  {id: String(row.id), platform: 'shopee'}]);
 const report = buildDealSourceFunnel({...input, rawDealFeed: {shopee: [...rows, {...rows[0]}]}},
  {...snapshot, shelves: [{id: 'deals', items}]});
 const result = report.per_marketplace.shopee;
 assert.equal(report.missing_identity, 0);
 assert.deepEqual([result.raw, result.with_sale_price, result.with_valid_image, result.in_snapshot], rows.map(() => rows.length));
 assert.equal(result.snapshot_total, rows.length);
 assert.equal(result.snapshot_outside_funnel, 0);
});

test('phễu tải: hàng nghìn dòng không có giá thật -> rớt hết ở giá và không phục hồi từ catalog', () => {
 const rows = Array.from({length: 2000}, (_, i) => ({...sample, id: `invalid-${i}`, source: undefined}));
 const report = buildDealSourceFunnel({...input, rawDealFeed: {shopee: rows}}, snapshot);
 const result = report.per_marketplace.shopee;
 assert.deepEqual([result.raw, result.with_sale_price, result.with_valid_image, result.in_snapshot], [rows.length, 0, 0, 0]);
 assert.deepEqual(result.biggest_drop, {stage: 'with_sale_price', count: rows.length});
 assert.equal(result.snapshot_total, 1);
 assert.equal(result.snapshot_outside_funnel, result.snapshot_total);
});

test('phễu dữ liệu: đổi thứ tự dòng và tính lại -> báo cáo bằng nhau, không sửa dữ liệu nguồn', () => {
 const supplied = structuredClone({...input, rawDealFeed});
 const captured = structuredClone(snapshot);
 const beforeInput = structuredClone(supplied), beforeSnapshot = structuredClone(captured);
 const report = buildDealSourceFunnel(supplied, captured);
 for (const rows of Object.values(supplied.rawDealFeed)) rows.reverse();
 assert.deepEqual(buildDealSourceFunnel(supplied, captured), report);
 for (const rows of Object.values(supplied.rawDealFeed)) rows.reverse();
 assert.deepEqual(supplied, beforeInput);
 assert.deepEqual(captured, beforeSnapshot);
});

test('giá bán: thiếu nguồn, thiếu giờ, chỉ có giá niêm yết hoặc khoảng giá -> dừng ở bước giá', () => {
 const changes = [{source: undefined}, {observed_at: undefined}, {priceKind: 'LISTING'}, {priceKind: 'VARIANT_RANGE'},
  {price_vnd: undefined, listingPrice: 90000}, {price_vnd: 0}, {price_vnd: -1}];
 const rows = changes.map((change, i) => ({...sample, ...change, id: `price-${i}`}));
 const result = count(rows);
 assert.equal(result.with_sale_price, 0);
 assert.equal(result.with_valid_image, 0);
});

test('giá bán: một đồng, đúng giờ kiểm, đã hết hạn hoặc tròn 72 giờ -> chỉ giữ giá và cửa sổ hợp lệ', () => {
 const now = Date.parse(snapshot.generatedAt), at = offset => new Date(now + offset).toISOString();
 const old = -72 * 3600000;
 const changes = [{price_vnd: 1, observed_at: at(0)}, {observed_at: at(1)}, {expires_at: at(0)},
  {refresh_by: at(0)}, {observed_at: at(old)}, {observed_at: at(old + 1), expires_at: at(1)}];
 const rows = changes.map((change, i) => ({...sample, ...change, id: `window-${i}`}));
 assert.equal(count(rows).with_sale_price, 2);
});

const priceProof = {source_kind: 'ACCESSTRADE_DATAFEED', source_url: 'https://fixture.invalid/price-evidence',
 source: 'fixture', observed_at: sample.observed_at, price_vnd: sample.price_vnd};
const feedDeal = (proof, id = sample.id) => ({...sample, id, source: undefined, discountEvidence: proof});

test('nguồn giá trong feed: bằng chứng cùng giá và giờ kiểm -> deal vào snapshot', () => {
 const result = count([feedDeal(priceProof)]);
 assert.deepEqual([result.with_sale_price, result.with_valid_image, result.in_snapshot], [1, 1, 1]);
});

test('nguồn giá trong feed: thiếu loại nguồn hoặc URL hợp lệ -> dừng ở bước giá', () => {
 for (const change of [{source_kind: undefined}, {source_url: undefined}, {source_url: 'http://fixture.invalid/price'}]) {
  const result = count([feedDeal({...priceProof, ...change})]);
  assert.equal(result.with_sale_price, 0);
 }
});

test('nguồn giá trong feed: lệch giờ một mili giây, lệch giá một đồng hoặc giá sau mã -> không tính là giá bán', () => {
 for (const change of [{observed_at: new Date(Date.parse(priceProof.observed_at) + 1).toISOString()},
  {price_vnd: priceProof.price_vnd + 1}, {basis: 'VOUCHER_VERIFIED'}]) {
  assert.equal(count([feedDeal({...priceProof, ...change})]).with_sale_price, 0);
 }
});

test('nguồn giá trong feed: nhiều deal chỉ có bằng chứng lệch giá -> mọi deal rớt tại bước giá', () => {
 const records = Array.from({length: 2000}, (_, i) => feedDeal({...priceProof, price_vnd: 0}, `proof-${i}`));
 const result = count(records);
 assert.equal(result.with_sale_price, 0);
});

test('danh tính: trùng món, bản mới thiếu giá, nhiều dòng sai -> đếm mỗi món một lần và không phục hồi giá cũ', () => {
 const newer = {...sample, observed_at: snapshot.generatedAt, price_vnd: 0};
 const many = Array.from({length: 2000}, () => ({...sample, id: undefined, item_id: undefined}));
 const report = buildDealSourceFunnel({catalog: {records: [newer, sample, ...many]}}, snapshot);
 const result = report.per_marketplace.shopee;
 assert.equal(report.missing_identity, many.length);
 assert.equal(result.with_sale_price, 0);
 assert.equal(result.snapshot_outside_funnel, 1);
});

test('danh tính: hai giá khác nhau cùng giờ hoặc giờ bị thiếu -> không chọn giá theo thứ tự dòng', () => {
 const conflict = {...sample, price_vnd: 123};
 for (const records of [[sample, conflict], [conflict, sample], [sample, {...sample, observed_at: undefined}]]) {
  const result = count(records);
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
 assert.equal(result.drops.with_valid_image, rows.length);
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
 assert.deepEqual([empty.raw, empty.in_snapshot, empty.snapshot_total, empty.snapshot_outside_funnel], [null, 0, 1, 1]);
 const noCatalog = buildDealSourceFunnel(null, snapshot).per_marketplace.shopee;
 assert.deepEqual([noCatalog.raw, noCatalog.in_snapshot, noCatalog.snapshot_total, noCatalog.snapshot_outside_funnel], [null, null, 1, null]);
 const noSnapshot = buildDealSourceFunnel(input, null).per_marketplace.shopee;
 assert.deepEqual([noSnapshot.raw, noSnapshot.in_snapshot, noSnapshot.biggest_drop], [null, null, null]);
});

test('snapshot: kệ deal rỗng sau khi mọi món có ảnh -> rớt ở bước cuối', () => {
 const records = Array.from({length: 2000}, (_, i) => ({...sample, id: `held-${i}`}));
 const result = buildDealSourceFunnel({...input, catalog: {records}}, {...snapshot, shelves: [{id: 'deals', items: []}]}).per_marketplace.shopee;
 assert.equal(result.with_valid_image, records.length);
 assert.equal(result.in_snapshot, 0);
 assert.equal(result.drops.in_snapshot, records.length);
});

test('lệnh báo cáo: hai tệp nguồn hợp lệ hoặc thiếu giá trị cờ -> JSON hoặc mã lỗi', () => {
 const cli = (...args) => spawnSync(process.execPath, ['scripts/deal-source-funnel.mjs', ...args], {encoding: 'utf8'});
 const result = cli('--input', `${root}/snapshot-input.json`, '--snapshot', `${root}/site-snapshot.json`);
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), buildDealSourceFunnel(input, snapshot));
 assert.equal(cli('--input').status, 1);
});

async function healthFixture(t) {
 const cwd = await mkdtemp(join(tmpdir(), 'deal-source-funnel-'));
 t.after(() => rm(cwd, {recursive: true, force: true}));
 const cloud = join(cwd, 'state', 'cloud');
 const inputFile = join(cloud, 'snapshot-input.json');
 const snapshotFile = join(cloud, 'site-snapshot.json');
 await mkdir(cloud, {recursive: true});
 await Promise.all([writeFile(inputFile, JSON.stringify(input)), writeFile(snapshotFile, JSON.stringify(snapshot))]);
 const health = await runSourceHealthReport({root: cloud, directory: join(cwd, 'out'),
  now: Date.parse(snapshot.generatedAt) - 1, query: async () => ({results: []})});
 const latest = join(cloud, 'source-health-report.json');
 const daily = join(cloud, 'source-health-report', health.day + '.json');
 const load = async file => JSON.parse(await readFile(file, 'utf8'));
 const script = fileURLToPath(new URL('../scripts/deal-source-funnel.mjs', import.meta.url));
 const cli = (env, ...args) => spawnSync(process.execPath, [script, ...args],
  {cwd, encoding: 'utf8', env: {...process.env, GITHUB_ACTIONS: 'true', FIXTURES: 'false', ...env}});
 return {inputFile, snapshotFile, health, latest, daily, load, cli};
}

test('báo cáo sức khỏe: workflow chạy sau khi xuất snapshot -> cập nhật bản mới nhất và bản theo ngày', async t => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /- cron: '0 \*\/2 \* \* \*'/);
 const steps = workflow.split(/(?=^      - name:)/m);
 const collect = steps.findIndex(step => step.includes('id: collect'));
 const run = steps.findIndex(step => step.includes('run: node scripts/deal-source-funnel.mjs'));
 const upload = steps.findIndex(step => step.includes('uses: ./.github/actions/nop-artifact'));
 assert.ok(collect >= 0 && collect < run && run < upload);
 assert.match(steps[run], /if: env.FIXTURES != 'true' && steps.collect.outcome == 'success'/);
 assert.match(steps[upload], /^            state\/cloud\/$/m);
 const {inputFile, health, latest, daily, load, cli} = await healthFixture(t);
 const measuredInput = {...input, rawDealFeed};
 await writeFile(inputFile, JSON.stringify(measuredInput));
 const result = cli({});
 assert.equal(result.status, 0, result.stderr);
 const expected = {...health, deal_source_funnel: buildDealSourceFunnel(measuredInput, snapshot)};
 assert.deepEqual(expected.deal_source_funnel.per_marketplace.shopee.biggest_drop, {stage: 'with_sale_price', count: 2});
 assert.deepEqual(JSON.parse(result.stdout), expected.deal_source_funnel);
 assert.deepEqual(await load(latest), expected);
 assert.deepEqual(await load(daily), expected);
});

test('báo cáo sức khỏe: chế độ mẫu, chạy cục bộ hoặc chỉ định tệp -> in kết quả và giữ nguyên báo cáo', async t => {
 const {inputFile, snapshotFile, health, latest, daily, load, cli} = await healthFixture(t);
 for (const result of [cli({FIXTURES: 'true'}), cli({GITHUB_ACTIONS: ''}),
  cli({}, '--input', inputFile, '--snapshot', snapshotFile)]) {
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), buildDealSourceFunnel(input, snapshot));
 }
 assert.deepEqual(await load(latest), health);
 assert.deepEqual(await load(daily), health);
});

test('báo cáo sức khỏe: thiếu snapshot hoặc báo cáo nguồn ra sau snapshot -> giữ báo cáo cũ', async t => {
 const {snapshotFile, health, latest, daily, load, cli} = await healthFixture(t);
 const future = {...health, generated_at: new Date(Date.parse(snapshot.generatedAt) + 1).toISOString()};
 await writeFile(latest, JSON.stringify(future));
 const wrongRun = cli({});
 assert.equal(wrongRun.status, 1);
 assert.match(wrongRun.stderr, /DEAL_SOURCE_FUNNEL_SOURCE_HEALTH_INVALID/);
 assert.deepEqual(await load(latest), future);
 await writeFile(latest, JSON.stringify(health));
 await rm(snapshotFile);
 const noSnapshot = cli({});
 assert.equal(noSnapshot.status, 1);
 assert.match(noSnapshot.stderr, /DEAL_SOURCE_FUNNEL_SOURCE_HEALTH_INVALID/);
 assert.deepEqual(await load(latest), health);
 assert.deepEqual(await load(daily), health);
});

test('báo cáo sức khỏe: mất tệp đầu vào sau một lần ghi -> giữ số liệu ở cả hai bản', async t => {
 const {inputFile, latest, daily, load, cli} = await healthFixture(t);
 const first = cli({});
 assert.equal(first.status, 0, first.stderr);
 const expected = await load(latest);
 await rm(inputFile);
 const result = cli({});
 assert.equal(result.status, 1);
 assert.match(result.stderr, /DEAL_SOURCE_FUNNEL_INPUT_INVALID/);
 assert.deepEqual(await load(latest), expected);
 assert.deepEqual(await load(daily), expected);
 const local = cli({GITHUB_ACTIONS: ''});
 assert.equal(local.status, 0, local.stderr);
 assert.equal(JSON.parse(local.stdout).per_marketplace.shopee.raw, null);
});

test('báo cáo sức khỏe: tệp đầu vào là null hoặc sai dạng -> giữ cả hai bản cũ', async t => {
 const {inputFile, health, latest, daily, load, cli} = await healthFixture(t);
 for (const invalid of [null, [], 'fixture', {}, {catalog: null}]) {
  await writeFile(inputFile, JSON.stringify(invalid));
  const result = cli({});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEAL_SOURCE_FUNNEL_INPUT_INVALID/);
 }
 assert.deepEqual(await load(latest), health);
 assert.deepEqual(await load(daily), health);
});

test('báo cáo sức khỏe: chạy lại khi catalog rỗng -> thay số liệu của kỳ trước ở cả hai bản', async t => {
 const {inputFile, health, latest, daily, load, cli} = await healthFixture(t);
 const first = cli({});
 assert.equal(first.status, 0, first.stderr);
 await writeFile(inputFile, JSON.stringify({catalog: []}));
 const second = cli({});
 assert.equal(second.status, 0, second.stderr);
 const expected = {...health, deal_source_funnel: buildDealSourceFunnel({catalog: []}, snapshot)};
 assert.notDeepEqual(JSON.parse(first.stdout), expected.deal_source_funnel);
 assert.deepEqual(await load(latest), expected);
 assert.deepEqual(await load(daily), expected);
});
