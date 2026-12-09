// 09/12 TDH: readHistory phai loc "domain = ?" de D1 di chi muc deal_history_product (domain, product_id, id).
// Ban loc chi product_id quet ca bang: 6,5 trieu dong doc/ngay, vong du lieu tu dung, ma tren web dung 46 gio.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readHistory, histKey} from '../lib/strike-history-guard.mjs';

test('readHistory: moi cau loc theo mot domain, nhan id day du va {domain,id}', async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({sql, params});
    const domain = params[0];
    return {results: params.slice(1, -1).map((pid) => ({domain, product_id: pid, mx: 100, n: 2, tu: '2026-11-01T00:00:00.000Z'}))};
  };
  const hist = await readHistory(query, ['tiki:tiki.vn:62_1', 'tiki:tiki.vn:62_1', {domain: 'cellphones.com.vn', id: 'iphone-16'}, 'khong-domain'], Date.parse('2026-12-09T00:00:00Z'));
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.match(c.sql, /WHERE domain = \? AND product_id IN \(/);
    assert.match(c.params.at(-1), /^\d{4}-\d{2}-\d{2}T/);
  }
  assert.deepEqual(calls.map((c) => c.params[0]).sort(), ['cellphones.com.vn', 'tiki.vn']);
  assert.ok(hist.get(histKey('tiki.vn', 'tiki:tiki.vn:62_1')));
  assert.ok(hist.get(histKey('cellphones.com.vn', 'iphone-16')));
  assert.equal(hist.size, 2);
});

test('readHistory: hon 80 ma cung domain thi chia lo, khong lo nao vuot 80', async () => {
  const sizes = [];
  const query = async (sql, params) => { sizes.push(params.length - 2); return {results: []}; };
  await readHistory(query, Array.from({length: 170}, (_, i) => `shopee:shopee.vn:${i}`));
  assert.deepEqual(sizes, [80, 80, 10]);
});
