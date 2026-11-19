import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {
 QL_02_TEXT,
 DATA_RULE_IDS,
 checkItemRules,
 checkSnapshotDataRules,
 formatDataRuleReport,
} from '../lib/data-rule-gate.mjs';

const NOW = Date.parse('2026-11-18T12:00:00+07:00');
const HOUR = 3600000;
const DAY = 24 * HOUR;
const isoAt = ms => new Date(ms).toISOString();

function makeValidItem(overrides = {}) {
 return {
  id: 'shopee:sp-001',
  rank: 1,
  title: 'Tai nghe Baseus Bowie',
  platform: 'shopee',
  priceVnd: 299000,
  evidence_tier: 'E2',
  goPath: '/go/snapshot-sp-001?b=deal_card&p=shopee',
  source: {
   label: 'shopee.vn',
   checkedAt: isoAt(NOW - 2 * HOUR),
   goPath: '/go/snapshot-sp-001?b=deal_card&p=shopee',
  },
  expiresAt: isoAt(NOW + 24 * HOUR),
  ...overrides,
 };
}

test('1. đủ điều kiện: item hợp lệ đạt cổng QL-02', () => {
 const res = checkItemRules(makeValidItem(), {now: NOW});
 assert.equal(res.passed, true);
 assert.equal(res.violations.length, 0);
 assert.equal(res.platform, 'shopee');
});

test('2. thiếu trường: thiếu title và source.label bị gắn QL02_REQUIRED_FIELDS', () => {
 const item = makeValidItem({
  title: '',
  source: {checkedAt: isoAt(NOW - HOUR), goPath: '/go/snapshot-sp-002?b=deal&p=shopee'},
 });
 const res = checkItemRules(item, {now: NOW});
 assert.equal(res.passed, false);
 assert.ok(res.rule_ids.includes(DATA_RULE_IDS.REQUIRED_FIELDS));
});

test('giá bắt buộc: món có giá dương, mã và quán có thể ghi giá chưa biết', () => {
 const item = makeValidItem();
 for (const [shelfId, priceVnd] of [['deals', 1], ['vouchers-shopee', null], ['danang-places', null]]) {
  const result = checkItemRules({...item, priceVnd}, {now: NOW, shelfId});
  assert.deepEqual(result.rule_ids, []);
 }
});

test('giá bắt buộc: thiếu, bằng không hoặc sai kiểu -> đếm đủ trên kệ', () => {
 const items = [undefined, null, 0, -1, '1000', Infinity].map((priceVnd, index) =>
  makeValidItem({id: `shopee:gia-${index}`, priceVnd}));
 delete items[0].priceVnd;
 const summary = checkSnapshotDataRules({shelves: [{id: 'deals', items}]}, {now: NOW});
 assert.equal(summary.byRule[DATA_RULE_IDS.REQUIRED_FIELDS], items.length);
 assert.equal(summary.byPlatform.shopee.byRule[DATA_RULE_IDS.REQUIRED_FIELDS], items.length);
 assert.ok(summary.items.every(result => result.violations[0].message.includes('priceVnd')));
});

test('3. giá quá hạn: thời gian kiểm quá 72 giờ hoặc expiresAt đã hết hạn', () => {
 const staleChecked = makeValidItem({
  id: 'lazada:lz-001',
  platform: 'lazada',
  source: {
   label: 'lazada.vn',
   checkedAt: isoAt(NOW - 73 * HOUR),
   goPath: '/go/snapshot-lz-001?b=deal&p=lazada',
  },
  goPath: '/go/snapshot-lz-001?b=deal&p=lazada',
 });
 const resStale = checkItemRules(staleChecked, {now: NOW});
 assert.equal(resStale.passed, false);
 assert.ok(resStale.rule_ids.includes(DATA_RULE_IDS.PRICE_AGE));

 const expiredItem = makeValidItem({
  id: 'tiki:tk-001',
  platform: 'tiki',
  expiresAt: isoAt(NOW - 60000),
 });
 const resExpired = checkItemRules(expiredItem, {now: NOW});
 assert.equal(resExpired.passed, false);
 assert.ok(resExpired.rule_ids.includes(DATA_RULE_IDS.PRICE_AGE));
});

test('4. tier thấp: evidence_tier E7 thấp hơn mức tối thiểu E4', () => {
 const lowTier = makeValidItem({evidence_tier: 'E7'});
 const res = checkItemRules(lowTier, {now: NOW});
 assert.equal(res.passed, false);
 assert.ok(res.rule_ids.includes(DATA_RULE_IDS.EVIDENCE_TIER));
});

test('5. /go thiếu b: đường dẫn /go thiếu tham số b bị bắt đúng rule_id', () => {
 const missingB = makeValidItem({
  goPath: '/go/snapshot-sp-003?p=shopee',
  source: {
   label: 'shopee.vn',
   checkedAt: isoAt(NOW - HOUR),
   goPath: '/go/snapshot-sp-003?p=shopee',
  },
 });
 const res = checkItemRules(missingB, {now: NOW});
 assert.equal(res.passed, false);
 assert.ok(res.rule_ids.includes(DATA_RULE_IDS.GO_MISSING_B));
 assert.equal(res.rule_ids.includes(DATA_RULE_IDS.GO_MISSING_P), false);
});

test('6. /go thiếu p: đường dẫn /go thiếu tham số p bị bắt đúng rule_id', () => {
 const missingP = makeValidItem({
  goPath: '/go/snapshot-sp-004?b=card',
  source: {
   label: 'shopee.vn',
   checkedAt: isoAt(NOW - HOUR),
   goPath: '/go/snapshot-sp-004?b=card',
  },
 });
 const res = checkItemRules(missingP, {now: NOW});
 assert.equal(res.passed, false);
 assert.ok(res.rule_ids.includes(DATA_RULE_IDS.GO_MISSING_P));
 assert.equal(res.rule_ids.includes(DATA_RULE_IDS.GO_MISSING_B), false);
});

test('7. ứng viên lịch sử Shopee/TikTok: bị gắn QL02_HISTORICAL_CANDIDATE và đếm đúng theo sàn', () => {
 const shopeeHist = makeValidItem({
  id: 'shopee:hist-1',
  platform: 'shopee',
  historical: true,
 });
 const tiktokHist = makeValidItem({
  id: 'tiktokshop:hist-2',
  platform: 'tiktokshop',
  commerceObservation: {referenceOnly: true},
  goPath: '/go/snapshot-tt-002?b=card&p=tiktokshop',
  source: {
   label: 'tiktok.com',
   checkedAt: isoAt(NOW - HOUR),
   goPath: '/go/snapshot-tt-002?b=card&p=tiktokshop',
  },
 });
 const current = {...tiktokHist, id: 'tiktokshop:live', commerceObservation: {referenceOnly: false}};
 const summary = checkSnapshotDataRules([shopeeHist, tiktokHist, current], {now: NOW});
 assert.equal(summary.total, 3);
 assert.equal(summary.passed, 1);
 assert.equal(summary.byRule[DATA_RULE_IDS.HISTORICAL_CANDIDATE], 2);
 assert.equal(summary.byPlatform.shopee.failed, 1);
 assert.equal(summary.byPlatform.tiktokshop.failed, 1);
});

test('8. quán Đà Nẵng: miễn evidence_tier, dùng hạn 90 ngày và kiểm /go có b, p', () => {
 const validVenue = {
  id: 'danang:quan-1a',
  rank: 1,
  title: 'Mì Quảng 1A Hải Phòng',
  platform: 'danang',
  venueId: 'dn-mi-quang-1a',
  priceVnd: null,
  goPath: '/go/snapshot-dn-1a?b=venue_card&p=danang',
  source: {
   label: 'danang-venues',
   checkedAt: isoAt(NOW - 30 * DAY),
   goPath: '/go/snapshot-dn-1a?b=venue_card&p=danang',
  },
  expiresAt: isoAt(NOW + 10 * DAY),
 };
 const passRes = checkItemRules(validVenue, {now: NOW, shelfId: 'danang-places'});
 assert.equal(passRes.passed, true);
 assert.equal(passRes.venue, true);

 const staleVenue = {
  ...validVenue,
  id: 'danang:quan-cu',
  source: {
   ...validVenue.source,
   checkedAt: isoAt(NOW - 91 * DAY),
  },
 };
 const failRes = checkItemRules(staleVenue, {now: NOW, shelfId: 'danang-places'});
 assert.equal(failRes.passed, false);
 assert.ok(failRes.rule_ids.includes(DATA_RULE_IDS.PRICE_AGE));
});

test('9. tổng hợp snapshot: chỉ kiểm, không loại item và đếm đúng theo rule_id và theo sàn', () => {
 const okShopee = makeValidItem({id: 'shopee:ok-1', platform: 'shopee'});
 const badShopee = makeValidItem({id: 'shopee:bad-1', platform: 'shopee', evidence_tier: 'E7'});
 const okTiki = makeValidItem({
  id: 'tiki:ok-1',
  platform: 'tiki',
  goPath: '/go/snapshot-tk-1?b=card&p=tiki',
  source: {
   label: 'tiki.vn',
   checkedAt: isoAt(NOW - HOUR),
   goPath: '/go/snapshot-tk-1?b=card&p=tiki',
  },
 });
 const snapshot = {
  shelves: [
   {id: 'deals', items: [okShopee, badShopee, okTiki]},
  ],
 };

 const summary = checkSnapshotDataRules(snapshot, {now: NOW});
 assert.equal(snapshot.shelves[0].items.length, 3);
 assert.equal(summary.total, 3);
 assert.equal(summary.passed, 2);
 assert.equal(summary.failed, 1);
 assert.equal(summary.byRule[DATA_RULE_IDS.EVIDENCE_TIER], 1);
 assert.equal(summary.byPlatform.shopee.total, 2);
 assert.equal(summary.byPlatform.shopee.passed, 1);
 assert.equal(summary.byPlatform.shopee.passRate, 0.5);
 assert.equal(summary.byPlatform.tiki.passRate, 1);
});

test('10. snapshot rỗng và nguyên văn QL-02: không chia 0/0 hay NaN%', () => {
 const ideas = readFileSync(new URL('../docs-argon/SO_Y_TUONG_CHU_TICH.md', import.meta.url), 'utf8');
 assert.equal(QL_02_TEXT, ideas.match(/^\| QL-02 \|.*$/m)?.[0]);

 const emptySummary = checkSnapshotDataRules({shelves: [{id: 'deals', items: []}]}, {now: NOW});
 assert.equal(emptySummary.total, 0);
 assert.equal(emptySummary.passRate, null);
 const report = formatDataRuleReport(emptySummary);
 assert.ok(report.includes('chua do duoc (0 bản ghi)') || report.includes('chưa đo được (0 bản ghi)'));
 assert.equal(report.includes('NaN'), false);
});

test('thống kê theo sàn: khóa trùng thuộc tính object -> đếm độc lập', () => {
 const platforms = ['constructor', '__proto__', 'shopee', '__proto__'];
 const items = platforms.map(platform => Object.freeze(makeValidItem({platform})));
 const summary = checkSnapshotDataRules(Object.freeze(items), {now: NOW});
 for (const platform of new Set(platforms)) {
  assert.equal(Object.hasOwn(summary.byPlatform, platform), true);
  assert.equal(summary.byPlatform[platform].total, platforms.filter(value => value === platform).length);
  assert.equal(summary.byPlatform[platform].passRate, 1);
 }
});

test('đường nguồn: đường mua hợp lệ vẫn phát hiện nguồn thiếu tham số', () => {
 const item = makeValidItem();
 for (const [query, expected] of [
  ['b=card&p=shopee', []],
  ['p=shopee', [DATA_RULE_IDS.GO_MISSING_B]],
  ['b=card', [DATA_RULE_IDS.GO_MISSING_P]],
  ['b=%20&p=', [DATA_RULE_IDS.GO_MISSING_B, DATA_RULE_IDS.GO_MISSING_P]],
 ]) {
  const source = {...item.source, goPath: '/go/snapshot-source?' + query};
  assert.deepEqual(checkItemRules({...item, source}, {now: NOW}).rule_ids, expected);
 }
});

test('đường nguồn và đường mua: thiếu một đường vẫn báo thiếu trường', () => {
 const item = makeValidItem();
 for (const missing of [{goPath: null}, {source: {...item.source, goPath: null}}]) {
  assert.deepEqual(checkItemRules({...item, ...missing}, {now: NOW}).rule_ids, [DATA_RULE_IDS.REQUIRED_FIELDS]);
 }
});

test('đường affiliate: URL ngoài, đường sai và kệ toàn lỗi được đếm theo item', () => {
 const paths = [
  'https://shopee.vn/go/snapshot-sp-001?b=card&p=shopee',
  '//shopee.vn/go/snapshot-sp-001?b=card&p=shopee',
  '/go-snapshot-sp-001?b=card&p=shopee',
  '/go/?b=card&p=shopee',
 ];
 const items = paths.map((goPath, index) => {
  const item = makeValidItem({id: 'shopee:bad-' + index, goPath});
  return {...item, source: {...item.source, goPath}};
 });
 const summary = checkSnapshotDataRules(items, {now: NOW});
 assert.equal(summary.items.length, items.length);
 assert.equal(summary.byPlatform.shopee.passRate, 0);
 for (const ruleId of [DATA_RULE_IDS.GO_MISSING_B, DATA_RULE_IDS.GO_MISSING_P]) {
  assert.equal(summary.byRule[ruleId], items.length);
  assert.equal(summary.byPlatform.shopee.byRule[ruleId], items.length);
 }
});

test('tuổi giá và bậc bằng chứng: sát ngưỡng, quá ngưỡng 1 ms và hết hạn đúng lúc kiểm', () => {
 const item = makeValidItem({evidence_tier: 'E4'});
 const atLimit = {...item, source: {...item.source, checkedAt: isoAt(NOW - 72 * HOUR)}};
 assert.deepEqual(checkItemRules(atLimit, {now: NOW}).rule_ids, []);
 assert.deepEqual(checkItemRules(atLimit, {now: NOW + 1}).rule_ids, [DATA_RULE_IDS.PRICE_AGE]);
 assert.deepEqual(checkItemRules({...item, expiresAt: isoAt(NOW)}, {now: NOW}).rule_ids, [DATA_RULE_IDS.PRICE_AGE]);
});

test('báo cáo dòng lệnh: dùng giờ tạo snapshot và in tỷ lệ của từng sàn có bản ghi', () => {
 const gate = fileURLToPath(new URL('../lib/data-rule-gate.mjs', import.meta.url));
 const fixture = fileURLToPath(new URL('../fixtures/dashboard/site-snapshot.json', import.meta.url));
 const snapshot = JSON.parse(readFileSync(fixture, 'utf8'));
 const expected = checkSnapshotDataRules(snapshot, {now: Date.parse(snapshot.generatedAt)});
 const stdout = execFileSync(process.execPath, [gate, fixture], {encoding: 'utf8'});
 assert.ok(expected.total > 0);
 const checkedAt = new Date(snapshot.generatedAt).toISOString();
 assert.equal(stdout.trim(), `Mốc kiểm: ${checkedAt}\n${formatDataRuleReport(expected)}`);
});
