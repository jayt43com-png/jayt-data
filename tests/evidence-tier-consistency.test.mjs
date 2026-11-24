import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {checkEvidenceTierConsistency} from '../lib/evidence-tier-consistency.mjs';

const now = Date.parse('2026-11-19T05:00:00Z'), DAY = 86400000;
const iso = days => new Date(now - days * DAY).toISOString();
const item = (patch = {}) => ({id: 'fixture-item', platform: 'shopee', source: 'fixture',
 source_url: 'https://example.test/fixture', observed_at: iso(0), price_vnd: 90000, ...patch});
const history = prices => prices.map((price, index) => item({item_id: 'fixture-item',
 price_vnd: price, observed_at: iso(prices.length - index)}));
const snapshot = items => ({generatedAt: iso(0), shelves: [{id: 'deals', items}]});
const run = items => checkEvidenceTierConsistency(snapshot(items));
const e7 = () => item({evidence_tier: 'E7', price_original: 100000, source_url: 'https://example.test/fixture',
 discountEvidence: {basis: 'SAME_LISTING_SAME_OBSERVATION', listingPrice: 100000,
  salePrice: 90000, source_url: 'https://example.test/fixture', observedAt: iso(0)}});
const examples = {
 E1: () => item({evidence_tier: 'E1', price_history_days: 7, price_history: history(Array(7).fill(100000))}),
 E2: () => item({evidence_tier: 'E2', price_vnd: 99000, price_history_days: 7, price_history: history(Array(7).fill(100000))}),
 E3: () => item({evidence_tier: 'E3', price_history_days: 3, price_history: history(Array(3).fill(100000))}),
 E4: () => item({evidence_tier: 'E4', price_after_coupon: 80000, best_coupon: {
  voucher_id: 'fixture-voucher', code: 'FIXTURE', discount_vnd: 10000, expires_at: iso(-1),
  source: {label: 'fixture', checkedAt: iso(0), goPath: '/go/snapshot-fixture'}}}),
 E7: e7,
};

for (const [tier, create] of Object.entries(examples)) {
 test(`${tier}: đủ trường và bằng chứng -> không báo lỗi`, () => {
  const report = run([create()]);
  assert.deepEqual(report.totals, {items: 1, OVERCLAIM: 0, MISSING_FIELD: 0, without_evidence_tier: 0});
  assert.deepEqual(report.issues, []);
 });
 test(`${tier}: thiếu nguồn -> MISSING_FIELD có tên trường`, () => {
  const report = run([{...create(), source: undefined}]);
  assert.equal(report.totals.MISSING_FIELD, 1);
  assert.ok(report.issues[0].missing_fields.includes('source'));
 });
 test(`${tier}: thiếu giờ quan sát -> MISSING_FIELD không dùng giờ snapshot`, () => {
  const report = run([{...create(), observed_at: undefined}]);
  assert.equal(report.totals.MISSING_FIELD, 1);
  assert.ok(report.issues[0].missing_fields.includes('observed_at/source.checkedAt'));
 });
 test(`${tier}: thiếu giá bán -> MISSING_FIELD không điền giá mặc định`, () => {
  assert.equal(run([{...create(), price_vnd: undefined}]).totals.MISSING_FIELD, 1);
 });
}

for (const tier of ['E5', 'E6', 'E8', 'original']) {
 test(`${tier}: chưa có luật được duyệt -> OVERCLAIM kèm lý do`, () => {
  const report = run([item({evidence_tier: tier})]);
  assert.equal(report.totals.OVERCLAIM, 1);
  assert.equal(report.totals.MISSING_FIELD, 0);
  assert.match(report.issues[0].reasons[0], /UNSUPPORTED_TIER/);
  assert.equal(report.issues[0].allowed_tier, null);
 });
}

for (const tier of ['E5', 'E6']) {
 test(`${tier}: đủ cả lịch sử, mã và hai giá -> vẫn không cấp bậc chưa có luật`, () => {
  const report = run([{...examples.E1(), ...examples.E4(), ...e7(), evidence_tier: tier}]);
  assert.equal(report.totals.OVERCLAIM, 1);
  assert.equal(report.totals.MISSING_FIELD, 0);
  assert.equal(report.issues[0].allowed_tier, 'E1');
  assert.match(report.issues[0].reasons[0], /UNSUPPORTED_TIER/);
 });
}

for (const tier of ['E4', 'E7']) {
 const strong = () => ({...examples.E1(), ...examples[tier]()});
 test(`${tier}: lịch sử E1 và chứng cứ riêng hợp lệ -> không báo vượt bậc`, () => {
  assert.equal(run([strong()]).totals.OVERCLAIM, 0);
  assert.equal(run([strong()]).totals.MISSING_FIELD, 0);
 });
 test(`${tier}: lịch sử E1 nhưng thiếu chứng cứ riêng -> hai loại lỗi`, () => {
  const valid = strong();
  delete valid[tier === 'E4' ? 'best_coupon' : 'discountEvidence'];
  const report = run([valid]);
  assert.equal(report.totals.OVERCLAIM, 1);
  assert.equal(report.totals.MISSING_FIELD, 1);
  assert.equal(report.issues[0].allowed_tier, 'E1');
 });
 test(`${tier}: lịch sử E1 nhưng chứng cứ riêng sai -> OVERCLAIM có lý do`, () => {
  const valid = strong();
  if (tier === 'E4') valid.price_after_coupon--;
  else valid.discountEvidence.basis = 'UNVERIFIED';
  const report = run([valid]);
  assert.equal(report.totals.OVERCLAIM, 1);
  assert.equal(report.totals.MISSING_FIELD, 0);
  assert.match(report.issues[0].reasons.join(' '), /CLAIMED_TIER_NOT_ESTABLISHED/);
 });
 test(`${tier}: lịch sử E1 và mốc chứng cứ lệch một mili giây -> OVERCLAIM`, () => {
  const valid = strong();
  if (tier === 'E4') valid.best_coupon.source.checkedAt = new Date(now - DAY - 1).toISOString();
  else valid.discountEvidence.observedAt = new Date(now - 1).toISOString();
  assert.equal(run([valid]).totals.OVERCLAIM, 1);
 });
}

test('E7: mã E4 hợp lệ không che được chứng cứ hai giá sai -> OVERCLAIM', () => {
 const valid = {...examples.E4(), ...e7()};
 valid.discountEvidence.salePrice--;
 const report = run([valid]);
 assert.equal(report.totals.OVERCLAIM, 1);
 assert.equal(report.totals.MISSING_FIELD, 0);
 assert.equal(report.issues[0].allowed_tier, 'E4');
});

test('đột biến: bỏ kiểm chứng cứ riêng khi có E1 -> phép kiểm bắt được lỗi', async () => {
 const file = new URL('../lib/evidence-tier-consistency.mjs', import.meta.url);
 const original = readFileSync(file, 'utf8');
 const changed = original.replace('&& claimed.tier !== tier', '&& false');
 assert.notEqual(changed, original);
 const module = changed.replace(/from '(\.[^']+)'/g, (_, path) => `from '${new URL(path, file).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
 const valid = {...examples.E1(), ...e7()};
 valid.discountEvidence.salePrice--;
 const verify = check => assert.equal(check(snapshot([valid])).totals.OVERCLAIM, 1);
 verify(checkEvidenceTierConsistency);
 assert.throws(() => verify(mutant.checkEvidenceTierConsistency), assert.AssertionError);
});

test('vượt bậc: dữ liệu E7 ghi E1 -> OVERCLAIM và bậc thật E7', () => {
 const report = run([{...e7(), evidence_tier: 'E1', price_history_days: 0, price_history: []}]);
 assert.equal(report.totals.OVERCLAIM, 1);
 assert.equal(report.issues[0].allowed_tier, 'E7');
 assert.match(report.issues[0].reasons.join(' '), /claimed=E1, allowed=E7/);
});

test('bậc yếu: đủ E1 nhưng ghi E2 -> không gọi là OVERCLAIM', () => {
 assert.equal(run([{...examples.E1(), evidence_tier: 'E2'}]).totals.OVERCLAIM, 0);
});

test('lịch sử: đúng bảy ngày, thiếu một ngày, trùng ngày -> không nâng bậc', () => {
 const valid = examples.E1();
 assert.equal(run([valid]).totals.OVERCLAIM, 0);
 const short = {...valid, price_history_days: 6, price_history: valid.price_history.slice(1)};
 const duplicate = {...valid, price_history: Array(7).fill(valid.price_history[0])};
 assert.equal(run([short]).totals.OVERCLAIM, 1);
 assert.equal(run([duplicate]).totals.OVERCLAIM, 1);
 assert.match(run([duplicate]).issues[0].reasons.join(' '), /HISTORY_DAYS_EXCEED_OBSERVATIONS: 7>1/);
});

test('lịch sử: thiếu số ngày, thiếu mảng, thiếu nguồn hoặc giờ điểm -> MISSING_FIELD', () => {
 const valid = examples.E1();
 for (const patch of [{price_history_days: undefined}, {price_history: undefined},
  {price_history: valid.price_history.map(point => ({...point, source: undefined}))},
  {price_history: valid.price_history.map(point => ({...point, observed_at: undefined}))}]) {
  assert.equal(run([{...valid, ...patch}]).totals.MISSING_FIELD, 1);
 }
});

test('lịch sử: nguồn khác, giá trị 0 hoặc toàn bộ điểm sai -> OVERCLAIM', () => {
 const valid = examples.E1();
 for (const patch of [{source: 'other'}, {price_vnd: 0}, {observed_at: iso(-1)}]) {
  const report = run([{...valid, price_history: valid.price_history.map(point => ({...point, ...patch}))}]);
  assert.equal(report.totals.OVERCLAIM, 1);
 }
});

test('E1: chênh lệch 10000 đúng ngưỡng và thấp hơn một đồng -> đổi bậc đúng luật', () => {
 assert.equal(run([examples.E1()]).totals.OVERCLAIM, 0);
 const report = run([{...examples.E1(), price_vnd: 90001}]);
 assert.equal(report.totals.OVERCLAIM, 1);
 assert.equal(report.issues[0].allowed_tier, 'E2');
});

test('E2: bằng đáy vẫn đúng luật engine, cao hơn đáy -> OVERCLAIM', () => {
 assert.equal(run([{...examples.E2(), price_vnd: 100000}]).totals.OVERCLAIM, 0);
 assert.equal(run([{...examples.E2(), price_vnd: 100001}]).totals.OVERCLAIM, 1);
});

test('E3: chỉ hai ngày hoặc hồi giá sau tăng đột biến -> OVERCLAIM', () => {
 assert.equal(run([{...examples.E3(), price_history_days: 2,
  price_history: history([100000, 100000])}]).totals.OVERCLAIM, 1);
 assert.equal(run([{...examples.E3(), price_history: history([90000, 90000, 150000])}]).totals.OVERCLAIM, 1);
});

test('E4: thiếu từng trường bắt buộc của mã -> MISSING_FIELD', () => {
 const valid = examples.E4();
 for (const field of ['voucher_id', 'code', 'discount_vnd', 'expires_at', 'source']) {
  assert.equal(run([{...valid, best_coupon: {...valid.best_coupon, [field]: undefined}}]).totals.MISSING_FIELD, 1);
 }
 assert.equal(run([{...valid, price_after_coupon: undefined}]).totals.MISSING_FIELD, 1);
});

test('E4: sai giá sau mã, nguồn kiểm đúng 24 giờ và mã hết hạn đúng mốc -> kiểm đúng biên', () => {
 const valid = examples.E4();
 assert.equal(run([{...valid, price_after_coupon: 79999}]).totals.OVERCLAIM, 1);
 const checked = checkedAt => ({...valid, best_coupon: {...valid.best_coupon,
  source: {...valid.best_coupon.source, checkedAt}}});
 assert.equal(run([checked(iso(1))]).totals.OVERCLAIM, 0);
 assert.equal(run([checked(new Date(now - DAY - 1).toISOString())]).totals.OVERCLAIM, 1);
 assert.equal(run([{...valid, best_coupon: {...valid.best_coupon, expires_at: iso(0)}}]).totals.OVERCLAIM, 1);
});

test('E7: thiếu giá tham chiếu hoặc chứng cứ hai giá -> MISSING_FIELD', () => {
 for (const patch of [{price_original: undefined}, {discountEvidence: undefined}])
  assert.equal(run([{...e7(), ...patch}]).totals.MISSING_FIELD, 1);
});

test('E7: giá tham chiếu bằng giá bán, sai nguồn hoặc giờ chứng cứ -> OVERCLAIM', () => {
 const valid = e7();
 assert.equal(run([{...valid, price_original: valid.price_vnd}]).totals.OVERCLAIM, 1);
 for (const patch of [{source_url: 'https://example.test/other'}, {observedAt: iso(1)}, {salePrice: 89999}])
  assert.equal(run([{...valid, discountEvidence: {...valid.discountEvidence, ...patch}}]).totals.OVERCLAIM, 1);
});

test('snapshot v1: source.checkedAt và sparkline thật -> E1 đúng, không tự tạo chứng cứ E7', () => {
 const valid = examples.E1();
 const projected = {...valid, observed_at: undefined, price_vnd: undefined, priceVnd: valid.price_vnd,
  source: {label: 'fixture', checkedAt: iso(0), goPath: '/go/snapshot-fixture'}, price_history: undefined,
  sparkline: valid.price_history.map(point => ({price_vnd: point.price_vnd, source: point.source,
   observed_at: point.observed_at, goPath: '/go/snapshot-fixture'}))};
 assert.equal(run([projected]).totals.OVERCLAIM, 0);
 assert.equal(run([projected]).totals.MISSING_FIELD, 0);
 const report = run([{...projected, evidence_tier: 'E7', price_original: 100000, sparkline: undefined}]);
 assert.equal(report.totals.MISSING_FIELD, 1);
 assert.ok(report.issues[0].missing_fields.includes('discountEvidence.basis'));
});

test('mốc quan sát: không lấy giờ refresh thay giờ sai, đúng 72 giờ và quá một mili giây -> theo engine', () => {
 const valid = e7();
 assert.equal(checkEvidenceTierConsistency(snapshot([valid]), {now: now + 3 * DAY}).totals.OVERCLAIM, 0);
 assert.equal(checkEvidenceTierConsistency(snapshot([valid]), {now: now + 3 * DAY + 1}).totals.OVERCLAIM, 1);
 const report = run([{...valid, observed_at: 'invalid', source: {label: 'fixture', checkedAt: iso(0)}}]);
 assert.equal(report.totals.MISSING_FIELD, 1);
});

test('snapshot rỗng và không có evidence_tier -> đếm riêng, không bịa bậc', () => {
 assert.deepEqual(run([]).totals, {items: 0, OVERCLAIM: 0, MISSING_FIELD: 0, without_evidence_tier: 0});
 const report = run([item(), null, item({evidence_tier: ''})]);
 assert.equal(report.totals.items, 3);
 assert.equal(report.totals.without_evidence_tier, 3);
 assert.deepEqual(report.issues, []);
});

test('theo sàn: gom TikTok và đếm mỗi item một lần cho từng loại lỗi', () => {
 const report = run([examples.E1(), {...e7(), platform: 'lazada', source: undefined, observed_at: undefined},
  item({platform: ' TIKTOK ', evidence_tier: 'E5'}), item({platform: 'tiktokshop'})]);
 assert.deepEqual(report.platforms.map(row => [row.platform, row.items, row.OVERCLAIM, row.MISSING_FIELD]),
  [['lazada', 1, 1, 1], ['shopee', 1, 0, 0], ['tiktokshop', 2, 1, 0]]);
 assert.equal(report.totals.items, report.platforms.reduce((sum, row) => sum + row.items, 0));
});

test('chỉ kệ deals và không sửa đầu vào -> giữ dữ liệu nguyên vẹn', () => {
 const input = snapshot([examples.E1(), {...e7(), source: undefined}]);
 input.shelves.push({id: 'books', items: [item({evidence_tier: 'E5'})]});
 const before = structuredClone(input);
 checkEvidenceTierConsistency(input);
 assert.deepEqual(input, before);
});

test('mọi phần tử sai: 1000 item -> xử lý hết, không dừng ở lỗi đầu', () => {
 const items = Array.from({length: 1000}, (_, i) => item({id: `fixture-${i}`, evidence_tier: 'E6'}));
 const report = run(items);
 assert.equal(report.totals.OVERCLAIM, items.length);
 assert.equal(report.issues.length, items.length);
});

test('đầu vào hoặc đồng hồ sai -> lỗi rõ ràng, không giả thành snapshot rỗng', () => {
 for (const input of [null, {}, {shelves: [{id: 'deals'}]}])
  assert.throws(() => checkEvidenceTierConsistency(input, {now}), /EVIDENCE_SNAPSHOT_INVALID/);
 assert.throws(() => checkEvidenceTierConsistency(snapshot([]), {now: 'bad'}), /EVIDENCE_CLOCK_INVALID/);
});

test('lệnh độc lập: đọc snapshot hiện tại -> báo đúng kết quả và không ghi snapshot', () => {
 const file = fileURLToPath(new URL('../src/site-snapshot.json', import.meta.url));
 const script = fileURLToPath(new URL('../lib/evidence-tier-consistency.mjs', import.meta.url));
 const before = readFileSync(file, 'utf8');
 const expected = checkEvidenceTierConsistency(JSON.parse(before));
 const child = spawnSync(process.execPath, [script, file], {encoding: 'utf8'});
 assert.equal(child.status, expected.totals.OVERCLAIM || expected.totals.MISSING_FIELD ? 1 : 0, child.stderr);
 assert.deepEqual(JSON.parse(child.stdout), expected);
 assert.equal(readFileSync(file, 'utf8'), before);
 const invalid = spawnSync(process.execPath, [script, file + '.missing'], {encoding: 'utf8'});
 assert.equal(invalid.status, 1);
 assert.match(invalid.stderr, /ENOENT/);
});
