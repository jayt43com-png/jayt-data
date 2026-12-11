import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {refreshKvDeals} from '../scripts/kv-deals-refresh.mjs';

test('refreshKvDeals: ghi deals:<san> tu live_deals_multi con tuoi, bo mon da an, moi san rieng', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT, platform TEXT, payload TEXT, observed_at TEXT); CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT)');
  const q = async (sql, p = []) => /^\s*SELECT/i.test(sql) ? {results: db.prepare(sql).all(...p)} : (db.prepare(sql).run(...p), {results: []});
  const now = Date.parse('2026-12-11T09:00:00Z');
  const ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 30; i++) ins.run('t' + i, 'Tiki', JSON.stringify({id: 't' + i, discountRate: i}), '2026-12-11T08:30:00Z');
  ins.run('h1', 'Tiki', JSON.stringify({id: 'h1', hiddenReason: 'het-hang'}), '2026-12-11T08:40:00Z');
  ins.run('old', 'Lazada', JSON.stringify({id: 'old'}), '2026-12-09T08:00:00Z');
  for (let i = 0; i < 12; i++) ins.run('c' + i, 'CellphoneS', JSON.stringify({id: 'c' + i}), '2026-12-11T08:00:00Z');
  const r = await refreshKvDeals(q, {now});
  assert.equal(r.kv.tiki.after, 30);
  assert.equal(r.kv.cellphones.after, 12);
  assert.equal(r.kv.lazada.status, 'NO_ROWS');
  const row = db.prepare("SELECT generated_at FROM jayt_kv WHERE key = 'deals:tiki'").get();
  assert.equal(row.generated_at, '2026-12-11T09:00:00.000Z');
});
