// 12/12 M1 (TĐH P0): Lazada + TikTok vào D1 không chờ vòng mây; chỉ ghi giờ đọc thật.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {lazadaDeals, tiktokDeals, docTiktok, keHoachTiktok, chay, sanCanChay, giamSoTrungVi, docTrungVi} from '../scripts/cau-noi-lazada-tiktok.mjs';
import {readFileSync} from 'node:fs';
import {sanCu} from '../scripts/kv-deals-refresh.mjs';

const NOW = Date.parse('2026-12-12T06:30:00Z'), gio = h => new Date(NOW - h * 3600000).toISOString();
const lz = (id, h, price = 45000, extra = {}) => ({product_id: String(id), name: 'Áo thun nam cổ tròn ' + id, price_vnd: price, listing_price_vnd: 100000, image: 'https://filebroker-cdn.lazada.vn/kf/a.jpg', observed_at: gio(h), rating: 4.8, review_count: 60, ...extra});
const tt = (id, price = 120000, extra = {}) => ({id: String(1730000000000 + id), title: 'Bình giữ nhiệt inox ' + id, detail_link: `https://shop.tiktok.com/view/product/${1730000000000 + id}?region=VN`, has_inventory: true, units_sold: 500 + id, original_price: {currency: 'VND', minimum_amount: String(price), maximum_amount: String(price)}, main_image_url: 'https://p16-oec-va.ibyteimg.com/a.jpeg', shop: {name: 'Shop ' + id}, ...extra});
const mo = () => {
 const db = new DatabaseSync(':memory:');
 db.exec('CREATE TABLE live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL)');
 const query = async (sql, p = []) => /^\s*SELECT/i.test(sql) ? {results: db.prepare(sql).all(...p)} : (db.prepare(sql).run(...p), {results: []});
 const them = (id, platform, h, payload) => db.prepare('INSERT INTO live_deals_multi VALUES (?, ?, ?, ?, ?)').run(id, platform, gio(h), JSON.stringify({id, platform, ...payload}), gio(h));
 const doc = id => { const r = db.prepare('SELECT * FROM live_deals_multi WHERE id = ?').get(id); return r && {...r, p: JSON.parse(r.payload)}; };
 return {db, query, them, doc};
};

test('mon doc lai: ghi dung gio DOC, khong phai gio chay; mon khong doc lai giu nguyen gio cu', async () => {
 const m = mo();
 m.them('lazada:1', 'Lazada', 15, {priceVnd: 45000, goPath: '/go/snapshot-a', best_coupon: {voucher_id: 'x'}});
 m.them('lazada:2', 'Lazada', 15, {priceVnd: 50000, goPath: '/go/snapshot-b'});
 const r = await chay({query: m.query, lazada: lazadaDeals([lz(1, 10)], NOW), tiktok: [], now: NOW});
 assert.equal(m.doc('lazada:1').observed_at, gio(10)); assert.equal(m.doc('lazada:1').p.observedAt, gio(10));
 assert.equal(m.doc('lazada:1').p.goPath, '/go/snapshot-a'); assert.deepEqual(m.doc('lazada:1').p.best_coupon, {voucher_id: 'x'}, 'gia khong doi thi giu ma');
 assert.equal(m.doc('lazada:2').observed_at, gio(15)); assert.equal(m.doc('lazada:2').p.observedAt, undefined);
 assert.deepEqual([r.Lazada.lamMoi, r.Lazada.them, r.Lazada.truoc, r.Lazada.sau], [1, 0, gio(15), gio(10)]);
});

test('khong lui gio: ban trong D1 moi hon thi giu; gia doi thi bo ma ghep va gia sau ma cu', async () => {
 const m = mo();
 m.them('lazada:1', 'Lazada', 2, {priceVnd: 45000});
 m.them('lazada:3', 'Lazada', 12, {priceVnd: 60000, best_coupon: {voucher_id: 'x'}, price_after_coupon: 40000, goPath: '/go/snapshot-c'});
 const r = await chay({query: m.query, lazada: lazadaDeals([lz(1, 10), lz(3, 9, 39000)], NOW), tiktok: [], now: NOW});
 assert.equal(m.doc('lazada:1').observed_at, gio(2)); assert.equal(r.Lazada.daMoiHon, 1);
 const c = m.doc('lazada:3').p; assert.equal(c.priceVnd, 39000); assert.equal(c.best_coupon, undefined); assert.equal(c.price_after_coupon, undefined); assert.equal(c.discountRate, 61); assert.equal(c.unverifiedDiscount, true);
});

test('mon moi: du link JayT co chien dich, goPath, nguon gom-deal (vong may khong an nham); qua 24 gio, het hang, gia khong giam thi bo', async () => {
 const m = mo();
 const deals = lazadaDeals([lz(7, 1), lz(8, 25), lz(9, 1, 90000), lz(10, 1, 45000, {image: 'https://la.example/a.jpg'}), lz(11, -1)], NOW);
 assert.deepEqual(deals.map(d => d.ids[0]), ['lazada:7']);
 await chay({query: m.query, lazada: deals, tiktok: tiktokDeals([tt(1), tt(2, 120000, {has_inventory: false})], NOW), now: NOW});
 const a = m.doc('lazada:7').p;
 assert.match(a.route.aff_link, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/5087153089503673507\?url=/); assert.match(a.goPath, /^\/go\/snapshot-[0-9a-f]{24}$/); assert.equal(a.nguon, 'gom-deal'); assert.equal(a.listingPriceVnd, 100000);
 const b = m.doc('tiktokshop:tiktok.com:1730000000001').p;
 assert.deepEqual([b.priceVnd, b.listingPriceVnd, b.discountRate, b.listing_tier, b.units_sold], [120000, 120000, null, 'C', 501]); assert.equal(b.discountEvidence, undefined, 'khong bia gia goc');
 assert.match(b.route.aff_link, /\/6648523843406889655\?url=/); assert.equal(m.db.prepare('SELECT COUNT(*) AS n FROM live_deals_multi').get().n, 2);
});

test('mon may kiem vua an khong hien lai; them toi muc dich thi dung, mon dang bay van duoc lam moi', async () => {
 const m = mo();
 m.them('tiktokshop:tiktok.com:1730000000001', 'TikTok', 400, {priceVnd: 1, hiddenReason: 'het-hang', hiddenAt: gio(3)});
 for (let i = 100; i < 249; i++) m.them('tiktokshop:tiktok.com:' + (1730000000000 + i), 'TikTok', 2, {priceVnd: 120000});
 const r = await chay({query: m.query, lazada: [], tiktok: tiktokDeals([tt(1), tt(2), tt(3), tt(100)], NOW), now: NOW});
 assert.deepEqual([r.TikTok.dangAn, r.TikTok.them, r.TikTok.lamMoi], [1, 1, 1]); assert.equal(r.TikTok.sau, gio(0));
});

test('doc feed TikTok: 403 thi dung ca luot ngay, giu phan da doc, khong thu lai; trung ma chi lay mot', async () => {
 let n = 0; const fetchImpl = async () => { n++; return n < 3 ? {status: 200, json: async () => ({data: {products: [tt(n), tt(1)], next_page_token: 'x' + n}})} : {status: 403}; };
 const r = await docTiktok({token: 'gia', keHoach: [{tk: '', trang: 9}, {tk: 'balo', trang: 2}], fetchImpl, wait: async () => {}});
 assert.deepEqual([r.rows.length, r.goi, r.dung, n], [2, 3, 'http_403', 3]);
});

test('ke hoach TikTok: tim lai mon dang bay cu nhat truoc, mon vua doc thi khong tim; tu khoa xoay vong', () => {
 const k = keHoachTiktok({now: NOW, dangBay: [{observed_at: gio(0.5), name: 'Món vừa đọc xong rồi'}, {observed_at: gio(5), name: 'Sữa tắm (535ml) - Beskin dưỡng da'}, {observed_at: gio(15), name: 'Bình giữ nhiệt inox 500ml loại tốt'}]});
 assert.deepEqual(k.filter(x => x.loai === 'tim_lai').map(x => x.tk), ['Bình giữ nhiệt inox 500ml loại', 'Sữa tắm 535ml Beskin dưỡng da']);
 const tk = h => keHoachTiktok({now: NOW + h * 3600000}).filter(x => x.loai === 'tu_khoa').map(x => x.tk).join();
 assert.notEqual(tk(0), tk(1));
});
test('kv-deals-refresh: ca that 12/12 - Lazada, TikTok dung 15 gio thi bao loi, ba san con lai khong', () => {
 const rows = [['Shopee', 1], ['Tiki', 3], ['CellphoneS', 2], ['CellphoneS', 20], ['Lazada', 15], ['TikTok', 15]].map(([platform, h]) => ({platform, observed_at: gio(h)}));
 const r = sanCu(rows, NOW);
 assert.deepEqual(r.cu.map(x => [x.san, x.gio]), [['Lazada', 15], ['TikTok', 15]]); assert.equal(r.moi.CellphoneS, gio(2));
 assert.deepEqual(sanCu(rows.filter(x => x.platform !== 'Shopee'), NOW).cu[0], {san: 'Shopee', moi_nhat: null, gio: null}, 'san khong con mon nao cung la loi');
});

test('B7: TikTok bi 429 (doc 0 dong) thi D1 giu nguyen mon cu, bao so mon con han; luot rieng mot san khong dung san kia', async () => {
 const m = mo();
 await chay({query: m.query, lazada: lazadaDeals([lz(1, 10)], NOW), tiktok: tiktokDeals([tt(1), tt(2)], NOW), now: NOW});
 const doc = async () => JSON.stringify((await m.query('SELECT id, observed_at, payload FROM live_deals_multi ORDER BY id')).results);
 const truoc = await doc();
 const feed = await docTiktok({token: 'x', keHoach: [{loai: 'ban_chay', tk: '', trang: 5}], pauseMs: 0, fetchImpl: async () => ({status: 429})});
 assert.deepEqual([feed.goi, feed.dung, feed.rows.length], [1, 'http_429', 0]);
 const r = await chay({query: m.query, lazada: null, tiktok: tiktokDeals(feed.rows, NOW), now: NOW + 3600000});
 assert.equal(await doc(), truoc);
 assert.equal(r.TikTok.conHan, 2); assert.equal(r.Lazada, undefined);
 assert.equal((await chay({query: m.query, lazada: null, tiktok: [], now: NOW + 25 * 3600000})).TikTok.conHan, 0);
});

test('B7: hai may goi AccessTrade TikTok v2 theo lich phai cung mot hang doi; --san sai thi bao loi', () => {
 for (const f of ['cau-noi-lazada-tiktok', 'tiktok-deep-deals-cloud']) assert.match(readFileSync(`.github/workflows/${f}.yml`, 'utf8'), /group: accesstrade-tiktok-v2\s+cancel-in-progress: false/);
 assert.deepEqual(sanCanChay(['--san', 'lazada']), {lazada: true, tiktok: false});
 assert.deepEqual(sanCanChay([]), {lazada: true, tiktok: true});
 assert.throws(() => sanCanChay(['--san', 'shopee']));
});

test('TikTok: mon cu hon 3 gio khong tim lai duoc thi them mon moi bu, mon cu van giu toi 24 gio; du 150 mon tuoi thi khong them', async () => {
 const {TIKTOK_TARGET} = await import('../scripts/cau-noi-lazada-tiktok.mjs');
 const dung = async (soCu, gioCu) => {
  const m = mo(); for (let i = 1; i <= TIKTOK_TARGET; i++) m.them('tiktokshop:tiktok.com:' + (1730000000000 + i), 'TikTok', i <= soCu ? gioCu : 1, {name: 'Bình ' + i, priceVnd: 120000});
  const moi = Array.from({length: 60}, (_, i) => tt(1000 + i));
  const r = await chay({query: m.query, lazada: null, tiktok: tiktokDeals(moi, NOW), now: NOW});
  return [r.TikTok.them, m.db.prepare('SELECT COUNT(*) n FROM live_deals_multi').get().n];
 };
 assert.deepEqual(await dung(40, 5), [40, TIKTOK_TARGET + 40]);
 assert.deepEqual(await dung(40, 2), [0, TIKTOK_TARGET]);
});

test('ke hoach TikTok: tim lai mon dang bay truoc tu khoa, tong khong qua 120 luot goi', () => {
 const k = keHoachTiktok({now: NOW, dangBay: Array.from({length: 150}, (_, i) => ({name: 'Binh giu nhiet so ' + i, observed_at: gio(5)}))});
 assert.deepEqual([...new Set(k.map(q => q.loai))], ['tim_lai', 'ban_chay', 'tu_khoa']);
 assert.ok(k.reduce((a, q) => a + q.trang, 0) <= 120);
});

// 12/12 M1 B3: giá thường = trung vị >= 7 ngày giá JayT tự ghi. Nguồn TikTok không có giá gốc, cầu nối cũ xóa mọi mức giảm.
const TV = {median_vnd: 200000, points: 8, from: '2026-12-04', to: '2026-12-11', price_vnd: 120000, name: 'Bình giữ nhiệt inox 1', at: new Date(NOW - 3600000).toISOString()};
test('B3: giảm thật so giá thường thì có giá gốc, %, căn cứ; đổi giá lên thì gỡ sạch; không có căn cứ thì hạng C như cũ', async () => {
 const m = mo(), id = 'tiktokshop:tiktok.com:1730000000001';
 await chay({query: m.query, tiktok: tiktokDeals([tt(1), tt(2)], NOW - 3600000, {1730000000001: TV}), now: NOW});
 const p = m.doc(id).p;
 assert.deepEqual([p.priceVnd, p.listingPriceVnd, p.discountRate, p.discountEvidence.basis, p.listing_tier], [120000, 200000, 40, 'MEDIAN_30D_SELF_OBSERVED', undefined]);
 assert.match(p.price_note, /8 ngày JayT theo dõi/); assert.doesNotMatch(p.price_note + p.discount_label, /giá gốc/i);
 assert.equal(m.doc('tiktokshop:tiktok.com:1730000000002').p.discountRate, null);
 await chay({query: m.query, tiktok: tiktokDeals([tt(1, 150000)], NOW, {1730000000001: TV}), now: NOW});
 const q = m.doc(id).p; assert.deepEqual([q.priceVnd, q.listingPriceVnd, q.discountRate, q.listing_tier, q.discountEvidence, q.price_note, q.discount_label], [150000, 150000, null, 'C', undefined, undefined, undefined]);
});
test('B3: dưới 7 ngày giá, dưới 30%, số hỏng thì không phải deal', () => {
 assert.equal(giamSoTrungVi(120000, TV), 40);
 for (const [g, x] of [[120000, {...TV, points: 6}], [142000, TV], [0, TV], [120000, null], [120000, {...TV, median_vnd: 'x'}], [5000, TV]]) assert.equal(giamSoTrungVi(g, x), null);
});
test('B3: deal thật luôn được thêm dù đã đủ 150 món tươi; món thường thì không', async () => {
 const m = mo(); for (let i = 100; i < 250; i++) m.them('tiktokshop:tiktok.com:' + i, 'TikTok', 1, {priceVnd: 50000});
 const r = await chay({query: m.query, tiktok: tiktokDeals([tt(1), tt(2)], NOW, {1730000000001: TV}), now: NOW});
 assert.deepEqual([r.TikTok.them, r.TikTok.giamThat], [1, 1]);
});
test('B3: khóa giá thường hỏng hoặc quá 24 giờ thì không có deal nào, không đoán', async () => {
 const q = payload => async () => ({results: payload === undefined ? [] : [{payload}]});
 assert.deepEqual(await docTrungVi(q(undefined), NOW), {}); assert.deepEqual(await docTrungVi(q('{'), NOW), {});
 assert.deepEqual(Object.keys(await docTrungVi(q(JSON.stringify({items: {1: TV, 2: {...TV, at: gio(25)}}})), NOW)), ['1']);
});
test('B7: hết phần gọi thì dừng, không đợi tới 429', async () => {
 let n = 0; const r = await docTiktok({token: 'x', toiDaGoi: 3, wait: async () => {}, keHoach: Array.from({length: 9}, (_, i) => ({loai: 'tim_lai', tk: 'k' + i, trang: 1})), fetchImpl: async () => { n++; return {status: 200, json: async () => ({data: {products: [{id: String(n)}]}})}; }});
 assert.deepEqual([n, r.goi, r.dung, r.rows.length], [3, 3, 'du_phan', 3]);
});
test('B7: quét sâu chuyển dòng gốc cho cầu nối, không gọi thêm nguồn', () => {
 const y = readFileSync('.github/workflows/tiktok-deep-deals-cloud.yml', 'utf8');
 assert.match(y, /--raw state\/out\/tiktok-dong-goc\.json/); assert.match(y, /cau-noi-lazada-tiktok\.mjs --san tiktok --tep state\/out\/tiktok-dong-goc\.json/); assert.match(y, /tiktok-price-kv\.mjs deal /);
});

// 13/12 M1: món cầu nối ghi phải có khóa /go; bảng /go lỗi thì món vẫn ghi và kết quả mang lỗi.
test('mon vua ghi co khoa go trong resolver_links; bang go loi thi bao, mon van ghi', async () => {
  const tao = async (co) => { const m = mo(); if (co) await m.query('CREATE TABLE resolver_links (id TEXT PRIMARY KEY, expires_at TEXT NOT NULL, payload TEXT NOT NULL)'); return m; };
  const m = await tao(true), r = await chay({query: m.query, lazada: lazadaDeals([lz(1, 10)], NOW), tiktok: tiktokDeals([tt(1)], NOW), now: NOW});
  const mon = (await m.query('SELECT payload FROM live_deals_multi')).results.map((x) => JSON.parse(x.payload)).filter((p) => ['lazada:1', 'tiktokshop:tiktok.com:1'].includes(p.id) || p.route?.aff_link);
  const khoa = new Map((await m.query('SELECT id, payload FROM resolver_links')).results.map((x) => [x.id, JSON.parse(x.payload)]));
  assert.equal(r.Lazada.go, r.Lazada.ghi); assert.equal(r.TikTok.go, r.TikTok.ghi); assert.ok(r.Lazada.ghi + r.TikTok.ghi > 0); assert.equal(khoa.size, r.Lazada.ghi + r.TikTok.ghi);
  for (const [id, p] of khoa) assert.equal(mon.find((x) => 'go:' + x.goPath === id).route.aff_link, p.route.aff_link);
  const h = await tao(false), l = await chay({query: h.query, lazada: lazadaDeals([lz(1, 10)], NOW), tiktok: null, now: NOW});
  assert.match(l.Lazada.goLoi, /resolver_links/); assert.ok((await h.query('SELECT id FROM live_deals_multi')).results.length > 0);
});

test('14/12 giam doc D1: chi doc mon <= 24 gio + dung mon vua doc, ket qua nhu doc ca san', async () => {
 const chuan = () => { const m = mo(); for (let i = 20; i < 60; i++) m.them('lazada:' + i, 'Lazada', 30 + i, {priceVnd: 45000}); m.them('lazada:1', 'Lazada', 40, {priceVnd: 45000, goPath: '/go/snapshot-a'}); m.them('lazada:2', 'Lazada', 3, {priceVnd: 50000}); return m; };
 const a = chuan(), b = chuan(); let dong = 0;
 const dem = async (sql, p) => { const r = await b.query(sql, p); if (/^\s*SELECT id, (platform, )?observed_at, payload/i.test(sql)) dong += r.results.length; return r; };
 const caSan = async (sql, p) => /^\s*SELECT id, platform, observed_at, payload FROM live_deals_multi WHERE observed_at/i.test(sql) ? a.query('SELECT id, platform, observed_at, payload FROM live_deals_multi WHERE platform IN (' + p.slice(1).map(() => '?').join(',') + ')', p.slice(1)) : /WHERE id IN/.test(sql) ? {results: []} : a.query(sql, p);
 const deals = () => lazadaDeals([lz(1, 1), lz(5, 1)], NOW);
 const ra = await chay({query: caSan, lazada: deals(), tiktok: null, now: NOW}), rb = await chay({query: dem, lazada: deals(), tiktok: null, now: NOW});
 const bo = r => { const {go, ...x} = r.Lazada; return x; };
 assert.deepEqual(bo(rb), bo(ra));
 assert.equal(dong, 2, 'chi doc lazada:2 (3 gio) va lazada:1 (mon vua doc), khong doc 40 mon cu');
 assert.equal(b.doc('lazada:1').p.goPath, '/go/snapshot-a', 'mon cu qua 24 gio doc lai van giu goPath cu');
});

test('S66: san da du muc dich thi mon an vat, tieu dung van vao theo suat rieng; mon thuong thi khong', async () => {
 const m = mo();
 for (let i = 100; i < 260; i++) m.them('tiktokshop:tiktok.com:' + (1730000000000 + i), 'TikTok', 1, {name: 'Áo thun ' + i, priceVnd: 120000});
 const r = await chay({query: m.query, tiktok: tiktokDeals([tt(1), tt(2, 45000, {title: 'Khô gà lá chanh hũ 200g'}), tt(3, 60000, {title: 'Nước giặt hương hoa 2 lít'})], NOW), now: NOW});
 assert.deepEqual([r.TikTok.them, r.TikTok.themNhom], [2, 2]); assert.equal(m.doc('tiktokshop:tiktok.com:1730000000001'), undefined);
 assert.ok(m.doc('tiktokshop:tiktok.com:1730000000002'));
});

test('S66 tikiNhom: chi khoi may quet con han, qua toDeal; ghi dung gio quet; --san tiki', async () => {
 const {tikiNhom} = await import('../scripts/cau-noi-lazada-tiktok.mjs');
 const x = (i, o = {}) => ({domain: 'tiki.vn', product_id: String(9000000 + i), name: 'Bánh quy bơ hộp thiếc ' + i, price_original: 100000, price_vnd: 60000, image: 'https://salt.tikicdn.com/a.jpg', url: 'https://tiki.vn/banh-p' + i + '.html', cate: 'food', update_time: '12-12-2026T10:00:00', ...o});
 const k = (ten, h, items) => ({ten, doc: {domain: 'tiki.vn', at: gio(h), items}});
 const ds = tikiNhom([k('tiki.vn-b0.json', 2, [x(1), x(2, {price_vnd: 95000}), x(3, {update_time: '01-12-2021T10:00:00'}), x(4, {name: 'Tai nghe có dây 3.5mm'})]), k('tiki.vn-b1.json', 30, [x(5)]), k('tiki.vn.json', 1, [x(6)])], NOW);
 assert.deepEqual(ds.map(d => d.ids[0]), ['tiki:tiki.vn:9000001']); assert.equal(ds[0].docLuc, gio(2));
 const m = mo(); const r = await chay({query: m.query, tiki: ds, now: NOW}); assert.equal(r.Tiki.themNhom, 1); assert.equal(m.doc('tiki:tiki.vn:9000001').observed_at, gio(2));
 assert.deepEqual(sanCanChay(['--san', 'tiki']), {lazada: false, tiktok: false, tiki: true});
});

test('S66 Tiki doc thang: lat het trang theo tong, loi giua chung thi giu phan da doc, gio doc tung trang', async () => {
 const {docTikiTrucTiep, tikiTuFeed} = await import('../scripts/cau-noi-lazada-tiktok.mjs');
 const x = i => ({domain: 'tiki.vn', product_id: String(9100000 + i), name: 'Bánh quy bơ hộp thiếc ' + i, price: 100000, discount: 60000, image: 'https://salt.tikicdn.com/a.jpg', url: 'https://tiki.vn/banh-p' + i + '.html', cate: 'food', update_time: '12-12-2026T10:00:00'});
 const trang = {1: [x(1), x(2)], 2: [x(3)]}, goi = [];
 const r = await docTikiTrucTiep({doc: async p => { goi.push(p); return {rows: trang[p], count: 3}; }, now: () => NOW - 60000, nghi: 0, moiTrang: 2});
 assert.deepEqual([r.dung, r.trang, r.dong, goi], ['HET_TRANG', 2, 3, [1, 2]]);
 const ds = tikiTuFeed(r.khoi, NOW); assert.equal(ds.length, 3); assert.equal(ds[0].docLuc, new Date(NOW - 60000).toISOString());
 const l = await docTikiTrucTiep({doc: async p => { if (p === 2) throw Object.assign(new Error('x'), {http_status: 429}); return {rows: trang[1], count: 3}; }, now: () => NOW, nghi: 0, moiTrang: 2});
 assert.deepEqual([l.dung, tikiTuFeed(l.khoi, NOW).length], ['LOI_429', 2]);
});

test('15/12 giam doc D1: doc kho deals:<san> 1 dong/san thay quet bang; kho cu hon 2 gio thi quet bang', async () => {
 const {docGanDay} = await import('../scripts/cau-noi-lazada-tiktok.mjs');
 const now = Date.parse('2026-12-15T11:00:00Z'), sqls = [];
 const kho = (gen) => async (sql, args) => { sqls.push(sql);
  if (/FROM jayt_kv/.test(sql)) return {results: [{key: 'deals:lazada', generated_at: gen, payload: JSON.stringify({items: [{id: 'lazada:a', name: 'A', observed_at: '2026-12-15T10:30:00Z'}, {id: 'lazada:b', observed_at: '2026-12-13T10:30:00Z'}]})}]};
  return {results: [{id: 'lazada:quet', platform: 'Lazada', observed_at: '2026-12-15T10:00:00Z', payload: '{}'}]}; };
 const a = await docGanDay(kho('2026-12-15T10:10:00Z'), ['Lazada'], now);
 assert.deepEqual(a.Lazada.map(x => x.id), ['lazada:a']); assert.equal(JSON.parse(a.Lazada[0].payload).name, 'A');
 assert.equal(sqls.some(s => /FROM live_deals_multi/.test(s)), false);
 sqls.length = 0;
 const b = await docGanDay(kho('2026-12-15T07:00:00Z'), ['Lazada'], now);
 assert.deepEqual(b.Lazada.map(x => x.id), ['lazada:quet']); assert.equal(sqls.some(s => /FROM live_deals_multi/.test(s)), true);
});
