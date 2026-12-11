import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {refreshAll} from '../workers/jayt-kv-cron/worker.mjs';

// D1 giả trên SQLite thật: prepare().bind().run() -> {meta: {changes}}
const d1 = db => ({prepare: sql => ({bind: (...a) => ({run: async () => ({meta: {changes: Number(db.prepare(sql).run(...a).changes)}})})})});

test('jayt-kv-cron: dung deals:<san> trong D1, sap giam sau len truoc, bo mon an, giu khoa cu khi roi > 10%', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT, platform TEXT, payload TEXT, observed_at TEXT); CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT)');
  const ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 20; i++) ins.run('t' + i, 'Tiki', JSON.stringify({id: 't' + i, discountRate: i}), '2026-12-11T08:30:00Z');
  ins.run('h', 'Tiki', JSON.stringify({id: 'h', hiddenReason: 'het-hang', discountRate: 99}), '2026-12-11T08:30:00Z');
  ins.run('o', 'Tiki', JSON.stringify({id: 'o', discountRate: 98}), '2026-12-09T08:30:00Z');
  const now = Date.parse('2026-12-11T09:00:00Z');
  const r = await refreshAll(d1(db), now);
  assert.equal(r.kv.tiki, 'WRITTEN'); assert.equal(r.kv.lazada, 'KEPT_OLD');
  const p = JSON.parse(db.prepare("SELECT payload FROM jayt_kv WHERE key='deals:tiki'").get().payload);
  assert.equal(p.count, 20); assert.equal(p.items[0].discountRate, 19); assert.equal(p.items[0].observed_at, '2026-12-11T08:30:00Z');
  assert.equal(p.platform, 'Tiki'); assert.equal(p.generatedAt, '2026-12-11T09:00:00.000Z');
  db.exec("DELETE FROM live_deals_multi WHERE id IN ('t0','t1','t2','t3')"); // 16 < 20*0.9 -> giu khoa cu
  const r2 = await refreshAll(d1(db), now + 1800000);
  assert.equal(r2.kv.tiki, 'KEPT_OLD');
  assert.equal(db.prepare("SELECT generated_at FROM jayt_kv WHERE key='deals:tiki'").get().generated_at, '2026-12-11T09:00:00.000Z');
});
