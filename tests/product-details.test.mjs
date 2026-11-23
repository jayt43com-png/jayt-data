import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildProductDetails, productDetailErrors, currentProductDetails} from '../lib/product-details.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import {copyGate, honestyGate} from '../lib/copy-gate.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {detailSample, now} from './fixtures/V2-316/detail.sample.mjs';

const build = input => buildSnapshot(input, {now, allowFixtures: true});
const detail = snapshot => snapshot.productDetails.find(row => row.itemId === 'shopee:TESTONLY-shopee-0');
const project = (input, snapshot, clock = now) => buildProductDetails(snapshot, {
 records: input.catalog.records, priceObservations: input.catalog.priceObservations, links: input.links, now: clock});

test('giá khác category không dùng chung khóa nhóm dù cùng model', async () => {
 const input = await detailSample(), snapshot = build(input);
 const first = input.catalog.records.find(row => row.platform === 'shopee');
 const other = input.catalog.records.find(row => row.platform !== 'shopee');
 Object.assign(other, {brand: first.brand, model: first.model, name: first.name, category: 'Khác'});
 const output = project(input, snapshot), firstDetail = output.find(row => row.itemId === first.platform + ':' + first.id);
 assert.ok(firstDetail);
 assert.ok(firstDetail.platform_prices.every(row => row.itemId !== other.platform + ':' + other.id));
});

test('affiliate proof reuse: scoped to one invocation and never skips invalid bindings', async t => {
 const input = await detailSample(), snapshot = build(input);
 await t.test('repeated routes -> same output with one proof read per route', () => {
  let reads = 0;
  const links = input.links.map(link => ({...link, get redirect_report() { reads++; return link.redirect_report; }}));
  const output = buildProductDetails(snapshot, {...input.catalog, links, now});
  assert.deepEqual(output, project(input, snapshot));
  assert.equal(reads, new Set(output.flatMap(row => [...row.platform_prices, ...row.similar]).map(row => row.goPath)).size);
  reads = 0;
  assert.deepEqual(productDetailErrors(snapshot, {links, now}), []);
  assert.equal(reads, new Set(output.flatMap(row => [...row.platform_prices, ...row.similar]).map(row => row.goPath)).size);
 });
 await t.test('proof changed between calls -> next invocation rejects the route', () => {
  const links = structuredClone(input.links), options = {links, now};
  assert.deepEqual(productDetailErrors(snapshot, options), []);
  links.forEach(link => { link.status = 'unverified'; });
  assert.ok(productDetailErrors(snapshot, options).includes('PRODUCT_DETAIL_PLATFORM'));
  assert.deepEqual(buildProductDetails(snapshot, {...input.catalog, ...options}), []);
 });
 await t.test('duplicate destination or route -> ambiguous proof remains rejected', () => {
  for (const duplicate of [{...input.links[0], goPath: '/go/snapshot-duplicate'},
   {...input.links[0], destination_url: 'https://shopee.vn/different'}]) {
   const links = [...input.links, duplicate];
   assert.ok(productDetailErrors(snapshot, {links, now}).includes('PRODUCT_DETAIL_PLATFORM'));
   const output = buildProductDetails(snapshot, {...input.catalog, links, now});
   assert.ok(output.every(row => [...row.platform_prices, ...row.similar].every(point => point.goPath !== input.links[0].goPath)));
  }
 });
 await t.test('all repeated proofs expire at seven days -> next call rejects every route', () => {
  const links = structuredClone(input.links);
  links.forEach(link => { link.redirect_report.checked_at = new Date(now - 7 * 86400000 + 1).toISOString(); });
  assert.deepEqual(productDetailErrors(snapshot, {links, now}), []);
  assert.ok(productDetailErrors(snapshot, {links, now: now + 1}).includes('PRODUCT_DETAIL_PLATFORM'));
 });
});

test('price_series: đủ 7 điểm -> khớp từng quan sát giá và giờ nguồn', async () => {
 const input = await detailSample(), snapshot = build(input), row = detail(snapshot);
 assert.deepEqual(row.price_series, input.catalog.priceObservations.map(point => ({price_vnd: point.price_vnd,
  observed_at: point.observed_at, source: point.source_kind, goPath: row.source.goPath})));
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});
test('price_series: dưới 7 điểm hoặc thiếu nguồn -> không có trường', async () => {
 for (const count of [0, 2, 6]) assert.equal(Object.hasOwn(detail(build(await detailSample(count))), 'price_series'), false);
 const input = await detailSample(); delete input.catalog.priceObservations[0].source_url;
 assert.equal(Object.hasOwn(detail(build(input)), 'price_series'), false);
});
test('price_series: cùng ngày, trùng giờ, sai sàn, sai biến thể -> không đủ chuỗi', async () => {
 for (const mutate of [
  points => points.forEach((point, i) => { point.observed_at = new Date(now - (i + 1) * 60000).toISOString(); }),
  points => { points[0] = structuredClone(points[1]); },
  points => { points[0].platform = 'tiki'; },
  points => { points[0].variant_key = 'wrong'; },
  points => { points[0].price_vnd = 0; },
  points => { points[0].observed_at = new Date(now - 30 * 86400000 - 1).toISOString(); },
  points => { points[0].observed_at = new Date(now + 1).toISOString(); }
 ]) {
  const input = await detailSample(); mutate(input.catalog.priceObservations);
  assert.equal(Object.hasOwn(detail(build(input)), 'price_series'), false);
 }
});
test('price_series: nhiều hơn 30 quan sát -> giữ 30 điểm thật cuối', async () => {
 const input = await detailSample(40), row = detail(build(input));
 assert.deepEqual(row.price_series.map(point => point.price_vnd), input.catalog.priceObservations.slice(-30).map(point => point.price_vnd));
});
test('platform_prices: cùng canonical trên 5 sàn -> mỗi sàn có giá, giờ, nguồn và link bọc', async () => {
 const input = await detailSample();
 input.catalog.records.forEach(raw => { raw.category = input.catalog.records[0].category; });
 const row = detail(build(input));
 assert.deepEqual(new Set(row.platform_prices.map(point => point.platform)), new Set(input.links.map(link => link.platform)));
 for (const point of row.platform_prices) {
  const raw = input.catalog.records.find(raw => point.itemId === raw.platform + ':' + raw.id);
  assert.equal(point.price_vnd, raw.observedPrice);
  assert.equal(point.observed_at, raw.observed_at);
  assert.match(point.goPath, /^\/go\/snapshot-/);
 }
 assert.equal(JSON.stringify(row).includes('https://'), false);
});
test('platform_prices: thiếu giờ hoặc bằng chứng affiliate -> loại sàn tương ứng', async () => {
 for (const field of ['observed_at', 'aff_link']) {
  const input = await detailSample();
  for (const raw of input.catalog.records.filter(row => row.platform === 'lazada')) { delete raw[field]; if (field === 'observed_at') delete raw.observedAt; }
  assert.equal(detail(build(input)).platform_prices.some(row => row.platform === 'lazada'), false);
 }
});
test('platform_prices: biên 72 giờ, hết hạn và khác model -> không ghép giá sai', async () => {
 const input = await detailSample(), snapshot = build(input);
 input.catalog.records = input.catalog.records.filter(row => !['lazada', 'tiki', 'cellphones'].includes(row.platform) || row.id.endsWith('-0'));
 for (const raw of input.catalog.records) {
  if (raw.platform === 'lazada' || raw.platform === 'tiki') {
   raw.observed_at = new Date(now - 72 * 3600000 + (raw.platform === 'lazada' ? 1 : 0)).toISOString();
  }
  if (raw.platform === 'cellphones') raw.model = 'TESTONLY-other';
 }
 const row = detail({productDetails: project(input, snapshot)});
 assert.equal(row.platform_prices.some(row => row.platform === 'lazada'), true);
 assert.equal(row.platform_prices.some(row => row.platform === 'tiki'), false);
 assert.equal(row.platform_prices.some(row => row.platform === 'cellphones'), false);
});
test('platform_prices: tuổi và hạn nguồn độc lập -> nhận đúng biên 72 giờ', async () => {
 for (const [age, remaining, accepted] of [
  [72 * 3600000 - 1, 3600000, true],
  [72 * 3600000, 1, true],
  [72 * 3600000 + 1, 3600000, false],
  [72 * 3600000, 0, false],
  [72 * 3600000 - 1, -1, false]
 ]) {
  const input = await detailSample(), snapshot = build(input);
  input.catalog.records = input.catalog.records.filter(row => row.platform !== 'tiki' || row.id.endsWith('-0'));
  const raw = input.catalog.records.find(row => row.platform === 'tiki');
  raw.category = input.catalog.records[0].category;
  raw.observed_at = new Date(now - age).toISOString();
  raw.expires_at = new Date(now + remaining).toISOString();
  const projected = {...snapshot, productDetails: project(input, snapshot)};
  const comparison = detail(projected).platform_prices.find(row => row.platform === 'tiki');
  assert.equal(Boolean(comparison), accepted, 'age=' + age + ', remaining=' + remaining);
  assert.deepEqual(productDetailErrors(projected, {links: input.links, now}), []);
  const retained = {productDetails: currentProductDetails(projected, {links: input.links, now})};
  assert.equal(detail(retained).platform_prices.some(row => row.platform === 'tiki'), accepted);
  if (accepted) {
   assert.equal(comparison.price_vnd, raw.observedPrice);
   assert.equal(comparison.expiresAt, raw.expires_at);
   const later = {productDetails: currentProductDetails(projected, {links: input.links, now: now + 2})};
   assert.equal(detail(later).platform_prices.some(row => row.platform === 'tiki'), false);
  }
 }
});

test('platform_prices: tất cả giá lỗi và nhiều trùng sàn -> đầu ra rỗng hoặc một giá mỗi sàn', async () => {
 const input = await detailSample(), snapshot = build(input);
 const row = detail({productDetails: project(input, snapshot)});
 assert.equal(new Set(row.platform_prices.map(row => row.platform)).size, row.platform_prices.length);
 input.catalog.records.forEach(row => { row.observedPrice = 0; row.salePrice = 0; });
 assert.deepEqual(project(input, snapshot), []);
});
test('jayt_note: câu V2-275 -> copy-gate và honesty-gate đạt đúng giá nguồn', async () => {
 const input = await detailSample(), snapshot = build(input), row = detail(snapshot);
 assert.equal(row.jayt_note, 'Giá 100.000đ, chưa gồm phí vận chuyển.');
 assert.equal(copyGate(row.jayt_note), true);
 assert.equal(honestyGate(row.noteEvidence, {snapshot, links: input.links, now}), true);
});
test('jayt_note: thiếu nguồn, đổi số hoặc đổi item -> gate bắt lỗi', async () => {
 const input = await detailSample(), snapshot = build(input);
 for (const mutate of [
  row => { row.jayt_note = 'Tiền hàng 1đ.'; },
  row => { row.noteEvidence.values.price = '1đ'; row.noteEvidence.text = row.jayt_note = 'Tiền hàng 1đ, chưa gồm phí vận chuyển.'; },
  row => { row.noteEvidence.sources = []; },
  row => { row.noteEvidence.sources[0].itemId = 'wrong'; }
 ]) {
  const changed = structuredClone(snapshot); mutate(detail(changed));
  assert.ok(productDetailErrors(changed, {links: input.links, now}).includes('PRODUCT_DETAIL_NOTE'));
 }
});
test('jayt_note: quá hạn và nhiều item -> cổng kiểm mọi câu và ẩn khi hết hạn', async () => {
 const input = await detailSample(), snapshot = build(input);
 for (const row of snapshot.productDetails) assert.equal(honestyGate(row.noteEvidence, {snapshot, links: input.links, now}), true);
 assert.deepEqual(currentProductDetails(snapshot, {links: input.links, now: now + 72 * 3600000}), []);
});
test('jayt_note: thiếu đường nguồn -> bộ sinh không xuất câu chưa qua gate', async () => {
 const input = await detailSample(), snapshot = build(input);
 for (const shelf of snapshot.shelves) for (const item of shelf.items) item.source.goPath = null;
 const rows = project(input, snapshot);
 assert.ok(rows.length > 0);
 assert.ok(rows.every(row => !Object.hasOwn(row, 'jayt_note') && !Object.hasOwn(row, 'noteEvidence')));
});
// 21/11: similar items must be displayed ones; the candidates of these tests are put on a shelf first.
const showAll = (snapshot, input) => { const shelf = snapshot.shelves.find(row => row.id === 'quick-picks'); for (const row of input.catalog.records) if (!snapshot.shelves.some(s => s.items.some(item => item.id === row.platform + ':' + row.id))) shelf.items.push({id: row.platform + ':' + row.id, status: 'AVAILABLE'}); };
test('similar: cùng ngành và biên ±20% -> chọn đúng giá, tối đa 4 canonical khác', async () => {
 const input = await detailSample();
 const candidates = input.catalog.records.filter(row => row.platform === 'shopee' && !row.id.endsWith('-0'));
 candidates.forEach((row, index) => { row.model = 'TESTONLY-similar-' + index; row.observedPrice = row.salePrice = [80000, 120000, 79999, 120001, 90000, 95000, 105000][index % 7]; });
 const snapshot = build(input); showAll(snapshot, input); const row = detail({productDetails: project(input, snapshot)});
 assert.equal(row.similar.length, 4);
 assert.equal(new Set(row.similar.map(row => row.canonical_group_key)).size, row.similar.length);
 for (const other of row.similar) assert.ok(other.price_vnd >= 80000 && other.price_vnd <= 120000 && other.category === row.category);
 // A separate two-candidate projection proves both inclusive endpoints.
 input.catalog.records = [input.catalog.records[0], ...candidates.slice(0, 2)];
 assert.deepEqual(detail({productDetails: project(input, snapshot)}).similar.map(row => row.price_vnd), [80000, 120000]);
});
test('similar: thiếu ngành, khác ngành, hết hạn hoặc không có ứng viên -> mảng rỗng', async () => {
 const input = await detailSample(), snapshot = build(input);
 input.catalog.records.forEach((row, index) => { if (index) { row.model = 'TESTONLY-other'; row.category = 'Ngành khác'; } });
 assert.deepEqual(detail({productDetails: project(input, snapshot)}).similar, []);
 delete input.catalog.records[0].category;
 assert.equal(project(input, snapshot).some(row => row.itemId === 'shopee:TESTONLY-shopee-0'), false);
});
test('similar: tất cả ứng viên hết hạn hoặc sai giá -> không mất món chính', async () => {
 const input = await detailSample(), snapshot = build(input);
 input.catalog.records = input.catalog.records.filter(row => row.platform === 'shopee');
 input.catalog.records.forEach((row, index) => {
  if (!index) return;
  row.model = 'TESTONLY-alternative-' + index;
  if (index % 2) row.expires_at = new Date(now).toISOString();
  else row.observedPrice = row.salePrice = 200000;
 });
 assert.deepEqual(detail({productDetails: project(input, snapshot)}).similar, []);
});
test('similar: tải nhiều và thiếu link -> tối đa 4 món, mọi đường mua được xác minh', async () => {
 const input = await detailSample();
 input.catalog.records.forEach((row, index) => { if (index) row.model = 'TESTONLY-alternative-' + index; });
 const snapshot = build(input); showAll(snapshot, input); const row = detail({productDetails: project(input, snapshot)});
 assert.equal(row.similar.length, 4);
 const links = input.links.filter(link => link.platform === 'shopee');
 const output = buildProductDetails(snapshot, {records: input.catalog.records, links, now});
 assert.ok(detail({productDetails: output}).similar.every(row => row.platform === 'shopee'));
});
test('price_series: khác nguồn hoặc cùng giờ mâu thuẫn -> không ghép làm lịch sử thật', async () => {
 for (const mutate of [
  points => { points[0].source_url = 'https://shopee.vn/different-source'; },
  points => { points.push({...points[0], price_vnd: points[0].price_vnd + 1}); }
 ]) {
  const input = await detailSample(); mutate(input.catalog.priceObservations);
  assert.equal(Object.hasOwn(detail(build(input)), 'price_series'), false);
 }
});
test('schema và honesty-gate: làm hỏng số điểm, nguồn, nhóm, giá gợi ý -> bị chặn', async () => {
 const input = await detailSample(), snapshot = build(input);
 for (const mutate of [
  row => { row.price_series = row.price_series.slice(0, 6); },
  row => { delete row.price_series[0].source; },
  row => { row.platform_prices[0].goPath = 'https://shopee.vn/raw'; },
  row => { row.platform_prices[0].canonical_group_key = 'wrong'; },
  row => { row.similar = [{...row.platform_prices[0], price_vnd: 1}]; }
 ]) {
  const changed = structuredClone(snapshot); mutate(detail(changed));
  assert.equal(validateSnapshot(changed, schema, {now, links: input.links, allowFixtures: true}).status, 'FAIL');
 }
});
test('snapshot tự động: giá đối chiếu ngoài kệ -> registry vẫn giữ đường affiliate', async () => {
 const input = await detailSample();
 for (const raw of input.catalog.records.filter(row => row.platform === 'cellphones')) {
  delete raw.listingPrice; delete raw.discountEvidence;
 }
 input.feeds.coupons.records = input.feeds.coupons.records.filter(row => row.platform !== 'cellphones');
 const directory = await mkdtemp(join(tmpdir(), 'jayt-detail-'));
 try {
  const routesFile = join(directory, 'routes.json');
  const snapshot = await runBuildSnapshot({input, now, allowFixtures: true, root: directory,
   outputFile: join(directory, 'snapshot.json'), routesFile});
  const comparison = detail(snapshot).platform_prices.find(row => row.platform === 'cellphones');
  assert.ok(comparison);
  assert.equal(snapshot.shelves.some(shelf => shelf.items.some(item => item.goPath === comparison.goPath)), false);
  const routes = JSON.parse(await readFile(routesFile, 'utf8'));
  assert.ok(routes.some(route => route.goPath === comparison.goPath));
 } finally { await rm(directory, {recursive: true, force: true}); }
});

const dailyHistoryFor = (record, days, priceAt) => Array.from({length: days}, (_, index) => ({
 item_id: record.id,
 platform: record.platform,
 variant_key: record.variant_key,
 price_vnd: priceAt(index),
 observed_at: new Date(now - (days - index) * 86400000).toISOString(),
 source: 'fixture',
 source_kind: 'FIXTURE_API',
 source_url: record.product_url,
 fixtureOnly: true
}));

test('price_history_summary: đủ 7 ngày VN -> gắn đúng thống kê vào productDetails và qua schema/gate', async () => {
 const input = await detailSample();
 const seed = input.catalog.priceObservations[0];
 const prices = [120000, 100000, 150000, 180000, 200000, 140000, 160000];
 input.catalog.priceObservations = dailyHistoryFor({...input.catalog.records[0], variant_key: seed.variant_key}, 7, i => prices[i]);
 const snapshot = build(input), row = detail(snapshot);
 assert.deepEqual(row.price_history_summary, {
  days_observed: 7,
  first_seen: new Date(now - 7 * 86400000).toISOString(),
  low_vnd: 100000,
  low_seen_at: new Date(now - 6 * 86400000).toISOString(),
  high_vnd: 200000,
  current_vnd: 100000,
  position: 'thap_nhat',
  text_code: 'low_in_days',
  text_vars: {days_observed: 7}
 });
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');

 const midPrices = [110000, 90000, 120000, 130000, 150000, 125000, 140000];
 input.catalog.priceObservations = dailyHistoryFor({...input.catalog.records[0], variant_key: seed.variant_key}, 7, i => midPrices[i]);
 const midSnapshot = build(input), midRow = detail(midSnapshot);
 assert.equal(midRow.price_history_summary.position, 'giua');
 assert.equal(midRow.price_history_summary.text_code, null);
 assert.equal(midRow.price_history_summary.text_vars, null);
 assert.equal(validateSnapshot(midSnapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('price_history_summary: thiếu ngày VN, thiếu nguồn hoặc sai sàn/biến thể -> không gắn trường', async () => {
 assert.equal(Object.hasOwn(detail(build(await detailSample(7))), 'price_history_summary'), false);
 for (const mutate of [
  points => { points[0].source = ''; },
  points => { delete points[0].source_url; },
  points => { points[0].platform = 'tiki'; },
  points => { points[0].variant_key = 'wrong'; }
 ]) {
  const input = await detailSample();
  const seed = input.catalog.priceObservations[0];
  input.catalog.priceObservations = dailyHistoryFor({...input.catalog.records[0], variant_key: seed.variant_key}, 7, () => 100000);
  mutate(input.catalog.priceObservations);
  assert.equal(Object.hasOwn(detail(build(input)), 'price_history_summary'), false);
 }
});

test('price_history_summary: biên 29/30 ngày và cửa sổ 30 ngày lúc đọc', async () => {
 for (const daysCount of [29, 30]) {
  const input = await detailSample();
  const seed = input.catalog.priceObservations[0];
  input.catalog.priceObservations = dailyHistoryFor({...input.catalog.records[0], variant_key: seed.variant_key}, daysCount, i => 100000 + i * 1000);
  const snapshot = build(input), row = detail(snapshot);
  assert.equal(row.price_history_summary.days_observed, daysCount);
  assert.equal(row.price_history_summary.text_code, 'low_in_days');
  assert.deepEqual(row.price_history_summary.text_vars, {days_observed: daysCount});
  assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
  if (daysCount === 30) {
   assert.ok(detail({productDetails: currentProductDetails(snapshot, {links: input.links, now})}).price_history_summary);
   assert.equal(Object.hasOwn(detail({productDetails: currentProductDetails(snapshot, {links: input.links, now: now + 1})}), 'price_history_summary'), false);
  }
 }
});

test('price_history_summary: schema và gate chặn mọi sửa hỏng trường tóm tắt', async () => {
 const input = await detailSample();
 const seed = input.catalog.priceObservations[0];
 input.catalog.priceObservations = dailyHistoryFor({...input.catalog.records[0], variant_key: seed.variant_key}, 7, i => 100000 + i * 10000);
 const snapshot = build(input);
 for (const mutate of [
  s => { s.days_observed = 6; },
  s => { s.position = 'cao'; },
  s => { s.text_code = null; },
  s => { s.text_vars = {days_observed: 6}; },
  s => { s.current_vnd = 99999; },
  s => { s.low_vnd = s.high_vnd + 1; },
  s => { s.extra = 1; }
 ]) {
  const changed = structuredClone(snapshot);
  mutate(detail(changed).price_history_summary);
  assert.equal(validateSnapshot(changed, schema, {now, links: input.links, allowFixtures: true}).status, 'FAIL');
 }
});

test('price_history_summary: nhiều quan sát trong 30 ngày kèm dòng lỗi -> gộp đúng ngày VN và giữ nguyên ổn định', async () => {
 const input = await detailSample();
 const seed = input.catalog.priceObservations[0];
 const base = dailyHistoryFor({...input.catalog.records[0], variant_key: seed.variant_key}, 30, i => 110000 + i * 1000);
 const intraday = base.map(point => ({...point, price_vnd: point.price_vnd - 5000, observed_at: new Date(Date.parse(point.observed_at) + 3600000).toISOString()}));
 const broken = Array.from({length: 10}, (_, i) => ({...base[i], source: '', price_vnd: 0}));
 input.catalog.priceObservations = [...base, ...intraday, ...broken];
 const snapshot = build(input), row = detail(snapshot);
 assert.equal(row.price_history_summary.days_observed, 30);
 assert.equal(row.price_history_summary.low_vnd, 105000);
 assert.equal(row.price_history_summary.high_vnd, 139000);
 assert.equal(row.price_history_summary.position, 'thap_nhat');
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});
