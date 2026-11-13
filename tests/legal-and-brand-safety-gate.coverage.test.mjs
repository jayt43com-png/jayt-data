import test from 'node:test';
import assert from 'node:assert/strict';
import rules from '../config/brand-safety-rules.json' with {type: 'json'};
import {legalAndBrandSafetyGate as originalGate, cleanSafetyCopy as originalCleanSafetyCopy, safetyAudit, auditSafetyRecord, gateSafetyInput as originalGateSafetyInput} from '../lib/legal-and-brand-safety-gate.mjs';

import {mkdtemp, mkdir, readFile, writeFile, copyFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

{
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
}

{
const gate = originalGate, cleanSafetyCopy = originalCleanSafetyCopy, gateSafetyInput = originalGateSafetyInput;

// Synthetic inline fixtures keep this test-only change in one file, without service I/O.
const now = Date.parse('2026-11-12T00:00:00Z');
const iso = offset => new Date(now + offset).toISOString();
const row = (extra = {}) => ({id: 'fixture-item', platform: 'fixture', source: 'fixture',
 observed_at: iso(0), fixtureOnly: true, name: 'Bình nước', ...extra});
const proof = (extra = {}) => ({brand: 'apple', model: 'fixture-model', verified: true,
 is_official: true, source: 'fixture', observed_at: iso(0), checked_at: iso(0),
 source_url: 'https://official.example.test/fixture', floorPriceVnd: 1000000,
 fixtureOnly: true, ...extra});
const branded = (extra = {}) => row({name: 'Apple', model: 'fixture-model',
 observedPrice: 350000, officialPriceEvidence: proof(), ...extra});
const reject = (result, reason) => assert.deepEqual(result,
 {eligible: false, reason, record: null, changes: []});

test('record shape: malformed, empty and valid inputs -> explicit safety-only results', () => {
 for (const value of [null, undefined, false, 0, NaN, '', 'fixture', [], [row()]]) {
  assert.deepEqual(gate(value, {now}), {eligible: false, reason: 'INVALID_SAFETY_RECORD'});
 }
 for (const input of [{}, row()]) {
  assert.deepEqual(gate(input, {now}), {eligible: true, reason: null, record: input, changes: []});
 }
 for (const clock of [NaN, Infinity, -Infinity, '2026-11-12', null]) {
  assert.throws(() => gate(row(), {now: clock}), /^Error: BRAND_SAFETY_CLOCK_INVALID$/);
 }
 assert.equal(gate(row(), {now: 0}).eligible, true);
});

test('copy: empty, nonstring, accented and zero-width claims -> preserved values or exact cleaning', () => {
 for (const value of [undefined, null, false, 0, {}, [], '']) assert.equal(cleanSafetyCopy(value), value);
 const input = 'Rẻ nhất Việt Nam · Ca\u200bm kết 100% · Rẻ nhất Việt Nam · 🧴 Bình nước';
 assert.equal(cleanSafetyCopy(input), '🧴 Bình nước');
 assert.equal(cleanSafetyCopy('Cam kết 100%'), '');
 assert.equal(cleanSafetyCopy('Bình nước'), 'Bình nước');
 assert.equal(cleanSafetyCopy(cleanSafetyCopy(input)), '🧴 Bình nước');
});

test('nested copy: source and coupons -> changed paths without input or issued-link mutation', () => {
 const input = row({title: 'Cam kết 100% · Bình nước', source: {label: 'Rẻ nhất Việt Nam · Nguồn fixture'},
  coupons: [null, {coupon_code: 'FIXTURE-CODE', aff_link: '/go/snapshot-fixture',
   source: {description: 'Cam kết 100% · Điều kiện'}}]});
 const before = structuredClone(input);
 const result = gate(input, {now});
 assert.equal(result.eligible, true);
 assert.equal(result.record.title, 'Bình nước');
 assert.equal(result.record.source.label, 'Nguồn fixture');
 assert.deepEqual(result.record.coupons[1], {...input.coupons[1], source: {description: 'Điều kiện'}});
 assert.deepEqual(result.changes, ['title', 'source.label', 'coupons.1.source.description']);
 assert.deepEqual(input, before);
});

test('publication aliases: prohibited, public, missing and empty flags -> exact decisions', () => {
 for (const field of ['is_private', 'isPrivate', 'no_publication', 'do_not_publish', 'publication_prohibited', 'no_public']) {
  for (const value of [true, 1, 'true', '1', 'yes']) reject(gate(row({[field]: value}), {now}), 'PUBLICATION_PROHIBITED');
  for (const value of [undefined, null, false, 0, 'false', '0', '']) {
   const input = row({[field]: value});
   assert.deepEqual(gate(input, {now}).record, input, field);
  }
 }
 for (const field of ['allow_public', 'allow_publication', 'public_allowed', 'can_publish',
  'is_public_allowed', 'allow_public_posting', 'is_public']) {
  for (const value of [false, 0, 'false', '0']) reject(gate(row({[field]: value}), {now}), 'PUBLICATION_PROHIBITED');
  for (const value of [undefined, null, true, 1, 'true', '1', 'yes', '']) {
   const input = row({[field]: value});
   assert.deepEqual(gate(input, {now}).record, input, field);
  }
 }
});

test('signals: nested restrictions and word boundaries -> precedence without false matches', () => {
 for (const extra of [{permissions: [{allow_public: false}]}, {campaign: {no_public: 'yes'}},
  {coupons: [{source: {description: 'Không được đăng công khai'}}]}, {visibility: 'INTERNAL'}]) {
  reject(gate(row({name: 'Apple fake vape', ...extra}), {now}), 'PUBLICATION_PROHIBITED');
 }
 reject(gate(row({source: {description: 're\u200bp 1:1'}}), {now}), 'COUNTERFEIT_SIGNAL');
 reject(gate(row({coupons: [{coupon_desc: 'vape'}]}), {now}), 'RESTRICTED_PRODUCT');
 reject(gate(row({product_type: 'vape'}), {now}), 'RESTRICTED_PRODUCT');
 const safe = row({name: 'fakebook replicaX vapeless'});
 assert.deepEqual(gate(safe, {now}).record, safe);
});

test('brand price: threshold minus one, exact and plus one -> correct price boundary', () => {
 reject(gate(branded({observedPrice: 349999}), {now}), 'BRAND_COUNTERFEIT_RISK');
 for (const observedPrice of [350000, 350001]) assert.equal(gate(branded({observedPrice}), {now}).record.observedPrice, observedPrice);
 for (const observedPrice of [undefined, null, 0, -1, '350000', 350000.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  reject(gate(branded({observedPrice}), {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 }
});

test('brand evidence: maximum age, one millisecond older and future -> exact freshness boundary', () => {
 const age = rules.referenceMaxAgeHours * 3600000;
 assert.equal(gate(branded({officialPriceEvidence: proof({checked_at: iso(-age)})}), {now}).eligible, true);
 for (const offset of [-age - 1, 1]) reject(gate(branded({officialPriceEvidence: proof({checked_at: iso(offset)})}), {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 for (const change of [{brand: 'sony'}, {model: ''}, {verified: false}, {is_official: false},
  {source_url: ''}, {source_url: 'http://official.example.test'}, {source_url: 'https://user:secret@example.test'},
  {checked_at: '2026-02-30T00:00:00Z'}, {checked_at: null, observed_at: undefined},
  {floorPriceVnd: 0}, {floorPriceVnd: -1}, {floorPriceVnd: 1.5}, {floorPriceVnd: Number.MAX_SAFE_INTEGER + 1}]) {
  reject(gate(branded({officialPriceEvidence: proof(change)}), {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 }
});

test('brand evidence: fixture isolation and official exemptions -> no unsafe bypass', () => {
 reject(gate(branded({fixtureOnly: false}), {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(gate(branded({fixtureOnly: false, officialPriceEvidence: proof({fixtureOnly: false})}), {now}).eligible, true);
 for (const extra of [{is_mall: 'yes'}, {shop: {is_official: 1}}, {domain: 'cellphones.com.vn'}]) {
  assert.equal(gate(branded({officialPriceEvidence: undefined, ...extra}), {now}).eligible, true);
 }
 for (const is_mall of [false, 0, 'false', '0', '', undefined]) {
  reject(gate(branded({is_mall, officialPriceEvidence: undefined}), {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 }
 reject(gate(branded({officialPriceEvidence: undefined, domain: 'cellphones.com.vn.evil.test'}), {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 reject(gate(branded({is_mall: true, category: 'vape'}), {now}), 'RESTRICTED_PRODUCT');
});

test('multiple references: minimum valid floor and all named brands -> every brand checked', () => {
 assert.equal(gate(branded({officialPriceEvidence: proof({floorPriceVnd: 2000000})}), {now,
  brandPriceReferences: [proof(), proof({floorPriceVnd: 1, verified: false})]}).eligible, true);
 const input = branded({name: 'Apple Sony'}), sony = proof({brand: 'sony'});
 assert.deepEqual(gate(input, {now, brandPriceReferences: [sony]}).record, input);
 reject(gate(input, {now, brandPriceReferences: []}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 reject(gate(input, {now, brandPriceReferences: [{...sony, model: 'other'}]}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 reject(gate(input, {now, brandPriceReferences: [{...sony, floorPriceVnd: 1000001}]}), 'BRAND_COUNTERFEIT_RISK');
});

test('custom config: supplied ratio and reference age -> exact independent policy boundaries', () => {
 const config = {...rules, brandPriceRatio: 0.5, referenceMaxAgeHours: 1}, options = {now, config};
 const input = branded({observedPrice: 500000, officialPriceEvidence: proof({checked_at: iso(-3600000)})});
 const before = structuredClone(config);
 assert.deepEqual(gate(input, options).record, input);
 reject(gate({...input, observedPrice: 499999}, options), 'BRAND_COUNTERFEIT_RISK');
 reject(gate({...input, officialPriceEvidence: proof({checked_at: iso(-3600001)})}, options), 'BRAND_PRICE_REFERENCE_REQUIRED');
 reject(gate({...input, officialPriceEvidence: undefined}, options), 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.deepEqual(config, before);
});

test('containers: empty inputs and root/catalog/option references -> deterministic public output', () => {
 for (const input of [null, undefined, false, 0, '', [], {}]) {
  assert.deepEqual(gateSafetyInput(input, {now}), {input: input ?? {}, audit: safetyAudit({now})});
 }
 const records = [branded({officialPriceEvidence: undefined})];
 assert.deepEqual(gateSafetyInput({records}, {now}).input.records, []);
 for (const input of [{records, brandPriceReferences: [proof()]}, {catalog: {records, brandPriceReferences: [proof()]}}]) {
  assert.deepEqual(gateSafetyInput(input, {now}).input, input);
 }
 assert.deepEqual(gateSafetyInput({records}, {now, brandPriceReferences: [proof()]}).input.records, records);
});

test('supersession: equal or older same-platform captures -> pruned across batches only', () => {
 const bad = row({observed_at: iso(-1), is_private: true});
 const older = row({observed_at: iso(-2)}), equal = row({observed_at: iso(-1)});
 const newer = row(), otherPlatform = row({platform: 'other-fixture'}), otherId = row({id: 'other-id'});
 const result = gateSafetyInput({batches: [{records: [older, equal, newer, otherPlatform, otherId]}, {records: [bad]}]}, {now});
 assert.deepEqual(result.input.batches.map(batch => batch.records), [[newer, otherPlatform, otherId], []]);
 assert.deepEqual(result.audit.events.map(event => event.reason),
  ['PUBLICATION_PROHIBITED', 'SUPERSEDED_BY_UNSAFE_OBSERVATION', 'SUPERSEDED_BY_UNSAFE_OBSERVATION']);
 for (const observed_at of [undefined, 'invalid', '2026-11-12']) {
  const safe = row({id: 0}), unsafe = row({id: 0, observed_at, no_publication: true});
  assert.deepEqual(gateSafetyInput({records: [safe, unsafe]}, {now}).input.records, []);
 }
});

test('audit: accepted, cleaned and blocked rows -> exact counters and sanitized events', () => {
 const audit = safetyAudit({now});
 const safe = row(), cleaned = row({name: 'Cam kết 100% · Bình nước'});
 const secret = row({is_private: true, coupon_code: 'SECRET-CODE', description: 'SECRET-COPY',
  source: {url: 'https://private.example.test/SECRET-LINK'}});
 const before = structuredClone(secret);
 for (const input of [safe, cleaned, secret]) auditSafetyRecord(input, audit, {now});
 assert.deepEqual([audit.checked, audit.blocked, audit.cleaned], [3, 1, 1]);
 assert.deepEqual(audit.events, [
  {id: safe.id, platform: safe.platform, reason: 'COPY_CLEANED', fields: ['name']},
  {id: safe.id, platform: safe.platform, reason: 'PUBLICATION_PROHIBITED', fields: []}
 ]);
 assert.doesNotMatch(JSON.stringify(audit), /SECRET-CODE|SECRET-COPY|SECRET-LINK/);
 assert.deepEqual(secret, before);
});

test('load: large mixed and all-invalid batches -> safe rows retained without silent loss', () => {
 const records = Array.from({length: 2000}, (_, i) => row({id: `fixture-${i}`, is_private: i % 2 === 0}));
 const result = gateSafetyInput({records}, {now});
 assert.deepEqual(result.input.records, records.filter(item => !item.is_private));
 assert.equal(result.audit.checked, records.length);
 assert.equal(result.audit.blocked, records.filter(item => item.is_private).length);
 const invalid = records.map(item => ({...item, is_private: true}));
 const blocked = gateSafetyInput({records: invalid}, {now});
 assert.deepEqual(blocked.input.records, []);
 assert.equal(blocked.audit.blocked, invalid.length);
 const large = row({description: 'Thông tin bình nước. '.repeat(20000)});
 assert.deepEqual(gate(large, {now}).record, large);
 reject(gate({...large, description: large.description + ' vape'}, {now}), 'RESTRICTED_PRODUCT');
});

test('educational book: generic guidance, missing category, companion offer and zero dose -> exact policy', () => {
 const input = row({category: 'Sách', name: 'Hướng dẫn sử dụng thuốc đúng cách'});
 assert.deepEqual(gate(input, {now}).record, input);
 for (const category of [undefined, '', null, 'Sức khỏe']) reject(gate({...input, category}, {now}), 'RESTRICTED_PRODUCT');
 for (const description of ['Tặng thuốc ho', 'Bán thuốc', 'Mua thuốc', 'Kèm thuốc', '0 mg', '0,5 ml', '1.5 mcg', '1 IU', '2 viên', '3 vỉ', '1 hộp', 'vape']) {
  reject(gate({...input, description}, {now}), 'RESTRICTED_PRODUCT');
 }
});

// Execute real source mutants in memory; never edit the production module or write files.
async function mutant(before, after) {
 const url = new URL('../lib/legal-and-brand-safety-gate.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length - 1, 1, 'mutation must change exactly one condition');
 source = source.replace(before, after)
  .replace("'../config/brand-safety-rules.json'", JSON.stringify(new URL('../config/brand-safety-rules.json', url).href))
  .replace("'./data-window.mjs'", JSON.stringify(new URL('./data-window.mjs', url).href));
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('mutation price: < becomes <= -> exact-threshold contract fails', async () => {
 const check = candidate => assert.equal(candidate(branded(), {now}).eligible, true);
 check(gate);
 const changed = await mutant('price < config.brandPriceRatio * floor', 'price <= config.brandPriceRatio * floor');
 assert.throws(() => check(changed.legalAndBrandSafetyGate), {code: 'ERR_ASSERTION'});
 reject(changed.legalAndBrandSafetyGate(branded(), {now}), 'BRAND_COUNTERFEIT_RISK');
});

test('mutation freshness: <= becomes < -> maximum-age contract fails', async () => {
 const input = branded({officialPriceEvidence: proof({checked_at: iso(-rules.referenceMaxAgeHours * 3600000)})});
 const check = candidate => assert.equal(candidate(input, {now}).eligible, true);
 check(gate);
 const changed = await mutant('now - sourceTime(ref.checked_at ?? ref.observed_at) <= config.referenceMaxAgeHours',
  'now - sourceTime(ref.checked_at ?? ref.observed_at) < config.referenceMaxAgeHours');
 assert.throws(() => check(changed.legalAndBrandSafetyGate), {code: 'ERR_ASSERTION'});
 reject(changed.legalAndBrandSafetyGate(input, {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
});

test('mutation mall flag: string truthiness -> false-flag evidence contract fails', async () => {
 const input = branded({is_mall: 'false', officialPriceEvidence: undefined});
 const check = candidate => reject(candidate(input, {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 check(gate);
 const changed = await mutant('yes(row.is_mall)', 'Boolean(row.is_mall)');
 assert.throws(() => check(changed.legalAndBrandSafetyGate), {code: 'ERR_ASSERTION'});
 assert.equal(changed.legalAndBrandSafetyGate(input, {now}).eligible, true);
});

test('mutation verification: remove verified requirement -> unverified-proof contract fails', async () => {
 const input = branded({officialPriceEvidence: proof({verified: false})});
 const check = candidate => reject(candidate(input, {now}), 'BRAND_PRICE_REFERENCE_REQUIRED');
 check(gate);
 const changed = await mutant('yes(ref.verified) && official(ref)', 'true && official(ref)');
 assert.throws(() => check(changed.legalAndBrandSafetyGate), {code: 'ERR_ASSERTION'});
 assert.equal(changed.legalAndBrandSafetyGate(input, {now}).eligible, true);
});

test('mutation supersession: equal timestamps must not revive an unsafe capture', async () => {
 const safe = row({observed_at: iso(-1)});
 const unsafe = row({observed_at: iso(-1), is_private: true});
 const check = candidate => assert.deepEqual(candidate({records: [safe, unsafe]}, {now}).input.records, []);
 check(gateSafetyInput);
 const changed = await mutant('time(row) <= time(item)', 'time(row) < time(item)');
 assert.throws(() => check(changed.gateSafetyInput), {code: 'ERR_ASSERTION'});
});

test('supersession: product_id and domain aliases -> same identity is suppressed only at its domain', () => {
 const unsafe = {product_id: 'fixture', domain: 'one.test', title: 'fake', observed_at: iso(0)};
 const same = {product_id: 'fixture', domain: 'one.test', title: 'Bình nước', observed_at: iso(-1)};
 const other = {...same, domain: 'two.test'};
 const result = gateSafetyInput({records: [same, other, unsafe]}, {now});
 assert.deepEqual(result.input.records, [other]);
 assert.deepEqual(result.audit.events.map(event => event.reason), ['COUNTERFEIT_SIGNAL', 'SUPERSEDED_BY_UNSAFE_OBSERVATION']);
});

test('publication text: nested private coupon phrase and ordinary text -> exact decisions', () => {
 for (const restriction of ['do not publish', 'not for public', 'private coupon']) {
  reject(gate(row({coupons: [{terms: restriction}]}), {now}), 'PUBLICATION_PROHIBITED');
 }
 const input = row({coupons: [{terms: 'public coupon'}]});
 assert.deepEqual(gate(input, {now}).record, input);
});
}
