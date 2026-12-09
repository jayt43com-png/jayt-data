import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {publishRows} from '../scripts/publish-live-deals-multi.mjs';

const T1 = '2026-12-09T01:00:00.000Z', T2 = '2026-12-09T02:00:00.000Z';
const row = (id, platform, at) => ({id, platform, observed_at: at, payload: JSON.stringify({id, goPath: '/go/snapshot-' + id})});
const list = (from, n, platform, at) => Array.from({length: n}, (_, i) => row(platform + (from + i), platform, at));
function setup(onStep) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL)');
  const visible = p => db.prepare("SELECT COUNT(*) n FROM live_deals_multi WHERE platform=? AND observed_at>'2026-12-08'").get(p).n;
  const query = async (sql, params = []) => {
    onStep?.fail?.(sql);
    const results = /^SELECT/.test(sql) ? db.prepare(sql).all(...params) : (db.prepare(sql).run(...params), []);
    onStep?.after?.(visible); return {results};
  };
  return {db, query, visible};
}

test('doi deal: khong luc nao thieu san, mon cu an nhung link van con', async () => {
  let min = null; const step = {after: v => { if (min !== null) min = Math.min(min, v('Shopee')); }};
  const {db, query, visible} = setup(step);
  await publishRows(query, list(0, 100, 'Shopee', T1), T1);
  min = Infinity;
  const r = await publishRows(query, list(40, 100, 'Shopee', T2), T2);
  assert.equal(min >= 100, true); assert.equal(visible('Shopee'), 100); assert.equal(r.hidden, 40);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM live_deals_multi WHERE payload LIKE '%/go/snapshot-Shopee5\"%'").get().n, 1);
  assert.equal(db.prepare('SELECT published_at p FROM live_deals_multi ORDER BY rowid DESC LIMIT 1').get().p > T2, true);
});

test('dut mang giua chung: deal cu van hien du', async () => {
  const step = {}; const {query, visible} = setup(step);
  await publishRows(query, list(0, 100, 'Lazada', T1), T1);
  let n = 0; step.fail = sql => { if (/^INSERT/.test(sql) && ++n === 3) throw Error('D1'); };
  await assert.rejects(publishRows(query, list(50, 100, 'Lazada', T2), T2));
  assert.equal(visible('Lazada') >= 100, true);
});

test('roi qua nua thi giu san do; mon an khong tinh vao moc so sanh', async () => {
  const {query, visible} = setup();
  await publishRows(query, list(0, 100, 'Tiki', T1), T1);
  await publishRows(query, list(100, 60, 'Tiki', T2), T2);
  const r = await publishRows(query, list(200, 40, 'Tiki', T2), '2026-12-09T03:00:00.000Z');
  assert.equal(r.curBy.Tiki, 60); assert.equal(r.skip.has('Tiki'), false); assert.equal(visible('Tiki'), 40);
  const r2 = await publishRows(query, list(300, 10, 'Tiki', T2), '2026-12-09T04:00:00.000Z');
  assert.equal(r2.skip.has('Tiki'), true); assert.equal(visible('Tiki'), 40);
});

test('mon an qua 7 ngay bi don, toi da 900 dong', async () => {
  const {db, query} = setup();
  await publishRows(query, list(0, 1200, 'CellphoneS', T1), T1);
  const r = await publishRows(query, list(5000, 1200, 'CellphoneS', T2), T2);
  assert.equal(r.hidden, 900);
  const r2 = await publishRows(query, list(5000, 1200, 'CellphoneS', T2), '2026-12-17T02:00:00.000Z');
  assert.equal(r2.hidden, 0); assert.equal(db.prepare('SELECT COUNT(*) n FROM live_deals_multi').get().n, 1200);
});