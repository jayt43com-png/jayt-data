// 14/12 M1: một sàn hụt chỉ giữ món đã đăng của sàn đó; không giữ cả gói; món quá 24 giờ không đăng lại.
import test from 'node:test';
import assert from 'node:assert/strict';
import {giuSanHut, snapshotWriteGate} from '../lib/snapshot-write-gate.mjs';
import {publishSnapshotToD1} from '../scripts/publish-snapshot-d1.mjs';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const NOW = Date.parse('2026-12-14T05:30:00Z'), gio = h => new Date(NOW - h * 3600e3).toISOString();
const mon = (p, i, h, x = {}) => ({id: p + ':' + i, platform: p, observedAt: gio(h), ...x});
const goi = ds => ({snapshot: {shelves: [{id: 'deals', items: ds}]}});
test('TikTok hut: giu mon cu con han cua TikTok, san khac ghi moi, cong qua', () => {
  const cu = goi([...Array(37)].map((_, i) => mon('TikTok', i, i < 30 ? 22 : 30)).concat([...Array(100)].map((_, i) => mon('Shopee', 'c' + i, 5))));
  const moi = goi([...Array(32)].map((_, i) => mon('TikTok', 'n' + i, 1)).concat([...Array(103)].map((_, i) => mon('Shopee', 'n' + i, 1))));
  const r = giuSanHut(moi, cu, {now: NOW});
  assert.deepEqual(r, {TikTok: {moi: 32, cu: 37, giu: 5, trung: 0, heHan: 7}});
  const ds = moi.snapshot.shelves[0].items;
  assert.equal(ds.filter(x => x.platform === 'Shopee' && x.id.includes(':c')).length, 0); // Shopee không lấy món cũ
  assert.ok(ds.filter(x => x.platform === 'TikTok' && !x.id.includes(':n')).every(x => NOW - Date.parse(x.observedAt) <= 24 * 3600e3));
  assert.equal(snapshotWriteGate({next: moi, current: cu, heHan: {TikTok: r.TikTok.heHan}}).ok, true);
});
test('mon bi may kiem an khong duoc giu; khong co heHan thi cong van chan', () => {
  const cu = goi([...Array(10)].map((_, i) => mon('TikTok', i, 2, i < 4 ? {hiddenReason: 'HET_HANG'} : {})));
  const moi = goi([mon('TikTok', 'n', 1)]);
  const r = giuSanHut(moi, cu, {now: NOW});
  assert.equal(r.TikTok.giu, 6); assert.equal(moi.snapshot.shelves[0].items.length, 7);
  assert.equal(snapshotWriteGate({next: moi, current: cu}).ok, false); // 7 < 10: mức 10 không bị hạ khi không có món quá hạn
});
test('publishSnapshotToD1: TikTok hut van ghi goi, mon TikTok cu con han di kem, Shopee moi', async () => {
  const luc = new Date().toISOString(), gioT = h => new Date(Date.now() - h * 3600e3).toISOString();
  const env = (ds) => ({snapshot: {generatedAt: luc, shelves: [{id: 'deals', items: ds}]}, routes: [{goPath: '/go/snapshot-a'}], resolver: {generatedAt: luc, coupons: [1], links: [{id: 1}], catalog: [{id: 2}]}});
  const cu = env([...Array(37)].map((_, i) => ({id: 't' + i, platform: 'tiktokshop', observedAt: gioT(i < 30 ? 22 : 30)})).concat([{id: 's0', platform: 'shopee', observedAt: gioT(5)}]));
  const moi = env([...Array(32)].map((_, i) => ({id: 'n' + i, platform: 'tiktokshop', observedAt: gioT(1)})).concat([{id: 's1', platform: 'shopee', observedAt: gioT(1)}]));
  const f = join(await mkdtemp(join(tmpdir(), 'gsh-')), 's.json'); await writeFile(f, JSON.stringify(moi));
  let ghi = null; const q = async (sql, p = []) => { if (sql.startsWith('SELECT payload FROM site_snapshot_current')) return {results: [{payload: JSON.stringify(cu)}]}; if (/^INSERT INTO site_snapshot_current/.test(sql)) ghi = JSON.parse(p[1]); return {results: [], meta: {changes: 1}}; };
  await publishSnapshotToD1({snapshotFile: f, database: 'd', requireEnvelope: true, transport: 'd1-api', queryFn: q, env: {CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'y', CLOUDFLARE_DATABASE_ID: 'z'}});
  const ds = ghi.snapshot.shelves[0].items;
  assert.equal(ds.filter(x => x.platform === 'tiktokshop').length, 37); assert.equal(ds.filter(x => x.platform === 'shopee').map(x => x.id).join(), 's1');
});
test('14/12 C4: mon trung that cua goi cu khong duoc giu lai va khong tinh vao muc so', async () => {
 const {giuSanHut} = await import('../lib/snapshot-write-gate.mjs');
 const now = Date.parse('2026-12-14T06:00:00Z'), at = '2026-12-14T05:00:00Z';
 const mk = (id, title) => ({id, platform: 'TikTok', title, observedAt: at});
 const current = {shelves: [{id: 'deals', items: [mk('a', 'Mặt nạ nhau thai'), mk('b', 'Mặt nạ Nhau Thai'), mk('c', 'Son kem'), mk('d', 'Kem chống nắng')]}]};
 const next = {shelves: [{id: 'deals', items: [mk('x', 'Mặt nạ nhau thai'), mk('y', 'Son kem')]}]};
 const r = giuSanHut(next, current, {now});
 assert.deepEqual(r.TikTok, {moi: 2, cu: 4, giu: 1, trung: 1, heHan: 1});
 assert.deepEqual(next.shelves[0].items.map(x => x.id), ['x', 'y', 'd']);
});