import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {parseWalletOffers, collectWalletOffers, runWalletOffersJob} from '../scripts/wallet-offers-job.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10307/public-page.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.observed_at), DAY = 86400000;
const source = () => structuredClone(fixture.config.sources[0]);
const options = {now, fixtureOnly: true};
const page = html => async () => new Response(html, {headers: {'content-type': 'text/html'}});
const collect = (sources = [source()], html = fixture.html, extra = {}) =>
 collectWalletOffers({sources, ...extra}, {...options, fetchImpl: page(html)});
const row = (html = fixture.html) => parseWalletOffers(html, source(), options)[0];
const card = fixture.html.match(/<article[\s\S]*<\/article>/)[0];
async function workspace(run) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-wallet-'));
 try { await run(root); } finally { await rm(root, {recursive: true, force: true}); }
}

test('mẫu trang: đủ dữ liệu -> giữ mã, điều kiện, sàn và nguồn thật của fixture', async () => {
 const result = await collect();
 assert.equal(result.status, 'READY');
 assert.deepEqual(result.records, [{voucher_id: 'wallet-1', code: 'VI30',
  conditions: 'Thanh toán bằng ví, đơn từ 300.000 đồng.', expires_at: '2026-12-14T00:00:00.000Z',
  platforms: ['shopee', 'lazada'], provider: 'momo', source: 'fixture',
  source_url: source().source_url, observed_at: fixture.observed_at, fixtureOnly: true}]);
 assert.equal(result.publication, 'HELD_FIXTURE');
});

for (const field of ['voucher_id', 'code', 'conditions', 'expires_at', 'platforms']) {
 test(`mẫu trang: thiếu ${field} -> HELD, không đoán trường`, async () => {
  const {start, end} = source().template[field];
  const html = fixture.html.replace(fixture.html.slice(fixture.html.indexOf(start), fixture.html.indexOf(end) + end.length), '');
  const result = await collect([source()], html);
  assert.equal(result.status, 'HELD'); assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
 });
}

for (const [name, mutate] of [
 ['thiếu quyền', s => { s.rights = null; }], ['quyền bị từ chối', s => { s.rights.allowed = false; }],
 ['thiếu căn cứ quyền', s => { s.rights.evidence_url = ''; }],
 ['robots cấm', s => { s.robots.allowed = false; }], ['robots sai nguồn', s => { s.robots.source_url = 'https://momo.vn/api'; }],
 ['hết hạn quyền', s => { s.rights.observed_at = new Date(now - 3 * DAY - 1).toISOString(); }],
 ['robots từ tương lai', s => { s.robots.observed_at = new Date(now + 1).toISOString(); }],
 ['nguồn ngoài tên miền', s => { s.source_url = 'https://momo.vn.example.org/offers'; }],
 ['API nội bộ', s => { s.source_url = 'https://momo.vn/api/offers'; }],
 ['nguồn tắt', s => { s.enabled = false; }], ['mẫu chưa biết', s => { s.template = null; }]
]) test(`quyền nguồn: ${name} -> HELD trước tải`, async () => {
 const s = source(); mutate(s); let calls = 0;
 const result = await collectWalletOffers({sources: [s]}, {...options, fetchImpl: async () => { calls++; throw Error('network'); }});
 assert.equal(result.status, 'HELD'); assert.equal(calls, 0); assert.deepEqual(result.records, []);
});

test('quyền nguồn: đúng biên 72 giờ -> đọc được; fixture không được vào kỳ thật', async () => {
 const s = source(); s.rights.observed_at = s.robots.observed_at = new Date(now - 3 * DAY).toISOString();
 assert.equal((await collect([s])).status, 'READY');
 const result = await collectWalletOffers({sources: [s]}, {now, fetchImpl: () => { throw Error('must not fetch'); }});
 assert.equal(result.held[0].reason, 'FIXTURE_FORBIDDEN');
});

for (const [name, expiry, expected] of [
 ['đúng 60 ngày', now + 60 * DAY, 'READY'], ['quá 60 ngày 1 ms', now + 60 * DAY + 1, 'HELD'],
 ['hết hạn đúng giờ', now, 'HELD'], ['còn 1 ms', now + 1, 'READY'], ['quá hạn', now - 1, 'HELD']
]) test(`hạn thật: ${name} -> ${expected}`, async () => {
 const result = await collect([source()], fixture.html.replace('2026-12-14T00:00:00.000Z', new Date(expiry).toISOString()));
 assert.equal(result.status, expected);
 if (expected === 'READY') assert.equal(Date.parse(result.records[0].expires_at), expiry);
 else assert.deepEqual(result.records, []);
});

test('hạn thật: thiếu múi giờ hoặc ngày sai -> HELD', async () => {
 for (const expiry of ['2026-11-30', 'not-a-date', '2026-13-01T00:00:00Z', '2026-11-31T00:00:00Z', '2026-11-30T24:00:00Z'])
  assert.equal((await collect([source()], fixture.html.replace('2026-12-14T00:00:00.000Z', expiry))).status, 'HELD');
});

test('danh tính: trùng id giống nhau -> một bản ghi; cùng code khác id -> giữ cả hai', async () => {
 assert.deepEqual((await collect([source()], card + card)).records, [row()]);
 const result = await collect([source()], card + card.replace('wallet-1', 'wallet-2'));
 assert.deepEqual(result.records.map(r => r.voucher_id), ['wallet-1', 'wallet-2']);
 assert.ok(result.records.every(r => r.code === 'VI30'));
});

test('danh tính: trùng id khác điều kiện -> HELD, không chọn tùy ý', async () => {
 const result = await collect([source()], card + card.replace('300.000', '500.000'));
 assert.equal(result.held[0].reason, 'SOURCE_ID_CONFLICT'); assert.deepEqual(result.records, []);
});

test('cấu trúc: đổi thẻ, thiếu thẻ đóng, captcha hoặc không có mục -> HELD', async () => {
 for (const html of [fixture.html.replace('wallet-offer', 'new-offer'), card.replace('</article>', ''), 'captcha' + card, '<html></html>'])
  assert.equal((await collect([source()], html)).status, 'HELD');
});

for (const field of ['voucher_id', 'code', 'conditions', 'expires_at', 'platforms']) {
 test(`cấu trúc: lặp trường ${field} -> HELD, giữ bản cũ`, async () => {
  const {start, end} = source().template[field];
  const fragment = card.slice(card.indexOf(start), card.indexOf(end) + end.length);
  const previous = {records: [row()]};
  const result = await collect([source()], card.replace(fragment, fragment + fragment), {previous});
  assert.equal(result.status, 'HELD');
  assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
  assert.deepEqual(result.records, previous.records);
 });
}

test('cấu trúc: thẻ đóng trường thừa trước hoặc sau giá trị -> HELD', async () => {
 for (const replacement of ['</code><code>VI30</code>', '<code>VI30</code></code>']) {
  const result = await collect([source()], card.replace('<code>VI30</code>', replacement));
  assert.equal(result.status, 'HELD');
  assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
  assert.deepEqual(result.records, []);
 }
});

test('cấu trúc: hai thẻ liền nhau, trường duy nhất có dấu và thực thể -> giữ đủ giá trị', async () => {
 const result = await collect([source()], card.replace('Thanh toán bằng ví,', 'Thanh toán&nbsp;bằng ví &amp; thẻ,') +
  card.replace('wallet-1', 'wallet-2'));
 assert.equal(result.status, 'READY');
 assert.deepEqual(result.records.map(r => r.voucher_id), ['wallet-1', 'wallet-2']);
 assert.equal(result.records[0].conditions, 'Thanh toán bằng ví & thẻ, đơn từ 300.000 đồng.');
});

test('cấu trúc: thẻ ưu đãi lồng nhau có hoặc thiếu thẻ đóng ngoài -> HELD', async () => {
 const nested = source().template.item.start + card;
 for (const html of [nested, nested + source().template.item.end]) {
  const result = await collect([source()], html);
  assert.equal(result.status, 'HELD');
  assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
  assert.deepEqual(result.records, []);
 }
});

test('cấu trúc mục: thẻ cân bằng và nội dung ngoài mục -> giữ đúng hai ưu đãi', async () => {
 const result = await collect([source()], '<main>Ưu đãi công khai' + card + '<hr>' +
  card.replace('wallet-1', 'wallet-2') + '</main>');
 assert.equal(result.status, 'READY');
 assert.deepEqual(result.records.map(r => r.voucher_id), ['wallet-1', 'wallet-2']);
});

for (const [name, html] of [
 ['trước mục đầu', '</article>' + card],
 ['giữa hai mục', card + '</article>' + card.replace('wallet-1', 'wallet-2')],
 ['ngay sau mục cuối', card + '</article>'],
 ['không có thẻ mở', '</article>']
]) test(`cấu trúc mục: thừa thẻ đóng ${name} -> HELD, giữ nguyên bản cũ`, async () => {
 const previous = {records: [row()]};
 const result = await collect([source()], html, {previous});
 assert.equal(result.status, 'HELD');
 assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
 assert.deepEqual(result.records, previous.records);
});

test('cấu trúc mục: thừa thẻ đóng sau mục thứ 500 -> hủy lần thu, không ghi đè', async () => workspace(async root => {
 const configFile = join(root, 'sources.json'), outputFile = join(root, 'offers.json');
 const s = source(); delete s.fixtureOnly;
 await writeFile(configFile, JSON.stringify({sources: [s]}));
 await runWalletOffersJob({execute: true, configFile, outputFile}, {now, fetchImpl: page(card)});
 const saved = await readFile(outputFile, 'utf8');
 const result = await runWalletOffersJob({execute: true, configFile, outputFile},
  {now: now + 1, fetchImpl: page(card.repeat(500) + '</article>')});
 assert.equal(result.status, 'HELD');
 assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
 assert.equal(result.writes, 0);
 assert.equal(await readFile(outputFile, 'utf8'), saved);
}));

test('cấu trúc: mục cuối trong 500 mục bị lồng hoặc lặp trường -> bỏ cả lần thu, giữ bản cũ', async () => {
 const previous = {records: [row()]};
 for (const last of [source().template.item.start + card + source().template.item.end,
  card.replace('</code>', '</code><code>KHAC</code>')]) {
  const result = await collect([source()], card.repeat(499) + last, {previous});
  assert.equal(result.status, 'HELD');
  assert.equal(result.held[0].reason, 'SOURCE_STRUCTURE_CHANGED');
  assert.deepEqual(result.records, previous.records);
 }
});

test('sàn áp dụng: sàn lạ hoặc rỗng -> HELD; không tách tên theo suy đoán', async () => {
 for (const platforms of ['', 'shopee,unknown', 'Shopee', 'shopee,'])
  assert.equal((await collect([source()], fixture.html.replace('shopee, lazada', platforms))).status, 'HELD');
});

test('biên tải: 500 thẻ được đọc; 501 thẻ hoặc HTML quá lớn -> HELD', async () => {
 assert.deepEqual((await collect([source()], card.repeat(500))).records, [row()]);
 assert.equal((await collect([source()], card.repeat(501))).status, 'HELD');
 assert.equal((await collect([source()], ' '.repeat(1048577) + card)).status, 'HELD');
});

test('biên tải: 20 nguồn lỗi đều được xử lý; nguồn thứ 21 bị chặn', async () => {
 let calls = 0;
 const sources = Array.from({length: 20}, (_, i) => ({...source(), source_url: `https://momo.vn/uu-dai/fixture-${i}`}));
 const result = await collectWalletOffers({sources}, {...options, fetchImpl: async () => { calls++; return new Response('', {status: 503}); }});
 assert.equal(calls, sources.length); assert.equal(result.held.length, sources.length);
 assert.deepEqual(result.records, []);
 await assert.rejects(collectWalletOffers({sources: [...sources, source()]}, options), /SOURCES_INVALID/);
});

test('biên tải: nguồn đầu lỗi không ngăn nguồn sau; không tải lại cấu hình trùng', async () => {
 const s = source(), second = {...source(), source_url: s.source_url + '-second'};
 let calls = 0;
 const result = await collectWalletOffers({sources: [s, second, second]}, {...options, fetchImpl: async () => {
  calls++; return calls === 1 ? new Response('', {status: 503}) : page(card)();
 }});
 assert.equal(calls, 2); assert.deepEqual(result.records.map(r => r.source_url), [second.source_url]);
 assert.equal(result.status, 'HELD');
});

test('phản hồi: 302, JSON, lỗi tải -> HELD không theo redirect hoặc gọi API', async () => {
 for (const transport of [async (url, request) => {
  assert.equal(request.redirect, 'manual'); assert.equal(request.credentials, 'omit');
  return new Response(null, {status: 302, headers: {location: 'https://momo.vn/login'}});
 }, async () => new Response('{}', {headers: {'content-type': 'application/json'}}), async () => { throw Error('private body'); }]) {
  const result = await collectWalletOffers(fixture.config, {...options, fetchImpl: transport});
  assert.equal(result.status, 'HELD'); assert.deepEqual(result.records, []);
  assert.ok(!JSON.stringify(result).includes('private body'));
 }
});

test('giữ bản cũ: tụt quá nửa -> giữ hạn và giờ gốc; đúng nửa -> chấp nhận', async () => {
 const previous = {records: [1, 2, 3].map(i => ({...row(), voucher_id: 'wallet-' + i}))};
 const held = await collect([source()], card, {previous});
 assert.equal(held.status, 'HELD'); assert.deepEqual(held.records, previous.records);
 const ready = await collect([source()], card, {previous: {records: previous.records.slice(0, 2)}});
 assert.equal(ready.status, 'READY'); assert.deepEqual(ready.records, [row()]);
});

test('giữ bản cũ: nguồn lỗi chỉ giữ bản còn hạn, không nâng giờ kiểm; rỗng -> HELD', async () => {
 const previous = {records: [row(), {...row(), voucher_id: 'expired', expires_at: fixture.observed_at}]};
 const result = await collect([], '', {previous});
 assert.equal(result.status, 'HELD'); assert.deepEqual(result.records, [row()]);
 assert.equal((await collect([])).held[0].reason, 'SOURCE_MISSING');
});

test('job: mặc định hoặc --dry-run không tải, không ghi; fixture không xuất', async () => {
 assert.deepEqual(await runWalletOffersJob(), {status: 'DRY_RUN', writes: 0});
 assert.deepEqual(await runWalletOffersJob({execute: true, dryRun: true}), {status: 'DRY_RUN', writes: 0});
 await workspace(async root => {
  const configFile = join(root, 'sources.json'), outputFile = join(root, 'offers.json');
  await writeFile(configFile, JSON.stringify(fixture.config));
  const result = await runWalletOffersJob({execute: true, configFile, outputFile}, {...options, fetchImpl: page(card)});
  assert.equal(result.writes, 0); await assert.rejects(readFile(outputFile), {code: 'ENOENT'});
 });
});

test('job: đầu ra READY được ghi nguyên tử; lần sau HELD giữ nguyên byte', async () => workspace(async root => {
 const configFile = join(root, 'sources.json'), outputFile = join(root, 'offers.json');
 const s = source(); delete s.fixtureOnly;
 await writeFile(configFile, JSON.stringify({sources: [s]}));
 const ready = await runWalletOffersJob({execute: true, configFile, outputFile}, {now, fetchImpl: page(card)});
 assert.equal(ready.writes, 1);
 const saved = await readFile(outputFile, 'utf8'); assert.deepEqual(JSON.parse(saved).records, ready.records);
 const held = await runWalletOffersJob({execute: true, configFile, outputFile}, {now: now + 1, fetchImpl: page('changed')});
 assert.equal(held.writes, 0); assert.equal(held.records[0].observed_at, fixture.observed_at);
 assert.equal(await readFile(outputFile, 'utf8'), saved);
}));

test('tự động: workflow gọi execute mỗi 12 giờ và đọc cùng tệp qua artifact', async () => {
 const workflow = await readFile(new URL('../.github/workflows/wallet-offers.yml', import.meta.url), 'utf8');
 assert.match(workflow, /cron: '25 \*\/12 \* \* \*'/);
 assert.match(workflow, /run: node scripts\/wallet-offers-job.mjs --execute/);
 assert.match(workflow, /\.\/(?:v2\/jayt-data\/)?\.github\/actions\/nop-artifact[\s\S]*path: state\/out\/wallet-offers.json/);
 const cli = spawnSync(process.execPath, ['scripts/wallet-offers-job.mjs', '--dry-run'], {encoding: 'utf8'});
 assert.equal(cli.status, 0); assert.deepEqual(JSON.parse(cli.stdout), {status: 'DRY_RUN', writes: 0});
 const invalid = spawnSync(process.execPath, ['scripts/wallet-offers-job.mjs', '--unknown'], {encoding: 'utf8'});
 assert.equal(invalid.status, 1);
});

test('cấu hình thật: bảy nguồn chưa có quyền -> HELD không tải hoặc xuất dữ liệu', async () => {
 const config = JSON.parse(await readFile(new URL('../config/wallet-offer-sources.json', import.meta.url), 'utf8'));
 assert.deepEqual(config.sources.map(s => s.provider), ['shopeepay', 'momo', 'zalopay', 'vnpay', 'vietcombank', 'techcombank', 'vpbank']);
 const result = await collectWalletOffers(config, {now, fetchImpl: () => { throw Error('must not fetch'); }});
 assert.equal(result.status, 'HELD'); assert.deepEqual(result.records, []);
 assert.ok(result.held.every(h => h.reason === 'SOURCE_NOT_ENABLED'));
});
