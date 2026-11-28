import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {importExternalVouchers} from '../lib/vouchers/external-voucher-importer.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

// Synthetic official-source interchange and redirect evidence; never live offers.
globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const sample = JSON.parse(await readFile(new URL('./fixtures/V2-11499/cellphones-vouchers.json', import.meta.url), 'utf8'));
const at = sample.sources[0].observed_at, now = Date.parse(at);
const fixture = () => structuredClone(sample);
const row = input => input.sources[0].data[0];
const run = (input, options) => importExternalVouchers(input, {now, ...options});

test('nguồn CellphoneS: đủ bằng chứng -> nhập đúng số và giữ link nguồn qua affiliate', () => {
 const input = fixture(), result = run(input), [record] = result.records;
 assert.deepEqual(result.held, []);
 assert.deepEqual(result.sourceErrors, []);
 assert.equal(record.provider, 'CELLPHONES');
 assert.equal(record.platform, 'cellphones');
 assert.equal(record.voucher_id, row(input).voucher_id);
 assert.equal(record.discount_value, 20000);
 assert.equal(record.minimum_spend, 100000);
 assert.equal(record.scope, 'toan_san');
 assert.equal(record.source, 'fixture');
 assert.equal(record.checked_at, new Date(now).toISOString());
 assert.equal(record.publicLinks.source, input.links[0].goPath);
 assert.equal(record.affiliate_url, input.links[0].aff_link);
 assert.equal(record.publication, 'HELD_FIXTURE');
});

test('nguồn CellphoneS: CSV có dấu phẩy và tiếng Việt -> giữ đúng dữ liệu', () => {
 const input = fixture(), source = input.sources[0];
 row(input).title = 'Đà Nẵng, "mã thử"';
 const headers = Object.keys(row(input));
 const cell = value => '"' + String(value).replaceAll('"', '""') + '"';
 source.format = 'csv';
 source.data = [headers, headers.map(key => row(input)[key])].map(cells => cells.map(cell).join(',')).join('\n');
 const result = run(input);
 assert.deepEqual(result.held, []);
 assert.equal(result.records[0].title, 'Đà Nẵng, "mã thử"');
 assert.equal(result.records[0].discount_value, 20000);
});

test('nguồn CellphoneS: thiếu nguồn, giờ, mã, danh tính hoặc phạm vi -> loại dòng', () => {
 for (const [target, field] of [['source', 'source'], ['source', 'observed_at'],
  ['row', 'code'], ['row', 'voucher_id'], ['row', 'scope']]) {
  const input = fixture();
  delete (target === 'source' ? input.sources[0] : row(input))[field];
  const result = run(input);
  assert.deepEqual(result.records, [], field);
  assert.equal(result.held.length, 1, field);
 }
});

test('nguồn CellphoneS: nhà cung cấp khác sàn hoặc sai tên -> không nhận', () => {
 for (const platform of ['shopee', 'lazada', 'tiktokshop', 'tiki']) {
  const input = fixture(); input.sources[0].platform = platform;
  const result = run(input);
  assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'PLATFORM_INVALID');
 }
 for (const provider of ['SHOPEE_AFFILIATE', 'LAZAFFILIATE', 'TIKTOK_SHOP', 'UNKNOWN']) {
  const input = fixture(); input.sources[0].provider = provider;
  const result = run(input);
  assert.deepEqual(result.records, []);
  assert.equal(result.held.length + result.sourceErrors.length, 1);
 }
});

test('nguồn CellphoneS: thiếu affiliate, tracking, sai chủ hoặc chiến dịch -> loại', () => {
 const changes = [
  input => { input.links = []; },
  input => { delete input.links[0].redirect_report; },
  input => { input.links[0].aff_link = row(input).source_url; },
  input => { input.links[0].aff_link = input.links[0].aff_link.replace(permissions.publisherId, '111'); },
  input => { input.links[0].campaign_id = '111'; },
  input => {
   const proof = input.links[0].redirect_report.results[0], final = row(input).source_url;
   proof.final_url = final; proof.steps[0].location = final; proof.steps[1].url = final;
  }
 ];
 for (const change of changes) {
  const input = fixture(); change(input);
  const result = run(input);
  assert.deepEqual(result.records, []);
  assert.equal(result.held.length, 1);
 }
 const config = structuredClone(permissions); config.channels.cellphones.campaign = 'PENDING_APPROVAL';
 assert.equal(run(fixture(), {config}).held[0].reason, 'CAMPAIGN_NOT_APPROVED');
});

test('nguồn CellphoneS: đúng 24 giờ hoặc hết hạn đúng now -> loại; sát ranh giới -> giữ', () => {
 const stale = fixture(); stale.sources[0].observed_at = new Date(now - 86400000).toISOString();
 assert.equal(run(stale).held[0].reason, 'SOURCE_MISSING_OR_STALE');
 stale.sources[0].observed_at = new Date(now - 86400000 + 1).toISOString();
 assert.equal(run(stale).records[0].discount_value, 20000);
 const expired = fixture(); row(expired).end_time = at;
 assert.equal(run(expired).held[0].reason, 'TIME_WINDOW_INVALID');
 row(expired).end_time = new Date(now + 1).toISOString();
 assert.equal(run(expired).records[0].expires_at, new Date(now + 1).toISOString());
});

test('nguồn CellphoneS: trùng code khác id -> giữ; trùng voucher_id -> loại bản lặp', () => {
 const input = fixture(), original = row(input);
 input.sources[0].data.push({...original, voucher_id: 'fixture-cellphones-2'}, {...original});
 const result = run(input);
 assert.deepEqual(result.records.map(record => record.voucher_id), [original.voucher_id, 'fixture-cellphones-2']);
 assert.equal(result.records[1].code, original.code);
 assert.equal(result.held[0].reason, 'DUPLICATE_VOUCHER');
});

test('nguồn CellphoneS: hub không code -> giữ riêng, không tạo mã hay mức giảm', () => {
 const input = fixture(); input.sources[0].provider = 'VOUCHER_HUB';
 delete row(input).code; delete row(input).discount_value; delete row(input).min_spend;
 const result = run(input);
 assert.deepEqual(result.held, []);
 assert.deepEqual(result.records, []);
 assert.equal(result.hubs[0].code, null);
 assert.equal(result.hubs[0].goPath, input.links[0].goPath);
 assert.equal(Object.hasOwn(result.hubs[0], 'discount_value'), false);
 row(input).code = 'FIXTURE_ONLY';
 assert.equal(run(input).held[0].reason, 'CODE_INVALID');
 delete row(input).code; row(input).end_time = at;
 assert.equal(run(input).held[0].reason, 'TIME_WINDOW_INVALID');
 row(input).end_time = new Date(now + 1).toISOString();
 const valid = {...row(input)};
 input.sources[0].data = [...Array.from({length: 200}, () => ({...valid, code: 'FIXTURE_ONLY'})), valid];
 const recovered = run(input);
 assert.equal(recovered.held.length, input.sources[0].data.length - recovered.hubs.length);
 assert.equal(recovered.hubs[0].voucher_id, valid.voucher_id);
 input.sources[0].data = [];
 assert.deepEqual(run(input).hubs, []);
});

test('nguồn CellphoneS: 200 dòng hỏng, tất cả lỗi hoặc rỗng -> không chặn dòng tốt phía sau', () => {
 const input = fixture(), original = row(input);
 input.sources[0].data = Array.from({length: 200}, () => ({...original, code: ''}));
 const failed = run(input);
 assert.deepEqual(failed.records, []);
 assert.equal(failed.held.length, input.sources[0].data.length);
 input.sources[0].data.push(original);
 const recovered = run(input);
 assert.equal(recovered.records[0].voucher_id, original.voucher_id);
 assert.equal(recovered.held.length, input.sources[0].data.length - recovered.records.length);
 input.sources[0].data = [];
 assert.deepEqual(run(input), {records: [], hubs: [], held: [], sourceErrors: []});
});

test('nối dây CellphoneS: bộ dựng thật -> kệ voucher, fixture không được xuất bản thật', () => {
 const external = fixture(), input = {externalVouchers: external, links: external.links};
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const items = snapshot.shelves.find(shelf => shelf.id === 'vouchers-cellphones').items;
 const item = items.find(item => item.code === row(external).code);
 assert.equal(item.status, 'AVAILABLE');
 assert.equal(item.goPath, external.links[0].goPath);
 assert.equal(item.source.checkedAt, new Date(now).toISOString());
 assert.deepEqual(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}), {status: 'PASS', errors: []});
 assert.throws(() => buildSnapshot(input, {now}), /FIXTURE/);
 row(external).scope = null;
 const blocked = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(blocked.shelves.find(shelf => shelf.id === 'vouchers-cellphones').items, []);
});

test('nguồn CellphoneS: đảo điều kiện sàn trong bộ nhớ -> phép kiểm dương bắt được lỗi', async () => {
 const url = new URL('../lib/vouchers/external-voucher-importer.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 let broken = source.replace("provider === 'CELLPHONES' && platform !== 'cellphones'",
  "provider === 'CELLPHONES' && platform === 'cellphones'");
 assert.notEqual(broken, source);
 broken = broken.replace(/from '(\.[^']+)'/gu, (_, relative) => `from '${new URL(relative, url).href}'`);
 const mutated = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 const result = mutated.importExternalVouchers(fixture(), {now});
 assert.equal(result.held[0].reason, 'PLATFORM_INVALID');
 assert.throws(() => assert.equal(result.records[0]?.discount_value, 20000), assert.AssertionError);
});
