// 13/12 M1: kệ deal production cắt 800 dòng theo rowid; sàn ghi sau cùng (Lazada) không được về 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {canBangKe, ghiThuTu, xepKe} from '../lib/thu-tu-ke.mjs';
import {refreshKvDeals} from '../scripts/kv-deals-refresh.mjs';
import {publishRows} from '../scripts/publish-live-deals-multi.mjs';

const NOW = Date.parse('2026-12-13T10:00:00Z'), gioTruoc = (h) => new Date(NOW - h * 3600e3).toISOString();
function bang(nhom) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL); CREATE INDEX o ON live_deals_multi (observed_at)');
  const ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?, ?)');
  for (const [p, n, h = 1] of nhom) for (let i = 0; i < n; i++) ins.run(`${p}:${h}:${i}`, p, gioTruoc(h), JSON.stringify({discountRate: i % 60}), 'v1');
  const doc = () => db.prepare("SELECT rowid, id, platform, observed_at, json_extract(payload,'$.discountRate') giam FROM live_deals_multi").all();
  const ke = () => { const c = {}; for (const r of db.prepare('SELECT platform p FROM live_deals_multi WHERE observed_at > ? ORDER BY rowid LIMIT 800').all(gioTruoc(6))) c[r.p] = (c[r.p] || 0) + 1; return c; };
  const query = async (sql, ts = []) => /^\s*(SELECT|WITH)/i.test(sql) ? {results: db.prepare(sql).all(...ts), meta: {}} : {meta: {changes: Number(db.prepare(sql).run(...ts).changes)}};
  return {db, doc, ke, query};
}

test('ca that 13/12 09:59Z: Lazada ghi cuoi bi cat het; sau khi xep moi san >= 100, khong mat dong', async () => {
  const b = bang([['Shopee', 643], ['TikTok', 276], ['CellphoneS', 304], ['Tiki', 347], ['Lazada', 341]]);
  assert.equal(b.ke().Lazada, undefined);
  const truoc = b.doc(), x = xepKe(truoc, {now: NOW}); await ghiThuTu(b.query, x.dua);
  const ke = b.ke();
  for (const p of ['Shopee', 'TikTok', 'CellphoneS', 'Tiki', 'Lazada']) assert.ok(ke[p] >= 100, p + ' ' + ke[p]);
  assert.deepEqual(ke, x.sau); // cau doc that cua Worker khop mo phong
  assert.deepEqual(b.doc().map((r) => r.id).sort(), truoc.map((r) => r.id).sort());
  assert.deepEqual(xepKe(b.doc(), {now: NOW}).dua, []); // chay lai khong ghi gi them
});
test('bang duoi 800 mon tuoi thi khong dung toi; mon qua 6 gio khong duoc dua len', () => {
  assert.deepEqual(xepKe(bang([['Shopee', 500], ['Lazada', 200]]).doc(), {now: NOW}).dua, []);
  const x = xepKe(bang([['Shopee', 900], ['Lazada', 40], ['Lazada', 300, 7]]).doc(), {now: NOW});
  assert.ok(x.dua.length >= 39 && x.dua.every((r) => !r.id.startsWith('Lazada:7:')));
});
test('giu nguyen dong rowid lon nhat (moc phien ban cua Worker), uu tien mon giam sau', async () => {
  const b = bang([['Shopee', 900], ['Lazada', 300]]), cuoi = () => b.db.prepare('SELECT id FROM live_deals_multi ORDER BY rowid DESC LIMIT 1').get().id, truoc = cuoi();
  const x = xepKe(b.doc(), {now: NOW}); await ghiThuTu(b.query, x.dua);
  assert.equal(cuoi(), truoc); assert.equal(x.dua.length, 100); assert.equal(b.ke().Lazada, 100);
  assert.ok(x.dua.every((r) => Number(r.id.split(':').pop()) % 60 >= 39));
});
// TĐH 13/12: dòng cũ (quá 6 giờ, hoặc dòng ẩn 1970) mang rowid nhỏ hơn món tươi.
const NHOM_CU = [['Shopee', 250, 20], ['Shopee', 643], ['TikTok', 276], ['CellphoneS', 304], ['Tiki', 347], ['Lazada', 341]];
test('dong cu mang rowid nho hon mon tuoi: van ghi du, khong trung, khong mat dong', async () => {
  const b = bang(NHOM_CU), truoc = b.doc(), tuoi = truoc.filter((r) => r.observed_at > gioTruoc(6));
  assert.ok(Math.min(...truoc.map((r) => r.rowid)) < Math.min(...tuoi.map((r) => r.rowid)));
  // Không truyền mốc cả bảng thì đúng là trùng rowid (lỗi TĐH chỉ ra).
  await assert.rejects(ghiThuTu(b.query, xepKe(tuoi, {now: NOW}).dua), /UNIQUE|constraint/i);
  const b2 = bang(NHOM_CU), r = await canBangKe(b2.query, b2.doc().filter((x) => x.observed_at > gioTruoc(6)), {now: NOW});
  assert.equal(r.ghi, r.dua); assert.ok(r.dua > 0); assert.deepEqual(b2.ke(), r.sau); assert.ok(b2.ke().Lazada >= 100);
  const sau = b2.doc(); assert.equal(new Set(sau.map((x) => x.rowid)).size, truoc.length); assert.deepEqual(sau.map((x) => x.id).sort(), truoc.map((x) => x.id).sort());
});
test('qua refreshKvDeals: Lazada len ke; UPDATE hong thi ket qua mang loi, khoa deals van ghi', async () => {
  const dung = () => { const b = bang(NHOM_CU); b.db.exec("CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT); UPDATE live_deals_multi SET payload = json_set(payload, '$.id', id, '$.name', 'Mon ' || id, '$.platform', platform, '$.priceVnd', 1000)"); return b; };
  const b = dung(), r = await refreshKvDeals(b.query, {now: NOW});
  assert.equal(r.thu_tu_ke.loi, undefined); assert.ok(b.ke().Lazada >= 100);
  const c = dung(), q = async (sql, ts) => { if (/^UPDATE live_deals_multi SET rowid/.test(sql)) throw Error('UNIQUE constraint failed'); return c.query(sql, ts); };
  const l = await refreshKvDeals(q, {now: NOW});
  assert.match(l.thu_tu_ke.loi, /UNIQUE/); assert.equal(l.kv.lazada.status, 'WRITTEN');
});
// 13/12: vòng ghi lại CellphoneS/Tiki/Lazada (rowid mới, xuống cuối) rồi đổi mốc; kệ phải cân xong TRƯỚC lúc đổi mốc.
test('publishRows: vong ghi de xong thi ke da can truoc khi doi moc phien ban', async () => {
  const b = bang([['CellphoneS', 187], ['Tiki', 200], ['Lazada', 308], ['Shopee', 634], ['TikTok', 276]]), iso = new Date(NOW).toISOString();
  const moi = [['CellphoneS', 187], ['Tiki', 200], ['Lazada', 308]].flatMap(([p, n]) => [...Array(n)].map((_, i) => ({id: p + ':1:' + i, platform: p, observed_at: iso, payload: JSON.stringify({discountRate: i % 60, priceVnd: 1000 + i})}))); // 16/12: giá đổi nên vòng ghi thật
  let luc; const q = async (sql, ts) => { if (/^UPDATE live_deals_multi SET published_at/.test(sql)) luc = b.ke(); return b.query(sql, ts); };
  await publishRows(q, moi, iso);
  for (const p of ['CellphoneS', 'Tiki', 'Lazada', 'Shopee', 'TikTok']) assert.ok(luc[p] >= 100, p + ' ' + luc[p]);
  assert.equal(b.doc().length, 187 + 200 + 308 + 634 + 276);
});
// 13/12 TĐH: TikTok đủ số món nhưng món giảm >= 30% nằm sau 800 -> 0 món sâu trên kệ.
test('mon giam sau cua san chua du 100 mon sau duoc dua len, moi san van >= 100', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?, ?)'), o = gioTruoc(1);
  for (let i = 0; i < 300; i++) ins.run('TikTok:n' + i, 'TikTok', o, JSON.stringify({discountRate: null}), 'v1');
  for (let i = 0; i < 900; i++) ins.run('Shopee:' + i, 'Shopee', o, JSON.stringify({discountRate: i % 60}), 'v1');
  for (let i = 0; i < 23; i++) ins.run('TikTok:s' + i, 'TikTok', o, JSON.stringify({discountRate: 40 + i}), 'v1');
  ins.run('Shopee:cuoi', 'Shopee', o, '{}', 'v1');
  const doc = () => db.prepare("SELECT rowid, id, platform, observed_at, json_extract(payload,'$.discountRate') giam FROM live_deals_multi").all();
  const query = async (sql, ts = []) => /^\s*SELECT/i.test(sql) ? {results: db.prepare(sql).all(...ts)} : {meta: {changes: Number(db.prepare(sql).run(...ts).changes)}};
  const r = await canBangKe(query, doc(), {now: NOW});
  const ke = db.prepare('SELECT platform p, json_extract(payload,\'$.discountRate\') g FROM live_deals_multi ORDER BY rowid LIMIT 800').all();
  assert.equal(ke.filter((x) => x.p === 'TikTok' && x.g >= 30).length, 23); assert.ok(ke.filter((x) => x.p === 'TikTok').length >= 100); assert.ok(ke.filter((x) => x.p === 'Shopee').length >= 100);
  assert.equal(r.ghi, r.dua); assert.equal(db.prepare('SELECT id FROM live_deals_multi ORDER BY rowid DESC LIMIT 1').get().id, 'Shopee:cuoi');
});
