import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, copyFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const moduleUrl = process.env.SAFETY_MUTANT_URL || new URL('../lib/legal-and-brand-safety-gate.mjs', import.meta.url).href;
const {legalAndBrandSafetyGate: gate, cleanSafetyCopy, gateSafetyInput} = await import(moduleUrl);
const now = Date.parse('2026-01-04T00:00:00Z');
const evidence = {brand: 'apple', model: 'X', verified: true, is_mall: true, source_url: 'https://example.test/x', floorPriceVnd: 100000, checked_at: '2026-01-01T00:00:00Z'};
const branded = {id: 'x', title: 'Apple phone', model: 'X', price_vnd: 35000};
const check = (row, options = {}) => gate(row, {now, ...options});

test('đầu vào: bản ghi hợp lệ và rỗng -> giữ nguyên', () => {
 assert.deepEqual(check({title: 'Bình nước'}), {eligible: true, reason: null, record: {title: 'Bình nước'}, changes: []});
 assert.deepEqual(check({}), {eligible: true, reason: null, record: {}, changes: []});
});
test('đầu vào: kiểu hỏng và đồng hồ hỏng -> từ chối', () => {
 for (const value of [null, undefined, [], 'x', 0]) assert.deepEqual(check(value), {eligible: false, reason: 'INVALID_SAFETY_RECORD'});
 assert.throws(() => check({}, {now: NaN}), /BRAND_SAFETY_CLOCK_INVALID/);
});
test('công bố: cờ và quyền lồng nhau -> chặn, cờ cho phép -> giữ', () => {
 for (const row of [{is_private: true}, {allow_public: false}, {coupons: [{permissions: {can_publish: 0}}]}, {visibility: 'internal'}])
  assert.equal(check(row).reason, 'PUBLICATION_PROHIBITED');
 assert.equal(check({allow_public: true, visibility: 'public'}).eligible, true);
});
test('từ cấm: tín hiệu độc lập và ranh giới từ -> đúng lý do', () => {
 assert.equal(check({title: 'Hàng fake'}).reason, 'COUNTERFEIT_SIGNAL');
 assert.equal(check({category: 'vape'}).reason, 'RESTRICTED_PRODUCT');
 assert.equal(check({title: 'faker'}).eligible, true);
});
test('chữ hiển thị: làm sạch có dấu và con lồng -> giữ chữ còn lại', () => {
 const row = {title: 'Bình nước rẻ nhất', source: {description: 'Món tốt rẻ nhất'}, coupons: [{label: 'Ưu đãi rẻ nhất'}]};
 const result = check(row);
 assert.equal(result.record.title, 'Bình nước');
 assert.equal(result.record.source.description, 'Món tốt');
 assert.equal(result.record.coupons[0].label, 'Ưu đãi');
 assert.deepEqual(new Set(result.changes), new Set(['title', 'source.description', 'coupons.0.label']));
 assert.equal(row.title, 'Bình nước rẻ nhất');
 assert.equal(cleanSafetyCopy(null), null);
 assert.equal(cleanSafetyCopy(''), '');
});
test('giá hãng: đúng ngưỡng được nhận, dưới ngưỡng bị chặn', () => {
 assert.equal(check(branded, {brandPriceReferences: [evidence]}).eligible, true);
 assert.equal(check({...branded, price_vnd: 34999}, {brandPriceReferences: [evidence]}).reason, 'BRAND_COUNTERFEIT_RISK');
});
test('giá hãng: thiếu hoặc sai bằng chứng -> yêu cầu bằng chứng', () => {
 for (const ref of [null, {...evidence, verified: false}, {...evidence, source_url: 'http://example.test'}, {...evidence, model: 'Y'}, {...evidence, checked_at: 'bad'}, {...evidence, fixtureOnly: true}])
  assert.equal(check(branded, {brandPriceReferences: ref ? [ref] : []}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(check({...branded, price_vnd: 0}, {brandPriceReferences: [evidence]}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(check({...branded, is_mall: true}).eligible, true);
});
test('giá hãng: thời gian đúng 72 giờ được nhận, quá một mili giây bị chặn', () => {
 assert.equal(check(branded, {brandPriceReferences: [evidence]}).eligible, true);
 assert.equal(check(branded, {now: now + 1, brandPriceReferences: [evidence]}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(check(branded, {now: now - 72 * 3600000 - 1, brandPriceReferences: [evidence]}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
});
test('lô dữ liệu: bản xấu mới loại bản cũ cùng danh tính, giữ món khác', () => {
 const input = {rows: [{id: 'a', platform: 'shopee', title: 'Bình', observed_at: '2026-01-01T00:00:00Z'}, {id: 'a', platform: 'shopee', title: 'fake', observed_at: '2026-01-02T00:00:00Z'}, {id: 'b', platform: 'shopee', title: 'Bình'}]};
 const result = gateSafetyInput(input, {now});
 assert.deepEqual(result.input.rows.map(row => row.id), ['b']);
 assert.equal(result.audit.blocked, 2);
 assert.ok(result.audit.events.some(event => event.reason === 'SUPERSEDED_BY_UNSAFE_OBSERVATION'));
});
test('lô dữ liệu: rỗng và lô lớn toàn lỗi -> không lọt bản ghi', () => {
 assert.deepEqual(gateSafetyInput({rows: []}, {now}).input.rows, []);
 const rows = Array.from({length: 2000}, (_, id) => ({id, title: 'fake'}));
 const result = gateSafetyInput({rows}, {now});
 assert.deepEqual(result.input.rows, []);
 assert.equal(result.audit.blocked, rows.length);
});
test('lô dữ liệu: bản xấu cũ không loại bản mới hoặc sàn khác', () => {
 const rows = [
  {id: 'a', platform: 'shopee', title: 'fake', observed_at: '2026-01-01T00:00:00Z'},
  {id: 'a', platform: 'shopee', title: 'Bình mới', observed_at: '2026-01-02T00:00:00Z'},
  {id: 'a', platform: 'tiki', title: 'Bình khác sàn', observed_at: '2025-12-31T00:00:00Z'}
 ];
 const result = gateSafetyInput({rows}, {now});
 assert.deepEqual(result.input.rows, rows.slice(1));
 assert.equal(result.audit.blocked, 1);
});

test('brand evidence: invalid URL, price and future time -> rejected', () => {
 assert.equal(check(branded, {brandPriceReferences: [evidence]}).eligible, true);
 for (const ref of [{...evidence, source_url: 'https://user:pass@example.test/x'}, {...evidence, floorPriceVnd: 0}, {...evidence, floorPriceVnd: 1.5}, {...evidence, checked_at: '2026-01-04T00:00:00.001Z'}])
  assert.equal(check(branded, {brandPriceReferences: [ref]}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(check({...branded, price_vnd: 35001}, {brandPriceReferences: [evidence]}).eligible, true);
});

if (!process.env.SAFETY_MUTANT_URL) test('đột biến: bỏ chặn công bố và nới ngưỡng giá -> test phát hiện cả hai', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-safety-'));
 try {
  await mkdir(join(dir, 'lib')); await mkdir(join(dir, 'config'));
  await copyFile(new URL('../lib/data-window.mjs', import.meta.url), join(dir, 'lib/data-window.mjs'));
  await copyFile(new URL('../config/brand-safety-rules.json', import.meta.url), join(dir, 'config/brand-safety-rules.json'));
  const source = await readFile(new URL('../lib/legal-and-brand-safety-gate.mjs', import.meta.url), 'utf8');
  const mutants = [
   ["if (publicationRestricted(row)) return reject('PUBLICATION_PROHIBITED');", "if (false) return reject('PUBLICATION_PROHIBITED');", 'công bố: cờ và quyền lồng nhau'],
   ['price < config.brandPriceRatio * floor', 'price <= config.brandPriceRatio * floor', 'giá hãng: đúng ngưỡng']
  ];
  for (const [original, replacement, expectedTest] of mutants) {
   assert.ok(source.includes(original), 'Không tìm thấy điều kiện cần đột biến');
   const target = join(dir, 'lib/legal-and-brand-safety-gate.mjs');
   await writeFile(target, source.replace(original, replacement));
   const env = {...process.env, SAFETY_MUTANT_URL: pathToFileURL(target).href};
   delete env.NODE_TEST_CONTEXT;
   const child = spawnSync(process.execPath, ['--test', '--test-reporter=tap', fileURLToPath(import.meta.url)], {encoding: 'utf8', env});
   assert.equal(child.status, 1, `Đột biến phải làm test thất bại: ${child.stderr}`);
   assert.match(child.stdout, /not ok/);
   assert.ok(child.stdout.split('\n').some(line => line.startsWith('not ok ') && line.includes(expectedTest)), `Không thấy ca kiểm tương ứng thất bại: ${expectedTest}`);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});
