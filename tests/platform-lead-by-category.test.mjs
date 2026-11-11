import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {platformLeadByCategory, leadWeek, currentPlatformLeads} from '../lib/platform-lead-by-category.mjs';
import {captureLeadWeek} from '../lib/platform-lead-week.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {catalog, categoryRows, platforms, now} from './fixtures/V2-322/catalog.mjs';

const build = (records, clock = now) => platformLeadByCategory(records, {now: clock, allowFixtures: true});
const hour = 3600000;
const twoPlatforms = () => categoryRows('sách', 5).filter(row => ['tiki', 'shopee'].includes(row.platform));

test('as_of uses the oldest source or observation and expires after 72 hours', () => {
 for (const platform of ['tiki', 'shopee']) {
  for (const path of [['source_updated_at'], ['sourceUpdatedAt'], ['priceSource', 'observed_at'], ['priceSource', 'source_updated_at']]) {
   const rows = twoPlatforms(), category = rows[0].category;
   const row = rows.find(row => row.platform === platform), oldest = new Date(now - 71 * hour).toISOString();
   if (path.length === 2) row.priceSource = {[path[1]]: oldest};
   else row[path[0]] = oldest;
   const entries = build(rows);
   assert.equal(entries[category].as_of, oldest);
   assert.equal(currentPlatformLeads(entries, {now: now + hour})[category].pairs, 5);
   assert.deepEqual(currentPlatformLeads(entries, {now: now + hour + 1}), {});
  }
 }
 const rows = twoPlatforms();
 rows[0].observed_at = new Date(now - 72 * hour).toISOString();
 assert.equal(build(rows)[rows[0].category].as_of, rows[0].observed_at);
});

test('duplicate source metadata is combined consistently in either input order', () => {
 for (const path of [['source_updated_at'], ['sourceUpdatedAt'], ['priceSource', 'observed_at'], ['priceSource', 'source_updated_at']]) {
  for (const age of [71 * hour, 72 * hour, 72 * hour + 1, -1, 'invalid']) {
   const rows = twoPlatforms(), duplicate = {...rows[0]};
   const value = age === 'invalid' ? age : new Date(now - age).toISOString();
   if (path.length === 2) duplicate.priceSource = {[path[1]]: value};
   else duplicate[path[0]] = value;
   for (const records of [[...rows, duplicate], [duplicate, ...rows]]) {
    const entries = build(records);
    if (age === 71 * hour || age === 72 * hour) {
     assert.equal(entries[rows[0].category].as_of, value);
     assert.equal(entries[rows[0].category].pairs, 5);
    } else assert.deepEqual(entries, {});
   }
  }
 }
});

test('hai sàn: năm cặp cùng món -> Tiki dẫn đúng trung vị 5000 đồng', () => {
 assert.deepEqual(build(twoPlatforms())['sách'], {
  platform: 'tiki', median_gap_vnd: 5000, pairs: 5, as_of: new Date(now).toISOString()
 });
 const rows = twoPlatforms();
 rows.find(row => row.platform === 'shopee').observed_at = new Date(now - 72 * hour - 1).toISOString();
 assert.deepEqual(build(rows), {});
});

test('giờ nguồn: giá nguồn còn tươi -> giữ cặp thật', () => {
 const rows = twoPlatforms().map(row => ({...row, source_updated_at: new Date(now - hour).toISOString()}));
 assert.equal(build(rows)['sách'].median_gap_vnd, 5000);
});

test('giờ nguồn: vừa lấy lại giá nguồn cũ hoặc giờ nguồn lỗi -> loại cặp', () => {
 for (const path of [['source_updated_at'], ['sourceUpdatedAt'], ['priceSource', 'observed_at'], ['priceSource', 'source_updated_at']]) {
  for (const value of [new Date(now - 72 * hour - 1).toISOString(), 'invalid', new Date(now + 1).toISOString()]) {
   const rows = twoPlatforms(), row = rows.find(row => row.platform === 'shopee');
   if (path.length === 2) row.priceSource = {[path[1]]: value};
   else row[path[0]] = value;
   assert.deepEqual(build(rows), {});
  }
 }
});

test('giờ nguồn: đúng 72 giờ hoặc không có metadata tùy chọn -> giữ cặp', () => {
 const rows = twoPlatforms().map(row => ({...row, priceSource: {source_updated_at: new Date(now - 72 * hour).toISOString()}}));
 assert.equal(build(rows)['sách'].pairs, 5);
 assert.equal(build(twoPlatforms())['sách'].pairs, 5);
});

test('giờ nguồn: nhiều bản ghi đều có nguồn quá cũ -> không xuất tiểu mục', () => {
 const rows = categoryRows('sách', 200).map(row => ({...row, priceSource: {observed_at: new Date(now - 73 * hour).toISOString()}}));
 assert.deepEqual(build(rows), {});
});

test('giá trùng thời điểm: bản lặp cùng giá -> mỗi món chỉ một cặp', () => {
 const rows = twoPlatforms();
 assert.equal(build([...rows, ...rows])['sách'].pairs, 5);
});

test('giá trùng thời điểm: thiếu giá hoặc hai giá mâu thuẫn -> loại bất kể thứ tự', () => {
 for (const salePrice of [undefined, 200000]) {
  const rows = twoPlatforms(), duplicate = {...rows[0], salePrice};
  assert.deepEqual(build([...rows, duplicate]), {});
  assert.deepEqual(build([duplicate, ...rows]), {});
 }
});

test('giá trùng thời điểm: quan sát mới hơn giải quyết mâu thuẫn -> giữ giá mới', () => {
 const rows = twoPlatforms(), conflict = {...rows[0], salePrice: 200000};
 const fresh = {...rows[0], observed_at: new Date(now + 1).toISOString()};
 for (const records of [[...rows, conflict, fresh], [fresh, conflict, ...rows]])
  assert.equal(build(records, now + 1)['sách'].median_gap_vnd, 5000);
});

test('giá trùng thời điểm: nhiều bản lặp sau xung đột -> không hồi sinh cặp', () => {
 const rows = twoPlatforms(), conflict = {...rows[0], salePrice: 200000};
 assert.deepEqual(build([...rows, conflict, ...Array.from({length: 200}, () => ({...rows[0]}))]), {});
});

test('thử làm hỏng giá trùng: bỏ chặn mâu thuẫn -> phép kiểm bắt lỗi', async () => {
 const file = new URL('../lib/platform-lead-by-category.mjs', import.meta.url);
 const source = (await readFile(file, 'utf8')).replace('old.conflict = true', 'old.conflict = false')
  .replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, file).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const rows = twoPlatforms();
 assert.throws(() => assert.deepEqual(mutant.platformLeadByCategory([...rows, {...rows[0], salePrice: 200000}],
  {now, allowFixtures: true}), {}), assert.AssertionError);
});

test('ngưỡng cặp: 5 sàn, 4 món bị bỏ và 5 món có trung vị đúng -> đạt', () => {
 const result = build(catalog());
 assert.equal(result['phụ kiện'], undefined);
 assert.deepEqual(result['sách'], {platform: 'tiki', median_gap_vnd: 5000, pairs: 5, as_of: new Date(now).toISOString()});
});
test('độ tươi: đúng 72 giờ được giữ, quá 1 ms hoặc tương lai -> loại', () => {
 const records = categoryRows('sách', 5);
 assert.equal(build(records, now + 72 * hour)['sách'].pairs, 5);
 assert.deepEqual(build(records, now + 72 * hour + 1), {});
 assert.deepEqual(build(records, now - 1), {});
 records.find(row => row.platform === 'tiki').observed_at = new Date(now - 72 * hour - 1).toISOString();
 assert.deepEqual(build(records), {});
});
test('nguồn giá: thiếu nguồn, đồng hồ, giá hoặc định danh -> không đủ cặp', () => {
 for (const key of ['source', 'observed_at', 'salePrice', 'model']) {
  const records = categoryRows('sách', 5);
  delete records.find(row => row.platform === 'tiki')[key];
  assert.deepEqual(build(records), {}, key);
 }
 assert.deepEqual(platformLeadByCategory(catalog(), {now}), {});
});
test('không thiên vị: từng sàn có thể dẫn tất cả tiểu mục -> đúng dữ liệu', () => {
 for (const platform of platforms) {
  const result = build([...categoryRows('sách', 5, platform), ...categoryRows('phụ kiện', 5, platform)]);
  assert.equal(result['sách'].platform, platform);
  assert.equal(result['phụ kiện'].platform, platform);
  assert.equal(result['sách'].pairs, 5);
 }
});
test('trung vị: số cặp chẵn và đảo thứ tự -> đúng trung bình hai giá trị giữa', () => {
 const rows = categoryRows('sách', 6, 'tiki', [1000, 2000, 3000, 4000, 5000, 6000]);
 assert.equal(build(rows)['sách'].median_gap_vnd, 3500);
 assert.deepEqual(build(rows.reverse()), build(rows));
});
test('ghép món: khác biến thể hoặc cùng sàn và nhiều listing một món -> không tăng cặp', () => {
 const rows = categoryRows('sách', 4);
 assert.deepEqual(build([...rows, ...rows]), {});
 assert.deepEqual(build(categoryRows('sách', 5).filter(row => row.platform === 'tiki')), {});
 for (const row of rows) row.model = 'một món';
 assert.deepEqual(build(rows), {});
 const variants = categoryRows('sách', 5);
 for (const row of variants) row.variant = 'bản ' + row.platform;
 assert.deepEqual(build(variants), {});
});
test('giá thật: giá 0, hết hạn, hết hàng hoặc bản mới lỗi -> không hồi sinh giá cũ', () => {
 for (const change of [{salePrice: 0}, {expires_at: new Date(now).toISOString()}, {stock: 0}, {priceKind: 'VARIANT_RANGE'}]) {
  const rows = categoryRows('sách', 5), row = rows.find(row => row.platform === 'tiki');
  rows.push({...row, ...change, observed_at: new Date(now + 1).toISOString()});
  assert.deepEqual(build(rows, now + 1), {});
 }
});
test('biên tải: nhiều listing trùng và toàn bộ lỗi hoặc mảng rỗng -> không bịa kết quả', () => {
 const rows = categoryRows('sách', 5);
 assert.equal(build(Array.from({length: 200}, () => rows).flat())['sách'].pairs, 5);
 assert.deepEqual(build(rows.map(row => ({...row, source: ''}))), {});
 assert.deepEqual(build([]), {});
});
test('hòa giá: mọi sàn bằng nhau -> ẩn vì không có tiết kiệm', () => {
 assert.deepEqual(build(categoryRows('sách', 5).map(row => ({...row, salePrice: 100000}))), {});
});
test('tuần Việt Nam: giữ cả kết quả rỗng trong tuần và tính lại thứ hai -> tối đa một lần', () => {
 const first = captureLeadWeek(catalog(), null, {now, allowFixtures: true});
 assert.equal(captureLeadWeek([], first, {now: now + 24 * hour}), first);
 const empty = captureLeadWeek([], null, {now});
 assert.equal(captureLeadWeek(catalog(), empty, {now}), empty);
 const monday = Date.parse('2026-11-15T17:00:00Z');
 assert.equal(leadWeek(monday - 1), '2026-11-09');
 assert.equal(leadWeek(monday), '2026-11-16');
 assert.notEqual(captureLeadWeek([], first, {now: monday}), first);
 assert.deepEqual(currentPlatformLeads(first.entries, {now: now + 72 * hour + 1}), {});
});
test('snapshot và honesty-gate: trường tuần đi tới đầu ra và hết tươi -> tự ẩn', () => {
 const platformLeadWeek = captureLeadWeek(catalog(), null, {now, allowFixtures: true});
 assert.throws(() => buildSnapshot({platformLeadWeek}, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/);
 const snapshot = buildSnapshot({fixtureOnly: true, platformLeadWeek}, {now, allowFixtures: true});
 assert.deepEqual(snapshot.platform_lead_by_category, platformLeadWeek.entries);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(currentSnapshot(snapshot, {now}).platform_lead_by_category, {});
 const live = {...snapshot, fixtureOnly: false};
 assert.equal(currentSnapshot(live, {now}).platform_lead_by_category['sách'].median_gap_vnd, 5000);
 assert.deepEqual(currentSnapshot(live, {now: now + 72 * hour + 1}).platform_lead_by_category, {});
 assert.equal(validateSnapshot(live, schema, {now: now + 72 * hour + 1}).status, 'FAIL');
});
test('thử làm hỏng ngưỡng: cho 4 cặp qua -> phép kiểm bắt lỗi', async () => {
 const file = new URL('../lib/platform-lead-by-category.mjs', import.meta.url);
 const source = (await readFile(file, 'utf8')).replace('pairs.length >= 5', 'pairs.length >= 4')
  .replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, file).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 assert.throws(() => assert.deepEqual(mutant.platformLeadByCategory(categoryRows('phụ kiện', 4),
  {now, allowFixtures: true}), {}), assert.AssertionError);
});
test('schema: thiếu trường, 4 cặp, giá âm, sàn lạ hoặc ngày giả -> bắt lỗi', () => {
 const snapshot = buildSnapshot({platformLeadWeek: captureLeadWeek(catalog(), null, {now, allowFixtures: true})}, {now, allowFixtures: true});
 for (const key of ['platform', 'median_gap_vnd', 'pairs', 'as_of']) {
  const bad = structuredClone(snapshot); delete bad.platform_lead_by_category['sách'][key];
  assert.ok(schemaErrors(bad, schema).length, key);
 }
 for (const change of [{pairs: 4}, {median_gap_vnd: -1}, {platform: 'unknown'}, {as_of: 'yesterday'}, {extra: true}]) {
  const bad = structuredClone(snapshot); Object.assign(bad.platform_lead_by_category['sách'], change);
  assert.ok(schemaErrors(bad, schema).length);
 }
});
test('nối dây: Actions chạy feed, feed giữ mốc tuần trong input D1 -> được gọi thật', async () => {
 const cloud = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(cloud, /captureLeadWeek\(catalog.records, previousInput\?\.platformLeadWeek/);
 assert.match(cloud, /retainInput: true/);
 assert.match(workflow, /node scripts\/cloud-feed-jobs.mjs --live/);
 assert.match(workflow, /node --test tests\/platform-lead-by-category.test.mjs/);
});
