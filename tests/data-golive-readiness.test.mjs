import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {dataGoLiveReadiness, runDataGoLiveReadiness} from '../scripts/data-golive-readiness.mjs';

const now = Date.parse('2026-11-20T05:00:00Z'), DAY = 86400000;
const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const iso = offset => new Date(now + offset).toISOString();
const source = () => ({label: 'fixture', checkedAt: iso(-1000), goPath: '/go/snapshot-fixture'});
const deal = index => ({id: platforms[index % 5] + ':sku-' + index, platform: platforms[index % 5],
 title: 'Món thử', status: 'AVAILABLE', evidence_tier: 'E2', priceVnd: 100000,
 source: source(), observed_at: iso(-1000), expiresAt: iso(DAY), goPath: '/go/snapshot-fixture',
 price_by_platform: platforms.slice(0, 3).map(platform => ({platform, price_vnd: 100000, source: source()}))});
const voucher = platform => ({id: platform + ':voucher', voucher_id: 'voucher-' + platform, code: 'FIXTURE', platform,
 title: 'Mã thử', status: 'AVAILABLE', scope: 'platform_wide', source: source(), observed_at: iso(-1000),
 expiresAt: iso(DAY), expires_at: iso(DAY), goPath: '/go/snapshot-fixture'});
function snapshot() {
 return {schema: 'site-snapshot-v1', generatedAt: iso(-1000), fixtureOnly: true, shelves: [
  {id: 'deals', items: Array.from({length: 8}, (_, index) => deal(index))},
  ...platforms.map(platform => ({id: 'vouchers-' + platform, items: [voucher(platform)]})),
  {id: 'danang-places', items: [{id: 'place', title: 'Quán Bún Bò', source: source(), observed_at: iso(-1000)}]},
  {id: 'danang-coffee', items: [{id: 'coffee', title: 'Cà phê Mộc', source: source(), observed_at: iso(-1000)}]}
 ]};
}
function points(item = deal(0), days = 7) {
 return Array.from({length: days}, (_, index) => ({item_id: item.id, platform: item.platform,
  price_vnd: 100000, source: 'fixture', source_kind: 'fixture', source_url: 'https://example.test/product',
  observed_at: iso(-index * DAY - 1000), variant_key: 'fixture-variant', seller_key: 'fixture-seller'}));
}
const measure = (input = snapshot(), history = []) => dataGoLiveReadiness(input, {history, now});
const claim = () => {
 const input = snapshot(), item = input.shelves[0].items[0];
 item.price_min_30d = 100000;
 return {input, item};
};

test('bốn cổng: snapshot đủ dữ liệu -> PASS, mã 0 và số đo chính xác', () => {
 const {input, item} = claim(), report = measure(input, points(item));
 assert.equal(report.status, 'PASS');
 assert.equal(report.exitCode, 0);
 assert.deepEqual(report.failing, []);
 assert.deepEqual(Object.values(report.gates).map(row => row.status), Array(4).fill('PASS'));
 assert.deepEqual(Object.values(report.gates.I2.by_platform).map(row => row.deals), [2, 2, 2, 1, 1]);
 assert.equal(report.gates.I2.platform_wide_vouchers, 5);
 assert.equal(report.gates.I3.cards_with_three_platforms, 8);
 assert.equal(report.gates.I4.rows[0].days_observed, 7);
 assert.equal(report.gates.I4.insufficient_history_skus, 0);
 assert.equal(report.gates.I9.unaccented_danang_names, 0);
 assert.equal(report.gates.I9.missing_dish_sentences, 0);
});

test('I2: thiếu deal một sàn -> FAIL và nêu sàn thiếu', () => {
 const input = snapshot();
 input.shelves[0].items = input.shelves[0].items.filter(item => item.platform !== 'cellphones');
 const report = measure(input);
 assert.equal(report.exitCode, 1);
 assert.equal(report.gates.I2.by_platform.cellphones.deals, 0);
 assert.deepEqual(report.gates.I2.missing_deal_platforms, ['cellphones']);
});

test('I2: thiếu nguồn, giá, giờ, hành động hoặc hết hạn -> deal không được đếm', () => {
 for (const mutate of [item => delete item.source, item => delete item.source.checkedAt,
  item => { item.priceVnd = 0; }, item => { item.source.checkedAt = iso(1); },
  item => { item.goPath = 'https://example.test'; }, item => { item.status = 'NEEDS_AFFILIATE'; },
  item => { item.expiresAt = iso(0); }, item => { item.expires_at = iso(0); },
  item => { item.source.checkedAt = iso(-72 * 3600000 - 1); }]) {
  const input = snapshot();
  mutate(input.shelves[0].items[4]);
  assert.equal(measure(input).gates.I2.by_platform.cellphones.deals, 0);
 }
 const input = snapshot();
 input.shelves[0].items[4].source.checkedAt = iso(-72 * 3600000);
 assert.equal(measure(input).gates.I2.by_platform.cellphones.deals, 1);
});

test('I2: phạm vi chưa biết, shop, thiếu hạn thật hoặc hết hạn đúng giờ -> không tính mã toàn sàn', () => {
 for (const mutate of [item => delete item.scope, item => { item.scope = 'shop'; },
  item => delete item.expires_at, item => { item.expires_at = iso(0); }, item => delete item.code]) {
  const input = snapshot();
  mutate(input.shelves[1].items[0]);
  const result = measure(input).gates.I2;
  assert.equal(result.status, 'FAIL');
  assert.equal(result.platform_wide_vouchers, 4);
  assert.deepEqual(result.missing_voucher_platforms, ['shopee']);
 }
});

test('I2: trùng id không nhân đôi, trùng code khác id vẫn là hai vé -> đếm theo danh tính', () => {
 const input = snapshot(), shelf = input.shelves[1];
 shelf.items.push({...shelf.items[0]}, {...shelf.items[0], id: 'shopee:alias'},
  {...shelf.items[0], id: 'shopee:other', voucher_id: 'other'});
 input.shelves[0].items.push({...input.shelves[0].items[4]});
 const result = measure(input).gates.I2;
 assert.equal(result.by_platform.shopee.platform_wide_vouchers, 2);
 assert.equal(result.by_platform.cellphones.deals, 1);
 assert.equal(result.platform_wide_vouchers, 6);
});

test('I2: giờ kiểm mã đúng 24 giờ -> đếm; quá một mili giây -> không đếm', () => {
 const input = snapshot(), item = input.shelves[1].items[0];
 item.source.checkedAt = iso(-24 * 3600000);
 assert.equal(measure(input).gates.I2.by_platform.shopee.platform_wide_vouchers, 1);
 item.source.checkedAt = iso(-24 * 3600000 - 1);
 assert.equal(measure(input).gates.I2.by_platform.shopee.platform_wide_vouchers, 0);
});

test('I3: một trong tám thẻ chỉ hai sàn -> FAIL dù có thẻ thứ chín đạt', () => {
 const input = snapshot();
 input.shelves[0].items[0].price_by_platform.pop();
 input.shelves[0].items.push(deal(8));
 const result = measure(input).gates.I3;
 assert.equal(result.status, 'FAIL');
 assert.equal(result.cards_with_three_platforms, 7);
 assert.equal(result.rows[0].platforms_with_evidence, 2);
 assert.equal(result.rows[7].sku, deal(7).id);
});

test('I3: thiếu nguồn hoặc lặp cùng sàn -> bằng chứng đó bị loại', () => {
 const input = snapshot(), item = input.shelves[0].items[0];
 delete item.price_by_platform[2].source;
 item.price_by_platform.push(...Array.from({length: 50}, () => item.price_by_platform[0]));
 const result = measure(input).gates.I3;
 assert.equal(result.cards_with_three_platforms, 7);
 assert.equal(result.rows[0].platforms_with_evidence, 2);
});

test('I3: không có thẻ hoặc mọi giá lỗi -> 0/8, không giảm mẫu số', () => {
 for (const empty of [true, false]) {
  const input = snapshot();
  if (empty) input.shelves[0].items = [];
  else for (const item of input.shelves[0].items) { item.priceVnd = 0; item.price_by_platform = []; }
  const result = measure(input).gates.I3;
  assert.equal(result.cards_with_three_platforms, 0);
  assert.equal(result.required_cards, 8);
  assert.equal(result.status, 'FAIL');
 }
});

test('I4: sáu ngày dù thẻ tự khai 30 ngày -> FAIL, đúng SKU và số ngày thật', () => {
 const {input, item} = claim();
 item.price_history_days = 30;
 const result = measure(input, points(item, 6)).gates.I4;
 assert.equal(result.insufficient_history_skus, 1);
 assert.deepEqual(result.rows, [{sku: item.id, platform: 'shopee', days_observed: 6}]);
 assert.equal(result.status, 'FAIL');
});

test('I4: thiếu nguồn, biến thể, giá, giờ hoặc lịch sử -> không đủ bảy ngày', () => {
 for (const field of ['source', 'source_kind', 'source_url', 'variant_key', 'price_vnd', 'observed_at']) {
  const {input, item} = claim(), history = points(item);
  delete history[0][field];
  assert.equal(measure(input, history).gates.I4.rows[0].days_observed, 6);
 }
 const {input} = claim();
 assert.equal(measure(input).gates.I4.insufficient_history_skus, 1);
 assert.equal(measure().gates.I4.claimed_skus, 0);
});

test('I4: lặp điểm, tương lai, fixture, ngoài 30 ngày và sai sàn -> không bù ngày còn thiếu', () => {
 const {input, item} = claim(), history = points(item, 6);
 history.push(...Array.from({length: 40}, () => history[0]),
  {...history[0], observed_at: iso(1)}, {...points(item)[6], fixtureOnly: true},
  {...history[0], observed_at: iso(-30 * DAY)}, {...points(item)[6], platform: 'lazada'});
 const result = measure(input, history).gates.I4;
 assert.equal(result.rows[0].days_observed, 6);
 assert.equal(result.status, 'FAIL');
});

test('I4: qua nửa đêm Việt Nam -> hai ngày dù cùng ngày UTC; trùng SKU trên kệ chỉ tính một', () => {
 const {input, item} = claim(), history = points(item, 5);
 history.push({...history[0], observed_at: '2026-11-14T16:59:59Z'},
  {...history[0], observed_at: '2026-11-14T17:00:00Z'});
 input.shelves.push({id: 'quick-picks', items: [{...item}]});
 const result = measure(input, history).gates.I4;
 assert.equal(result.rows[0].days_observed, 7);
 assert.equal(result.claimed_skus, 1);
 assert.equal(result.status, 'PASS');
});

test('I4: khác nguồn, người bán, biến thể hoặc xung đột cùng giờ -> không trộn lịch sử', () => {
 for (const field of ['source_url', 'seller_key', 'variant_key']) {
  const {input, item} = claim(), history = points(item);
  history[6][field] += '-other';
  assert.equal(measure(input, history).gates.I4.rows[0].days_observed, 0);
 }
 const {input, item} = claim(), history = points(item);
 history.push({...history[6], price_vnd: 1});
 assert.equal(measure(input, history).gates.I4.rows[0].days_observed, 6);
});

test('I4: tiền tố sàn và tên miền do build thêm -> ghép đúng kho lịch sử', () => {
 const {input} = claim(), item = input.shelves[0].items[0];
 item.platform = 'cellphones'; item.id = 'cellphones:cellphones.com.vn:123';
 const history = points(item).map(point => ({...point, item_id: 'cellphones:123'}));
 assert.equal(measure(input, history).gates.I4.rows[0].days_observed, 7);
});

test('I9: tên quán không dấu -> FAIL và trả tên, kệ cụ thể', () => {
 const input = snapshot();
 input.shelves.at(-1).items[0].title = 'Ca phe Moc';
 const result = measure(input).gates.I9;
 assert.equal(result.status, 'FAIL');
 assert.equal(result.unaccented_danang_names, 1);
 assert.deepEqual(result.names[0], {shelf: 'danang-coffee', sku: 'coffee', name: 'Ca phe Moc'});
});

test('I9: Unicode dấu tách, tên ngoài Đà Nẵng hoặc không có tên -> không báo mất dấu giả', () => {
 const input = snapshot();
 input.shelves.at(-1).items[0].title = 'Cà phê Mộc'.normalize('NFD');
 input.shelves[0].items[0].title = 'Ten san pham';
 input.shelves.at(-2).items.push({id: 'empty'});
 assert.equal(measure(input).gates.I9.unaccented_danang_names, 0);
});

test('I9: câu thiếu món trong emptyReason và copy -> đếm câu, giữ đường dẫn', () => {
 const input = snapshot();
 input.shelves[0].emptyReason = 'Hôm nay chưa đủ món đáng chọn. Thiếu món cho kệ này!';
 input.copy = {states: {books: {empty: 'Chưa có món nào.'}}, hero: 'Mỗi ngày chọn đáng tiền.'};
 const result = measure(input).gates.I9;
 assert.equal(result.missing_dish_sentences, 3);
 assert.equal(result.status, 'FAIL');
 assert.equal(result.sentences[2].path, 'snapshot.copy.states.books.empty');
});

test('I9: mọi tên lỗi và nhiều câu thiếu -> xử lý hết, không giới hạn tám thẻ', () => {
 const input = snapshot(), shelf = input.shelves.at(-1);
 shelf.items = Array.from({length: 120}, (_, index) => ({id: 'venue-' + index, title: 'Ca phe Moc', reason: 'Thiếu món.'}));
 const result = measure(input).gates.I9;
 assert.equal(result.unaccented_danang_names, shelf.items.length);
 assert.equal(result.missing_dish_sentences, shelf.items.length);
});

test('đầu vào: thiếu kệ, kiểu sai và giờ sai -> từ chối; snapshot rỗng -> FAIL', () => {
 for (const input of [null, {}, {shelves: [null]}, {shelves: [{id: 'deals'}]}])
  assert.throws(() => measure(input), /DATA_GOLIVE_INPUT_INVALID/);
 assert.throws(() => dataGoLiveReadiness(snapshot(), {now: NaN}), /DATA_GOLIVE_INPUT_INVALID/);
 assert.equal(measure({shelves: []}).status, 'FAIL');
});

test('cổng: không sửa snapshot, lịch sử và không đổi kết quả khi chạy lại -> ổn định', () => {
 const {input, item} = claim(), history = points(item), before = JSON.stringify([input, history]);
 assert.deepEqual(measure(input, history), measure(input, history));
 assert.equal(JSON.stringify([input, history]), before);
});

test('hợp đồng: cố ý hạ ngưỡng I4 còn sáu ngày -> phép kiểm bắt được lỗi', async () => {
 const {input, item} = claim(), history = points(item, 6);
 const contract = fn => assert.equal(fn(input, {history, now}).gates.I4.insufficient_history_skus, 1);
 contract(dataGoLiveReadiness);
 const file = new URL('../scripts/data-golive-readiness.mjs', import.meta.url);
 const original = await readFile(file, 'utf8');
 const broken = original.replace('row.days_observed < 7', 'row.days_observed < 6')
  .replace("'./top8-platform-evidence.mjs'", JSON.stringify(new URL('../scripts/top8-platform-evidence.mjs', import.meta.url).href))
  .replace("'../lib/voucher-scope-rank.mjs'", JSON.stringify(new URL('../lib/voucher-scope-rank.mjs', import.meta.url).href));
 assert.notEqual(original, broken);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 assert.throws(() => contract(mutant.dataGoLiveReadiness), assert.AssertionError);
});

async function withFiles(run) {
 const directory = await mkdtemp(join(tmpdir(), 'jayt-data-golive-'));
 try {
  const snapshotFile = join(directory, 'snapshot.json'), historyDirectory = join(directory, 'history');
  const outFile = join(directory, 'out', 'data-golive-readiness.json');
  const {input, item} = claim(), history = points(item);
  await mkdir(historyDirectory);
  await writeFile(snapshotFile, JSON.stringify(input));
  await writeFile(join(historyDirectory, 'shopee.jsonl'), history.map(point => JSON.stringify(point)).join('\n') + '\n');
  await run({snapshotFile, historyDirectory, outFile, input, history});
 } finally { await rm(directory, {recursive: true, force: true}); }
}

test('chạy độc lập: đọc JSONL, bỏ tệp fixture, ghi đúng báo cáo và bảng bốn cổng -> PASS', async () => {
 await withFiles(async ({snapshotFile, historyDirectory, outFile}) => {
  await writeFile(join(historyDirectory, 'shopee.fixture.jsonl'), '{not evidence');
  const before = await readFile(snapshotFile, 'utf8'), logs = [];
  const report = await runDataGoLiveReadiness({snapshotFile, directory: historyDirectory, outFile, now, log: line => logs.push(line)});
  assert.equal(report.status, 'PASS');
  assert.deepEqual(JSON.parse(await readFile(outFile, 'utf8')), report);
  assert.equal(logs.length, 5);
  assert.match(logs[4], /^I9\tPASS\t/);
  assert.equal(await readFile(snapshotFile, 'utf8'), before);
 });
});

test('chạy độc lập: kho vắng -> báo SKU thiếu; JSONL hỏng -> lỗi tên tệp và dòng', async () => {
 await withFiles(async ({snapshotFile, historyDirectory, outFile}) => {
  const result = await runDataGoLiveReadiness({snapshotFile, directory: join(historyDirectory, 'missing'), outFile, now, log: () => {}});
  assert.equal(result.gates.I4.insufficient_history_skus, 1);
  assert.equal(result.exitCode, 1);
  await writeFile(join(historyDirectory, 'shopee.jsonl'), '{}\n{torn\n');
  await assert.rejects(runDataGoLiveReadiness({snapshotFile, directory: historyDirectory, outFile, now}), /shopee.jsonl:2/);
 });
});

test('dòng lệnh: đủ bốn cổng -> mã 0; một cổng lỗi -> mã 1 kèm chỉ số cụ thể', async () => {
 await withFiles(async ({snapshotFile, historyDirectory, outFile, input}) => {
  const args = ['--snapshot', snapshotFile, '--history', historyDirectory, '--out', outFile, '--now', iso(0)];
  const invoke = extra => spawnSync(process.execPath, ['scripts/data-golive-readiness.mjs', ...extra],
   {encoding: 'utf8', timeout: 10000});
  const success = invoke(args);
  assert.equal(success.status, 0, success.stderr);
  assert.equal(JSON.parse(await readFile(outFile, 'utf8')).status, 'PASS');
  input.shelves.at(-1).items[0].title = 'Ca phe Moc';
  await writeFile(snapshotFile, JSON.stringify(input));
  const failure = invoke(args);
  assert.equal(failure.status, 1, failure.stderr);
  assert.match(failure.stdout, /I9\tFAIL\t.*"unaccented_danang_names":1/);
  assert.deepEqual(JSON.parse(await readFile(outFile, 'utf8')).failing, ['I9']);
  for (const invalid of [['--unknown', 'x'], ['--now'], ['--now', 'bad'], ['--out', 'x', '--out', 'y']])
   assert.equal(invoke(invalid).status, 1);
 });
});

test('chạy độc lập: ngoài gốc repo, từng cổng hỏng -> mã 1 và đúng chỉ số; dữ liệu đủ -> mã 0', async () => {
 await withFiles(async ({snapshotFile, historyDirectory, outFile, input, history}) => {
  const script = fileURLToPath(new URL('../scripts/data-golive-readiness.mjs', import.meta.url));
  const cases = [
   ['I2', draft => {
    draft.shelves[0].items = draft.shelves[0].items.filter(item => item.platform !== 'cellphones');
    draft.shelves[0].items.push(deal(8));
   },
    history, result => assert.deepEqual(result.missing_deal_platforms, ['cellphones'])],
   ['I3', draft => { draft.shelves[0].items[0].price_by_platform.pop(); },
    history, result => assert.equal(result.cards_with_three_platforms, 7)],
   ['I4', () => {}, history.slice(0, 6), result => {
    assert.equal(result.insufficient_history_skus, 1);
    assert.equal(result.rows[0].days_observed, 6);
   }],
   ['I9', draft => { draft.shelves.at(-1).items[0].title = 'Ca phe Moc'; },
    history, result => assert.equal(result.unaccented_danang_names, 1)],
   [null, () => {}, history, () => {}]
  ];
  for (const [gate, mutate, observations, check] of cases) {
   const draft = structuredClone(input);
   mutate(draft);
   await writeFile(snapshotFile, JSON.stringify(draft));
   await writeFile(join(historyDirectory, 'shopee.jsonl'), observations.map(point => JSON.stringify(point)).join('\n') + '\n');
   const child = spawnSync(process.execPath, [script, '--snapshot', snapshotFile, '--history', historyDirectory,
    '--out', outFile, '--now', iso(0)], {cwd: dirname(snapshotFile), encoding: 'utf8', timeout: 10000});
   assert.equal(child.status, gate ? 1 : 0, child.stderr);
   const report = JSON.parse(await readFile(outFile, 'utf8'));
   assert.equal(report.exitCode, child.status);
   assert.deepEqual(report.failing, gate ? [gate] : []);
   if (gate) {
    assert.ok(child.stdout.includes(gate + '\tFAIL\t'));
    check(report.gates[gate]);
   } else assert.deepEqual(Object.values(report.gates).map(result => result.status), Array(4).fill('PASS'));
  }
 });
});
