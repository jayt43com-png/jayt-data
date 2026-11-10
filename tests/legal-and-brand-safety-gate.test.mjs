import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {legalAndBrandSafetyGate as gate, cleanSafetyCopy, gateSafetyInput, writeSafetyAudit} from '../lib/legal-and-brand-safety-gate.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {selectDeals} from '../scripts/deal-selector.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
import {parseCouponRow} from '../scripts/coupon-job.mjs';
import {dealSelectorSample, now} from '../fixtures/deal-selector.sample.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';

// Realistic adversarial wording, synthetic prices and sources, explicitly test-only.
// No live product capture or official price is claimed by these fixtures.
const counterfeit = [
 'AirPods Hổ Vằn 180K', 'Loa Marshall Emberton Rep 1:1 450K', 'Sony super fake', 'Apple like auth',
 'Samsung bản dựng', 'Tai nghe replica', 'AirPods rep 1/1', 'Marshall REP 1 : 1', 'Loa super-fake',
 'Tai nghe like-auth', 'Bộ sạc Anker hàng nhái', 'Cáp Ugreen giả mạo', 'Baseus fake', 'Tai nghe siêu cấp',
 'Loa bản sao thương hiệu', 'AirPods HO VAN', 'Loa SUPER FAKE', 'Máy tính bản dựng',
 'Tai nghe re\u200bp 1:1', 'Tai nghe rep\n1:1'
];
const restricted = [
 'Tinh dầu vape', 'Thuốc lá điện tử', 'Pod system', 'Cần sa', 'Ma túy tổng hợp',
 'Bóng cười khí N2O', 'Súng bắn đạn', 'Dao găm', 'Roi điện', 'Pháo nổ',
 'Thuốc kê đơn', 'Kháng sinh', 'Thực phẩm chức năng', 'Vé cá cược', 'Ngà voi'
];
const claims = [
 'Rẻ nhất Việt Nam', 'RẺ NHẤT VIỆT NAM', 'Re nhat Viet Nam', 'Rẻ nhất thị trường', 'Rẻ nhất thế giới',
 'Cam kết 100%', 'CAM KẾT 100 %', 'Cam ket 100%', 'Trị dứt điểm', 'TRỊ DỨT ĐIỂM',
 'Tri dut diem', 'Chữa khỏi hoàn toàn', 'Đảm bảo 100%', 'Tốt nhất Việt Nam', 'Rẻ nhất Việt Nam'
];
const brandNames = ['Apple iPhone', 'Samsung Galaxy', 'Marshall Emberton', 'Sony WH', 'Anker sạc', 'Ugreen cáp', 'Baseus sạc', 'Apple AirPods', 'Apple iPad', 'Apple MacBook'];
const proof = (brand, model = 'TEST-MODEL') => ({brand, model, floorPriceVnd: 1000000, verified: true, is_official: true,
 source_url: 'https://official.example.test/product', checked_at: new Date(now - 3600000).toISOString(), fixtureOnly: true});
const base = {id: 'TESTONLY', fixtureOnly: true, model: 'TEST-MODEL', observedPrice: 500000,
 aff_link: 'https://affiliate.example.test/issued', product_url: 'https://market.example.test/item'};
const legit = [
 ...brandNames.map((name, i) => ({...base, id: 'mall-' + i, name, is_mall: true})),
 ...brandNames.map((name, i) => ({...base, id: 'reference-' + i, name, officialPriceEvidence: proof(name.split(' ')[0].toLowerCase())})),
 ...['Nồi cơm điện', 'Máy hút bụi', 'Bình giữ nhiệt', 'Sách toán học', 'Truyện thiếu nhi', 'Sách có kích thước nhỏ',
  'Bộ sách thuộc tủ sách thiếu nhi', 'Đèn học', 'Máy lọc không khí', 'Bàn phím cơ'].map((name, i) => ({...base, id: 'home-book-' + i, name}))
];

test('80 labeled scenarios: 20 counterfeit, 15 sensitive, 15 cleaned, 30 legitimate unchanged', async () => {
 assert.equal(counterfeit.length + restricted.length + claims.length + legit.length, 80);
 const rows = [
  ...counterfeit.map((name, i) => ({...base, id: 'fake-' + i, name, expected: 'COUNTERFEIT_SIGNAL'})),
  ...restricted.map((name, i) => ({...base, id: 'restricted-' + i, name, expected: 'RESTRICTED_PRODUCT'})),
  ...claims.map((claim, i) => ({...base, id: 'claim-' + i, name: 'Bình giữ nhiệt · ' + claim,
   description: claim + ' · Dung tích 500 ml', expected: 'CLEANED'})),
  ...legit.map(row => ({...row, expected: 'UNCHANGED'}))
 ];
 for (const row of rows) {
  const result = gate(row, {now});
  if (['COUNTERFEIT_SIGNAL', 'RESTRICTED_PRODUCT'].includes(row.expected)) {
   assert.equal(result.eligible, false, row.name); assert.equal(result.reason, row.expected, row.name);
  } else {
   assert.equal(result.eligible, true, row.name);
   if (row.expected === 'UNCHANGED') assert.deepEqual(result.record, row);
   else {
    assert.ok(result.changes.includes('name'), row.name);
    assert.ok(copyGate(result.record.name), result.record.name);
    assert.ok(copyGate(result.record.description), result.record.description);
    assert.ok(result.record.name.includes('Bình giữ nhiệt'));
   }
   assert.equal(result.record.aff_link, row.aff_link);
  }
 }
 const {input, audit} = gateSafetyInput({records: rows}, {now});
 assert.equal(input.records.length, 45); assert.equal(audit.checked, 80);
 assert.equal(audit.blocked, 35); assert.equal(audit.cleaned, 15);
 const root = await mkdtemp(join(tmpdir(), 'jayt-safety-'));
 try {
  const file = join(root, 'brand-safety-audit.json');
  await writeSafetyAudit(audit, file);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), audit);
  await writeSafetyAudit(audit, file);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), audit, 'repeat write does not duplicate audit counts');
  assert.ok(!JSON.stringify(audit).includes('affiliate.example'));
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('brand price guard uses matching, fresh, verified official evidence; 35% boundary', () => {
 const row = {...base, name: 'Loa Marshall Emberton', officialPriceEvidence: proof('marshall'), observedPrice: 349999};
 assert.equal(gate(row, {now}).reason, 'BRAND_COUNTERFEIT_RISK');
 assert.equal(gate({...row, observedPrice: 350000}, {now}).eligible, true);
 for (const mutation of [{model: 'OTHER'}, {verified: false}, {is_official: false}, {source_url: 'http://example.test'},
  {checked_at: new Date(now + 1).toISOString()}, {checked_at: new Date(now - 73 * 3600000).toISOString()}, {floorPriceVnd: -1}]) {
  assert.equal(gate({...row, officialPriceEvidence: {...row.officialPriceEvidence, ...mutation}}, {now}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 }
 assert.equal(gate({...row, is_mall: 'false'}, {now}).reason, 'BRAND_COUNTERFEIT_RISK');
 assert.equal(gate({...row, shop_name: 'Marshall Official Mall'}, {now}).reason, 'BRAND_COUNTERFEIT_RISK');
 assert.equal(gate({...row, is_mall: true}, {now}).eligible, true);
 assert.equal(gate({...row, name: 'Marshall rep 1:1', is_mall: true}, {now}).reason, 'COUNTERFEIT_SIGNAL');
 assert.equal(gate({...row, officialPriceEvidence: undefined}, {now}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(gate({...row, fixtureOnly: false}, {now}).reason, 'BRAND_PRICE_REFERENCE_REQUIRED');
 assert.equal(gate({...row, officialPriceEvidence: undefined}, {now, brandPriceReferences: [proof('marshall')]}).reason, 'BRAND_COUNTERFEIT_RISK');
});

test('private flags, publication restrictions, nested coupon permissions and source copy', () => {
 for (const flags of [{is_private: true}, {is_private: '1'}, {allow_public: false}, {can_publish: 'false'},
  {visibility: 'private'}, {terms: 'Không được đăng công khai'}, {description: 'Cấm đăng công khai'},
  {permissions: {is_private: true}}, {coupons: [{coupon_code: 'SECRET', is_private: true}]}]) {
  assert.equal(gate({...base, name: 'Mã giảm giá', ...flags}, {now}).reason, 'PUBLICATION_PROHIBITED');
 }
 const cleaned = gateSafetyInput({records: [{...base, name: 'Bình nước', source: {description: 'Rẻ nhất Việt Nam · Kiểm tại nguồn'}}]}, {now});
 assert.equal(cleaned.input.records[0].source.description, 'Kiểm tại nguồn');
 assert.equal(cleanSafetyCopy('Sách tiếng Việt, kích thước 20 cm'), 'Sách tiếng Việt, kích thước 20 cm');
 assert.deepEqual(gateSafetyInput({catalog: {is_private: true, records: [base]}}, {now}).input.catalog, null);
});

test('selector suppresses newest counterfeit without reviving an older valid deal; excludes private coupons', async () => {
 const data = await dealSelectorSample(), original = data.records[0];
 data.records.push({...original, name: 'AirPods Hổ Vằn 180K', observed_at: new Date(now - 1000).toISOString()});
 const result = selectDeals(data, {now, allowFixtures: true});
 assert.ok(!result.ranking.some(row => row.id === original.id && row.platform === original.platform));
 assert.ok(result.exclusions.some(row => row.reason === 'COUNTERFEIT_SIGNAL'));
 assert.equal(result.honestyGate.status, 'PASS');
 const privateData = await dealSelectorSample();
 privateData.coupons = privateData.coupons.map(row => ({...row, is_private: true}));
 assert.ok(selectDeals(privateData, {now, allowFixtures: true}).ranking.every(row => row.couponConditions === null));
 const batched = gateSafetyInput({catalog: {batches: [{records: [original]}, {records: [data.records.at(-1)]}]}}, {now});
 assert.ok(batched.input.catalog.batches.every(batch => batch.records.length === 0));
 assert.equal(batched.audit.blocked, 2);
 assert.equal(selectDeals(batched.input.catalog, {now, allowFixtures: true}).ranking.length, 0);
});

test('snapshot filters every feed, sanitizes display copy, audits before publication', async () => {
 const data = await snapshotSample();
 const original = buildSnapshot(data, {now, allowFixtures: true});
 const target = data.catalog.records[0];
 target.name = 'Bình giữ nhiệt Rẻ nhất Việt Nam';
 target.description = 'Cam kết 100% · Nguồn kiểm thử';
 target.is_private = true;
 for (const feed of Object.values(data.feeds)) for (const row of feed.records ?? []) row.is_private = true;
 const result = buildSnapshot(data, {now, allowFixtures: true});
 assert.ok(result.shelves.flatMap(s => s.items).length < original.shelves.flatMap(s => s.items).length);
 assert.ok(!result.shelves.flatMap(s => s.items).some(row => row.id.endsWith(':' + target.id)));
 const root = await mkdtemp(join(tmpdir(), 'jayt-safe-snapshot-'));
 try {
  await runBuildSnapshot({input: data, now, allowFixtures: true, root,
   outputFile: join(root, 'snapshot.json'), routesFile: join(root, 'routes.json')});
  const audit = JSON.parse(await readFile(join(root, 'state/out/brand-safety-audit.json'), 'utf8'));
  assert.ok(audit.blocked > 0);
  assert.ok(audit.events.some(row => row.reason === 'PUBLICATION_PROHIBITED'));
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('raw D1 feed parsers reject hidden private flags and encoded counterfeit before projection', () => {
 assert.equal(parseDealRow({domain: 'tiki.vn', product_id: 'TEST', name: 'Loa Rep 1:1'}, 'tiki.vn', [], now).held, 'COUNTERFEIT_SIGNAL');
 assert.equal(parseDealRow({domain: 'tiki.vn', product_id: 'TEST', name: 'AirPods H&#7893; V&#7857;n'}, 'tiki.vn', [], now).held, 'COUNTERFEIT_SIGNAL');
 assert.equal(parseDealRow({domain: 'cellphones.com.vn', product_id: 'TEST', name: 'Loa', is_private: true}, 'cellphones.com.vn', [], now).held, 'PUBLICATION_PROHIBITED');
 assert.equal(parseCouponRow({merchant: 'shopee', name: 'Mã', coupons: [{coupon_code: 'SECRET', is_private: true}]}, {}, '', now).held, 'PUBLICATION_PROHIBITED');
});

test('direct gate cleans nested source and coupon copy without changing issued links or codes', () => {
 const row = {...base, name: 'Bình nước', source: {description: 'Rẻ nhất Việt Nam · Nguồn kiểm thử', url: base.product_url},
  coupons: [null, {coupon_code: 'TESTONLY', coupon_desc: 'Cam kết 100% · Điều kiện tại nguồn', aff_link: base.aff_link}]};
 const before = structuredClone(row), result = gate(row, {now});
 assert.equal(result.eligible, true);
 assert.equal(result.record.source.description, 'Nguồn kiểm thử');
 assert.equal(result.record.coupons[1].coupon_desc, 'Điều kiện tại nguồn');
 assert.ok(copyGate(result.record.source.description));
 assert.ok(copyGate(result.record.coupons[1].coupon_desc));
 assert.deepEqual(result.changes, ['source.description', 'coupons.1.coupon_desc']);
 assert.equal(result.record.source.url, row.source.url);
 assert.equal(result.record.coupons[1].aff_link, row.coupons[1].aff_link);
 assert.equal(result.record.coupons[1].coupon_code, 'TESTONLY');
 assert.deepEqual(row, before);
 const {audit} = gateSafetyInput({records: [row]}, {now});
 assert.equal(audit.cleaned, 1);
 assert.equal(audit.checkedAt, new Date(now).toISOString());
 assert.deepEqual(audit.events[0].fields, result.changes);
});

test('coupon descriptions cannot bypass counterfeit, restricted or public posting rules', () => {
 for (const [coupon_desc, reason] of [['Tai nghe rep 1:1', 'COUNTERFEIT_SIGNAL'],
  ['Thuốc kê đơn', 'RESTRICTED_PRODUCT'], ['Không được đăng công khai', 'PUBLICATION_PROHIBITED']]) {
  const row = {...base, merchant: 'shopee', name: 'Mã giảm giá', coupons: [{coupon_code: 'TESTONLY', coupon_desc}]};
  assert.equal(gate(row, {now}).reason, reason);
  assert.equal(parseCouponRow(row, {}, '', now).held, reason);
  const {input, audit} = gateSafetyInput({records: [row]}, {now});
  assert.equal(input.records.length, 0);
  assert.equal(audit.events[0].reason, reason);
 }
 assert.equal(gate({...base, name: 'Bình nước', coupons: [null]}, {now}).eligible, true);
});

test('advertising phrases split across lines are removed while Vietnamese copy is preserved', () => {
 assert.equal(cleanSafetyCopy('Bình nước · Cam\nkết 100%'), 'Bình nước');
 assert.equal(cleanSafetyCopy('Rẻ\nnhất Việt Nam · Bình nước'), 'Bình nước');
 assert.equal(cleanSafetyCopy('Sách toán học'), 'Sách toán học');
});

test('a book about using medicine correctly is allowed, but a medicine offer, dose or companion still blocks', () => {
 const book = description => gate({name: 'Sách bán chạy nhất', title: 'Sách hướng dẫn sử dụng thuốc đúng cách', category: 'Sách', description,
  platform: 'tiki', observedPrice: 90000, shop: {is_mall: true}}, {now: Date.parse('2026-11-10T12:00:00Z')});
 assert.equal(book('Sách hướng dẫn sử dụng thuốc đúng cách. Sách bán chạy, được nhiều độc giả yêu thích.').eligible, true);
 for (const offer of ['Sách bán chạy, tặng kèm Amoxiclav', 'Sách bán chạy, bán Amoxiclav', 'Hướng dẫn dùng thuốc. Tặng thuốc ho', 'Sách hướng dẫn. Liều 500 mg mỗi ngày'])
  assert.equal(book(offer).eligible, false, offer);
 const medicine = gate({name: 'Thuốc ho', category: 'Sức khỏe', description: 'Hướng dẫn sử dụng thuốc đúng cách', platform: 'tiki', observedPrice: 90000}, {now: Date.parse('2026-11-10T12:00:00Z')});
 assert.equal(medicine.eligible, false, 'only the Sách category gets the educational allowance');
});