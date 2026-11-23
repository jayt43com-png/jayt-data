import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditBestHours, runBestHoursAudit} from '../scripts/best-hours-audit.mjs';
import {runBestHoursJob} from '../scripts/best-hours-job.mjs';

const DAY = 86400000, now = Date.parse('2026-11-20T05:00:00Z');
const first = now - 30 * DAY;
const point = (at, price = 100000, extra = {}) => ({item_id: 'shopee:a', platform: 'shopee', category: 'phụ kiện',
 price_vnd: price, observed_at: new Date(at).toISOString(), source: 'fixture', ...extra});
function history({age = 30 * DAY, n = 20, price = 95000} = {}) {
 // 09:00 and 00:00 Vietnam time. First capture is exactly age old.
 return [point(now - age), ...Array.from({length: 40}, (_, i) => point(now - (i % 29 + 1) * DAY - 3 * 3600000 - Math.floor(i / 29) * 60000)),
  ...Array.from({length: n}, (_, i) => point(now - (i + 1) * DAY - 12 * 3600000, price))];
}
const snapshot = (extra = {}) => ({generatedAt: new Date(now).toISOString(),
 best_hours: {'phụ kiện': {shopee: {hours: [0], day_of_week: null, n: 20, median_gap_pct: 5}}},
 best_hours_status: {ready: true, history_days: 30, eligible_from: new Date(first + 30 * DAY).toISOString()}, ...extra});
const audit = (rows = history(), document = snapshot()) => auditBestHours(document, rows);
const expectCode = (rows, code, count = 1, document = snapshot()) => {
 const out = audit(rows, document);
 assert.equal(out.errorCounts[code] ?? 0, count);
 assert.equal(out.items.filter(row => row.codes.includes(code)).length, count);
 assert.equal(out.violating_items, out.items.filter(row => row.codes.length).length);
 return out;
};

test('đủ điều kiện: đúng 30 ngày, 20 quan sát, 5% -> không vi phạm và không sửa đầu vào', () => {
 const rows = history(), document = snapshot(), before = structuredClone({rows, document}), out = audit(rows, document);
 assert.equal(out.items_with_best_hours, 1);
 assert.equal(out.violating_items, 0);
 assert.equal(out.items[0].history_days, 30);
 assert.equal(out.items[0].observations, 20);
 assert.ok(Math.abs(out.items[0].median_gap_pct - 5) < 1e-10);
 assert.equal(out.expected_eligible_from, new Date(now).toISOString());
 assert.deepEqual({rows, document}, before);
});

for (const [label, age, count] of [['29 ngày', 29 * DAY, 1], ['thiếu 1 mili giây', 30 * DAY - 1, 1], ['đúng 30 ngày', 30 * DAY, 0], ['31 ngày', 31 * DAY, 0]]) {
 test(`lịch sử: ${label} -> ${count} vi phạm ngày`, () => expectCode(history({age}), 'HISTORY_LT_30_DAYS', count));
}
for (const n of [0, 19, 20, 21]) test(`quan sát: ${n} lần thực, khai n=999 -> ${n < 20 ? 1 : 0} vi phạm`, () => {
 const document = snapshot(); document.best_hours['phụ kiện'].shopee.n = 999;
 const out = expectCode(history({n}), 'OBSERVATIONS_LT_20', n < 20 ? 1 : 0, document);
 assert.equal(out.items[0].observations, n);
});
for (const [price, count] of [[95100, 1], [95001, 1], [95000, 0], [94999, 0]]) {
 test(`chênh thực: giá ${price}, khai 99% -> ${count} vi phạm`, () => {
  const document = snapshot(); document.best_hours['phụ kiện'].shopee.median_gap_pct = 99;
  expectCode(history({price}), 'GAP_LT_5_PCT', count, document);
 });
}
for (const status of [undefined, null, []]) test(`trạng thái: ${JSON.stringify(status)} -> thiếu trạng thái`, () => {
 expectCode(history(), 'MISSING_STATUS', 1, snapshot({best_hours_status: status}));
});
for (const eligible of [undefined, null, 'bad', new Date(now - DAY).toISOString(), new Date(now + 1).toISOString()]) {
 test(`eligible_from: ${eligible} -> sai ngày`, () => {
  expectCode(history(), 'ELIGIBLE_FROM_MISMATCH', 1, snapshot({best_hours_status: {ready: true, history_days: 30, eligible_from: eligible}}));
 });
}
test('eligible_from: cùng thời điểm với múi giờ +07 -> đúng', () => {
 const document = snapshot(); document.best_hours_status.eligible_from = '2026-11-20T12:00:00+07:00';
 assert.equal(audit(history(), document).violating_items, 0);
});
test('lịch sử: toàn bộ lỗi, tương lai, fixture hoặc thiếu nguồn -> không đủ cả ba ngưỡng', () => {
 const rows = [...history().map(row => ({...row, source: undefined})), ...history().map(row => ({...row, fixtureOnly: true})),
  ...history().map(row => ({...row, observed_at: new Date(now + DAY).toISOString()})), ...history().map(row => ({...row, price_vnd: 0}))];
 const out = audit(rows);
 assert.equal(out.history_points, 0);
 for (const code of ['HISTORY_LT_30_DAYS', 'OBSERVATIONS_LT_20', 'GAP_LT_5_PCT']) assert.equal(out.errorCounts[code], 1);
});
test('quan sát: lặp cùng lần chụp không biến 19 thành 20 -> vi phạm', () => {
 const rows = history({n: 19}), cheap = rows.filter(row => row.price_vnd === 95000);
 expectCode([...rows, ...cheap, ...cheap], 'OBSERVATIONS_LT_20');
});
test('quan sát: id có và không có tiền tố cùng SKU -> vẫn chỉ 19 lần', () => {
 const rows = history({n: 19});
 expectCode([...rows, ...rows.map(row => ({...row, item_id: 'a'}))], 'OBSERVATIONS_LT_20');
});
test('chênh lệch: nguồn hoặc biến thể khác -> không dùng làm giá đối chứng', () => {
 for (const extra of [{source: 'fixture-other'}, {variant_key: 'other'}]) {
  const rows = history().map(row => row.price_vnd === 100000 ? {...row, ...extra} : row);
  expectCode(rows, 'GAP_LT_5_PCT');
 }
});
test('quan sát: cùng lần chụp khác giá -> loại lần chụp mâu thuẫn', () => {
 const rows = history(), cheap = rows.find(row => row.price_vnd === 95000);
 const out = expectCode([...rows, {...cheap, price_vnd: 94000}, cheap], 'OBSERVATIONS_LT_20');
 assert.equal(out.items[0].observations, 19);
});
test('phạm vi: lịch sử cũ của sàn hoặc danh mục khác -> không đủ ngày cho tuyên bố', () => {
 for (const extra of [{platform: 'tiki'}, {category: 'sách'}]) {
  expectCode([...history({age: 29 * DAY}), point(now - 60 * DAY, 100000, extra)], 'HISTORY_LT_30_DAYS');
 }
});
test('giờ: thêm giờ không có dữ liệu -> không mượn tổng số quan sát của giờ khác', () => {
 const document = snapshot(); document.best_hours['phụ kiện'].shopee.hours.push(1);
 expectCode(history(), 'OBSERVATIONS_LT_20', 1, document);
});
test('thứ trong tuần: khai ngày thiếu dữ liệu -> vi phạm', () => {
 const document = snapshot(); document.best_hours['phụ kiện'].shopee.day_of_week = 0;
 expectCode(history(), 'OBSERVATIONS_LT_20', 1, document);
});
test('cấu trúc: giờ lỗi hoặc n/% khai dưới ngưỡng -> báo vi phạm', () => {
 for (const changes of [{hours: []}, {hours: [24]}, {hours: [0, 0]}, {n: 19}, {median_gap_pct: 4.9}, {day_of_week: 7}]) {
  const document = snapshot(); Object.assign(document.best_hours['phụ kiện'].shopee, changes);
  assert.equal(audit(history(), document).violating_items, 1);
 }
});
test('trạng thái: ready=false hoặc history_days<30 -> không được tuyên bố', () => {
 for (const changes of [{ready: false}, {history_days: 29}]) {
  const document = snapshot(); Object.assign(document.best_hours_status, changes);
  expectCode(history(), 'STATUS_NOT_READY', 1, document);
 }
});
test('rỗng: không tuyên bố -> không vi phạm; trạng thái sai vẫn được báo', () => {
 const document = {generatedAt: new Date(now).toISOString()};
 assert.equal(audit([], document).items_with_best_hours, 0);
 assert.equal(audit([], document).violating_items, 0);
 assert.deepEqual(audit([], {...document, best_hours_status: {eligible_from: null}}).statusErrors, []);
 assert.deepEqual(audit([], {...document, best_hours_status: {eligible_from: new Date(now).toISOString()}}).statusErrors, ['ELIGIBLE_FROM_MISMATCH']);
});
test('danh mục: nối productDetails và platform_prices với id có tiền tố -> đủ bằng chứng', () => {
 const document = snapshot({productDetails: [{category: 'phụ kiện', platform_prices: [{itemId: 'a', platform: 'shopee'}]}]});
 const rows = history().map(({category, ...row}) => row);
 assert.equal(audit(rows, document).violating_items, 0);
});
test('tải: nhiều tuyên bố lỗi không che tuyên bố hợp lệ -> đếm từng vi phạm', () => {
 const document = snapshot(), invalid = Array.from({length: 1000}, (_, i) => 'sách ' + i);
 for (const category of invalid) document.best_hours[category] = {tiki: {hours: [0], day_of_week: null, n: 20, median_gap_pct: 5}};
 const out = audit(history(), document);
 assert.equal(out.violating_items, invalid.length);
 assert.equal(out.items_with_best_hours, invalid.length + 1);
 assert.equal(out.errorCounts.HISTORY_LT_30_DAYS, invalid.length);
});

test('catalog source: SKU thực vắng khỏi snapshot vẫn đủ ngưỡng và đúng eligible_from như job', async t => {
 const options = await workspace(t), directory = join(options.historyDir, '..');
 const seed = JSON.parse((await readFile(new URL('../state/price-history/cellphones.jsonl', import.meta.url), 'utf8')).split(/\r?\n/, 1)[0]);
 assert.equal(seed.category, undefined);
 const rows = history().map(({category, ...row}) => ({...seed, ...row, item_id: seed.item_id, platform: seed.platform, source: seed.source}));
 await writeFile(join(options.historyDir, 'shopee.jsonl'), [...rows, {...rows[0], item_id: 'cellphones:outside-catalog',
  observed_at: new Date(now - 60 * DAY).toISOString()}].map(row => JSON.stringify(row)).join('\n') + '\n');
 const catalogFile = join(directory, 'catalog.json'), outFile = join(directory, 'best-hours.json');
 for (const id of [seed.item_id, seed.item_id.split(':').slice(1).join(':')]) {
  const records = [{id, category: 'phụ kiện'}];
  for (const catalog of [{records}, {items: records}, records]) {
   await writeFile(catalogFile, JSON.stringify({catalog}));
   const produced = await runBestHoursJob({catalogFile, historyDir: options.historyDir, outFile, now});
   assert.equal(produced.subsections, 1);
   const document = snapshot({productDetails: [], shelves: [], best_hours: produced.best_hours,
    best_hours_status: {ready: true, history_days: produced.history_days, eligible_from: produced.eligible_from}});
   await writeFile(options.snapshotFile, JSON.stringify(document));
   const out = await runBestHoursAudit({...options, catalogFile});
   assert.equal(out.history_points, rows.length);
   assert.equal(out.items_with_best_hours, 1);
   assert.equal(out.violating_items, 0);
   assert.equal(out.items[0].history_days, 30);
   assert.equal(out.items[0].observations, 20);
   assert.ok(Math.abs(out.items[0].median_gap_pct - 5) < 1e-10);
   assert.equal(out.expected_eligible_from, produced.eligible_from);
   assert.deepEqual(out.statusErrors, []);
  }
 }
 const cli = spawnSync(process.execPath, ['scripts/best-hours-audit.mjs', '--snapshot', options.snapshotFile,
  '--history', options.historyDir, '--catalog', catalogFile], {encoding: 'utf8'});
 assert.equal(cli.status, 0, cli.stderr);
 assert.equal(JSON.parse(cli.stdout).violating_items, 0);
});

async function workspace(t) {
 const directory = await mkdtemp(new URL('./fixtures/V2-10782-', import.meta.url));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const snapshotFile = join(directory, 'snapshot.json'), historyDir = join(directory, 'history');
 await mkdir(historyDir);
 await writeFile(snapshotFile, JSON.stringify(snapshot()) + '\n');
 await writeFile(join(historyDir, 'shopee.jsonl'), history().map(row => JSON.stringify(row)).join('\n') + '\n');
 return {snapshotFile, historyDir};
}
test('đọc độc lập: CLI thành công và thất bại đúng mã, không thay snapshot/lịch sử', async t => {
 const options = await workspace(t), file = join(options.historyDir, 'shopee.jsonl');
 await writeFile(join(options.historyDir, 'shopee.fixture.jsonl'), '{invalid fixture ignored}');
 const before = await Promise.all([readFile(options.snapshotFile), readFile(file)]);
 const cli = () => spawnSync(process.execPath, ['scripts/best-hours-audit.mjs', '--snapshot', options.snapshotFile, '--history', options.historyDir], {encoding: 'utf8'});
 const good = cli();
 assert.equal(good.status, 0, good.stderr);
 assert.equal(JSON.parse(good.stdout).violating_items, 0);
 assert.equal((await runBestHoursAudit(options)).items_with_best_hours, 1);
 assert.deepEqual(await Promise.all([readFile(options.snapshotFile), readFile(file)]), before);
 // Deliberately break the real gap; the same CLI must now reject the unchanged claim.
 await writeFile(file, history({price: 95100}).map(row => JSON.stringify(row)).join('\n') + '\n');
 const bad = cli();
 assert.equal(bad.status, 1, bad.stderr);
 assert.equal(JSON.parse(bad.stdout).errorCounts.GAP_LT_5_PCT, 1);
 assert.deepEqual(await readFile(options.snapshotFile), before[0]);
});
test('đọc tệp: dòng hỏng -> báo tên/dòng và giữ các quan sát tốt', async t => {
 const options = await workspace(t), file = join(options.historyDir, 'shopee.jsonl');
 await writeFile(file, (await readFile(file, 'utf8')) + 'invalid\n');
 const out = await runBestHoursAudit(options);
 assert.equal(out.violating_items, 0);
 assert.deepEqual(out.fileErrors, [{file: 'shopee.jsonl', line: history().length + 1, code: 'INVALID_JSONL'}]);
});
test('đọc tệp: thiếu snapshot hoặc kho lịch sử -> lỗi rõ ràng', async t => {
 const options = await workspace(t);
 await assert.rejects(runBestHoursAudit({...options, snapshotFile: join(options.historyDir, 'missing.json')}), {code: 'ENOENT'});
 await assert.rejects(runBestHoursAudit({...options, historyDir: join(options.historyDir, 'missing')}), {code: 'ENOENT'});
 assert.throws(() => audit([], {generatedAt: 'bad'}), /INVALID_GENERATED_AT/);
});
