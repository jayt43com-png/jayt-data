import test from 'node:test';
import assert from 'node:assert/strict';
import {GO_KEY, KE_DEAL_KEYS, canKiemLai, chuanMon, dungKe, ghiKeDeal, quyetDinhKe} from '../lib/ke-deal-kv.mjs';
import {verifyBundle} from '../scripts/live-deal-verify.mjs';

const now = Date.parse('2026-12-12T12:00:00Z'), gio = h => new Date(now - h * 3600000).toISOString();
const SAN = Object.keys(KE_DEAL_KEYS), N = 10;
const mon = (p, i, them = {}) => ({id: `${p}:${i}`, platform: p, title: 'Món ' + i, priceVnd: 100000, goPath: `/go/snapshot-${p}${i}`, image: 'https://a/x.jpg', source: {label: p, checkedAt: gio(1)}, expiresAt: gio(-20), ...them});
const day = (p, n, them) => Array.from({length: n}, (_, i) => mon(p, i, them));
const snap = dem => ({shelves: [{id: 'deals', items: SAN.flatMap(p => day(p, dem[p] ?? N))}]});
const TEN = {tiki: 'Tiki', cellphones: 'CellphoneS', lazada: 'Lazada'};
const bu = (p, i, h, them = {}) => ({id: `${p}:${i}`, platform: TEN[p], name: 'Bù ' + i, priceVnd: 90000, goPath: `/go/snapshot-${p}${i}`, image: 'https://a/y.jpg', observedAt: gio(0), verifiedAt: gio(h), discountRate: 40, affiliateUrl: 'https://mang/x', ...them});
// D1 giả: chỉ bảng jayt_kv, đếm lần ghi.
function d1(cu = {}, go = null) {
 const kho = new Map(Object.entries(cu).map(([p, items]) => [KE_DEAL_KEYS[p], JSON.stringify({schema: 'jayt-ke-deal-v1', platform: p, generatedAt: gio(3), items})]));
 if (go) kho.set(GO_KEY, JSON.stringify({schema: 'jayt-ke-deal-go-v1', items: go}));
 const ghi = [];
 const query = async (sql, p) => {
  assert.match(sql, /jayt_kv/); assert.doesNotMatch(sql, /CREATE|ALTER|DROP|DELETE/);
  if (/^SELECT/.test(sql)) return {results: p.filter(k => kho.has(k)).map(key => ({key, payload: kho.get(key)}))};
  kho.set(p[0], p[1]); ghi.push(p[0]); return {results: []};
 };
 return {query, ghi, doc: p => JSON.parse(kho.get(KE_DEAL_KEYS[p])), go: () => kho.has(GO_KEY) ? JSON.parse(kho.get(GO_KEY)).items : {}};
}
const cu5 = () => Object.fromEntries(SAN.map(p => [p, day(p, N)]));

test('du ca 5 san: ghi 5 khoa voi gio moi, khong ghi danh sach go khi khong doi', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({}), {query: d.query, now});
 assert.equal(d.ghi.length, 5);
 for (const p of SAN) { assert.equal(r[p].vi, 'DU'); assert.equal(d.doc(p).generatedAt, new Date(now).toISOString()); assert.equal(d.doc(p).items.length, N); }
});

test('mot san hut 1 mon: chi san do giu ban cu, 4 san kia van moi', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({cellphones: N - 1}), {query: d.query, now});
 assert.deepEqual(r.cellphones, {vi: 'GIU_CU', truoc: N, moi: N - 1, hut: 1, tuoiGio: 3});
 assert.equal(d.doc('cellphones').generatedAt, gio(3));
 assert.deepEqual(d.ghi.sort(), SAN.filter(p => p !== 'cellphones').map(p => KE_DEAL_KEYS[p]).sort());
});

test('mon het hang: vao danh sach go ngay, moc giu nguyen so cu, vong sau bu du moi ghi', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({}), {query: d.query, now, bo: {'tiki:4': 'het-hang'}});
 assert.deepEqual(r.tiki, {vi: 'GIU_CU', truoc: N, moi: N - 1, hut: 1, an: 1, tuoiGio: 3});
 assert.equal(d.ghi[0], GO_KEY); // ẩn món hỏng trước khi ghi kệ
 assert.equal(d.go()['tiki:4'].lyDo, 'het-hang');
 assert.equal(d.doc('tiki').items.length, N);
 const r2 = await ghiKeDeal(snap({tiki: N - 1}), {query: d.query, now: now + 3600000});
 assert.equal(r2.tiki.vi, 'GIU_CU'); assert.equal(r2.tiki.hut, 1);
});

test('mon het hang duoc bu ngay trong cung vong bang mon vua kiem cua chinh san do', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({}), {query: d.query, now, bo: {'tiki:4': 'het-hang'}, live: [bu('tiki', 91, 2)]});
 assert.equal(r.tiki.vi, 'DU');
 const ids = d.doc('tiki').items.map(x => x.id);
 assert.equal(ids.length, N); assert.ok(ids.includes('tiki:91') && !ids.includes('tiki:4')); assert.ok(d.go()['tiki:4']);
});

test('mot vong go qua 20% ke: coi la may kiem loi, khong go, giu ke cu, bao dong; san khac van chay', async () => {
 const bo3 = Object.fromEntries([0, 1, 2].map(i => [`tiki:${i}`, 'het-hang']));
 const live = [91, 92, 93].map(i => bu('tiki', i, 1));
 const d = d1(cu5()), r = await ghiKeDeal(snap({}), {query: d.query, now, bo: {...bo3, 'shopee:1': 'het-ban'}, live});
 assert.equal(r.tiki.vi, 'MAY_KIEM_LOI_GIU_CU'); assert.equal(r.tiki.loiKiem, '3/10');
 assert.equal(d.doc('tiki').generatedAt, gio(3)); assert.deepEqual(Object.keys(d.go()), ['shopee:1']);
 const {keLoi} = await import('../scripts/publish-d1-enrich.mjs');
 assert.equal(keLoi({ke: r}), 'tiki go 3/10');
 const d2 = d1(cu5()), r2 = await ghiKeDeal(snap({}), {query: d2.query, now, bo: {'tiki:0': 'het-hang', 'tiki:1': 'het-hang'}});
 assert.equal(r2.tiki.an, 2); assert.equal(Object.keys(d2.go()).length, 2); // đúng 20% thì vẫn gỡ
});

test('mon tang gia: an ban mang gia cu, ban mang gia moi van hien', async () => {
 const live = [bu('lazada', 3, 0.5, {priceVnd: 130000})];
 const d = d1(cu5()), r = await ghiKeDeal(snap({lazada: 3}), {query: d.query, now, live});
 assert.equal(r.lazada.vi, 'GIU_CU'); assert.equal(d.go()['lazada:3'].gia, 130000);
 const d2 = d1(cu5()); await ghiKeDeal(snap({}), {query: d2.query, now, live: [bu('lazada', 3, 5, {priceVnd: 130000})]});
 assert.deepEqual(d2.go(), {}); // giá đọc trước lần kiểm của kệ thì không tính là tăng
});

test('mon da go ma doc lai thay ban: cho hien lai', async () => {
 const d = d1(cu5(), {'tiki:4': {san: 'tiki', lyDo: 'het-hang', luc: gio(2)}});
 await ghiKeDeal(snap({}), {query: d.query, now});
 assert.deepEqual(d.go(), {});
});

test('moc khong ha ke ca khi ban cu qua han', () => {
 assert.deepEqual(quyetDinhKe({items: day('tiki', 5, {expiresAt: gio(30)})}, day('tiki', 4)), {ghi: false, vi: 'GIU_CU', hut: 1});
});

test('lan dau chua co khoa: so voi goi dang chay, hut thi khong ghi (Worker lui ve goi)', async () => {
 const d = d1(), r = await ghiKeDeal(snap({}), {query: d.query, now, goiCu: {...Object.fromEntries(SAN.map(p => [p, N])), shopee: N + 1}});
 assert.equal(r.shopee.vi, 'LAN_DAU_HUT'); assert.equal(d.ghi.length, 4); assert.ok(!d.ghi.includes('ke-deal:shopee'));
});

test('gio kiem la gio doc that: khong lay observedAt (gio xuat goi), mon qua 24 gio khong duoc bu', async () => {
 const {source, expiresAt, ...tron} = mon('lazada', 1);
 assert.equal(chuanMon({...tron, observedAt: gio(0)}), null);
 assert.equal(chuanMon({...tron, observedAt: gio(0), sourceUpdatedAt: gio(5)}).source.checkedAt, gio(5));
 assert.equal(chuanMon({...tron, sourceUpdatedAt: gio(5), verifiedAt: gio(1)}).expiresAt, gio(-23));
 const ke = dungKe(snap({tiki: N - 2}), {cu: {tiki: {items: day('tiki', N)}}, now, live: [bu('tiki', 90, 30), bu('tiki', 91, 2)]});
 assert.equal(ke.tiki.length, N - 1);
 const x = ke.tiki.find(y => y.id === 'tiki:91'); assert.equal(x.source.checkedAt, gio(2)); assert.equal(x.affiliateUrl, undefined);
});

test('mon thieu gio that vao danh sach kiem lai; vua kiem thi lay gio do', () => {
 const {source, expiresAt, ...tron} = mon('lazada', 1);
 const s = {shelves: [{id: 'deals', items: [{...tron, sourceUpdatedAt: gio(30)}, mon('tiki', 1)]}]};
 assert.deepEqual(canKiemLai(s, [], now).map(x => x.id), ['lazada:1']);
 const live = [{id: 'lazada:1', platform: 'Lazada', priceVnd: 100000, verifiedAt: gio(0.1)}];
 assert.equal(canKiemLai(s, live, now).length, 0);
 assert.equal(dungKe(s, {live, now}).lazada[0].source.checkedAt, gio(0.1));
 assert.equal(dungKe(s, {now}).lazada.length, 0);
});

test('mon khong co duong mua khong len ke; link ghi truoc, ke ghi sau', async () => {
 const d = d1(cu5()), thu = [];
 const r = await ghiKeDeal(snap({}), {query: async (s, p) => { if (/^INSERT/.test(s)) thu.push('ke'); return d.query(s, p); }, now, ghiLink: async ds => { thu.push('link'); return new Set(ds.map(x => x.goPath).filter(g => g !== '/go/snapshot-tiki0')); }});
 assert.equal(thu[0], 'link'); assert.equal(r.tiki.vi, 'GIU_CU'); assert.equal(r.shopee.vi, 'DU');
});

test('live-deal-verify ghi id va gia trang cua mon bi bo', async () => {
 const deals = Array.from({length: 6}, (_, i) => ({id: 'tiki:tiki.vn:' + i, platform: 'Tiki', priceVnd: 100000, goPath: '/go/x' + i, sourceUrl: 'https://tiki.vn/a-p' + i + '.html', sourceUpdatedAt: gio(1)}));
 let i = 0; const {report} = await verifyBundle({liveDealsMulti: deals}, {concurrency: 1, now: new Date(now), fetcher: async () => [{state: 'read', inStock: false}, {state: 'read', inStock: true, price: 150000}][i++] || {state: 'read', inStock: true, price: 100000}});
 assert.deepEqual(report.boIds, {'tiki:tiki.vn:0': 'het-hang', 'tiki:tiki.vn:1': 'gia-tang'}); assert.deepEqual(report.boGia, {'tiki:tiki.vn:1': 150000});
});

test('bo do: san phai giu ban cu qua 6 gio thi bao do', async () => {
 const {keCu, tomKe} = await import('../scripts/publish-d1-enrich.mjs');
 const r = {ke: {tiki: {vi: 'GIU_CU', truoc: 5, moi: 4, hut: 1, an: 1, tuoiGio: 7.2}, shopee: {vi: 'DU', truoc: 5, moi: 6}}, d1: {doc: 9, ghi: 1}};
 assert.equal(keCu(r), 'tiki 7.2 gio');
 assert.equal(tomKe(r), 'tiki GIU_CU 5>4 hut 1 an 1 | shopee DU 5>6 | d1 doc 9 ghi 1 ngay 0');
});

test('duong mua: chi ghi dong thieu, doi link hoac sap het han', async () => {
 const {duongCanGhi} = await import('../scripts/publish-d1-enrich.mjs');
 const ds = ['a', 'b', 'c', 'd'].map(k => ({goPath: '/go/' + k})), duong = new Map(ds.map(x => [x.goPath, {aff_link: 'https://m' + x.goPath}]));
 const q = async () => ({results: [{id: 'go:/go/a', expires_at: gio(-160), link: 'https://m/go/a'}, {id: 'go:/go/b', expires_at: gio(-160), link: 'https://cu'}, {id: 'go:/go/c', expires_at: gio(-60), link: 'https://m/go/c'}]});
 assert.deepEqual((await duongCanGhi(q, ds, duong, now)).map(x => x.goPath), ['/go/b', '/go/c', '/go/d']);
});
// D1 có đếm rows_written và sổ ke-deal:ghi.
function d1dem(cu = {}, so = null, moiGhi = 3) {
 const d = d1(cu), q = d.query;
 if (so) q.kho = so;
 const query = async (sql, p) => { if (/^SELECT/.test(sql) && so && p.includes('ke-deal:ghi')) { const r = await q(sql, p); r.results.push({key: 'ke-deal:ghi', payload: JSON.stringify(so)}); return r; } const r = await q(sql, p); if (!/^SELECT/.test(sql)) r.meta = {rows_written: moiGhi}; return r; };
 return {...d, query};
}
const homNay = new Date(now).toISOString().slice(0, 10);
test('tran ghi 15.000 dong/ngay: cham tran thi giu ke cu, van ghi danh sach go, so dem ghi rows_written that', async () => {
 const d = d1dem(cu5(), {schema: 'jayt-ke-deal-ghi-v1', ngay: homNay, ghi: 14990, khoa: false});
 const r = await ghiKeDeal(snap({}), {query: d.query, now, bo: {'tiki:4': 'het-hang'}});
 assert.ok(d.go()['tiki:4']);
 for (const p of SAN) assert.equal(r[p].vi, 'CHAM_TRAN_GIU_CU');
 assert.equal(r.soGhi.cham, true);
 assert.ok(!d.ghi.some(k => Object.values(KE_DEAL_KEYS).includes(k)));
 assert.equal(d.ghi.at(-1), 'ke-deal:ghi');
});
test('so dem sang ngay moi thi dem lai; mot vong ghi qua 1.500 dong thi khoa toi het ngay', async () => {
 const d = d1dem(cu5(), {schema: 'jayt-ke-deal-ghi-v1', ngay: '2026-12-11', ghi: 15000, khoa: true}, 400);
 const r = await ghiKeDeal(snap({}), {query: d.query, now});
 assert.equal(r.shopee.vi, 'DU'); assert.equal(r.soGhi.ngay, homNay);
 assert.equal(r.soGhi.ghi, 2002); assert.equal(r.soGhi.khoa, true);
 const d2 = d1dem(cu5(), {schema: 'jayt-ke-deal-ghi-v1', ngay: homNay, ghi: 2002, khoa: true});
 assert.equal((await ghiKeDeal(snap({}), {query: d2.query, now})).tiki.vi, 'CHAM_TRAN_GIU_CU');
});
test('duong mua can ghi vuot phan con lai cua ngay: khong ghi dong nao, giu ke cu', async () => {
 const d = d1dem(cu5(), {schema: 'jayt-ke-deal-ghi-v1', ngay: homNay, ghi: 14900, khoa: false}); // con 80 dong, 50 duong mua can 150
 let goi = 0; const r = await ghiKeDeal(snap({}), {query: d.query, now, ghiLink: async (ds, con) => { goi++; return ds.length * 3 > con ? null : new Set(ds.map(x => x.goPath)); }});
 assert.equal(goi, 1); assert.equal(r.lazada.vi, 'CHAM_TRAN_GIU_CU');
});
test('doc lai trang san dung sau tong han chot, mon chua kip doc khong co gio, khong tinh la san chan', async () => {
 const ds = Array.from({length: 6}, (_, i) => bu('tiki', i, 30, {platform: 'Tiki', sourceUrl: 'https://tiki.vn/p' + i + '.html', productId: String(i)}));
 let doc = 0; const fetcher = async () => { doc++; await new Promise(r => setTimeout(r, 40)); return {state: 'error'}; };
 const k = await verifyBundle({liveDealsMulti: ds}, {concurrency: 1, fetcher, now: new Date(now), hanChot: Date.now() + 60});
 assert.ok(doc <= 3 && doc >= 1); assert.ok(k.report.chuaKip >= 3);
 assert.ok(k.kept.every(x => x.verifiedAt === ds.find(y => y.id === x.id).verifiedAt));
});