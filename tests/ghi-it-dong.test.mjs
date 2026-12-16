// 16/12 M1 (TĐH P0): trần 100.000 dòng ghi D1/ngày. Hai lượt cùng dữ liệu thì lượt sau gần 0 dòng ghi, số món theo sàn không đổi, món rời nguồn vẫn ẩn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {publishRows, publishGoAliases} from '../scripts/publish-live-deals-multi.mjs';
import {xetDong, ghiGioDoc, docGioDoc, ganGio, SQL_NOI_DUNG, noiDung} from '../lib/ghi-it-dong.mjs';
import {refreshKvDeals} from '../scripts/kv-deals-refresh.mjs';
import {chay, docDangBay} from '../scripts/cau-noi-lazada-tiktok.mjs';
import {canGhiSoat} from '../scripts/deal-heat-recheck.mjs';
import {openLocalDelta, dealRowHash, DEAL_SOURCE_REFRESH_MS} from '../lib/local-delta-sync.mjs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const T0 = Date.parse('2026-12-16T01:00:00.000Z'), gio = h => new Date(T0 + h * 3600000).toISOString();
function kho() {
 const db = new DatabaseSync(':memory:');
 db.exec('CREATE TABLE live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL); CREATE INDEX o ON live_deals_multi(observed_at); CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT, generated_at TEXT, source TEXT, updated_at TEXT); CREATE TABLE resolver_links (id TEXT PRIMARY KEY, expires_at TEXT NOT NULL, payload TEXT NOT NULL)');
 let ghi = 0;
 const query = async (sql, p = []) => {
  if (/^\s*SELECT/i.test(sql)) return {results: db.prepare(sql).all(...p), meta: {}};
  const changes = Number(db.prepare(sql).run(...p).changes); ghi += changes; return {results: [], meta: {changes}};
 };
 return {db, query, dem: () => { const n = ghi; ghi = 0; return n; },
  hien: san => db.prepare("SELECT COUNT(*) n FROM live_deals_multi WHERE platform = ? AND observed_at > '2000'").get(san).n,
  doc: id => { const r = db.prepare('SELECT * FROM live_deals_multi WHERE id = ?').get(id); return r && {...r, p: JSON.parse(r.payload)}; }};
}
const mon = (id, platform, at, them = {}) => ({id, platform, observed_at: at, payload: JSON.stringify({id, platform, name: 'Mon ' + id, priceVnd: 100000, listingPriceVnd: 200000, discountRate: 50, goPath: '/go/snapshot-' + id, image: 'https://x/' + id, observedAt: at, route: {aff_link: 'https://a/' + id, destination_url: 'https://b/' + id}, ...them})});
const SAN = {Shopee: 300, Lazada: 200, TikTok: 120, Tiki: 110, CellphoneS: 105};
const ca = (at, them) => Object.entries(SAN).flatMap(([p, n]) => Array.from({length: n}, (_, i) => mon(p + i, p, at, them)));

test('hai lượt cùng dữ liệu: lượt sau 0 dòng ghi, số món theo sàn và rowid không đổi', async () => {
 const m = kho(), a = await publishRows(m.query, ca(gio(0)), gio(0.5));
 assert.equal(a.written, 835); m.dem();
 const ke = () => m.db.prepare('SELECT id, rowid AS r FROM live_deals_multi ORDER BY rowid').all().map(x => x.id + x.r).join();
 const truoc = ke(), b = await publishRows(m.query, ca(gio(1)), gio(1.5));
 assert.equal(b.written, 0); assert.equal(b.giuNguyen, 835); assert.equal(m.dem(), 0); assert.equal(ke(), truoc);
 for (const [p, n] of Object.entries(SAN)) assert.equal(m.hien(p), n);
 assert.equal(Object.keys(b.gio).length, 835); assert.equal(b.gio.Shopee0, gio(1));
});

test('đổi giá, mã, ảnh hoặc link thì ghi ngay đúng món đó; món rời nguồn vẫn bị ẩn dù lượt không ghi gì', async () => {
 const m = kho(); await publishRows(m.query, ca(gio(0)), gio(0.5)); m.dem();
 const rows = ca(gio(1)).filter(r => r.id !== 'Lazada7'); // Lazada7 rời nguồn
 const doi = {Shopee1: {priceVnd: 90000}, Shopee2: {best_coupon: {code: 'A1'}}, Shopee3: {image: 'https://x/moi'}, Shopee4: {route: {aff_link: 'https://a/moi', destination_url: 'x'}}};
 const r = await publishRows(m.query, rows.map(x => doi[x.id] ? mon(x.id, x.platform, x.observed_at, doi[x.id]) : x), gio(1.5));
 assert.equal(r.written, 4); assert.equal(r.anMoi, 1); assert.equal(m.dem(), 6); // 4 món + 1 ẩn + 1 mốc phiên bản
 assert.equal(m.doc('Shopee1').p.priceVnd, 90000); assert.equal(m.doc('Shopee2').p.best_coupon.code, 'A1');
 assert.equal(m.doc('Lazada7').observed_at.slice(0, 4), '1970'); assert.equal(m.doc('Lazada7').published_at >= gio(1.5), true);
 assert.equal(m.hien('Lazada'), 199); assert.equal(m.hien('Shopee'), 300);
 // Quay lại nguồn thì hiện lại.
 const s = await publishRows(m.query, ca(gio(2)), gio(2.5)); assert.equal(m.hien('Lazada'), 200); assert.equal(s.written >= 1, true);
});

test('món quá hạn tươi 3 giờ thì làm mới giờ; món không đọc lại giữ nguyên giờ cũ', async () => {
 const m = kho(); await publishRows(m.query, ca(gio(0)), gio(0.5));
 const r = await publishRows(m.query, ca(gio(3)), gio(3.5)); assert.equal(r.written, 835); assert.equal(m.doc('Tiki1').observed_at, gio(3));
 const s = await publishRows(m.query, ca(gio(3)), gio(8)); // gói cũ chạy lại: cùng giờ đọc, không được tự nhận giờ mới
 assert.equal(s.written, 0); assert.deepEqual(s.gio, {}); assert.equal(m.doc('Tiki1').observed_at, gio(3));
});

test('bảng có bản mới hơn gói: không lùi giờ, không lùi giá; vẫn nhận mã và cờ giá gạch treo khi cùng giá', () => {
 const cu = mon('l', 'Lazada', gio(2)), xet = them => xetDong(mon('l', 'Lazada', gio(1), them), cu, T0 + 3 * 3600000);
 assert.deepEqual(xet({priceVnd: 120000}), {}); assert.deepEqual(xet({}), {});
 const g = xet({best_coupon: {code: 'X'}, price_after_coupon: 80000}).ghi; assert.equal(g.observed_at, gio(2)); assert.equal(JSON.parse(g.payload).price_after_coupon, 80000); assert.equal(JSON.parse(g.payload).observedAt, gio(2));
 const t = JSON.parse(xet({list_over_history: true, unverifiedDiscount: true, discountRate: 5}).ghi.payload); assert.deepEqual([t.list_over_history, t.discountRate], [true, 5]);
 // Bảng ghi giờ 0 nhưng cầu nối đã đọc lại lúc giờ 2 (giá y nguyên): gói đọc lúc giờ 1 với giá khác không được đè.
 const it = {...mon('l', 'Lazada', gio(0)), gio_doc: gio(2)}; assert.deepEqual(xetDong(mon('l', 'Lazada', gio(1), {priceVnd: 90000}), it, T0 + 3 * 3600000), {});
 assert.equal(xetDong(mon('l', 'Lazada', gio(2.5), {priceVnd: 90000}), it, T0 + 3 * 3600000).ghi.observed_at, gio(2.5));
});

test('giờ đọc: gộp theo món, không lùi, bỏ quá 6 giờ; ghép vào dòng, không gọi lại món ẩn, không nhận giờ tương lai', async () => {
 const m = kho();
 await ghiGioDoc(m.query, 'lazada', {a: gio(0), b: gio(0)}, T0); await ghiGioDoc(m.query, 'lazada', {b: gio(2), c: gio(2)}, T0 + 2 * 3600000);
 let g = await docGioDoc(m.query); assert.deepEqual([g.get('a'), g.get('b'), g.get('c')], [gio(0), gio(2), gio(2)]);
 await ghiGioDoc(m.query, 'lazada', {c: gio(7)}, T0 + 7 * 3600000); g = await docGioDoc(m.query); assert.equal(g.has('a'), false); assert.equal(g.get('b'), gio(2));
 const rows = [mon('b', 'Lazada', gio(1)), mon('c', 'Lazada', '1970-01-01T00:00:00.000Z'), mon('d', 'Lazada', gio(1), {hiddenReason: 'het-hang'}), mon('e', 'Lazada', gio(1))];
 assert.equal(ganGio(rows, new Map([['b', gio(2)], ['c', gio(2)], ['d', gio(2)], ['e', gio(9)]]), T0 + 3 * 3600000), 1);
 assert.equal(rows[0].observed_at, gio(2)); assert.equal(JSON.parse(rows[0].payload).observedAt, gio(2)); assert.equal(rows[1].observed_at.slice(0, 4), '1970');
 assert.deepEqual([...(await docGioDoc(async () => { throw Error('D1'); }))], []);
 await assert.rejects(ghiGioDoc(m.query, 'la', {a: gio(0)}, T0), /GIO_DOC_NGUON_LA/);
});

test('kv-deals-refresh: món bảng cũ 5,5 giờ nhưng vừa đọc lại thì khóa deals vẫn giữ, mang giờ đọc thật', async () => {
 const m = kho(); await publishRows(m.query, ca(gio(0)), gio(0.5));
 const gioMoi = Object.fromEntries(ca(gio(5)).map(r => [r.id, gio(5)])); delete gioMoi.Shopee9;
 await ghiGioDoc(m.query, 'vong', gioMoi, T0 + 5 * 3600000);
 const r = await refreshKvDeals(m.query, {now: T0 + 5.5 * 3600000});
 assert.equal(r.gio_ghep, 834); assert.deepEqual(r.quanSat.cu, []);
 const items = JSON.parse(m.db.prepare("SELECT payload FROM jayt_kv WHERE key = 'deals:shopee'").get().payload).items;
 assert.equal(items.length, 299); assert.equal(items.find(x => x.id === 'Shopee1').observed_at, gio(5)); assert.equal(items.some(x => x.id === 'Shopee9'), false);
});

test('cầu nối: đọc lại cùng nội dung thì 0 dòng món, 1 dòng giờ; đổi giá thì ghi; quá 4 giờ thì làm mới', async () => {
 const m = kho();
 const d = (h, gia = 100000) => Array.from({length: 40}, (_, i) => ({ids: ['lazada:lazada:' + i], platform: 'Lazada', domain: 'lazada.vn', name: 'Binh giu nhiet inox so ' + i, category: 'x', priceVnd: i === 3 ? gia : 100000, listingPriceVnd: 200000, discountRate: i === 3 && gia !== 100000 ? 55 : 50, sourceUrl: 'https://www.lazada.vn/products/i' + i + '-s1.html', image: 'https://x/' + i, docLuc: gio(h), sourceUpdatedAt: gio(h)}));
 const chayLuc = (h, gia) => chay({query: m.query, lazada: d(h, gia), now: T0 + h * 3600000 + 60000});
 const a = await chayLuc(0); assert.equal(a.Lazada.dong_ghi, 40);
 const b = await chayLuc(0.5); assert.equal(b.Lazada.lamMoi, 40); assert.equal(b.Lazada.dong_ghi, 0); assert.equal(m.doc('lazada:lazada:1').observed_at, gio(0));
 assert.equal((await docGioDoc(m.query)).get('lazada:lazada:1'), gio(0.5));
 const c = await chayLuc(1, 90000); assert.equal(c.Lazada.dong_ghi, 1); assert.equal(m.doc('lazada:lazada:3').p.priceVnd, 90000);
 const e = await chayLuc(4.5, 90000); assert.equal(e.Lazada.dong_ghi >= 39, true); assert.equal(m.hien('Lazada'), 40);
});

test('docDangBay: lượt dò TikTok dùng giờ đọc thật, không dò lại món vừa đọc', async () => {
 const m = kho(); await publishRows(m.query, [mon('t', 'TikTok', gio(0))], gio(0)); await ghiGioDoc(m.query, 'tiktok', {t: gio(3)}, T0 + 3 * 3600000);
 assert.equal((await docDangBay(m.query, T0 + 3.5 * 3600000))[0].observed_at, gio(3));
});

test('SQL và JS cùng nhìn một nội dung', () => {
 const db = new DatabaseSync(':memory:'), p = mon('a', 'Shopee', gio(0), {best_coupon: {code: 'Á1', expires_at: 'z'}}).payload;
 db.exec('CREATE TABLE t (payload TEXT)'); db.prepare('INSERT INTO t VALUES (?)').run(p);
 assert.equal(db.prepare('SELECT ' + SQL_NOI_DUNG('t') + ' x FROM t').get().x, noiDung(JSON.parse(p)));
});

test('link /go: tên món đổi thì không ghi; link đổi thì ghi; còn dưới 3 ngày mới gia hạn', async () => {
 const m = kho(), r = them => [mon('g', 'Tiki', gio(0), them)]; await publishGoAliases(m.query, r(), gio(0)); assert.equal(m.dem(), 1);
 await publishGoAliases(m.query, r({name: 'Ten khac'}), gio(72)); assert.equal(m.dem(), 0);
 await publishGoAliases(m.query, r({route: {aff_link: 'https://a/2', destination_url: 'q'}}), gio(1)); assert.equal(m.dem(), 1);
 await publishGoAliases(m.query, r({route: {aff_link: 'https://a/2', destination_url: 'q'}}), gio(1 + 24 * 4 + 1)); assert.equal(m.dem(), 1);
});

test('deal_feed: chỉ giờ nguồn đổi thì không ghi; giá, ảnh đổi thì ghi; giờ nguồn đã ghi quá 24 giờ thì làm mới', async () => {
 assert.equal(DEAL_SOURCE_REFRESH_MS, 24 * 3600000);
 const stateDir = await mkdtemp(join(tmpdir(), 'ghi-it-'));
 const r = (h, them = {}) => ({domain: 'tiki.vn', product_id: '1', name: 'A', price_vnd: 100000, listing_price_vnd: 200000, discount_rate: 50, image: 'i', affiliate_url: 'l', source_updated_at: gio(h), observed_at: gio(h), ...them});
 const luot = async rec => { const d = await openLocalDelta({jobName: 'deal-tiki.vn', records: [rec], stateDir, retainMissing: true, hashFor: dealRowHash, sourceRefreshMs: DEAL_SOURCE_REFRESH_MS}); try { const n = d.changed.length; await d.commit([{total_rows: 1, selected_rows: 1}], 'x'); return n; } finally { await d.close(); } };
 try {
  assert.deepEqual([await luot(r(0)), await luot(r(2)), await luot(r(23)), await luot(r(24)), await luot(r(26)), await luot(r(27, {price_vnd: 90000})), await luot(r(28, {price_vnd: 90000, image: 'j'}))], [1, 0, 0, 1, 0, 1, 1]);
  assert.equal(await luot(r(60, {price_vnd: 90000, image: 'j', source_updated_at: gio(28)})), 0, 'nguồn không đọc lại thì không nhận giờ mới');
 } finally { await rm(stateDir, {recursive: true, force: true}); }
});

test('giờ soát món nóng: kết quả như cũ trong 75 phút thì không ghi; số còn lại đổi thì ghi', () => {
 const deal = {verifiedAt: gio(0), verifiedBasis: 'trang-san', stock_left: 5}, s = {id: 'a', verifiedAt: gio(1), verifiedBasis: 'trang-san', stock_left: 5};
 assert.equal(canGhiSoat(s, deal, T0 + 3600000), false); assert.equal(canGhiSoat({...s, stock_left: 4}, deal, T0 + 3600000), true);
 assert.equal(canGhiSoat(s, deal, T0 + 76 * 60000), true); assert.equal(canGhiSoat(s, {}, T0), true);
});

test('deal_feed: D1 bỏ qua món không đổi (dưới 1 ngày), vẫn ghi món mới, món đổi giá và món quá 1 ngày', async () => {
  const {DatabaseSync} = await import('node:sqlite'), {publishFeedDelta} = await import('../lib/local-delta-sync.mjs');
  const db = new DatabaseSync(':memory:'); let ghi = 0;
  db.exec("CREATE TABLE deal_feed (domain TEXT NOT NULL, product_id TEXT NOT NULL, merchant TEXT, name TEXT NOT NULL, category TEXT, price_vnd INTEGER, listing_price_vnd INTEGER, discount_rate INTEGER, campaign TEXT, promotion TEXT, image TEXT, affiliate_url TEXT, source_updated_at TEXT, observed_at TEXT, run_id TEXT, PRIMARY KEY (domain, product_id))");
  const query = async (sql, p = []) => { const r = db.prepare(sql).run(...p); if (sql.startsWith('INSERT INTO deal_feed')) ghi += Number(r.changes); return {results: [], meta: {changes: r.changes}}; };
  const lo = (o, doi = 0) => Array.from({length: 20}, (_, i) => ({domain: 'tiki.vn', product_id: 'p' + i, merchant: 'tiki', name: 'Mon ' + i, category: 'x', price_vnd: i < doi ? 90000 : 100000, listing_price_vnd: 200000, discount_rate: 50, image: 'a', affiliate_url: 'u' + i, source_updated_at: o, observed_at: o}));
  const chay = async rows => { ghi = 0; await publishFeedDelta({changed: rows, prices: [], removed: []}, query, {kind: 'deal', runId: 'r'}); return ghi; };
  assert.equal(await chay(lo('2026-12-16T00:25:00Z')), 20);
  assert.equal(await chay(lo('2026-12-16T00:55:00Z')), 0);
  assert.equal(await chay(lo('2026-12-16T01:10:00Z', 3)), 3);
  assert.equal(await chay(lo('2026-12-17T01:30:00Z', 3)), 20);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM deal_feed').get().n, 20);
});
