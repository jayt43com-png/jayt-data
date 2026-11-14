import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeDestination, createDeeplinkFactory} from '../lib/deeplink-factory.mjs';

const url = 'https://shopee.vn/item?utm_source=x&b=2&a=1#part';
const invalidUrl = value => assert.throws(() => normalizeDestination(value), {message: 'INVALID_SOURCE_URL'});
const invalidLimits = options => assert.throws(() => createDeeplinkFactory(options), {message: 'FACTORY_LIMIT_INVALID'});

test('normalizeDestination: URL hợp lệ -> bỏ tham số theo dõi và sắp xếp', () => {
 assert.deepEqual(normalizeDestination(url), {channel: 'shopee', url: 'https://shopee.vn/item?a=1&b=2'});
});
test('normalizeDestination: rỗng, null và số -> từ chối URL', () => {
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER]) invalidUrl(value);
});
test('normalizeDestination: giao thức hoặc thông tin đăng nhập sai -> từ chối', () => {
 for (const value of ['http://shopee.vn/item', 'https://user@shopee.vn/item']) invalidUrl(value);
});
test('normalizeDestination: sai sàn hoặc đường API -> từ chối', () => {
 assert.throws(() => normalizeDestination('https://shopee.vn/item', 'tiki'), {message: 'UNKNOWN_OR_MISMATCHED_CHANNEL'});
 assert.throws(() => normalizeDestination('https://shopee.vn/api/item'), {message: 'SOURCE_IS_API_ENDPOINT'});
});
test('createDeeplinkFactory: giới hạn hợp lệ ở biên -> tạo factory', () => {
 for (const maxRetries of [0, 3]) assert.equal(typeof createDeeplinkFactory({intervalMs: 0, maxRetries}).create, 'function');
});
test('createDeeplinkFactory: giới hạn sai kiểu hoặc thiếu -> từ chối', () => {
 for (const options of [{intervalMs: null}, {intervalMs: ''}, {maxRetries: null}, {maxRetries: '2'}]) invalidLimits(options);
});
test('createDeeplinkFactory: giới hạn âm và quá lớn -> từ chối', () => {
 for (const options of [{intervalMs: -1}, {intervalMs: Infinity}, {maxRetries: -1}, {maxRetries: 4}, {maxRetries: Number.MAX_SAFE_INTEGER}]) invalidLimits(options);
});
test('createDeeplinkFactory: đầu vào rỗng hoặc không có chứng cứ -> giữ lại', async () => {
 const factory = createDeeplinkFactory({intervalMs: 0, maxRetries: 0});
 assert.equal((await factory.create(null)).reason, 'INVALID_SOURCE_URL');
 assert.equal((await factory.create('https://shopee.vn/item')).reason, 'MISSING_LINK_TEMPLATE');
 assert.deepEqual(await factory.batch([]), {results: [], stopped: false, reason: null});
});

async function mutatedModule(before, after) {
 let source = await readFile(new URL('../lib/deeplink-factory.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'mutation target must exist');
 source = source.replace(before, after)
  .replace("'../config/campaign-permissions.json'", JSON.stringify(new URL('../config/campaign-permissions.json', import.meta.url).href))
  .replace("'./truth-and-affiliate-guard.mjs'", JSON.stringify(new URL('../lib/truth-and-affiliate-guard.mjs', import.meta.url).href));
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
test('normalizeDestination: đột biến bỏ kiểm tra HTTPS -> test bắt lỗi', async () => {
 const mutant = await mutatedModule("url.protocol !== 'https:'", "url.protocol === 'https:'");
 assert.throws(() => assert.throws(() => mutant.normalizeDestination('http://shopee.vn/item'), {message: 'INVALID_SOURCE_URL'}), assert.AssertionError);
});
test('createDeeplinkFactory: đột biến giới hạn retry -> test bắt lỗi', async () => {
 const mutant = await mutatedModule('maxRetries > 3', 'maxRetries > 4');
 assert.throws(() => assert.throws(() => mutant.createDeeplinkFactory({maxRetries: 4}), {message: 'FACTORY_LIMIT_INVALID'}), assert.AssertionError);
});
