import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {checkPeakPrice} from '../lib/peak-price-check.mjs';

const destination = 'https://shopee.vn/item';
const record = {id: 'fixture', platform: 'shopee', product_url: destination,
 affiliate_url: `https://affiliate.example/?url=${encodeURIComponent(destination)}`};
const now = Date.parse('2026-01-01T00:00:00Z');
function options(price, extra = {}) {
 const product = {'@type': 'Product', url: destination, offers: {'@type': 'Offer', priceCurrency: 'VND', price}};
 const html = `<script type="application/ld+json">${JSON.stringify(product)}</script>`;
 return {now: () => now, fetchImpl: async () => new Response(html, {status: 200,
  headers: {'content-type': 'text/html', date: new Date(now).toUTCString(), ...extra}})};
}
async function expectInvalidPrice(fn, price) {
 const result = await fn(record, options(price));
 assert.equal(result.price_vnd, null);
 assert.equal(result.reason, 'PRICE_MISSING_OR_INVALID');
}

test('giá hợp lệ: số nguyên dương -> trả đúng giá', async () => {
 const result = await checkPeakPrice(record, options(125000));
 assert.equal(result.price_vnd, 125000);
 assert.equal(result.reason, null);
 assert.equal(result.source_url, destination);
 assert.equal(result.observed_at, new Date(now).toISOString());
});
for (const [label, price] of [['rỗng', ''], ['null', null], ['không', 0], ['âm', -1],
 ['quá lớn', Number.MAX_SAFE_INTEGER + 1], ['sai kiểu', {}], ['số thập phân', 1.5]]) {
 test(`giá không hợp lệ: ${label} -> không xác nhận giá`, async () => {
  await expectInvalidPrice(checkPeakPrice, price);
 });
}
test('giá hợp lệ: số nguyên an toàn lớn nhất -> trả đúng giá', async () => {
 const result = await checkPeakPrice(record, options(Number.MAX_SAFE_INTEGER));
 assert.equal(result.price_vnd, Number.MAX_SAFE_INTEGER);
});
test('cấu hình sai: sàn không hỗ trợ -> không gọi mạng', async () => {
 let called = false;
 const result = await checkPeakPrice({...record, platform: 'invalid'}, {fetchImpl: () => { called = true; }});
 assert.equal(result.reason, 'PRODUCT_CONFIG_INVALID');
 assert.equal(called, false);
});
test('cấu hình sai: liên kết thiếu -> không xác nhận giá', async () => {
 const result = await checkPeakPrice({...record, affiliate_url: null});
 assert.equal(result.price_vnd, null);
 assert.equal(result.reason, 'PRODUCT_FETCH_OR_PARSE_FAILED');
});
test('đột biến: cho phép giá bằng không -> kiểm tra bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/peak-price-check.mjs', import.meta.url), 'utf8');
 const original = 'Number(offer.price) > 0';
 assert.ok(source.includes(original));
 const mutant = source.replace(original, 'Number(offer.price) >= 0')
  .replace("'./deeplink-factory.mjs'", JSON.stringify(new URL('../lib/deeplink-factory.mjs', import.meta.url).href))
  .replace("'../src/tiki.js'", JSON.stringify(new URL('../src/tiki.js', import.meta.url).href));
 const module = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 await assert.rejects(() => expectInvalidPrice(module.checkPeakPrice, 0), assert.AssertionError);
});
