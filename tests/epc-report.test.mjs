import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {epcDashboard} from '../lib/epc-report.mjs';
import {buildDailyReport} from '../scripts/daily-report.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10353/epc.json', import.meta.url), 'utf8'));
const input = () => structuredClone(fixture);
const conversion = patch => ({...fixture.conversions[0], ...patch});
const click = patch => ({...fixture.clicks[0], ...patch});
const report = (conversions, clicks) => epcDashboard({conversions, clicks});

test('EPC: đủ conversions và clicks -> thu nhập duyệt chia lượt bấm theo khối và sàn', () => {
 const result = epcDashboard(input());
 assert.equal(result.totals.revenue, 180);
 assert.equal(result.totals.clicks, 15);
 assert.equal(result.totals.epc, 12);
 assert.equal(result.totals.conversionRate, 2 / 15);
 assert.deepEqual(result.byBlock.map(row => [row.block, row.clicks, row.revenue, row.epc, row.conversionRate]),
  [['deal-soc', 12, 180, 15, 2 / 12], ['voucher', 3, 0, 0, 0]]);
 assert.deepEqual(result.byPlatform.map(row => [row.platform, row.clicks, row.revenue, row.epc]),
  [['lazada', 7, 60, 60 / 7], ['shopee', 8, 120, 15]]);
});

test('EPC: thiếu nguồn đầu vào -> thiếu dữ liệu, không bịa số không', () => {
 for (const value of [undefined, {}, {conversions: []}, {clicks: []}, {conversions: null, clicks: []}])
  assert.deepEqual(epcDashboard(value), {status: 'MISSING_INPUT', totals: null, byBlock: null, byPlatform: null});
});

test('EPC: mảng rỗng và lượt bấm bằng không -> tỷ lệ null, không NaN hay Infinity', () => {
 const empty = report([], []);
 assert.deepEqual(empty.byBlock, []);
 assert.deepEqual(empty.byPlatform, []);
 assert.equal(empty.totals.revenue, 0);
 for (const clicks of [[], [click({clicks: 0})]]) {
  const result = report([conversion({commission: 0})], clicks);
  assert.equal(result.totals.epc, null);
  assert.equal(result.totals.conversionRate, null);
  assert.equal(result.byBlock[0].revenue, 0);
 }
 assert.equal(report([], [click({clicks: 0})]).totals.clicks, 0);
 assert.equal(report([conversion({})], []).totals.clicks, null);
});

test('EPC: một nhóm thiếu lượt bấm, một nhóm có số không -> mỗi nhóm giữ đúng mẫu số', () => {
 const result = report([
  conversion({}),
  conversion({tx_id: 'b', platform: 'tiki', utm_content: 'voucher-1', commission: 40})
 ], [click({clicks: 8}), click({block: 'voucher', platform: 'lazada', clicks: 0})]);
 const voucher = result.byBlock.find(row => row.block === 'voucher');
 const tiki = result.byPlatform.find(row => row.platform === 'tiki');
 const shopee = result.byPlatform.find(row => row.platform === 'shopee');
 assert.equal(voucher.clicks, 0);
 assert.equal(tiki.clicks, null);
 for (const row of [voucher, tiki]) {
  assert.equal(row.revenue, 40);
  assert.equal(row.epc, null);
  assert.equal(row.conversionRate, null);
  assert.deepEqual(row.byStatus.approved, {orders: 1, revenue: 40, epc: null, conversionRate: null});
 }
 assert.equal(shopee.epc, 15);
 assert.equal(shopee.conversionRate, 1 / 8);
});

test('EPC: 10000 đơn -> cộng chính xác, không nhân doanh thu với số clicks', () => {
 const conversions = Array.from({length: 10000}, (_, index) => conversion({tx_id: String(index), commission: 0.01}));
 const result = report(conversions, [click({clicks: conversions.length * 2})]);
 assert.equal(result.totals.revenue, 100);
 assert.equal(result.totals.epc, 0.005);
 assert.equal(result.totals.conversionRate, 0.5);
 assert.equal(result.totals.byStatus.approved.orders, conversions.length);
});

test('trạng thái: chờ, duyệt, hủy -> từng doanh thu và tỷ lệ riêng', () => {
 const result = epcDashboard(input());
 assert.deepEqual(result.totals.byStatus, {
  pending: {orders: 1, revenue: 40, epc: 40 / 15, conversionRate: 1 / 15},
  approved: {orders: 2, revenue: 180, epc: 12, conversionRate: 2 / 15},
  cancelled: {orders: 1, revenue: 30, epc: 2, conversionRate: 1 / 15}
 });
 assert.equal(result.revenueBasis, 'approved_commission');
 assert.equal(result.rateBasis, 'orders_per_click');
});

test('trạng thái: khối và sàn có lượt bấm khác nhau -> dùng đúng mẫu số cho từng trạng thái', () => {
 const {byBlock, byPlatform} = epcDashboard(input());
 const deal = byBlock.find(row => row.block === 'deal-soc');
 const voucher = byBlock.find(row => row.block === 'voucher');
 const shopee = byPlatform.find(row => row.platform === 'shopee');
 const lazada = byPlatform.find(row => row.platform === 'lazada');
 assert.deepEqual(deal.byStatus.pending, {orders: 1, revenue: 40, epc: 40 / 12, conversionRate: 1 / 12});
 assert.deepEqual(shopee.byStatus.pending, {orders: 1, revenue: 40, epc: 5, conversionRate: 1 / 8});
 assert.deepEqual(voucher.byStatus.cancelled, {orders: 1, revenue: 30, epc: 10, conversionRate: 1 / 3});
 assert.deepEqual(lazada.byStatus.cancelled, {orders: 1, revenue: 30, epc: 30 / 7, conversionRate: 1 / 7});
 assert.deepEqual(voucher.byStatus.approved, {orders: 0, revenue: 0, epc: 0, conversionRate: 0});
 assert.equal(lazada.conversionRate, 1 / 7);
});

test('trạng thái: thiếu hoặc sai mã -> từ chối thay vì gộp vào duyệt', () => {
 for (const status of [undefined, null, '1', 3, -1, NaN])
  assert.throws(() => report([conversion({status})], []), /EPC_CONVERSION_INVALID/);
});

test('trạng thái: chỉ chờ hoặc chỉ hủy -> thu nhập duyệt bằng không', () => {
 for (const status of [0, 2]) {
  const result = report([conversion({status})], [click({})]);
  assert.equal(result.totals.revenue, 0);
  assert.equal(result.totals.epc, 0);
  assert.equal(result.totals.conversionRate, 0);
  assert.equal(result.totals.byStatus[status === 0 ? 'pending' : 'cancelled'].revenue, 120);
 }
});

test('trạng thái: toàn bộ lô lớn sai -> không trả tổng một phần', () => {
 const invalid = Array.from({length: 10000}, (_, index) => conversion({tx_id: String(index), status: 9}));
 assert.throws(() => report([conversion({}), ...invalid], [click({})]), /EPC_CONVERSION_INVALID/);
});

test('danh tính: cùng tx_id lặp -> chỉ tính một lần', () => {
 const row = conversion({});
 assert.deepEqual(report([row, {...row}], [click({})]), report([row], [click({})]));
});

test('danh tính: thiếu khóa hoặc cùng khóa khác nội dung -> từ chối', () => {
 for (const tx_id of [undefined, '', ' ', 1])
  assert.throws(() => report([conversion({tx_id})], []), /EPC_CONVERSION_INVALID/);
 for (const patch of [{commission: 121}, {status: 2}, {utm_content: 'voucher-1'}, {platform: 'tiki'}])
  assert.throws(() => report([conversion({}), conversion(patch)], []), /EPC_CONVERSION_CONFLICT/);
});

test('danh tính: vị trí khác nhau trong cùng khối, dấu tiếng Việt và dấu phẩy -> giữ đúng khối', () => {
 const result = report([conversion({utm_content: 'món,đáng-tiền-1'}),
  conversion({tx_id: 'b', utm_content: 'món,đáng-tiền-2'})], [click({block: 'món,đáng-tiền', clicks: 2})]);
 assert.equal(result.byBlock[0].block, 'món,đáng-tiền');
 assert.equal(result.byBlock[0].revenue, 240);
 assert.equal(result.byBlock[0].epc, 120);
});

test('danh tính: lô lớn trùng khóa -> không tăng đơn hoặc tiền', () => {
 const row = conversion({});
 assert.deepEqual(report(Array.from({length: 10000}, () => ({...row})), [click({})]), report([row], [click({})]));
});

test('đầu vào: thiếu từng trường bắt buộc -> từ chối rõ ràng', () => {
 for (const [rows, fields] of [[fixture.conversions, ['tx_id', 'platform', 'utm_content', 'commission', 'status', 'source', 'observed_at']],
  [fixture.clicks, ['block', 'platform', 'clicks', 'source', 'observed_at']]]) {
  for (const field of fields) {
   const row = {...rows[0]}; delete row[field];
   assert.throws(() => rows === fixture.conversions ? report([row], []) : report([], [row]), /^Error: EPC_/, field);
  }
 }
});

test('đầu vào: sai kiểu, số âm, tiền lẻ quá mức và UTM sai -> không phát chỉ số', () => {
 for (const value of [{conversions: {}, clicks: []}, {conversions: [], clicks: false}])
  assert.throws(() => epcDashboard(value), /EPC_INPUT_INVALID/);
 for (const patch of [{commission: -1}, {commission: Infinity}, {commission: '120'}, {commission: 0.001},
  {platform: 'unknown'}, {utm_content: 'no-position'}, {utm_content: 'deal-0'}, {utm_content: 'deal-1x'},
  {utm_content: 'deal-9007199254740992'}, {source: ''}, {observed_at: 'invalid'}])
  assert.throws(() => report([conversion(patch)], []), /^Error: EPC_/);
 for (const patch of [{clicks: -1}, {clicks: 1.5}, {clicks: '8'}, {clicks: Infinity}, {block: ''}, {platform: null}])
  assert.throws(() => report([], [click(patch)]), /EPC_CLICK_INVALID/);
});

test('tiền: số lẻ và cộng các dòng click cùng khối -> kết quả chính xác', () => {
 const result = report([conversion({commission: 0.1}), conversion({tx_id: 'b', commission: 0.2})],
  [click({clicks: 1}), click({clicks: 2})]);
 assert.equal(result.totals.revenue, 0.3);
 assert.equal(result.totals.clicks, 3);
 assert.equal(result.totals.epc, 0.3 / 3);
});

test('tiền: tổng clicks hoặc hoa hồng vượt số nguyên an toàn -> từ chối', () => {
 assert.equal(report([], [click({clicks: Number.MAX_SAFE_INTEGER})]).totals.clicks, Number.MAX_SAFE_INTEGER);
 assert.throws(() => report([], [click({clicks: Number.MAX_SAFE_INTEGER}), click({clicks: 1})]), /EPC_TOTAL_INVALID/);
 assert.throws(() => report([conversion({commission: Number.MAX_SAFE_INTEGER})], []), /EPC_MONEY_INVALID/);
 assert.throws(() => report([conversion({commission: 90071992547409}),
  conversion({tx_id: 'b', commission: 1})], []), /EPC_TOTAL_INVALID/);
});

test('đầu ra: đảo đầu vào và thêm trường riêng tư -> bất biến, không rò giao dịch', () => {
 const original = input(), before = structuredClone(original);
 assert.deepEqual(epcDashboard(original), epcDashboard({conversions: [...original.conversions].reverse(), clicks: [...original.clicks].reverse()}));
 assert.deepEqual(original, before);
 const result = report([conversion({email: 'private@example.test', tx_id: 'private-id'})], [click({})]);
 assert.doesNotMatch(JSON.stringify(result), /private|tx_id|utm_content|observed_at/);
});

test('sàn: mọi sàn hợp lệ và khối chỉ có click -> không lẫn doanh thu', () => {
 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const result = report(platforms.map((platform, index) => conversion({platform, tx_id: String(index), commission: index + 1})),
  [...platforms.map(platform => click({platform, clicks: 1})), click({block: 'chỉ-bấm', clicks: 2})]);
 for (const [index, platform] of platforms.entries())
  assert.equal(result.byPlatform.find(row => row.platform === platform).revenue, index + 1);
 assert.equal(result.byBlock.find(row => row.block === 'chỉ-bấm').revenue, 0);
 assert.equal(result.byBlock.find(row => row.block === 'chỉ-bấm').conversionRate, 0);
});

test('nối dây: báo cáo ngày -> cùng kết quả EPC và giữ tổng cũ', async () => {
 const bundle = JSON.parse((await readFile(new URL('../fixtures/at-transactions.sample.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
 const baseline = await buildDailyReport({bundle, day: bundle.day, fixtureOnly: true, now: 0});
 const result = await buildDailyReport({bundle: {...bundle, ...input()}, day: bundle.day, fixtureOnly: true, now: 0});
 assert.equal(result.status, baseline.status);
 assert.deepEqual(result.totals, baseline.totals);
 assert.deepEqual(result.epcDashboard, epcDashboard(input()));
 assert.equal(baseline.epcDashboard.status, 'MISSING_INPUT');
});

test('nối dây: EPC hỏng -> giữ báo cáo ngày và thông báo lỗi riêng', async () => {
 const bundle = JSON.parse((await readFile(new URL('../fixtures/at-transactions.sample.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
 const baseline = await buildDailyReport({bundle, day: bundle.day, fixtureOnly: true, now: 0});
 const result = await buildDailyReport({bundle: {...bundle, conversions: [conversion({status: 9})], clicks: []}, day: bundle.day, now: 0});
 assert.equal(result.status, baseline.status);
 assert.deepEqual(result.totals, baseline.totals);
 assert.deepEqual(result.epcDashboard, {status: 'INVALID_INPUT', totals: null, byBlock: null, byPlatform: null});
});

test('nối dây: lịch chạy và ghi báo cáo -> hàm được gọi ngoài test', async () => {
 const workflow = await readFile(new URL('../.github/workflows/daily-report.yml', import.meta.url), 'utf8');
 const source = await readFile(new URL('../scripts/daily-report.mjs', import.meta.url), 'utf8');
 assert.match(workflow, /cron: '30 23 \* \* \*'/);
 assert.match(workflow, /node scripts\/daily-report.mjs --live state\/daily-report.json/);
 assert.match(source, /epcDashboard\(\{conversions: bundle.conversions, clicks: bundle.clicks\}\)/);
 assert.match(source, /epcDashboard: epc/);
 assert.match(source, /writeFile\(out, JSON.stringify\(result/);
});

test('đột biến: bỏ tách trạng thái, chống trùng, cộng clicks hoặc chia thu nhập -> test bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/epc-report.mjs', import.meta.url), 'utf8');
 const verify = build => {
  const value = input(); value.conversions.push({...value.conversions[0]});
  const result = build(value);
  assert.equal(result.totals.revenue, 180);
  assert.equal(result.totals.epc, 12);
  assert.equal(result.totals.clicks, 15);
  assert.equal(result.totals.byStatus.pending.revenue, 40);
  assert.equal(result.byPlatform.find(row => row.platform === 'lazada').byStatus.cancelled.conversionRate, 1 / 7);
  assert.equal(build({conversions: value.conversions, clicks: []}).totals.epc, null);
  assert.throws(() => build({conversions: [conversion({status: 9})], clicks: []}), /EPC_CONVERSION_INVALID/);
 };
 verify(epcDashboard);
 for (const [before, after] of [
  ['value.states[row.status]', 'value.states[1]'],
  ['if (seen.has(row.tx_id))', 'if (false)'],
  ['value.clicks = add(value.clicks ?? 0, row.clicks)', 'value.clicks = row.clicks'],
  ['revenue / value.clicks', 'revenue * value.clicks'],
  ['groups(attribution[1], row.platform)', "groups(attribution[1], 'shopee')"],
  ['value.clicks ? revenue / value.clicks : null', 'revenue / value.clicks'],
  ['[0, 1, 2].includes(row.status)', 'true']
 ]) {
  assert.ok(source.includes(before), before);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
  assert.throws(() => verify(mutant.epcDashboard), assert.AssertionError, before);
 }
});
