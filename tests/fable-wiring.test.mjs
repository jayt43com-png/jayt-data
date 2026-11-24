import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fableCoupons} from '../lib/fable-inputs.mjs';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {runFableJobs} from '../scripts/fable-jobs.mjs';
import {couponRows} from '../scripts/tiki-coupon-job.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {fableInput, now} from './fixtures/V2-10303/input.mjs';

const options = {now, allowFixtures: true};
const voucherItems = snapshot => snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items);
async function temporary(action) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-fable-'));
 try { return await action(root); } finally { await rm(root, {recursive: true, force: true}); }
}
async function put(root, file, value) {
 const path = join(root, file); await mkdir(join(path, '..'), {recursive: true}); await writeFile(path, JSON.stringify(value));
}

test('build-snapshot: đủ ba tệp và link có tracking -> voucher và listing đúng giá, qua schema', async () => temporary(async root => {
 const fixture = await fableInput();
 for (const [key, name] of [['tikiCoupons', 'tiki-coupons'], ['walletOffers', 'wallet-offers'], ['listings', 'shopee-listings']])
  await put(root, `state/out/${name}.json`, fixture[key]);
 await put(root, 'state/snapshot-links.json', fixture.links);
 const input = await snapshotInputs({root, now}), snapshot = buildSnapshot(input, options);
 assert.ok(input.fableInputStatus.every(row => row.reason === 'INPUT_LOADED'));
 const vouchers = voucherItems(snapshot);
 assert.equal(vouchers.find(row => row.platform === 'tiki').code, 'MẪU,THỬ');
 assert.equal(vouchers.find(row => row.platform === 'shopee').code, 'MẪU,THỬ');
 assert.equal(snapshot.listingOffers[0].priceVnd, 120000);
 assert.ok(vouchers.every(row => row.goPath === row.source.goPath && row.goPath.startsWith('/go/snapshot-')));
 assert.equal(JSON.stringify(snapshot).includes('https://momo.vn/fixture-only'), false);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
}));

test('build-snapshot: thiếu tệp -> có lý do, build rỗng hợp lệ và giữ voucher cũ', async () => temporary(async root => {
 const input = await snapshotInputs({root, now});
 assert.ok(input.fableInputStatus.every(row => row.reason === 'INPUT_MISSING'));
 assert.deepEqual(schemaErrors(buildSnapshot(input, {now}), schema), []);
 const fixture = await fableInput(), adapted = fableCoupons(fixture, options).records;
 const snapshot = buildSnapshot({fixtureOnly: true, links: fixture.links, feeds: {coupons: {records: adapted}}}, options);
 assert.deepEqual(new Set(voucherItems(snapshot).map(row => row.code)), new Set(['MẪU,THỬ']));
 assert.equal(snapshot.listingOffers, undefined);
}));

test('cổng đầu vào: thiếu nguồn, danh tính, điều kiện, link hoặc giờ -> loại bản ghi trên đầu ra build', async () => {
 const changes = [row => delete row.voucher_id, row => delete row.source, row => delete row.observed_at,
  row => delete row.product_url, row => { row.classification.minimum_spend = null; }, row => { row.classification.new_customer_only = null; },
  row => { row.classification.kind = 'PERCENT'; row.classification.discount_value = null; row.classification.discount_percentage = 10; },
  row => delete row.scope, row => { row.scope = 'shop'; row.shop_id = null; },
  row => { row.source_kind = 'UNKNOWN'; }];
 for (const change of changes) {
  const input = await fableInput(); change(input.tikiCoupons.codes[0]);
  assert.equal(voucherItems(buildSnapshot(input, options)).some(row => row.platform === 'tiki'), false);
 }
 const input = await fableInput(); delete input.walletOffers.records[0].source_url;
 delete input.walletOffers.records[0].product_url;
 assert.equal(voucherItems(buildSnapshot(input, options)).some(row => row.platform === 'shopee'), false);
});

test('phạm vi: min bằng 0 là dữ liệu thật; cùng mã khác shop và id -> giữ riêng, thiếu scope -> loại', async () => {
 const input = await fableInput(), row = input.tikiCoupons.codes[0];
 row.classification.minimum_spend = 0; row.min_spend = 0;
 row.scope = 'shop'; row.shop_id = '77';
 input.tikiCoupons.codes.push({...row, voucher_id: 'other-shop', shop_id: '88'});
 const records = fableCoupons(input, options).records.filter(row => row.platform === 'tiki');
 assert.deepEqual(records.map(row => row.classification.minimum_spend), [0, 0]);
 assert.deepEqual(new Set(records.map(row => row.shop_id)), new Set(['77', '88']));
 assert.equal(voucherItems(buildSnapshot(input, options)).filter(row => row.platform === 'tiki').length, 2);
});

test('cổng đầu vào: đúng 24 giờ, hạn bằng hiện tại, giờ tương lai -> ẩn; sát ranh giới -> hiện', async () => {
 for (const patch of [{observed_at: new Date(now - 86400000).toISOString()}, {expires_at: new Date(now).toISOString()},
  {observed_at: new Date(now + 1).toISOString()}]) {
  const input = await fableInput(); Object.assign(input.tikiCoupons.codes[0], patch);
  assert.equal(voucherItems(buildSnapshot(input, options)).some(row => row.platform === 'tiki'), false);
 }
 const input = await fableInput(); input.tikiCoupons.codes[0].observed_at = new Date(now - 86400000 + 1).toISOString();
 assert.ok(voucherItems(buildSnapshot(input, options)).some(row => row.platform === 'tiki'));
});

test('danh tính: trùng code khác voucher_id -> giữ cả hai; trùng khóa -> một; xung đột -> loại cả khóa', async () => {
 const input = await fableInput(), row = input.tikiCoupons.codes[0];
 input.tikiCoupons.codes.push({...row}, {...row, voucher_id: 'voucher-2'});
 assert.equal(voucherItems(buildSnapshot(input, options)).filter(row => row.platform === 'tiki').length, 2);
 input.tikiCoupons.codes.push({...row, terms: 'Điều kiện mâu thuẫn'});
 assert.deepEqual(voucherItems(buildSnapshot(input, options)).filter(row => row.platform === 'tiki').map(row => row.id), ['tiki:tiki:AT_COUPON_BY_URL:voucher-2']);
});

test('biên tải: 500 mã lỗi và một nguồn tốt -> nguồn tốt vẫn vào snapshot; 501 -> bỏ riêng nguồn quá tải', async () => {
 const input = await fableInput(), row = input.tikiCoupons.codes[0];
 input.tikiCoupons.codes = Array.from({length: 500}, (_, i) => ({...row, voucher_id: String(i), observed_at: null}));
 assert.ok(voucherItems(buildSnapshot(input, options)).every(row => row.platform === 'shopee'));
 input.tikiCoupons.codes = Array.from({length: 501}, (_, i) => ({...row, voucher_id: String(i)}));
 const snapshot = buildSnapshot(input, options);
 assert.ok(voucherItems(snapshot).some(row => row.platform === 'shopee'));
 assert.equal(voucherItems(snapshot).some(row => row.platform === 'tiki'), false);
});

test('listing: đường dẫn mới ưu tiên; thiếu mới dùng đường dẫn cũ; link không tracking -> không có listing', async () => temporary(async root => {
 const input = await fableInput();
 await put(root, 'state/shopee-listings.json', input.listings);
 await put(root, 'state/snapshot-links.json', input.links);
 assert.equal(buildSnapshot(await snapshotInputs({root, now}), options).listingOffers[0].priceVnd, 120000);
 await put(root, 'state/out/shopee-listings.json', {listings: []});
 assert.equal(buildSnapshot(await snapshotInputs({root, now}), options).listingOffers, undefined);
 input.links.forEach(row => { row.redirect_report.results[0].final_url = row.destination_url; });
 assert.equal(buildSnapshot(input, options).listingOffers, undefined);
}));

test('Tiki adapter: giữ id và điều kiện nguồn tới snapshot; min_spend null không biến thành 0', async () => {
 const input = await fableInput(), source = input.tikiCoupons.codes[0];
 input.tikiCoupons.codes = couponRows([{id: 'api-id', name: source.title, content: source.terms, min_spend: 50000,
  discount_value: 15000, end_time: source.expires_at, coupons: [{coupon_code: source.code}]}], source.product_url, source.observed_at);
 assert.equal(voucherItems(buildSnapshot(input, options)).find(row => row.platform === 'tiki').code, source.code);
 for (const min_spend of [null, '', ' ', false, undefined]) assert.deepEqual(couponRows([{min_spend, coupons: [{coupon_code: 'TEST'}],
  end_time: source.expires_at}], source.product_url, source.observed_at), []);
});

test('job: thiếu tệp/token -> lý do rõ; không gọi mạng, không ghi và job sau vẫn chạy', async () => temporary(async root => {
 let calls = 0;
 const result = await runFableJobs({root, dryRun: false, now, fetchImpl: async () => { calls++; throw Error('NETWORK_FORBIDDEN'); }});
 assert.equal(result.conversions.reason, 'INPUT_MISSING');
 assert.equal(result.tikiCoupons.reason, 'TOKEN_MISSING');
 assert.equal(result.walletOffers.status, 'DRY_RUN');
 assert.equal(result.walletOffers.reason, 'TOKEN_MISSING');
 assert.equal(calls, 0);
}));

test('job conversions: có đầu vào -> gộp và ghi riêng phía máy chủ; dry-run không ghi', async () => temporary(async root => {
 const row = {...JSON.parse(await readFile(new URL('./fixtures/V2-10313/conversion.json', import.meta.url), 'utf8')), observed_at: new Date(now).toISOString()};
 await put(root, 'state/inbox/conversions.json', {records: [{...row, source: 'AT_TRANSACTIONS'}]});
 await put(root, 'config/wallet-offer-sources.json', {sources: []});
 const result = await runFableJobs({root, dryRun: false, now});
 assert.equal(result.conversions.records[0].amount, 100);
 assert.equal(result.conversions.records[0].commission, 0);
 assert.equal(result.conversions.writes, 1);
 assert.equal(JSON.parse(await readFile(join(root, 'state/out/conversions.json'), 'utf8')).records[0].reconciled_at, new Date(now).toISOString());
 const offline = await runFableJobs({root, input: {conversions: {fixtureOnly: true, records: [{...row, amount: 200}]}}, dryRun: false, now,
  token: 'TEST_ONLY', fetchImpl: () => { throw Error('NETWORK_FORBIDDEN'); }});
 assert.equal(offline.conversions.records[0].amount, 200); assert.equal(offline.conversions.writes, 0);
 assert.equal(offline.tikiCoupons.reason, 'OFFLINE_NO_API');
 assert.equal(offline.walletOffers.status, 'DRY_RUN');
}));

test('job conversions: thiếu nguồn hoặc giờ, giờ tương lai -> giữ nguyên tệp; batch rỗng giữ bản trước', async () => temporary(async root => {
 const row = {...JSON.parse(await readFile(new URL('./fixtures/V2-10313/conversion.json', import.meta.url), 'utf8')), source: 'AT_TRANSACTIONS', observed_at: new Date(now).toISOString()};
 await put(root, 'state/out/conversions.json', {records: [row]});
 const file = join(root, 'state/out/conversions.json'), before = await readFile(file, 'utf8');
 for (const patch of [{source: null}, {observed_at: null}, {observed_at: new Date(now + 1).toISOString()}]) {
  await put(root, 'state/inbox/conversions.json', {records: [{...row, ...patch, updated_at: new Date(now + 1).toISOString()}]});
  const result = await runFableJobs({root, dryRun: false, now});
  assert.equal(result.conversions.status, 'HELD'); assert.equal(await readFile(file, 'utf8'), before);
 }
 await put(root, 'state/inbox/conversions.json', {records: []});
 assert.equal((await runFableJobs({root, dryRun: false, now})).conversions.records[0].amount, row.amount);
}));

test('job: conversions lỗi không chặn hai job sau; batch rỗng không xóa tệp còn hiệu lực', async () => temporary(async root => {
 const result = await runFableJobs({root, input: {conversions: {records: Array.from({length: 500}, () => ({status: 9}))}}, now});
 assert.equal(result.conversions.status, 'HELD'); assert.equal(result.tikiCoupons.reason, 'OFFLINE_NO_API'); assert.equal(result.walletOffers.status, 'DRY_RUN');
 const empty = await runFableJobs({root, input: {conversions: {records: []}}, now});
 assert.deepEqual(empty.conversions.records, []); assert.equal(empty.conversions.writes, 0);
}));

test('job Tiki: token có, transport giả lập -> chạy kernel và ghi đúng tệp; nguồn rỗng không ghi đè', async () => temporary(async root => {
 const fixture = await fableInput(), row = fixture.tikiCoupons.codes[0];
 await put(root, 'state/cloud/snapshot-input.json', {catalog: {records: [{platform: 'tiki', product_url: row.product_url}]}});
 await put(root, 'config/wallet-offer-sources.json', {sources: []});
 let calls = 0;
 const result = await runFableJobs({root, dryRun: false, token: 'TEST_ONLY', now, wait: async () => {},
  fetchImpl: async url => { calls++; assert.equal(new URL(url).hostname, 'api.accesstrade.vn'); return {status: 200, json: async () => ({data: [{
   voucher_id: row.voucher_id, name: row.title, content: row.terms, min_spend: row.min_spend, discount_value: row.discount_value,
   end_time: row.expires_at, coupons: [{coupon_code: row.code}]}]})}; }});
 assert.equal(calls, 1); assert.equal(result.tikiCoupons.writes, 1);
 const file = join(root, 'state/out/tiki-coupons.json'), before = await readFile(file, 'utf8');
 assert.equal(JSON.parse(before).codes[0].voucher_id, row.voucher_id);
 const next = await runFableJobs({root, dryRun: false, token: 'TEST_ONLY', now: now + 86400000, wait: async () => {},
  fetchImpl: async () => ({status: 200, json: async () => ({data: []})})});
 assert.equal(next.tikiCoupons.writes, 0); assert.equal(await readFile(file, 'utf8'), before);
}));

test('job Tiki: đúng nửa nguồn -> nhận; dưới nửa hoặc toàn lỗi -> giữ byte cũ', async () => temporary(async root => {
 const fixture = await fableInput(), row = fixture.tikiCoupons.codes[0];
 const old = {codes: Array.from({length: 4}, (_, i) => ({...row, voucher_id: String(i)}))};
 await put(root, 'state/cloud/snapshot-input.json', {catalog: {records: [{platform: 'tiki', product_url: row.product_url}]}});
 await put(root, 'config/wallet-offer-sources.json', {sources: []});
 const file = join(root, 'state/out/tiki-coupons.json');
 for (const count of [0, 1, 2]) {
  await put(root, 'state/out/tiki-coupons.json', old);
  const before = await readFile(file, 'utf8');
  const result = await runFableJobs({root, dryRun: false, token: 'TEST_ONLY', now: now + count, wait: async () => {},
   fetchImpl: async () => ({status: 200, json: async () => ({data: Array.from({length: count}, (_, i) => ({
    id: String(i), name: row.title, content: row.terms, min_spend: row.min_spend, discount_value: row.discount_value,
    end_time: row.expires_at, coupons: [{coupon_code: row.code + i}]}))})})});
  assert.equal(result.tikiCoupons.writes, count === 2 ? 1 : 0);
  if (count < 2) { assert.equal(result.tikiCoupons.reason, 'SOURCE_COUNT_DROPPED'); assert.equal(await readFile(file, 'utf8'), before); }
  else assert.equal(JSON.parse(await readFile(file, 'utf8')).codes.length, 2);
 }
}));

test('job: batch fixture trên đĩa -> không xuất thật; lỗi job Tiki không chặn wallet', async () => temporary(async root => {
 const row = JSON.parse(await readFile(new URL('./fixtures/V2-10313/conversion.json', import.meta.url), 'utf8'));
 await put(root, 'state/inbox/conversions.json', {fixtureOnly: true, records: [row]});
 await put(root, 'state/cloud/snapshot-input.json', {fixtureOnly: true, catalog: {records: []}});
 await put(root, 'config/wallet-offer-sources.json', {sources: []});
 const result = await runFableJobs({root, dryRun: false, token: 'TEST_ONLY', now,
  fetchImpl: () => { throw Error('NETWORK_FORBIDDEN'); }});
 assert.equal(result.conversions.reason, 'FIXTURE_FORBIDDEN'); assert.equal(result.conversions.writes, 0);
 assert.equal(result.tikiCoupons.reason, 'FIXTURE_FORBIDDEN'); assert.equal(result.walletOffers.status, 'HELD');
}));

test('syntax: mọi tệp JavaScript đã sửa -> node --check đạt', () => {
 for (const file of ['lib/fable-inputs.mjs', 'scripts/fable-jobs.mjs', 'scripts/build-snapshot.mjs', 'scripts/feed-jobs.mjs',
  'scripts/tiki-coupon-job.mjs', 'tests/fable-wiring.test.mjs', 'tests/fixtures/V2-10303/input.mjs']) {
  const result = spawnSync(process.execPath, ['--check', file], {encoding: 'utf8'});
  assert.equal(result.status, 0, file + ': ' + result.stderr);
 }
});

test('feed-jobs.ps1: mỗi lượt gọi đủ job qua runner; fixture/dry-run không bật thu mạng', async () => temporary(async root => {
 if (process.platform !== 'win32') return;
 const inputFile = join(root, 'input.json'), statusFile = join(root, 'status.json');
 await writeFile(inputFile, JSON.stringify({fixtureOnly: true}));
 const result = spawnSync('powershell.exe', ['-NoProfile', '-File', 'feed-jobs.ps1', '-DryRun', '-InputFile', inputFile,
  '-StatusFile', statusFile, '-LogFile', join(root, 'feed.log'), '-Now', new Date(now).toISOString()],
 {encoding: 'utf8', env: {...process.env, JAYT_FEED_JOBS_MUTEX: 'Local\\JayTFeedJobs-V2-10303'}});
 assert.equal(result.status, 0, result.stderr);
 const status = JSON.parse(await readFile(statusFile, 'utf8'));
 assert.deepEqual(Object.keys(status.internal_jobs.fable), ['conversions', 'tikiCoupons', 'walletOffers']);
 assert.equal(status.internal_jobs.fable.tikiCoupons.reason, 'OFFLINE_NO_API');
 assert.equal(status.internal_jobs.fable.walletOffers.status, 'DRY_RUN');
}));

test('đột biến: nới giờ kiểm đúng 24 giờ -> hợp đồng bắt được lỗi', async () => {
 const url = new URL('../lib/fable-inputs.mjs', import.meta.url), source = await readFile(url, 'utf8');
 const moduleSource = source.replaceAll(/from '([^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
 assert.ok(moduleSource.includes('now - observed < DAY'));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(moduleSource.replace('now - observed < DAY', 'now - observed <= DAY')).toString('base64'));
 const input = await fableInput(); input.tikiCoupons.codes[0].observed_at = new Date(now - 86400000).toISOString();
 const verify = fn => assert.equal(fn(input, options).records.some(row => row.platform === 'tiki'), false);
 verify(fableCoupons); assert.throws(() => verify(mutant.fableCoupons), assert.AssertionError);
});
