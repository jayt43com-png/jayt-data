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
  // Luật 19g (12/12 U3): sàn dưới 100 món tươi giữ món cũ mới nhất thay vì về 0.
  assert.equal(r.kv.lazada.after, 1);
  const row = db.prepare("SELECT generated_at FROM jayt_kv WHERE key = 'deals:tiki'").get();
  assert.equal(row.generated_at, '2026-12-11T09:00:00.000Z');
});

test('refreshKvDeals luat 19g: bo gia qua 24 gio nhung moi san giu toi thieu 100 mon moi nhat', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT, platform TEXT, payload TEXT, observed_at TEXT); CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT)');
  const q = async (sql, p = []) => /^\s*SELECT/i.test(sql) ? {results: db.prepare(sql).all(...p)} : (db.prepare(sql).run(...p), {results: []});
  const now = Date.parse('2026-12-12T09:00:00Z'), ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?)');
  const iso = (h) => new Date(now - h * 3600e3).toISOString();
  // Lazada: 30 món tươi + 150 món cũ (25..174 giờ) -> giữ 30 tươi + 70 cũ mới nhất = 100.
  for (let i = 0; i < 30; i++) ins.run('lf' + i, 'Lazada', JSON.stringify({id: 'lf' + i}), iso(2));
  for (let i = 0; i < 150; i++) ins.run('lo' + i, 'Lazada', JSON.stringify({id: 'lo' + i}), iso(25 + i));
  ins.run('lh', 'Lazada', JSON.stringify({id: 'lh', hiddenReason: 'het-hang'}), iso(24.5));
  // TikTok: chỉ có món cũ -> 100 món mới nhất, không về 0.
  for (let i = 0; i < 120; i++) ins.run('k' + i, 'TikTok', JSON.stringify({id: 'k' + i}), iso(30 + i));
  // Tiki: 120 món tươi -> không lấy món cũ nào.
  for (let i = 0; i < 120; i++) ins.run('t' + i, 'Tiki', JSON.stringify({id: 't' + i}), iso(1));
  for (let i = 0; i < 5; i++) ins.run('to' + i, 'Tiki', JSON.stringify({id: 'to' + i}), iso(48));
  const r = await refreshKvDeals(q, {now});
  assert.equal(r.kv.lazada.after, 100);
  assert.equal(r.kv.tiktok.after, 100);
  assert.equal(r.kv.tiki.after, 120);
  const ids = (k) => JSON.parse(db.prepare('SELECT payload FROM jayt_kv WHERE key = ?').get(k).payload).items.map((x) => x.id);
  const laz = ids('deals:lazada');
  assert.ok(laz.includes('lo0') && laz.includes('lo69') && !laz.includes('lo70') && !laz.includes('lh'));
  assert.ok(ids('deals:tiktok').includes('k0') && !ids('deals:tiktok').includes('k100'));
  assert.ok(!ids('deals:tiki').some((id) => id.startsWith('to')));
});
test('refreshKvDeals 12/12 M1: gan loai + nhan vao payload deals:<san>; 15/12 S60 (TDH doi luat): mon khac cung ghi loai, ke deals khong con mon trong loai', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT, platform TEXT, payload TEXT, observed_at TEXT); CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT)');
  const q = async (sql, p = []) => /^\s*SELECT/i.test(sql) ? {results: db.prepare(sql).all(...p)} : (db.prepare(sql).run(...p), {results: []});
  const now = Date.parse('2026-12-12T09:00:00Z'), ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?)');
  ins.run('a', 'Tiki', JSON.stringify({id: 'a', name: 'Sạc dự phòng 10000mAh Type-C'}), '2026-12-12T08:30:00Z');
  ins.run('b', 'Tiki', JSON.stringify({id: 'b', name: 'Món lạ không rõ loại xyz'}), '2026-12-12T08:30:00Z');
  await refreshKvDeals(q, {now});
  const items = JSON.stringify(db.prepare("SELECT payload FROM jayt_kv WHERE key = 'deals:tiki'").get());
  assert.match(items, /\\"loai\\":\\"sac\\"/);
  assert.match(items, /10000mAh/);
  assert.match(items, /\\"loai\\":\\"khac\\"/); assert.equal((items.match(/\\"loai\\"/g) || []).length, 2);
});
test('S27: an mon ten rac o bang live_deals_multi, mon that khong dung toi', async () => {
 const {anTenRac} = await import('../scripts/kv-deals-refresh.mjs'); const goi = [];
 const rac = await anTenRac(async (s, p) => { goi.push([s, p]); return {}; }, [{payload: JSON.stringify({id: 'a', name: 'Liên kết này dành cho một món quà'})}, {payload: JSON.stringify({id: 'b', name: 'Sạc dự phòng 10000mAh'})}, {payload: 'hong'}]);
 assert.deepEqual(rac, ['a']); assert.equal(goi.length, 1); assert.equal(goi[0][1].at(-1), 'a'); assert.equal(goi[0][1][1], 'TEN_RAC');
});

test('15/12: anh Lazada ve may chu Worker nhan; dang la thi giu nguyen', async () => {
 const {anhLazada} = await import('../lib/anh-lazada.mjs'), {suaAnhLazada} = await import('../scripts/kv-deals-refresh.mjs'), N = 'https://lzd-img-global.slatic.net';
 for (const h of ['vn-live-01', 'my-live-01', 'sg-test-11', 'vn-live']) assert.equal(anhLazada('https://' + h + '.slatic.net/p/abc.jpg'), N + '/g/p/abc.jpg');
 assert.equal(anhLazada('https://filebroker-cdn.lazada.vn/kf/Sa.jpg'), N + '/kf/Sa.jpg');
 for (const u of [N + '/g/p/a.png', 'https://vn-live-01.slatic.net/x/a.jpg', 'https://vn-live-01.slatic.net/p/a.jpg?x=1', 'https://evil.com/p/a.jpg', 'http://vn-live-01.slatic.net/p/a.jpg', '', undefined]) assert.equal(anhLazada(u), u);
 const goi = [], rows = [{platform: 'Lazada', payload: JSON.stringify({id: 'l1', priceVnd: 5, image: 'https://vn-live-01.slatic.net/p/abc.jpg'})}, {platform: 'Lazada', payload: JSON.stringify({id: 'l2', image: N + '/g/p/b.jpg'})}, {platform: 'Tiki', payload: JSON.stringify({id: 't', image: 'https://vn-live-01.slatic.net/p/abc.jpg'})}, {platform: 'Lazada', payload: 'hong'}];
 assert.equal(await suaAnhLazada(async (s, p) => { goi.push(p); return {}; }, rows), 1);
 assert.deepEqual(goi, [[N + '/g/p/abc.jpg', 'l1', 'https://vn-live-01.slatic.net/p/abc.jpg']]); assert.equal(JSON.parse(rows[0].payload).priceVnd, 5);
});
