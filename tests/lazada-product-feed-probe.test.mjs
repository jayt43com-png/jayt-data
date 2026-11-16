import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {probeLazadaProductFeed, CAMPAIGN_ID} from '../scripts/lazada-product-feed-probe.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const now = Date.parse('2026-11-17T08:00:00Z');
const fresh = '2026-11-17T07:00:00Z';
const secret = 'fixture-secret-never-print';
const feedURL = 'https://feeds.example.org/lazada.csv?key=private-fixture';
const feed = overrides => ({source: 'fixture', observed_at: fresh,
 campaign_id: CAMPAIGN_ID, status: 'IN USE', feed_url: feedURL, ...overrides});
const csv = rows => 'id,original_price,sale_price,updated_at,currency\r\n' + rows.map((row, i) =>
 [i + 1, row.list ?? '100000', row.sale ?? '80000', row.time ?? fresh, row.unit ?? 'VND'].join(',')).join('\r\n');
const response = (body, type = 'application/json', status = 200) => new Response(
 typeof body === 'string' ? body : JSON.stringify(body), {status, headers: {'content-type': type}});

function harness({campaigns = [{id: CAMPAIGN_ID, merchant: 'lazada_kol'}], feeds = [feed()],
 text = csv([{}]), type = 'text/csv', httpStatus = 200, handle} = {}) {
 const calls = [];
 const options = {now, env: {ACCESSTRADE_ENV_FILE: 'fixture.env'},
  readFileImpl: async (path, encoding) => {
   assert.equal(path, 'fixture.env'); assert.equal(encoding, 'utf8');
   return 'OTHER=value\nACCESSTRADE_API_TOKEN=' + secret + '\n';
  },
  fetchImpl: async (url, init) => {
   calls.push({url, init});
   assert.equal(init.redirect, 'manual'); assert.equal(init.credentials, 'omit');
   const u = new URL(url);
   if (u.origin === 'https://api.accesstrade.vn') {
    assert.equal(init.headers.Authorization, 'token ' + secret);
    assert.equal(u.searchParams.get('limit'), '50');
    if (handle) return handle(u, init);
    if (u.pathname === '/v1/campaigns') return response({data: campaigns});
    assert.equal(u.pathname, '/v1/product_feeds');
    assert.equal(u.searchParams.get('campaign_id'), CAMPAIGN_ID);
    return response({data: {data: feeds}});
   }
   assert.equal(init.headers.Authorization, undefined); assert.equal(init.headers.Cookie, undefined);
   return response(text, type, httpStatus);
  }};
 return {options, calls, run: () => probeLazadaProductFeed(options)};
}

test('feed hợp lệ: giá và giờ thật trong mẫu -> FEED_USABLE cùng số đo chính xác', async () => {
 const h = harness(), result = await h.run();
 assert.equal(result.status, 'FEED_USABLE'); assert.equal(h.calls.length, 3);
 const m = result.feeds[0].metrics;
 assert.equal(m.sample_rows, 1); assert.equal(m.paired_prices, 1); assert.equal(m.paired_price_percent, 100);
 assert.equal(m.fresh_rows, 1); assert.deepEqual(m.currencies, ['VND']);
 assert.equal(m.oldest_updated_at, fresh.replace('Z', '.000Z'));
 assert.equal(result.policy.max_age_hours, 72); assert.equal(result.source, 'ACCESSTRADE_PRODUCT_FEED');
 assert.equal(result.observed_at, new Date(now).toISOString());
 assert.doesNotMatch(JSON.stringify(result), /fixture-secret|private-fixture|key=|fixture\.env/);
});

for (const [name, change, expected] of [
 ['thiếu giá bán', {sale: ''}, 0], ['giá bằng không', {list: '0'}, 0],
 ['giá bán lớn hơn giá niêm yết', {sale: '100001'}, 0], ['giá bằng nhau', {sale: '100000'}, 100],
 ['đơn vị ngầm không được đoán', {list: '100,000'}, 0]
]) test(`cặp giá: ${name} -> đo đúng phần trăm`, async () => {
 const result = await harness({text: csv([change])}).run();
 // A comma must be quoted in CSV; an unquoted value is malformed, not an accepted price.
 if (change.list === '100,000') {
  assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.feeds[0].reason, 'CSV_COLUMN_MISMATCH');
 } else {
  assert.equal(result.feeds[0].metrics.paired_price_percent, expected);
  assert.equal(result.status, expected === 100 ? 'FEED_USABLE' : 'NOT_AVAILABLE');
 }
});

test('cặp giá: mẫu có dòng thiếu -> 50% và không dùng feed', async () => {
 const result = await harness({text: csv([{}, {sale: ''}])}).run();
 assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.feeds[0].metrics.paired_price_percent, 50);
});

for (const [name, time, status, reason] of [
 ['đúng ranh 72 giờ', '2026-11-14T08:00:00Z', 'FEED_USABLE', 'PUBLIC_IN_USE_FEED_WITH_FRESH_PRICE_PAIRS'],
 ['quá ranh một mili giây', '2026-11-14T07:59:59.999Z', 'STALE', 'SOURCE_UPDATE_TOO_OLD'],
 ['thiếu giờ', '', 'NOT_AVAILABLE', 'SOURCE_UPDATE_UNKNOWN'],
 ['giờ không múi giờ', '2026-11-17T07:00:00', 'NOT_AVAILABLE', 'SOURCE_UPDATE_UNKNOWN'],
 ['giờ tương lai', '2026-11-17T08:00:00.001Z', 'NOT_AVAILABLE', 'SOURCE_UPDATE_IN_FUTURE']
]) test(`độ tươi: ${name} -> ${status}`, async () => {
 const result = await harness({text: csv([{time}]), feeds: [feed({updated_at: fresh})]}).run();
 assert.equal(result.status, status); assert.equal(result.reason, reason);
});

test('độ tươi: có cả dòng mới và cũ -> STALE và lưu khoảng cập nhật', async () => {
 const result = await harness({text: csv([{}, {time: '2026-11-01T00:00:00Z'}])}).run();
 assert.equal(result.status, 'STALE'); assert.equal(result.feeds[0].metrics.stale_rows, 1);
 assert.equal(result.feeds[0].metrics.fresh_rows, 1);
});

for (const unit of ['', 'USD', 'vnd']) test(`đơn vị: ${unit || 'thiếu'} -> không tự điền VND`, async () => {
 const result = await harness({text: csv([{unit}])}).run();
 assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.reason, 'CURRENCY_UNCONFIRMED');
});

test('đơn vị: giá, cột tiền hoặc metadata mâu thuẫn -> không dùng feed', async () => {
 for (const [row, metadata] of [[{sale: '80000 USD'}, {}], [{list: '100000 USD'}, {}],
  [{}, {currency: 'USD'}], [{list: '100000 VND', sale: '80000 VND'}, {currency: 'USD'}]]) {
  const result = await harness({text: csv([row]), feeds: [feed(metadata)]}).run();
  assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.reason, 'CURRENCY_UNCONFIRMED');
 }
});

test('giới hạn: 201 dòng -> chỉ đo 200 và hủy luồng trước chunk tiếp theo', async () => {
 const h = harness(); let pulls = 0, cancelled = false;
 const normal = h.options.fetchImpl;
 h.options.fetchImpl = async (url, init) => {
  if (new URL(url).origin === 'https://api.accesstrade.vn') return normal(url, init);
  return new Response(new ReadableStream({pull(controller) {
   pulls++; controller.enqueue(new TextEncoder().encode(pulls === 1 ? csv(Array.from({length: 200}, () => ({}))) + '\n' : csv([{sale: ''}])));
  }, cancel() { cancelled = true; }}, {highWaterMark: 0}), {headers: {'content-type': 'text/csv'}});
 };
 const result = await h.run();
 assert.equal(result.status, 'FEED_USABLE'); assert.equal(result.feeds[0].metrics.sample_rows, 200);
 assert.equal(pulls, 1); assert.equal(cancelled, true); assert.equal(result.feeds[0].metrics.sample_capped, true);
});

test('giới hạn: nhiều feed -> tổng mẫu tối đa 200 dòng', async () => {
 const result = await harness({feeds: [feed(), feed({feed_url: 'https://feeds.example.org/second.csv'})],
  text: csv(Array.from({length: 150}, () => ({})))}).run();
 assert.equal(result.feeds.reduce((sum, item) => sum + item.metrics.sample_rows, 0), 200);
});

test('CSV: Unicode, dấu phẩy, xuống dòng và dấu nháy trong ô -> parse đúng', async () => {
 const text = '\uFEFFname,price,sales_price,updated_at,currency\r\n"Áo, \"\"đẹp\"\"\nViệt",100000,80000,' + fresh + ',VND';
 const result = await harness({text}).run();
 assert.equal(result.status, 'FEED_USABLE'); assert.equal(result.feeds[0].metrics.sample_rows, 1);
});

test('XML: namespace và CDATA -> đo giá và đơn vị tường minh', async () => {
 const text = '<rss><channel><item><title><![CDATA[Áo Việt]]></title><g:price>100000 VND</g:price>'
  + '<g:sale_price>80000 VND</g:sale_price><updated_at>' + fresh + '</updated_at></item></channel></rss>';
 const result = await harness({text, type: 'application/xml'}).run();
 assert.equal(result.status, 'FEED_USABLE'); assert.equal(result.feeds[0].metrics.paired_prices, 1);
 assert.deepEqual(result.feeds[0].metrics.currencies, ['VND']);
});

test('XML: giờ và đơn vị ở metadata nguồn -> ghi rõ nguồn giờ', async () => {
 const result = await harness({text: '<products><product><price>100000</price><sale_price>80000</sale_price></product></products>',
  type: 'text/xml', feeds: [feed({currency: 'VND', updated_at: fresh})]}).run();
 assert.equal(result.status, 'FEED_USABLE'); assert.equal(result.feeds[0].metrics.update_time_source, 'feed_metadata');
});

for (const [name, text, type, reason] of [
 ['rỗng', 'price,sale_price\n', 'text/csv', 'FEED_EMPTY'],
 ['HTML đăng nhập', '<html>Login</html>', 'text/html', 'FEED_CONTENT_TYPE_REJECTED'],
 ['CSV thiếu đóng nháy', 'price,sale_price\n"100,80', 'text/csv', 'CSV_UNCLOSED_QUOTE'],
 ['CSV trùng cột', 'price,price\n100,80', 'text/csv', 'CSV_HEADER_REJECTED'],
 ['XML thực thể', '<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///secret">]><rss/>', 'application/xml', 'XML_ENTITIES_REJECTED'],
 ['XML thiếu đóng dòng', '<products><product><price>100</price>', 'application/xml', 'XML_INCOMPLETE_ROW']
]) test(`định dạng: ${name} -> ${reason}`, async () => {
 const result = await harness({text, type}).run();
 assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.reason, reason);
});

test('feed: trạng thái chưa IN USE hoặc sai chiến dịch -> không tải', async () => {
 for (const feeds of [[feed({status: 'ACTIVE'})], [feed({campaign_id: 'other'})], []]) {
  const h = harness({feeds}); const result = await h.run();
  assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(h.calls.length, 2);
 }
});

test('campaign: feed lồng có trạng thái IN USE -> tìm được dù endpoint feed trả 404', async () => {
 const h = harness({campaigns: [{id: CAMPAIGN_ID, status: 'IN USE', feeds: [feed({status: undefined})]}]});
 const original = h.options.fetchImpl;
 h.options.fetchImpl = (url, init) => new URL(url).pathname === '/v1/product_feeds' ? response({}, 'application/json', 404) : original(url, init);
 const result = await h.run();
 assert.equal(result.status, 'FEED_USABLE'); assert.equal(result.evidence[1].http_status, 404);
});

for (const url of ['https://localhost/file.csv', 'https://127.0.0.1/file.csv', 'http://feeds.example.org/a.csv',
 'https://user:password@feeds.example.org/a.csv', 'https://feeds.example.org/login']) {
 test('URL: địa chỉ nội bộ, đăng nhập hoặc HTTP -> không tải: ' + new URL(url).hostname, async () => {
  const h = harness({feeds: [feed({feed_url: url})]}); const result = await h.run();
  assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.reason, 'FEED_URL_REJECTED'); assert.equal(h.calls.length, 2);
 });
}

for (const status of [302, 401, 403, 503]) test(`feed: HTTP ${status} -> không theo đăng nhập và không gửi lại token`, async () => {
 const h = harness({httpStatus: status}); const result = await h.run();
 assert.equal(result.reason, 'FEED_HTTP_OR_LOGIN_REQUIRED'); assert.equal(h.calls.length, 3);
});

test('cấu hình: thiếu biến, không đọc được tệp hoặc thiếu token -> không gọi mạng', async () => {
 for (const change of [h => { h.options.env = {}; }, h => { h.options.readFileImpl = async () => { throw Error(secret); }; },
  h => { h.options.readFileImpl = async () => 'OTHER=1'; }]) {
  const h = harness(); change(h); const result = await h.run();
  assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(h.calls.length, 0);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
 }
});

test('CLI: thiếu tệp cấu hình dù có token môi trường -> NOT_AVAILABLE và không lộ khóa', () => {
 const output = execFileSync(process.execPath,
  [fileURLToPath(new URL('../scripts/lazada-product-feed-probe.mjs', import.meta.url))],
  {encoding: 'utf8', timeout: 5000,
   env: {...process.env, ACCESSTRADE_ENV_FILE: '', ACCESSTRADE_API_TOKEN: secret}});
 const result = JSON.parse(output);
 assert.equal(result.status, 'NOT_AVAILABLE');
 assert.equal(result.reason, 'ACCESSTRADE_ENV_FILE_REQUIRED');
 assert.equal(result.campaign_id, CAMPAIGN_ID);
 assert.deepEqual(result.evidence, []); assert.deepEqual(result.feeds, []);
 assert.doesNotMatch(output, new RegExp(secret));
});

test('đột biến: loại nhầm cặp giá bằng nhau -> ca biên bắt được lỗi', async () => {
 const source = await readFile(new URL('../scripts/lazada-product-feed-probe.mjs', import.meta.url), 'utf8');
 const changed = source.replace('sale <= list', 'sale < list');
 assert.notEqual(changed, source);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const h = harness({text: csv([{sale: '100000'}])});
 const result = await mutant.probeLazadaProductFeed(h.options);
 assert.throws(() => assert.equal(result.status, 'FEED_USABLE'), {code: 'ERR_ASSERTION'});
 assert.equal(result.feeds[0].metrics.paired_price_percent, 0);
});

test('API: mọi endpoint lỗi -> lưu mã HTTP, không lộ lỗi có token', async () => {
 const result = await harness({handle: () => response({}, 'application/json', 403)}).run();
 assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.evidence.length, 2);
 assert.ok(result.evidence.every(item => item.http_status === 403 && item.reason === 'API_HTTP_FAILED'));
 const h = harness(); h.options.fetchImpl = async () => { throw Error(secret); };
 assert.doesNotMatch(JSON.stringify(await h.run()), new RegExp(secret));
});

test('API: phân trang có giới hạn -> dừng sau năm trang mỗi endpoint', async () => {
 const h = harness({handle: () => response({data: Array.from({length: 50}, () => ({id: 'other'}))})});
 const result = await h.run();
 assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(h.calls.length, 10);
 assert.ok(result.evidence.every(item => item.reason === 'API_PAGE_LIMIT'));
});

test('giới hạn byte: feed quá 4 MiB -> hủy và không dùng', async () => {
 const result = await harness({text: 'x'.repeat(4 * 1024 * 1024 + 1)}).run();
 assert.equal(result.status, 'NOT_AVAILABLE'); assert.equal(result.reason, 'MAX_BYTES');
});
