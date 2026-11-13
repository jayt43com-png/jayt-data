import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {liveCabinet, cabinetResponse} from '../lib/live-cabinet.mjs';
import {cabinetFixture, now} from './fixtures/V2-327/cabinet.mjs';

const id = 'shopee:item-0';
const select = (f, ids = [id], clock = now) => liveCabinet(f.snapshot, f.current, ids, clock);
const respond = (f, query = `?i=${id}`, clock = now) =>
 cabinetResponse(new Request(`https://jayt.local/tu${query}`), {...f, now: clock});

async function mutant(before, after) {
 let code = await readFile(new URL('../lib/live-cabinet.mjs', import.meta.url), 'utf8');
 assert.ok(code.includes(before));
 code = code.replace(before, after)
  .replace("'./copy-gate.mjs'", JSON.stringify(new URL('../lib/copy-gate.mjs', import.meta.url).href))
  .replace("'./copy-bank.mjs'", JSON.stringify(new URL('../lib/copy-bank.mjs', import.meta.url).href));
 return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('liveCabinet: danh sách rỗng và id sai -> không có món', () => {
 for (const ids of [[], [null], [0], [-1], [Number.MAX_SAFE_INTEGER], ['', 'unknown']])
  assert.deepEqual(select(cabinetFixture(), ids).items, []);
});
test('liveCabinet: giá biên và sai kiểu -> chỉ nhận số nguyên dương an toàn', () => {
 for (const [price, accepted] of [[0, false], [-1, false], [null, false], ['', false], ['100', false],
  [1, true], [Number.MAX_SAFE_INTEGER, true], [Number.MAX_SAFE_INTEGER + 1, false]]) {
  const f = cabinetFixture();
  f.snapshot.shelves[0].items[0].priceVnd = price;
  f.current.shelves[0].items[0].priceVnd = price;
  const items = select(f).items;
  assert.equal(items.length, accepted ? 1 : 0);
  if (accepted) assert.equal(items[0].price, price);
 }
});
test('liveCabinet: đầu vào sai -> báo lỗi', () => {
 const f = cabinetFixture();
 assert.throws(() => liveCabinet(null, f.current, [id], now), TypeError);
 assert.throws(() => liveCabinet(f.snapshot, f.current, 3, now), TypeError);
});
test('liveCabinet: đột biến giới hạn -> kiểm tra phát hiện lỗi', async () => {
 const f = cabinetFixture();
 const ids = f.snapshot.shelves[0].items.map(item => item.id);
 assert.ok(ids.length > 1);
 const {liveCabinet: changed} = await mutant('.slice(0, 12)', '.slice(0, 1)');
 const expected = select(f, ids).items.map(item => item.item_id);
 assert.ok(expected.length > 1);
 assert.throws(() => assert.deepEqual(changed(f.snapshot, f.current, ids, now).items.map(item => item.item_id), expected), assert.AssertionError);
});
test('cabinetResponse: query rỗng, null, không và âm -> danh sách rỗng', async () => {
 for (const query of ['', '?i=', '?i=null', '?i=0', '?i=-1', `?i=${Number.MAX_SAFE_INTEGER}`]) {
  const result = respond(cabinetFixture(), query);
  assert.match(result.headers.get('content-type'), /application\/json/);
  assert.deepEqual((await result.json()).items, []);
 }
});
test('cabinetResponse: id hợp lệ và query rất dài -> chỉ trả món hợp lệ', async () => {
 const f = cabinetFixture();
 assert.equal((await respond(f).json()).items[0].item_id, id);
 assert.deepEqual((await respond(f, `?i=${'x'.repeat(2001)},${id}`).json()).items, []);
});
test('cabinetResponse: request hoặc dữ liệu sai -> báo lỗi', () => {
 const f = cabinetFixture();
 assert.throws(() => cabinetResponse(null, {...f, now}), TypeError);
 assert.throws(() => cabinetResponse(new Request('https://jayt.local/tu'), {snapshot: null, current: f.current, now}), TypeError);
});
test('cabinetResponse: đột biến giới hạn query -> kiểm tra phát hiện lỗi', async () => {
 const f = cabinetFixture();
 const request = new Request(`https://jayt.local/tu?i=${id}`);
 const expected = (await respond(f).json()).items.map(item => item.item_id);
 assert.deepEqual(expected, [id]);
 const {cabinetResponse: changed} = await mutant(".slice(0, 2000)", ".slice(0, 0)");
 const actual = (await changed(request, {...f, now}).json()).items.map(item => item.item_id);
 assert.throws(() => assert.deepEqual(actual, expected), assert.AssertionError);
});
