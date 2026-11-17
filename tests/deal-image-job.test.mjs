import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {buildFeedImageItems, runDealImageJob} from '../scripts/deal-image-job.mjs';
import {buildDealImageLedger} from '../scripts/deal-image-ledger-job.mjs';
import {gateHarvestImages} from '../scripts/image-auto-harvester.mjs';
import {AUTO_OWNER} from '../lib/image-auto-gate.mjs';
import {buildSnapshot, payloadSizes, PAYLOAD_MAX_BYTES} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {sourceResultsFromSnapshot} from '../scripts/source-health-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const require = createRequire(import.meta.url);
const {auditSnapshot, auditHtml} = require('../qa/img-audit.cjs');
const now = Date.parse('2026-11-17T05:00:00Z'), at = new Date(now).toISOString();
const channels = ['shopee', 'tiktokshop', 'tiki', 'cellphones'];
const urls = {shopee: 'https://shopee.vn/product/800001/900004', tiktokshop: 'https://www.tiktok.com/view/product/123456789',
 tiki: 'https://tiki.vn/sach-p12345.html?spid=67890', cellphones: 'https://cellphones.com.vn/cap-usb.html'};
const pictures = {shopee: 'https://cf.shopee.vn/file/feed-product.png', tiktokshop: 'https://p16.tiktokcdn.com/feed-product.png',
 tiki: 'https://salt.tikicdn.com/feed-product.png', cellphones: 'https://cdn2.cellphones.com.vn/feed-product.png'};
const rights = {channels: Object.fromEntries(channels.map(platform => [platform, {status: 'APPROVED',
 evidenceUrl: 'https://example.org/fixture-rights', reviewedBy: 'fixture', reviewedAt: at,
 expiresAt: new Date(now + 86400000).toISOString()}]))};
const row = (platform = 'shopee', changes = {}) => ({id: platform + ':900004', platform,
 product_id: platform === 'tiki' ? '12345' : '900004', image: pictures[platform],
 affiliate_url: `https://go.isclix.com/deep_link/${permissions.publisherId}/${permissions.channels[platform].campaignId}?url=${encodeURIComponent(urls[platform])}`,
 source: 'fixture', observed_at: at, ...changes});

async function workspace(t, records = [], history = {}) {
 const root = await mkdtemp(new URL('./fixtures/V2-10618-', import.meta.url));
 t.after(() => rm(root, {recursive: true, force: true}));
 const save = async (file, value) => { const target = join(root, file); await mkdir(join(target, '..'), {recursive: true}); await writeFile(target, JSON.stringify(value) + '\n'); };
 await save('state/cloud/snapshot-input.json', {catalog: {records, priceObservations: []}});
 await save('config/deal-image-rights.json', rights);
 for (const [name, value] of Object.entries(history)) await save('state/out/' + name + '-history-candidates.json', value);
 return {root, save};
}
const load = async (root, name) => JSON.parse(await readFile(join(root, 'state/cloud/images', name), 'utf8'));
async function transport(url) {
 if (Object.values(pictures).includes(url)) return new Response(await readFile(new URL('../fixtures/image-picker/clean-a.png', import.meta.url)), {headers: {'content-type': 'image/png'}});
 const u = new URL(url);
 if (u.hostname === 'go.isclix.com') return new Response('', {status: 302, headers: {location: u.searchParams.get('url') + (u.searchParams.get('url').includes('?') ? '&' : '?') + 'af_siteid=' + permissions.publisherId}});
 if (Object.values(urls).some(target => url.startsWith(target))) return new Response('<html>fixture product</html>', {headers: {'content-type': 'text/html'}});
 throw Error('NETWORK_FORBIDDEN');
}

for (const platform of channels) {
 test(`feed ${platform}: đúng SKU, quyền và nguồn -> ledger đúng sàn`, () => {
  const [item] = buildFeedImageItems([row(platform)], rights, {now});
  assert.equal(item.kind, 'deal');
  assert.equal(item.product.platform, platform);
  assert.equal(item.product.product_url, urls[platform]);
  assert.equal(item.product.feed.observed_at, at);
  assert.equal(new URL(item.product.feed.source_url).pathname, platform === 'tiktokshop' ? '/v1/tiktokshop_product_feeds' : '/v1/datafeeds');
 });
 test(`job ${platform}: ứng viên lịch sử không cần giảm giá -> ảnh 0 đến 1 và đủ nguồn`, async t => {
  const {root} = await workspace(t, [], {[platform]: {records: [row(platform)]}});
  const result = await runDealImageJob({root, now, transport, decoder: null});
  assert.equal(result.status, 'READY');
  assert.deepEqual(result.imageCoverage, {before: 0, after: 1, withProvenance: 1});
  assert.equal(result.byPlatform[platform], 1);
  const ledger = await load(root, 'deal-image-ledger.json'), registry = await load(root, 'IMAGE_REGISTRY.json');
  assert.equal(gateHarvestImages(registry, ledger, {now}).status, 'PASS');
  assert.equal(registry.images[0].aiGenerated, false);
  assert.equal(registry.images[0].retrievedAt, at);
  assert.equal(registry.images[0].candidate.url, pictures[platform]);
  const credits = await load(root, 'photo-credits.json');
  assert.equal(credits.images[0].originalUrl, pictures[platform]);
  assert.equal(credits.images[0].observedAt, at);
  assert.equal(credits.images[0].sourceUrl, row(platform).affiliate_url);
  assert.equal(credits.images[0].feedSourceUrl, ledger.items[0].product.feed.source_url);
  const again = await runDealImageJob({root, now, transport, decoder: null});
  assert.deepEqual(again.imageCoverage, {before: 1, after: 1, withProvenance: 1});
 });
}

test('feed: thiếu định danh, ảnh, giờ, affiliate hoặc quyền -> loại có lý do', () => {
 for (const change of [{id: undefined}, {image: undefined}, {observed_at: undefined}, {affiliate_url: undefined}]) {
  const skipped = {};
  assert.deepEqual(buildFeedImageItems([row('shopee', change)], rights, {now, skipped}), []);
  assert.equal(Object.values(skipped).reduce((a, b) => a + b, 0), 1);
 }
 const skipped = {};
 assert.deepEqual(buildFeedImageItems([row()], {channels: {}}, {now, skipped}), []);
 assert.equal(skipped.NO_RIGHTS_REVIEW, 1);
});

test('feed: ranh 72 giờ, giờ tương lai và hết quyền đúng thời điểm -> loại', () => {
 for (const [age, accepted] of [[72 * 3600000 - 1, true], [72 * 3600000, false], [72 * 3600000 + 1, false], [-1, false]]) {
  assert.equal(buildFeedImageItems([row('shopee', {observed_at: new Date(now - age).toISOString()})], rights, {now}).length, Number(accepted));
 }
 const expired = structuredClone(rights); expired.channels.shopee.expiresAt = at;
 assert.deepEqual(buildFeedImageItems([row()], expired, {now}), []);
});

test('feed: AI, fixture, chỉ ảnh API PDP, nguồn sai SKU hoặc link trần -> không cấp quyền', () => {
 for (const change of [{aiGenerated: true}, {image: 'https://cf.shopee.vn/file/ai-generated.png'}, {fixtureOnly: true},
  {image: undefined, pdp: {images: [pictures.shopee]}}, {product_url: 'https://shopee.vn/product/1/2'}, {affiliate_url: urls.shopee}]) {
  assert.deepEqual(buildFeedImageItems([row('shopee', change)], rights, {now}), []);
 }
});

test('job: deal đã xếp hạng nhưng feed đánh dấu AI -> không lách đường chọn cũ', async t => {
 const sample = await snapshotSample();
 const deal = JSON.parse(JSON.stringify(sample.catalog.records[0]).replaceAll(sample.catalog.records[0].observed_at, at));
 Object.assign(deal, {fixtureOnly: false, aiGenerated: true});
 assert.ok(buildDealImageLedger({records: [deal], priceObservations: []}, rights, {now}).items.length > 0);
 const {root} = await workspace(t, [deal]);
 const result = await runDealImageJob({root, now, transport: () => assert.fail('AI image must not download'), decoder: null});
 assert.equal(result.reason, 'NO_DEAL_CANDIDATES');
 assert.equal(result.skipped.NO_FEED_IMAGE, 1);
});

test('job: catalog PDP không có bằng chứng deal, trùng lịch sử -> một ảnh, giữ ảnh ngoài phạm vi', async t => {
 const r = row('tiki'), {root, save} = await workspace(t, [r], {tiki: {records: [r, r]}});
 await save('state/cloud/images/IMAGE_REGISTRY.json', {schema: 'jayt-image-registry-v1', images: [{id: 'manual', owner: 'manual'}]});
 const result = await runDealImageJob({root, now, transport, decoder: null});
 assert.equal(result.considered, 1); assert.equal(result.kept, 1);
 const registry = await load(root, 'IMAGE_REGISTRY.json');
 assert.equal(registry.images.filter(image => image.owner === AUTO_OWNER).length, 1);
 assert.equal(registry.images.find(image => image.id === 'manual').owner, 'manual');
});

test('job: không có sách/lịch sử, catalog đủ ảnh -> vẫn chạy; tất cả rỗng -> giữ nhánh thiếu dữ liệu', async t => {
 const {root, save} = await workspace(t, [row('cellphones')]);
 assert.equal((await runDealImageJob({root, now, transport, decoder: null})).kept, 1);
 const before = await readFile(join(root, 'state/cloud/images/IMAGE_REGISTRY.json'), 'utf8');
 await save('state/cloud/snapshot-input.json', {catalog: {records: []}});
 assert.equal((await runDealImageJob({root, now, transport, decoder: null})).reason, 'NO_DEAL_CANDIDATES');
 assert.equal(await readFile(join(root, 'state/cloud/images/IMAGE_REGISTRY.json'), 'utf8'), before);
});

test('job: hết hạn mức deal -> sách có nguồn vẫn được thu và snapshot đầu vào không đổi', async t => {
 const {root, save} = await workspace(t, [row()]);
 const book = row('tiki');
 await save('state/books.status.json', {candidates: [{...book, id: 'book:12345', status: 'AVAILABLE',
  spid: '67890', source_url: urls.tiki, image_url: book.image}]});
 const file = join(root, 'state/cloud/snapshot-input.json'), before = await readFile(file, 'utf8');
 const result = await runDealImageJob({root, now, transport, decoder: null, maxItems: 1});
 assert.equal(result.kept, 2); assert.equal(result.byPlatform.shopee, 1); assert.equal(result.byPlatform.tiki, 1);
 assert.equal((await load(root, 'deal-image-ledger.json')).items.filter(item => item.kind === 'book').length, 1);
 assert.equal(await readFile(file, 'utf8'), before);
});

test('job: hàng lỗi lớn trước ảnh tốt -> tiếp tục xử lý; tất cả tải lỗi -> giữ bundle trước', async t => {
 const bad = Array.from({length: 25}, (_, i) => row('shopee', {id: 'bad-' + i, image: 'https://cf.shopee.vn/file/fail-' + i + '.png'}));
 const {root} = await workspace(t, [], {shopee: {records: [...bad, row()]}});
 const partial = async url => url.includes('/fail-') ? new Response('', {status: 503}) : transport(url);
 const result = await runDealImageJob({root, now, transport: partial, decoder: null});
 assert.equal(result.status, 'READY'); assert.equal(result.considered, bad.length + 1); assert.equal(result.dropped, bad.length);
 const before = await readFile(join(root, 'state/cloud/images/IMAGE_REGISTRY.json'), 'utf8');
 const held = await runDealImageJob({root, now, transport: async () => new Response('', {status: 503}), decoder: null});
 assert.equal(held.reason, 'NO_IMAGE_PASSED');
 assert.equal(await readFile(join(root, 'state/cloud/images/IMAGE_REGISTRY.json'), 'utf8'), before);
});

test('job: limite 1, collision id khác sàn và batch fixture -> không vượt hay ghi đè sai sàn', async t => {
 const r = row(), {root} = await workspace(t, [r, row('tiki', {id: r.id}), row('cellphones')], {fixture: {fixtureOnly: true, records: [row('tiki')]}});
 const result = await runDealImageJob({root, now, transport, decoder: null, maxItems: 1});
 assert.equal(result.considered, 1); assert.equal(result.kept, 1); assert.equal(result.skipped.ID_COLLISION, 1);
 assert.equal((await load(root, 'deal-image-ledger.json')).items[0].product.platform, 'shopee');
 for (const maxItems of [0, -1, 1.5, 2001]) await assert.rejects(runDealImageJob({root, now, maxItems}), /DEAL_IMAGE_LIMIT_INVALID/);
});

test('sprite: tên sàn 96×32, nhãn mua, không liên kết ngoài hay nhúng ảnh -> img-audit PASS', async () => {
 const sprite = await readFile(new URL('../public/marketplace-logo-sprite.svg', import.meta.url), 'utf8');
 assert.match(sprite, /width="96" height="32"/);
 for (const [platform, label] of [['shopee', 'Shopee'], ['tiktokshop', 'TikTok Shop'], ['lazada', 'Lazada'], ['tiki', 'Tiki'], ['cellphones', 'CellphoneS']]) {
  assert.ok(sprite.includes(`<symbol id="${platform}" viewBox="0 0 96 32"><title>Mua tại ${label}</title>`));
  assert.deepEqual(auditHtml(`<svg width="96" height="32" role="img" aria-label="Mua tại ${label}"><use href="/marketplace-logo-sprite.svg#${platform}"/></svg>`), []);
 }
 assert.doesNotMatch(sprite, /<image|data:|<a\b|https:(?!\/\/www.w3.org)/);
});

test('snapshot: ảnh chỉ là URL, source-health đọc đầu ra, payload dưới 5,5MB -> img-audit PASS', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now: snapshotNow, allowFixtures: true});
 assert.deepEqual(auditSnapshot(snapshot), []);
 assert.ok(payloadSizes({snapshot}).total < PAYLOAD_MAX_BYTES);
 assert.doesNotMatch(JSON.stringify(snapshot), /data:image|<svg|marketplace-logo-sprite/);
 const health = sourceResultsFromSnapshot(snapshot, input);
 for (const value of Object.values(health)) assert.ok(value.total >= value.records.length);
});

test('đột biến: bỏ ranh 72 giờ -> hợp đồng bắt ảnh feed hết hạn', async () => {
 const url = new URL('../scripts/deal-image-job.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.ok(source.includes('now - at >= 72 * 3600000'));
 const mutant = source.replace('now - at >= 72 * 3600000', 'now - at > 72 * 3600000')
  .replace(/from '(\.\.?\/[^']+)'/g, (_, specifier) => `from '${new URL(specifier, url).href}'`);
 const changed = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 const stale = row('shopee', {observed_at: new Date(now - 72 * 3600000).toISOString()});
 assert.throws(() => assert.equal(changed.buildFeedImageItems([stale], rights, {now}).length, 0), assert.AssertionError);
 assert.deepEqual(buildFeedImageItems([stale], rights, {now}), []);
});
