import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {publishRows, publishGoAliases, toD1Rows} from '../scripts/publish-live-deals-multi.mjs';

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
  // 11/12 luat 22: giam qua 10% thi gop, giu dong cu con song.
  const r0 = await publishRows(query, list(100, 60, 'Tiki', T2), T2);
  assert.equal(r0.merge.has('Tiki'), true); assert.equal(visible('Tiki'), 160);
  const r = await publishRows(query, list(200, 150, 'Tiki', T2), '2026-12-09T03:00:00.000Z');
  assert.equal(r.curBy.Tiki, 160); assert.equal(r.merge.has('Tiki'), false); assert.equal(visible('Tiki'), 150);
  const r2 = await publishRows(query, list(300, 10, 'Tiki', T2), '2026-12-09T04:00:00.000Z');
  assert.equal(r2.skip.has('Tiki'), true); assert.equal(visible('Tiki'), 150);
});

test('mon an qua 7 ngay bi don, toi da 200 dong (10/12: /go tra resolver_links)', async () => {
  const {db, query} = setup();
  await publishRows(query, list(0, 1200, 'CellphoneS', T1), T1);
  const r = await publishRows(query, list(5000, 1200, 'CellphoneS', T2), T2);
  assert.equal(r.hidden, 200);
  const r2 = await publishRows(query, list(5000, 1200, 'CellphoneS', T2), '2026-12-17T02:00:00.000Z');
  assert.equal(r2.hidden, 0); assert.equal(db.prepare('SELECT COUNT(*) n FROM live_deals_multi').get().n, 1200);
});

test('publishGoAliases: /go tra theo khoa chinh, chi ghi lai khi doi hoac sap het han, xoa alias het han', async () => {
  const {db, query} = setup();
  db.exec('CREATE TABLE resolver_links (id TEXT PRIMARY KEY, expires_at TEXT NOT NULL, payload TEXT NOT NULL)');
  db.exec("INSERT INTO resolver_links VALUES ('abc', '2026-01-01T00:00:00.000Z', '{}'), ('go:/go/snapshot-old', '2026-12-01T00:00:00.000Z', '{}')");
  const mk = (id, aff) => ({id, platform: 'Tiki', observed_at: T1, payload: JSON.stringify({id, platform: 'Tiki', name: 'X', goPath: '/go/snapshot-' + id, route: {aff_link: aff, destination_url: 'https://tiki.vn/x'}})});
  const rows = [...Array.from({length: 30}, (_, i) => mk('a' + i, 'https://go.isclix.com/deep_link/1/2?url=x')), {id: 'n', platform: 'Tiki', observed_at: T1, payload: JSON.stringify({id: 'n', goPath: '/go/snapshot-n'})}];
  assert.equal(await publishGoAliases(query, rows, T1), 30);
  const got = db.prepare("SELECT payload, expires_at FROM resolver_links WHERE id = 'go:/go/snapshot-a7'").get();
  assert.equal(JSON.parse(got.payload).route.destination_url, 'https://tiki.vn/x'); assert.equal(got.expires_at, '2026-12-16T01:00:00.000Z');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM resolver_links WHERE id = 'go:/go/snapshot-old'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM resolver_links WHERE id = 'abc'").get().n, 1);
  const before = db.prepare('SELECT total_changes() c').get().c;
  await publishGoAliases(query, rows, T2);
  assert.equal(db.prepare("SELECT expires_at FROM resolver_links WHERE id = 'go:/go/snapshot-a7'").get().expires_at, '2026-12-16T01:00:00.000Z');
  assert.equal(db.prepare('SELECT total_changes() c').get().c - before, 0);
});
// 10/12 M2: gói nén (best_coupon = chuỗi id + couponCatalog) phải được giải nén trước khi ghi D1.
test('toD1Rows: best_coupon dạng id trong gói nén được giải nén thành đối tượng mã', async () => {
  const {compactStudioBundle} = await import('../lib/compact-studio-bundle.mjs');
  const coupon = {id: 'shopee:platform-x#1', code: 'X1', platform: 'shopee', discount_vnd: 13500, save_vnd: 13500, min_spend: 0, expires_at: '2099-01-01T00:00:00.000Z', checked_at: '2026-12-10T04:00:00.000Z'};
  const deal = {id: 'shopee:1', platform: 'Shopee', imageRemote: 'https://cf.shopee.vn/a.jpg', observedAt: '2026-12-10T04:00:00.000Z', goPath: '/go/snapshot-' + '1'.repeat(24), priceVnd: 45000, price_after_coupon: 31500, best_coupon: coupon, coupons_applicable: [coupon]};
  const packed = compactStudioBundle({snapshot: {shelves: [{id: 'deals', items: [structuredClone(deal)]}]}, liveDealsMulti: [structuredClone(deal)], routes: []});
  const rows = toD1Rows(packed, Date.parse('2026-12-10T05:00:00Z'));
  assert.equal(rows.length, 1);
  const p = JSON.parse(rows[0].payload);
  assert.equal(typeof p.best_coupon, 'object');
  assert.equal(p.best_coupon.code, 'X1'); assert.equal(p.best_coupon.discount_vnd, 13500);
});

test('10/12 M1: tran D1 rieng moi luot - cham tran thi dung, dem dong doc/ghi tu meta', async () => {
  const {withD1Budget} = await import('../scripts/publish-live-deals-multi.mjs');
  const q = withD1Budget(async () => ({results: [], meta: {rows_read: 600, rows_written: 10}}), {read: 1000, write: 100});
  await q('SELECT 1'); await q('SELECT 1');
  assert.deepEqual(q.used, {read: 1200, write: 20});
  await assert.rejects(q('SELECT 1'), /D1_BUDGET_EXCEEDED/);
});

test('thu tu ghi: san it dong ghi truoc (rowid nho hon), khong bo dong nao', async () => {
  const {db, query} = setup();
  const rows = [...list(0, 300, 'Shopee', T1), ...list(0, 30, 'TikTok', T1)];
  const r = await publishRows(query, rows, T1);
  assert.equal(r.written, 330);
  assert.equal(db.prepare('SELECT platform FROM live_deals_multi ORDER BY rowid LIMIT 1').get().platform, 'TikTok');
});

test('publishKvDeals: ghi deals:<san>, gop mon cu con tuoi khi giam qua 10%, giam sau len truoc', async () => {
  const {publishKvDeals} = await import('../scripts/publish-live-deals-multi.mjs');
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT)');
  const q = async (sql, p = []) => /^SELECT/.test(sql) ? {results: db.prepare(sql).all(...p)} : (db.prepare(sql).run(...p), {results: []});
  const mk = (n, at, off = 0) => Array.from({length: n}, (_, i) => ({id: 'l' + (i + off), platform: 'Lazada', observed_at: at, payload: JSON.stringify({id: 'l' + (i + off), discountRate: i % 60})}));
  const r1 = await publishKvDeals(q, mk(200, '2026-12-11T01:00:00.000Z'), '2026-12-11T01:00:00.000Z');
  assert.equal(r1.lazada.after, 200);
  const r2 = await publishKvDeals(q, mk(50, '2026-12-11T02:00:00.000Z', 500), '2026-12-11T02:00:00.000Z');
  assert.equal(r2.lazada.merged, 200); assert.equal(r2.lazada.after, 250);
  const p = JSON.parse(db.prepare("SELECT payload FROM jayt_kv WHERE key='deals:lazada'").get().payload);
  assert.equal(p.items[0].discountRate >= p.items[1].discountRate, true);
  const r3 = await publishKvDeals(q, mk(50, '2026-12-13T02:00:00.000Z', 900), '2026-12-13T02:00:00.000Z');
  assert.equal(r3.lazada.merged, 0); // mon cu qua 24 gio khong gop
});

test('11/12 M1: ghi xen ke cac san -> 800 rowid nho nhat chia deu, khong bo dong nao', async () => {
 const {db, query, visible} = setup();
 const rows = [...list(0, 400, 'Lazada', T1), ...list(0, 300, 'Shopee', T1), ...list(0, 250, 'Tiki', T1), ...list(0, 40, 'TikTok', T1)];
 await publishRows(query, rows, T1);
 const win = db.prepare("SELECT platform, COUNT(*) n FROM (SELECT platform FROM live_deals_multi WHERE observed_at > '2026-12-08' ORDER BY rowid LIMIT 800) GROUP BY platform").all();
 const by = Object.fromEntries(win.map(r => [r.platform, r.n]));
 assert.equal(by.TikTok, 40); assert.equal(by.Tiki >= 200, true); assert.equal(by.Shopee >= 200, true);
 assert.equal(visible('Lazada') + visible('Shopee') + visible('Tiki') + visible('TikTok'), 990);
 assert.equal(db.prepare("SELECT id FROM live_deals_multi WHERE platform='Tiki' ORDER BY rowid LIMIT 1").get().id, 'Tiki0');
});
