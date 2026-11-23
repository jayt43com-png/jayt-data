import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {top8PlatformEvidence, runTop8PlatformEvidence} from '../scripts/top8-platform-evidence.mjs';

const now = Date.parse('2026-11-18T00:00:00Z');
const iso = offset => new Date(now + offset).toISOString();
const source = () => ({label: 'fixture', checkedAt: iso(-1000), goPath: '/go/snapshot-fixture'});
const price = platform => ({platform, price_vnd: 100000, source: source()});
const deal = (id = 'fixture-sku') => ({id, platform: 'shopee', status: 'AVAILABLE', priceVnd: 100000,
 evidence_tier: 'E2', source: source(), observed_at: iso(-1000), expiresAt: iso(3600000),
 price_by_platform: ['shopee', 'lazada', 'tiki'].map(price)});
const snapshot = items => ({generatedAt: iso(-1000), fixtureOnly: true,
 shelves: [{id: 'books', items: [deal('unrelated')]}, {id: 'deals', items}]});
const measure = items => top8PlatformEvidence(snapshot(items), {now});

test('đếm sàn: đủ ba sàn cho tám thẻ -> 8/8 và mã 0', () => {
 const result = measure(Array.from({length: 8}, (_, index) => deal('fixture-' + index)));
 assert.equal(result.passing, 8);
 assert.equal(result.exitCode, 0);
 assert.deepEqual(result.rows.map(row => row.platforms_with_evidence), Array(8).fill(3));
 assert.deepEqual(result.rows[0].platforms_missing, ['tiktokshop', 'cellphones']);
});

test('đếm sàn: chỉ một sàn -> một bằng chứng và mã 1', () => {
 const item = deal();
 item.price_by_platform = [];
 const result = measure([item]);
 assert.equal(result.rows[0].platforms_with_evidence, 1);
 assert.equal(result.passing, 0);
 assert.equal(result.exitCode, 1);
});

test('hạn giá: thẻ hết hạn hoặc bằng đúng giờ kiểm -> không tính', () => {
 for (const offset of [-1, 0, 1]) {
  const item = deal();
  item.expiresAt = iso(offset);
  assert.equal(measure([item]).rows[0].platforms_with_evidence, offset > 0 ? 3 : 0);
 }
});

test('đếm sàn: giá trùng sàn hoặc tên sàn lạ -> chỉ tính sàn hợp lệ một lần', () => {
 const item = deal();
 item.price_by_platform.push(price('shopee'), price('lazada'), price('unknown'));
 assert.equal(measure([item]).rows[0].platforms_with_evidence, 3);
 item.price_by_platform = Array.from({length: 50}, () => price('shopee'));
 assert.equal(measure([item]).rows[0].platforms_with_evidence, 1);
});

test('tám vị trí: snapshot dưới tám thẻ -> giữ thứ tự và mẫu số tám', () => {
 const result = measure([deal('fixture-b'), deal('fixture-a')]);
 assert.equal(result.passing, 2);
 assert.equal(result.exitCode, 1);
 assert.deepEqual(result.rows.slice(0, 2).map(row => row.sku), ['fixture-b', 'fixture-a']);
 assert.ok(result.rows.slice(2).every(row => row.sku === null && row.platforms_with_evidence === 0));
 assert.match(result.rows[7].ly_do_thieu.shopee, /Thiếu thẻ/);
 assert.equal(measure([]).passing, 0);
});

test('bậc bằng chứng: thiếu, rỗng, khoảng trắng, sai kiểu -> không tính', () => {
 for (const tier of [undefined, null, '', '  ', 2]) {
  const item = deal();
  item.evidence_tier = tier;
  const row = measure([item]).rows[0];
  assert.equal(row.platforms_with_evidence, 0);
  assert.equal(row.ly_do_thieu.shopee, 'Thiếu evidence_tier');
 }
});

test('bậc bằng chứng: bỏ điều kiện evidence_tier -> hợp đồng bắt được lỗi', async () => {
 const item = deal();
 delete item.evidence_tier;
 const contract = fn => assert.equal(fn(snapshot([item]), {now}).rows[0].platforms_with_evidence, 0);
 contract(top8PlatformEvidence);
 const code = await readFile(new URL('../scripts/top8-platform-evidence.mjs', import.meta.url), 'utf8');
 const broken = code.replace('!text(item.evidence_tier)', 'false');
 assert.notEqual(broken, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 assert.throws(() => contract(mutant.top8PlatformEvidence), assert.AssertionError);
});

test('nguồn giá: thiếu nguồn, thiếu giờ, tương lai hoặc quá 72 giờ -> loại từng giá', () => {
 for (const mutate of [row => delete row.source, row => delete row.source.label,
  row => delete row.source.checkedAt, row => { row.source.checkedAt = iso(1); },
  row => { row.source.checkedAt = iso(-72 * 3600000 - 1); }]) {
  const item = deal();
  mutate(item.price_by_platform[1]);
  assert.equal(measure([item]).rows[0].platforms_with_evidence, 2);
 }
 const item = deal();
 item.price_by_platform[1].source.checkedAt = iso(-72 * 3600000);
 assert.equal(measure([item]).rows[0].platforms_with_evidence, 3);
});

test('giá đối chiếu: giá không dương hoặc hết hạn riêng -> không tính', () => {
 for (const value of [undefined, null, 0, -1, '100000', NaN, Infinity]) {
  const item = deal();
  item.price_by_platform[1].price_vnd = value;
  assert.equal(measure([item]).rows[0].platforms_with_evidence, 2);
 }
 const item = deal();
 item.price_by_platform[1].expiresAt = iso(0);
 assert.equal(measure([item]).rows[0].platforms_with_evidence, 2);
 delete item.expiresAt;
 assert.equal(measure([item]).rows[0].platforms_with_evidence, 0);
});

test('tám vị trí: chín thẻ hoặc mọi thẻ lỗi -> không lấy thẻ sau bù lên', () => {
 const items = Array.from({length: 9}, (_, index) => deal('fixture-' + index));
 delete items[0].evidence_tier;
 const result = measure(items);
 assert.equal(result.passing, 7);
 assert.equal(result.rows.at(-1).sku, 'fixture-7');
 for (const item of items) delete item.evidence_tier;
 assert.equal(measure(items).passing, 0);
});

test('cùng sản phẩm: detail đúng khóa được tính, khác khóa và similar không ghép', () => {
 const item = deal(), input = snapshot([item]);
 item.price_by_platform = [];
 const row = platform => ({platform, price_vnd: 100000, source: 'fixture', observed_at: iso(-1000),
  expiresAt: iso(1000), canonical_group_key: 'fixture-group'});
 const detail = {itemId: item.id, canonical_group_key: 'fixture-group', expiresAt: iso(1000),
  platform_prices: [row('lazada'), row('tiki')], similar: [row('tiktokshop')]};
 input.productDetails = [detail];
 assert.equal(top8PlatformEvidence(input, {now}).rows[0].platforms_with_evidence, 3);
 detail.platform_prices[1].canonical_group_key = 'different-variant';
 assert.equal(top8PlatformEvidence(input, {now}).rows[0].platforms_with_evidence, 2);
 detail.itemId = 'other-sku';
 assert.equal(top8PlatformEvidence(input, {now}).rows[0].platforms_with_evidence, 1);
 detail.itemId = item.id;
 detail.expiresAt = iso(0);
 assert.equal(top8PlatformEvidence(input, {now}).rows[0].platforms_with_evidence, 1);
});

test('dữ liệu rỗng: thiếu kệ không ghép kệ sách; snapshot sai hoặc giờ sai -> từ chối', () => {
 const input = snapshot([]);
 input.shelves = input.shelves.filter(row => row.id !== 'deals');
 const result = top8PlatformEvidence(input, {now});
 assert.equal(result.passing, 0);
 assert.equal(result.rows[0].ly_do_thieu.shopee, 'Thiếu kệ deals');
 assert.throws(() => top8PlatformEvidence({}, {now}), /TOP8_SNAPSHOT_INVALID/);
 assert.throws(() => top8PlatformEvidence(input, {now: NaN}), /TOP8_SNAPSHOT_INVALID/);
});

test('chỉ đọc: đầu ra có đúng một dòng tổng kết, phân bố và không đổi đầu vào', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-top8-'));
 try {
  const file = join(directory, 'snapshot.json'), input = snapshot([deal()]);
  const content = JSON.stringify(input), lines = [];
  await writeFile(file, content);
  const result = await runTop8PlatformEvidence({snapshotFile: file, now, log: line => lines.push(line)});
  assert.equal(result.passing, 1);
  assert.equal(lines.filter(line => /^\d\/8 the dat >= 3 san$/.test(line)).length, 1);
  assert.ok(lines.includes('1/8 the dat >= 3 san'));
  assert.match(lines.at(-1), /1:3, 2:0 \(thiếu thẻ\)/);
  assert.equal(await readFile(file, 'utf8'), content);
  assert.deepEqual(top8PlatformEvidence(input, {now}), result);
  assert.equal(JSON.stringify(input), content);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('dòng lệnh: đủ tám thẻ trả 0, thiếu trả 1, tham số sai không chạy', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-top8-cli-'));
 try {
  const file = join(directory, 'snapshot.json');
  const invoke = args => spawnSync(process.execPath, ['scripts/top8-platform-evidence.mjs', ...args],
   {encoding: 'utf8', timeout: 10000});
  const args = ['--snapshot', file, '--now', iso(0)];
  await writeFile(file, JSON.stringify(snapshot(Array.from({length: 8}, (_, index) => deal('fixture-' + index)))));
  const success = invoke(args);
  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, /^8\/8 the dat >= 3 san$/m);
  await writeFile(file, JSON.stringify(snapshot([])));
  const failure = invoke(args);
  assert.equal(failure.status, 1);
  assert.match(failure.stdout, /^0\/8 the dat >= 3 san$/m);
  for (const extra of [['--unknown', 'value'], ['--now'], ['--now', 'invalid'], ['--now', iso(0), '--now', iso(0)]]) {
   assert.equal(invoke(extra).status, 1);
  }
 } finally { await rm(directory, {recursive: true, force: true}); }
});
