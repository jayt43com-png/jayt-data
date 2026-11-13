import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as actual from '../lib/post-click-retention.mjs';

const now = Date.parse('2026-06-15T12:00:00Z');
const day = 86400000;
const iso = n => new Date(n).toISOString();
const path = '/go/snapshot-item';
const snapshot = (at = now, amount = 100000) => ({schema: 'site-snapshot-v1', generatedAt: iso(at), shelves: [{items: [{
 id: 'item', platform: 'shopee', status: 'AVAILABLE', goPath: path, priceVnd: amount,
 source: {label: 'fixture', goPath: path, checkedAt: iso(at)}, expiresAt: iso(at + day)
}]}]});
const click = (patch = {}) => ({itemId: 'item', platform: 'shopee', goPath: path, sourceLabel: 'fixture',
 finalPrice: 130000, clickedAt: iso(now - day), checkedAt: iso(now - day), ...patch});
const visit = (patch = {}) => ({itemId: 'item', platform: 'shopee', goPath: path,
 checkedAt: iso(now), occurredAt: iso(now), decision: null, ...patch});

async function mutant(before, after) {
 let source = await readFile(new URL('../lib/post-click-retention.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'mutation target exists');
 source = source.replace(before, after)
  .replace("'./copy-gate.mjs'", JSON.stringify(new URL('../lib/copy-gate.mjs', import.meta.url).href))
  .replace("'./post-click-retention-client.mjs'", JSON.stringify(new URL('../lib/post-click-retention-client.mjs', import.meta.url).href));
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('currentRows: invalid and expiry boundaries', async () => {
 const check = m => assert.equal(m.currentRows(snapshot(), now).length, 1);
 check(actual);
 for (const bad of [null, {}, {schema: 'site-snapshot-v1', shelves: []}]) assert.deepEqual(actual.currentRows(bad, now), []);
 for (const n of [NaN, Infinity, -Infinity]) assert.deepEqual(actual.currentRows(snapshot(), n), []);
 assert.deepEqual(actual.currentRows(snapshot(now - day), now), []);
 const broken = await mutant("row.status === 'AVAILABLE'", "row.status !== 'AVAILABLE'");
 assert.throws(() => check(broken), assert.AssertionError);
});

test('normalizeClickHistory: price and time boundaries', async () => {
 const check = m => assert.equal(m.normalizeClickHistory([click()], {now})[0]?.finalPrice, 130000);
 check(actual);
 for (const bad of [null, {}, 'wrong']) assert.deepEqual(actual.normalizeClickHistory(bad, {now}), []);
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER + 1, null]) assert.deepEqual(actual.normalizeClickHistory([click({finalPrice: value})], {now}), []);
 assert.deepEqual(actual.normalizeClickHistory([click({clickedAt: iso(now - 30 * day), checkedAt: iso(now - 30 * day)})], {now}), []);
 const broken = await mutant('row.finalPrice > 0', 'row.finalPrice < 0');
 assert.throws(() => check(broken), assert.AssertionError);
});

test('recordLocalClick: records only a valid priced product', async () => {
 const check = m => assert.equal(m.recordLocalClick([], path, snapshot(), {now})[0]?.finalPrice, 100000);
 check(actual);
 for (const bad of [null, {}, 0]) assert.deepEqual(actual.recordLocalClick([], bad, snapshot(), {now}), []);
 for (const amount of [0, -1, Number.MAX_SAFE_INTEGER + 1]) assert.deepEqual(actual.recordLocalClick([], path, snapshot(now, amount), {now}), []);
 const broken = await mutant('!offer?.finalPrice', '!!offer?.finalPrice');
 assert.throws(() => check(broken), assert.AssertionError);
});

test('detectPostClickBetterDeal: meaningful fresh savings only', async () => {
 const check = m => assert.equal(m.detectPostClickBetterDeal([click()], snapshot(), {now})[0]?.differenceVnd, 30000);
 check(actual);
 for (const bad of [null, {}, 'bad']) assert.deepEqual(actual.detectPostClickBetterDeal(bad, snapshot(), {now}), []);
 assert.deepEqual(actual.detectPostClickBetterDeal([click()], null, {now}), []);
 assert.deepEqual(actual.detectPostClickBetterDeal([click({finalPrice: 100000})], snapshot(), {now}), []);
 assert.deepEqual(actual.detectPostClickBetterDeal([click({finalPrice: -1})], snapshot(), {now}), []);
 const broken = await mutant('differenceVnd <= 0', 'differenceVnd >= 0');
 assert.throws(() => check(broken), assert.AssertionError);
});

test('lookups: validate, deduplicate and respect the month', async () => {
 const check = m => assert.equal(m.lookups({lookups: [visit(), visit()]}, now).length, 1);
 check(actual);
 for (const bad of [null, {}, {lookups: 'bad'}]) assert.deepEqual(actual.lookups(bad, now), []);
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER, null]) assert.deepEqual(actual.lookups({lookups: [visit({occurredAt: value})]}, now), []);
 const broken = await mutant('if (seen.has(key)) return false;', 'if (seen.has(key)) return true;');
 assert.throws(() => check(broken), assert.AssertionError);
});

test('recordLocalLookup: valid product once and invalid input empty', async () => {
 const check = m => assert.equal(m.recordLocalLookup({}, 'item', snapshot(), {now}).lookups[0]?.itemId, 'item');
 check(actual);
 for (const bad of [null, 0, -1, Number.MAX_SAFE_INTEGER]) assert.deepEqual(actual.recordLocalLookup({}, bad, snapshot(), {now}), {lookups: []});
 assert.deepEqual(actual.recordLocalLookup({}, 'item', null, {now}), {lookups: []});
 assert.deepEqual(actual.recordLocalLookup({}, 'item', snapshot(), {now: Infinity}), {lookups: []});
 const broken = await mutant('if (product) previous.push', 'if (!product) previous.push');
 assert.throws(() => check(broken), assert.AssertionError);
});

test('currentRows: thời điểm tạo và nguồn sai bị loại', () => {
 assert.deepEqual(actual.currentRows(snapshot(now + 1), now), []);
 const data = snapshot(); data.shelves[0].items[0].source.goPath = '/wrong';
 assert.deepEqual(actual.currentRows(data, now), []);
 assert.equal(actual.currentRows(snapshot(), now)[0].id, 'item');
});

test('normalizeClickHistory: giữ giá nguyên an toàn lớn và loại giờ sai', () => {
 assert.equal(actual.normalizeClickHistory([click({finalPrice: Number.MAX_SAFE_INTEGER})], {now})[0].finalPrice, Number.MAX_SAFE_INTEGER);
 assert.deepEqual(actual.normalizeClickHistory([click({clickedAt: iso(now + 1)})], {now}), []);
 assert.deepEqual(actual.normalizeClickHistory([click({goPath: '/wrong'})], {now}), []);
 assert.deepEqual(actual.normalizeClickHistory([], {now: 0}), []);
});

test('recordLocalClick: giữ lịch sử khi không tìm thấy món', () => {
 assert.equal(actual.recordLocalClick([click()], '/go/snapshot-missing', snapshot(), {now})[0].finalPrice, 130000);
 assert.deepEqual(actual.recordLocalClick(null, path, null, {now}), []);
 assert.deepEqual(actual.recordLocalClick([], path, snapshot(), {now: -1}), []);
 assert.deepEqual(actual.recordLocalClick([], path, snapshot(), {now: Number.MAX_SAFE_INTEGER}), []);
});

test('detectPostClickBetterDeal: ngưỡng giảm và bằng chứng mới', () => {
 assert.equal(actual.detectPostClickBetterDeal([click({finalPrice: 120000})], snapshot(), {now})[0].differenceVnd, 20000);
 assert.deepEqual(actual.detectPostClickBetterDeal([click({finalPrice: 100001})], snapshot(), {now}), []);
 assert.deepEqual(actual.detectPostClickBetterDeal([click({clickedAt: iso(now), checkedAt: iso(now)})], snapshot(), {now}), []);
 assert.deepEqual(actual.detectPostClickBetterDeal([], snapshot(), {now: 0}), []);
});

test('lookups: loại đường dẫn sai và lần xem trong tương lai', () => {
 assert.equal(actual.lookups({lookups: [visit()]}, now)[0].itemId, 'item');
 assert.deepEqual(actual.lookups({lookups: [visit({goPath: '/wrong'})]}, now), []);
 assert.deepEqual(actual.lookups({lookups: [visit({occurredAt: iso(now + 1)})]}, now), []);
 assert.deepEqual(actual.lookups({lookups: []}, 0), []);
});

test('recordLocalLookup: không ghi trùng và giữ dữ liệu hợp lệ', () => {
 assert.equal(actual.recordLocalLookup({lookups: [visit()]}, 'item', snapshot(), {now}).lookups.length, 1);
 assert.deepEqual(actual.recordLocalLookup({}, '', snapshot(), {now}), {lookups: []});
 assert.deepEqual(actual.recordLocalLookup({}, 'item', {}, {now}), {lookups: []});
 assert.deepEqual(actual.recordLocalLookup({}, 'item', snapshot(), {now: 0}), {lookups: []});
});
