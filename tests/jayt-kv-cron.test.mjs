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
  db.exec("DELETE FROM live_deals_multi WHERE id = 't0'"); // món mất khỏi live mà không bị ẩn: gộp lại từ khóa cũ, không rơi
  const r1 = await refreshAll(d1(db), now + 600000);
  assert.equal(r1.kv.tiki, 'WRITTEN');
  assert.equal(JSON.parse(db.prepare("SELECT payload FROM jayt_kv WHERE key='deals:tiki'").get().payload).count, 20);
  // khóa cũ có 21 món, nay chỉ dựng được 20 và không món nào bị ẩn có lý do: rơi 5% -> chặn, giữ khóa cũ
  db.exec(`UPDATE jayt_kv SET generated_at='2026-12-11T09:00:00.000Z', payload=json_set(json_remove(payload,'$.items[0]'),'$.count',21) WHERE key='deals:tiki'`);
  const r2 = await refreshAll(d1(db), now + 1800000);
  assert.equal(r2.kv.tiki, 'KEPT_OLD');
  assert.equal(db.prepare("SELECT generated_at FROM jayt_kv WHERE key='deals:tiki'").get().generated_at, '2026-12-11T09:00:00.000Z');
});

test('jayt-kv-cron: bot mon do live-deal-verify an co ly do thi ghi, mien con >= 100 mon', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT, platform TEXT, payload TEXT, observed_at TEXT); CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT)');
  const ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 110; i++) ins.run('s' + i, 'Shopee', JSON.stringify({id: 's' + i, discountRate: i}), '2026-12-11T08:30:00Z');
  const now = Date.parse('2026-12-11T09:00:00Z');
  assert.equal((await refreshAll(d1(db), now)).kv.shopee, 'WRITTEN');
  db.exec(`UPDATE live_deals_multi SET payload = json_set(payload, '$.hiddenReason', 'het-hang') WHERE id IN ('s0','s1','s2','s3','s4')`);
  assert.equal((await refreshAll(d1(db), now + 1800000)).kv.shopee, 'WRITTEN');
  assert.equal(JSON.parse(db.prepare("SELECT payload FROM jayt_kv WHERE key='deals:shopee'").get().payload).count, 105);
});
