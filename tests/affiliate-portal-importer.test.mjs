import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {importAffiliatePortal} from '../lib/importers/affiliate-portal-importer.mjs';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';
const observed_at = new Date(now - 1000).toISOString();
const opts = {platform: 'shopee', source: 'fixture', now, format: 'json'};
const row = () => ({...sampleDeal(301, 'Bình giữ nhiệt', 'Nhà cửa'), observed_at, price_vnd: '80000', listing_price_vnd: '100000', in_stock: true});
const run = rows => importAffiliatePortal(rows, opts);
test('giá và nguồn: đủ bằng chứng -> đi qua marketplaceDeals', () => {
 const out = run([row()]);
 assert.equal(out.records[0].price_vnd, 80000);
 assert.equal(out.records[0].listing_price_vnd, 100000);
 assert.equal(out.records[0].priceSource.provider, 'affiliate_portal_export');
 const result = marketplaceDeals({...out, fixtureOnly: true}, {now});
 assert.equal(result.records[0]?.price_vnd, 80000, JSON.stringify(result.held));
});
test('giá và nguồn: thiếu giá hoặc giờ -> giữ lại', () => {
 const a = row(); delete a.price_vnd; const b = {...row(), observed_at: ''};
 assert.deepEqual(run([a, b]).held.map(x => x.reason), ['PORTAL_PRICE_INVALID', 'PORTAL_TIME_INVALID']);
});
test('giá và nguồn: giá không hợp lệ hoặc vượt niêm yết -> giữ lại', () => {
 for (const value of [0, -1, '12.3', '100001']) assert.equal(run([{...row(), price_vnd: value}]).held[0].reason, 'PORTAL_PRICE_INVALID');
 assert.equal(run([{...row(), listing_price_vnd: undefined}]).records[0].listing_price_vnd, undefined);
});
test('giá và nguồn: nhiều dòng lỗi và mảng rỗng -> không chặn dòng tốt', () => {
 const invalidRows = Array.from({length: 100}, () => ({...row(), price_vnd: 0}));
 const out = run([...invalidRows, row()]);
 assert.equal(out.held.length, invalidRows.length); assert.equal(out.records[0].price_vnd, 80000); assert.deepEqual(run([]).records, []);
});
test('CSV hai sàn: mẫu không có giá bị giữ; dấu phẩy trong tên được giữ', async () => {
 const text = await readFile(new URL('../fixtures/shopee-affiliate-export.sample.csv', import.meta.url), 'utf8');
 const shopee = importAffiliatePortal(text, {...opts, format: 'csv', now: Date.parse('2026-11-07T03:00:00Z')});
 assert.deepEqual(shopee.records, []);
 assert.equal(shopee.held.length, text.trim().split('\n').length - 1);
 assert.ok(shopee.held.every(x => x.reason === 'PORTAL_PRICE_INVALID'));
 const laz = await readFile(new URL('../fixtures/lazaffiliate-export.sample.csv', import.meta.url), 'utf8');
 const out = importAffiliatePortal(laz, {...opts, platform: 'lazada', format: 'csv', now: Date.parse('2026-11-07T04:00:00Z')});
 assert.equal(out.records[0].price_vnd, 187000); assert.match(out.records[0].name, /,/);
});
test('tồn kho: true, false và thiếu -> giữ đúng bằng chứng', () => {
 for (const value of [true, false, 'true', 'false', undefined]) {
  const result = run([{...row(), in_stock: value}]).records[0];
  assert.equal(result.in_stock, value === undefined ? undefined : value === true || value === 'true');
 }
});
test('đột biến: bỏ chặn giá thiếu -> phép kiểm phát hiện', async () => {
 const url = new URL('../lib/importers/affiliate-portal-importer.mjs', import.meta.url);
 const original = await readFile(url, 'utf8');
 const changed = original.replace('if (!price_vnd || listing', 'if (false || listing').replace("'./shopee-csv-importer.mjs'", JSON.stringify(new URL('./shopee-csv-importer.mjs', url).href));
 assert.notEqual(changed, original);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const bad = {...row(), price_vnd: 0};
 assert.throws(() => assert.equal(mutant.importAffiliatePortal([bad], opts).held[0]?.reason, 'PORTAL_PRICE_INVALID'));
});

const toCsv = rows => {
 const keys = Object.keys(rows[0]);
 const cell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
 return keys.map(cell).join(',') + '\n' + rows.map(item => keys.map(key => cell(item[key])).join(',')).join('\n');
};
test('CSV Shopee: cột giá tiếng Việt và item_id -> qua marketplaceDeals với nguồn giá', () => {
 const {id, product_id, price_vnd, listing_price_vnd, ...item} = row();
 const input = {...item, item_id: product_id, title: 'Bình, giữ "nhiệt"\nTiếng Việt', 'giá khuyến mãi': '80000.000', 'giá gốc': '100000'};
 const out = importAffiliatePortal('\uFEFF' + toCsv([input]).replaceAll('\n', '\r\n'), {...opts, format: 'csv'});
 assert.deepEqual(out.held, []);
 assert.equal(out.records[0].product_id, product_id);
 const result = marketplaceDeals({...out, fixtureOnly: true}, {now});
 assert.deepEqual(result.held, []);
 assert.equal(result.records[0].price_vnd, 80000);
 assert.equal(result.records[0].listing_price_vnd, 100000);
 assert.equal(result.records[0].priceSource.provider, 'affiliate_portal_export');
 assert.equal(result.records[0].priceSource.observed_at, observed_at);
 assert.equal(result.records[0].title, input.title.replaceAll(/\s+/g, ' '));
});
test('JSON Lazada: giá và bằng chứng có sẵn trong fixture -> qua marketplaceDeals', async () => {
 const {partnerMarketplaceSample, now: capturedAt} = await import('../fixtures/partner-marketplace.sample.mjs');
 const fixture = await partnerMarketplaceSample();
 const item = fixture.raw.find(x => x.platform === 'lazada');
 const evidence = fixture.records.find(x => x.platform === 'lazada').affiliateEvidence;
 const input = {...item, listing_price_vnd: item.price, in_stock: row().in_stock, affiliateEvidence: evidence, account: 'jaytran1009'};
 const out = importAffiliatePortal(JSON.stringify({records: [input]}), {...opts, platform: 'lazada', now: capturedAt});
 const result = marketplaceDeals({...out, fixtureOnly: true}, {now: capturedAt});
 assert.deepEqual(out.held, []);
 assert.deepEqual(result.held, []);
 assert.equal(result.records[0].price_vnd, item.sale_price);
 assert.equal(result.records[0].listing_price_vnd, item.price);
 assert.equal(result.records[0].priceSource.provider, 'affiliate_portal_export');
 assert.deepEqual(result.records[0].affiliateEvidence, evidence);
 assert.equal(out.records[0].account, 'jaytran1009');
 assert.equal(Object.hasOwn(out.records[0], 'approved'), false);
});
test('danh tính: thiếu id -> không tạo danh tính hay duyệt thay nguồn', () => {
 const {id, product_id, ...item} = row();
 const out = run([item]);
 assert.equal(out.records[0].product_id, undefined);
 assert.equal(marketplaceDeals({...out, fixtureOnly: true}, {now}).held[0].reason, 'DEAL_ID_INVALID');
});
test('danh tính: id trùng và id riêng -> cổng giữ trùng, không đổi khóa', () => {
 const {id, product_id, ...item} = row();
 const out = run([{...item, item_id: product_id}, {...item, item_id: product_id}]);
 const result = marketplaceDeals({...out, fixtureOnly: true}, {now});
 assert.equal(result.records[0].product_id, product_id);
 assert.deepEqual(result.held.map(x => x.reason), ['DUPLICATE_DEAL']);
 const explicit = run([{...row(), item_id: '999'}]).records[0];
 assert.equal(explicit.product_id, product_id);
});
test('danh tính: nhiều dòng thiếu giá trước item_id tốt -> xử lý tới cuối', () => {
 const {id, product_id, ...item} = row();
 const bad = Array.from({length: 25}, () => ({...item, price_vnd: ''}));
 const out = run([...bad, {...item, item_id: product_id}]);
 assert.equal(out.held.length, bad.length);
 assert.equal(marketplaceDeals({...out, fixtureOnly: true}, {now}).records[0].product_id, product_id);
});
test('giá nguyên: số và chuỗi đuôi không -> nhận chính xác cả hai sàn', () => {
 for (const platform of ['shopee', 'lazada']) for (const price_vnd of [1, '1.000', Number.MAX_SAFE_INTEGER]) {
  const out = importAffiliatePortal([{...row(), price_vnd, listing_price_vnd: undefined}], {...opts, platform});
  assert.equal(out.records[0].price_vnd, Number(price_vnd));
  assert.equal(Object.hasOwn(out.records[0], 'listing_price_vnd'), false);
  assert.equal(out.records[0].platform, platform);
 }
});
test('giá nguyên: mảng, object, phần lẻ và vượt số an toàn -> giữ dòng', () => {
 for (const price_vnd of [[80000], {toString: () => '80000'}, true, '80,000', '80000.01', '9007199254740992']) {
  const out = run([{...row(), price_vnd}]);
  assert.deepEqual(out.records, []);
  assert.equal(out.held[0].reason, 'PORTAL_PRICE_INVALID');
 }
 for (const listing_price_vnd of [0, [100000], '79999', 'abc']) assert.equal(run([{...row(), listing_price_vnd}]).held[0].reason, 'PORTAL_PRICE_INVALID');
});
test('giá nguyên: chỉ giá niêm yết hoặc giá bán rỗng -> không lấy giá khác lấp', () => {
 const {price_vnd, ...item} = row();
 for (const input of [item, {...row(), price_vnd: '', sale_price: 70000}]) {
  assert.equal(run([input]).held[0].reason, 'PORTAL_PRICE_INVALID');
 }
});
test('tiền tệ: VND hoặc không có cột -> giữ giá VND theo hợp đồng', () => {
 for (const currency of ['VND', undefined]) assert.equal(run([{...row(), currency}]).records[0].price_vnd, 80000);
});
test('tiền tệ: USD hoặc giá trị sai kiểu -> không đổi thành VND', () => {
 for (const currency of ['USD', 1, ['VND']]) assert.equal(run([{...row(), currency}]).held[0].reason, 'PORTAL_CURRENCY_INVALID');
});
test('tiền tệ: cột rỗng hoặc null -> giữ lại có lý do', () => {
 for (const currency of ['', null]) assert.equal(run([{...row(), currency}]).held[0].reason, 'PORTAL_CURRENCY_INVALID');
});
test('tiền tệ: nhiều dòng sai trước dòng VND -> không mất dòng tốt', () => {
 const bad = Array.from({length: 20}, () => ({...row(), currency: 'USD'}));
 const out = run([...bad, {...row(), currency: 'VND'}]);
 assert.equal(out.held.length, bad.length);
 assert.equal(out.records[0].price_vnd, 80000);
});
test('giờ nguồn: có giờ cập nhật trước giờ xuất -> giữ nguyên và chuẩn hóa múi giờ', () => {
 const updated = '2026-11-07T01:00:00.000Z';
 for (const clock of [{source_updated_at: updated}, {source_updated_at: undefined, priceSource: {source_updated_at: updated}}]) {
  const record = run([{...row(), observed_at: '2026-11-07T09:59:59+07:00', ...clock}]).records[0];
  assert.equal(record.observed_at, observed_at);
  assert.equal(record.source_updated_at, updated);
  assert.equal(record.priceSource.source_updated_at, updated);
 }
});
test('giờ nguồn: thiếu giờ hoặc giờ dòng rỗng -> không lấy giờ máy hay lấp giờ dòng', () => {
 const {observed_at: ignored, source_updated_at, priceSource, ...item} = row();
 assert.equal(run([item]).held[0].reason, 'PORTAL_TIME_INVALID');
 assert.equal(importAffiliatePortal([{...item, observed_at: ''}], {...opts, observedAt: observed_at}).held[0].reason, 'PORTAL_TIME_INVALID');
 assert.equal(importAffiliatePortal([item], {...opts, observedAt: observed_at}).records[0].observed_at, observed_at);
 for (const source_updated_at of ['', 'not-a-date', new Date(now - 3 * 86400000 - 1).toISOString()]) {
  assert.equal(run([{...row(), source_updated_at}]).held[0].reason, 'PORTAL_TIME_INVALID');
 }
});
test('giờ nguồn: biên 72 giờ và cập nhật sau quan sát -> cổng không làm mới dữ liệu', () => {
 const input = source_updated_at => ({...row(), source_updated_at: new Date(source_updated_at).toISOString()});
 const fresh = run([input(now - 3 * 86400000 + 1)]);
 assert.equal(marketplaceDeals({...fresh, fixtureOnly: true}, {now}).records[0].expires_at, new Date(now + 1).toISOString());
 const expired = run([input(now - 3 * 86400000)]);
 assert.equal(marketplaceDeals({...expired, fixtureOnly: true}, {now}).held[0].reason, 'PRICE_SOURCE_STALE_OR_MISSING');
 assert.equal(run([input(now)]).held[0].reason, 'PORTAL_TIME_INVALID');
 assert.equal(run([{...row(), observed_at: new Date(now + 1).toISOString()}]).held[0].reason, 'PORTAL_TIME_INVALID');
});
test('giờ nguồn: nhiều dòng cũ trước dòng tốt -> giữ đủ lý do và xử lý tiếp', () => {
 const bad = Array.from({length: 20}, () => ({...row(), source_updated_at: '2026-11-01T00:00:00Z'}));
 const out = run([...bad, row()]);
 assert.equal(out.held.length, bad.length);
 assert.ok(out.held.every(x => x.reason === 'PORTAL_TIME_INVALID'));
 assert.equal(out.records[0].priceSource.provider, 'affiliate_portal_export');
});
test('định dạng: JSON chuỗi, records và CSV tiếng Anh -> cùng giá, nguồn và tồn kho', () => {
 const item = {item_id: '301', name: 'Bình, giữ nhiệt', sale_price: '80000', listing_price: '100000', in_stock: 'false', observed_at};
 for (const input of [JSON.stringify([item]), {records: [item]}]) {
  const record = importAffiliatePortal(input, opts).records[0];
  assert.equal(record.price_vnd, 80000); assert.equal(record.listing_price_vnd, 100000);
  assert.equal(record.in_stock, false); assert.equal(record.source, 'fixture');
 }
 const text = toCsv([{'sale price': '80000', 'listing price': '100000', 'exported at': observed_at, in_stock: 'false'}]);
 const record = importAffiliatePortal(text, {...opts, format: 'csv'}).records[0];
 assert.equal(record.price_vnd, 80000); assert.equal(record.in_stock, false);
});
test('định dạng: sai nguồn, sàn, cấu trúc và CSV hỏng -> từ chối rõ ràng', () => {
 for (const extra of [{source: ''}, {source: ' '}, {platform: 'tiki'}]) assert.throws(() => importAffiliatePortal([], {...opts, ...extra}), /PORTAL_SOURCE_REQUIRED/);
 for (const input of [{}, {records: {}}, null]) assert.throws(() => run(input), /PORTAL_FORMAT_INVALID/);
 for (const input of ['price,price\n1,2', 'price\n"1', 'price\n"1"x']) assert.throws(() => importAffiliatePortal(input, {...opts, format: 'csv'}), /PORTAL_(HEADER|CSV)_INVALID/);
 assert.deepEqual(run([null, [], 'bad']).held.map(x => x.reason), Array(3).fill('PORTAL_ROW_INVALID'));
});
test('CSV: lệch số ô trước dòng tốt -> giữ số dòng và không mất dòng hợp lệ', () => {
 const out = importAffiliatePortal('price,observed_at\n1,2,3\n80000,' + observed_at, {...opts, format: 'csv'});
 assert.deepEqual(out.held, [{source: 'fixture', row: 2, reason: 'PORTAL_ROW_INVALID'}]);
 assert.equal(out.records[0].price_vnd, 80000);
});
test('trạng thái: xuất cổng affiliate -> không tự tạo hay nâng duyệt và bằng chứng link', () => {
 for (const status of [undefined, 'HELD', 'PENDING', 'AVAILABLE']) {
  const {status: ignored, affiliateEvidence, ...item} = row();
  const out = run([{...item, ...(status === undefined ? {} : {status}), account: 'tritran1009'}]);
  assert.equal(out.records[0].status, status);
  assert.equal(Object.hasOwn(out.records[0], 'approved'), false);
  assert.equal(Object.hasOwn(out.records[0], 'affiliateEvidence'), false);
  assert.equal(out.records[0].affiliate_url, item.affiliate_url);
  if (status === 'HELD' || status === 'PENDING') assert.equal(marketplaceDeals({...out, fixtureOnly: true}, {now}).held[0].reason, 'UPSTREAM_HELD');
 }
 const bad = run([{...row(), affiliate_url: row().source_url}]);
 assert.equal(marketplaceDeals({...bad, fixtureOnly: true}, {now}).held[0].reason, 'MARKETPLACE_SOURCE_INVALID');
});
test('V2-10522: fixture Lazada JSON -> chuẩn hóa giá, lọc thiếu giá và lọc trùng khi bật dedupe', async () => {
 const rawText = await readFile(new URL('./fixtures/V2-10522/lazada-affiliate-export.sample.json', import.meta.url), 'utf8');
 const parsed = JSON.parse(rawText);
 const out = importAffiliatePortal(rawText, {platform: 'lazada', source: parsed.source, now, format: 'json', groupedPrice: true, dedupe: true});
 assert.equal(out.records.length + out.held.length, parsed.records.length);
 assert.deepEqual(out.records.map(x => [x.product_id, x.price_vnd, x.listing_price_vnd, x.in_stock]), [
  ['3011563345', 187000, 250000, true],
  ['3011563346', 349000, 499000, false]
 ]);
 assert.ok(out.records.every(x => x.provider === 'affiliate_portal_export' && x.priceSource.provider === 'affiliate_portal_export' && x.source === parsed.source && !Object.hasOwn(x, 'approved')));
 assert.deepEqual(out.held.map(x => x.reason), ['PORTAL_DUPLICATE', 'PORTAL_PRICE_INVALID', 'PORTAL_PRICE_INVALID']);
});
test('V2-10522: dấu nghìn, thập phân không lẻ và ký hiệu tiền tệ khi bật groupedPrice', () => {
 const validInputs = ['187.000', '187,000', '187.000,00', '187,000.00', '187.000₫', 'VND 187,000', 'đ 187.000'];
 const okOut = importAffiliatePortal(validInputs.map((sale_price, i) => ({...row(), product_id: String(400 + i), price_vnd: undefined, sale_price, listing_price_vnd: '250.000'})), {...opts, groupedPrice: true});
 assert.equal(okOut.records.length, validInputs.length);
 assert.ok(okOut.records.every(x => x.price_vnd === 187000 && x.listing_price_vnd === 250000 && x.provider === 'affiliate_portal_export'));
 const badInputs = ['187.50', '187,50', '187,000.50', '187.000,50', '187,000.000', 'VND 187,000 VND', '0', '-187000'];
 const badOut = importAffiliatePortal(badInputs.map((sale_price, i) => ({...row(), product_id: String(500 + i), price_vnd: undefined, sale_price})), {...opts, groupedPrice: true});
 assert.equal(badOut.records.length, 0);
 assert.equal(badOut.held.length, badInputs.length);
 assert.ok(badOut.held.every(x => x.reason === 'PORTAL_PRICE_INVALID'));
});
test('V2-10522: Shopee CSV đối chiếu product_url qua shopeeIdentity và chặn trùng theo shop/item', () => {
 const validCsv = [
  'item id,shop id,product_url,giá bán,giá niêm yết,in_stock,observed_at,account',
  `900001,800001,https://shopee.vn/product/800001/900001,"187.000,00","250.000",true,${observed_at},tritran1009`,
  `900001,800001,https://shopee.vn/product/800001/900001,"185.000","250.000",true,${observed_at},tritran1009`,
  `900001,800002,https://shopee.vn/product/800002/900001,"190,000.00","250,000",false,${observed_at},tritran1009`,
  `900002,800001,https://shopee.vn/product/800001/999999,"150.000","200.000",true,${observed_at},tritran1009`
 ].join('\n');
 const out = importAffiliatePortal(validCsv, {platform: 'shopee', source: 'fixture:shopee-csv', now, format: 'csv', groupedPrice: true, dedupe: true});
 assert.deepEqual(out.records.map(x => [x.product_id, x['shop id'], x.price_vnd, x.in_stock]), [
  ['900001', '800001', 187000, true],
  ['900001', '800002', 190000, false]
 ]);
 assert.ok(out.records.every(x => x.provider === 'affiliate_portal_export' && x.source === 'fixture:shopee-csv' && !Object.hasOwn(x, 'approved')));
 assert.deepEqual(out.held.map(x => x.reason), ['PORTAL_DUPLICATE', 'PORTAL_IDENTITY_INVALID']);
});
