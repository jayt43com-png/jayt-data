import test from 'node:test';
import assert from 'node:assert/strict';
import {targetOf, parseTiki, parseCellphones, judge, run} from '../src/kiem-nhanh.js';

test('doc dung gia va con hang', () => {
  assert.deepEqual(parseTiki('{"id":1,"price":99000,"list_price":1,"inventory_status":"available"}'), {price: 99000, inStock: true});
  const ld = '<script type="application/ld+json">{"@type":"Product","offers":{"price":"500000","availability":"https://schema.org/OutOfStock"}}</script>';
  assert.deepEqual(parseCellphones(ld), {price: 500000, inStock: false});
  assert.equal(parseCellphones('<html>captcha</html>'), null);
  assert.equal(targetOf({platform: 'Tiki', sourceUrl: 'https://tiki.vn/a-p12.html?spid=34'}), 'https://tiki.vn/api/v2/products/12?spid=34');
  assert.equal(targetOf({platform: 'Shopee', sourceUrl: 'https://shopee.vn/x'}), null);
  assert.equal(judge({priceVnd: 100}, {price: 104, inStock: true}), 'dung');
  assert.equal(judge({priceVnd: 100}, {price: 110, inStock: true}), 'gia-tang');
});

function fakeDb(items) {
  let state = null; const hidden = [];
  return {hidden, get state() { return JSON.parse(state); }, prepare: sql => ({bind: (...a) => ({
    first: async () => state ? {details: state} : null,
    all: async () => ({results: (/id IN \(/.test(sql) ? items.filter(d => a.includes(d.id)) : items.filter(d => d.id > a[a.length - 2]).slice(0, a[a.length - 1])).filter(d => !hidden.includes(d.id) && a.includes(d.platform)).map(d => ({id: d.id, payload: JSON.stringify(d)}))}),
    run: async () => { if (/^INSERT/.test(sql)) state = a[1]; else if (/SET observed_at/.test(sql)) hidden.push(a[2]); }
  })})};
}
const items = Array.from({length: 10}, (_, i) => ({id: 'Tiki:' + i, platform: 'Tiki', priceVnd: 100000, sourceUrl: `https://tiki.vn/a-p${i}.html`}));
const page = bad => async url => new Response(JSON.stringify({id: 1, price: 100000, inventory_status: bad && url.endsWith('/2') ? 'out' : 'available'}));

test('hong hai luot moi an, va di het vong', async () => {
  const db = fakeDb(items);
  await run({db, hide: true, now: 1e12, fetchImpl: page(true)}); assert.deepEqual(db.hidden, []);
  await run({db, hide: true, now: 1e12 + 3e5, fetchImpl: page(true)}); assert.deepEqual(db.hidden, ['Tiki:2']);
  assert.equal(db.state.luot, 2); assert.equal(db.state.cursor, 'Tiki:6');
  await run({db, hide: true, now: 1e12 + 6e5, fetchImpl: page(true)}); assert.equal(db.state.cursor, '');
});
test('san chan thi nghi, khong an', async () => {
  const db = fakeDb(items); let n = 0; const block = async () => { n++; return new Response('x', {status: 403}); };
  await run({db, hide: true, now: 1e12, fetchImpl: block}); const first = n;
  await run({db, hide: true, now: 1e12 + 3e5, fetchImpl: block});
  assert.equal(n, first); assert.deepEqual(db.hidden, []);
});
test('hong qua nua luot thi khong an', async () => {
  const db = fakeDb(items), all = async () => new Response('{"price":100000,"inventory_status":"out"}');
  for (let i = 0; i < 4; i++) await run({db, hide: true, now: 1e12 + i * 3e5, fetchImpl: all});
  assert.deepEqual(db.hidden, []);
});