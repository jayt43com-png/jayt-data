import test from 'node:test';
import assert from 'node:assert/strict';
import {KE_DEAL_KEYS, chuanMon, dungKe, ghiKeDeal, quyetDinhKe} from '../lib/ke-deal-kv.mjs';

const now = Date.parse('2026-12-12T12:00:00Z'), gio = h => new Date(now - h * 3600000).toISOString();
const SAN = Object.keys(KE_DEAL_KEYS);
const mon = (p, i, them = {}) => ({id: `${p}:${i}`, platform: p, title: 'Món ' + i, priceVnd: 100000, goPath: `/go/snapshot-${p}${i}`, image: 'https://a/x.jpg', source: {label: p, checkedAt: gio(1)}, expiresAt: gio(-20), ...them});
const day = (p, n, them) => Array.from({length: n}, (_, i) => mon(p, i, them));
const snap = dem => ({shelves: [{id: 'deals', items: SAN.flatMap(p => day(p, dem[p] ?? 5))}]});
// D1 giả: chỉ bảng jayt_kv, đếm lần ghi.
function d1(cu = {}) {
 const kho = new Map(Object.entries(cu).map(([p, items]) => [KE_DEAL_KEYS[p], JSON.stringify({schema: 'jayt-ke-deal-v1', platform: p, generatedAt: gio(3), items})]));
 const ghi = [];
 const query = async (sql, p) => {
  assert.match(sql, /jayt_kv/); assert.doesNotMatch(sql, /CREATE|ALTER|DROP|DELETE/);
  if (/^SELECT/.test(sql)) return {results: p.filter(k => kho.has(k)).map(key => ({key, payload: kho.get(key)}))};
  kho.set(p[0], p[1]); ghi.push(p[0]); return {results: []};
 };
 return {query, ghi, doc: p => JSON.parse(kho.get(KE_DEAL_KEYS[p]))};
}
const cu5 = () => Object.fromEntries(SAN.map(p => [p, day(p, 5)]));

test('du ca 5 san: ghi 5 khoa, giu gio moi', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({}), {query: d.query, now});
 assert.equal(d.ghi.length, 5);
 for (const p of SAN) { assert.equal(r[p].vi, 'DU'); assert.equal(d.doc(p).generatedAt, new Date(now).toISOString()); assert.equal(d.doc(p).items.length, 5); }
});

test('mot san hut 1 mon: chi san do giu ban cu, 4 san kia van moi', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({cellphones: 4}), {query: d.query, now});
 assert.deepEqual(r.cellphones, {vi: 'GIU_CU', truoc: 5, moi: 4, hut: 1, tuoiGio: 3});
 assert.equal(d.doc('cellphones').generatedAt, gio(3));
 assert.deepEqual(d.ghi.sort(), SAN.filter(p => p !== 'cellphones').map(p => KE_DEAL_KEYS[p]).sort());
});

test('mon het hang khong duoc giu cho du so: go khoi ban cu, gio cu khong doi', async () => {
 const d = d1(cu5()), r = await ghiKeDeal(snap({tiki: 2}), {query: d.query, now, bo: {'tiki:4': 'het-hang'}});
 assert.equal(r.tiki.vi, 'GIU_CU_GO_MON_HONG'); assert.equal(r.tiki.hut, 2);
 assert.deepEqual(d.doc('tiki').items.map(x => x.id), ['tiki:0', 'tiki:1', 'tiki:2', 'tiki:3']);
 assert.equal(d.doc('tiki').generatedAt, gio(3));
});

test('mon tang gia (gia moi doc cao hon ban cu) bi go khoi ban cu', async () => {
 const live = [{...mon('lazada', 3), platform: 'Lazada', priceVnd: 130000, image: ''}];
 const d = d1(cu5()), r = await ghiKeDeal(snap({lazada: 2}), {query: d.query, now, live});
 assert.equal(r.lazada.goHong, 1);
 assert.ok(!d.doc('lazada').items.some(x => x.id === 'lazada:3'));
});

test('mon hong con trong ke moi cung bi bo, khong tinh vao so du', () => {
 const ke = dungKe(snap({}), {now, bo: {'shopee:0': 'gia-tang', 'shopee:1': 'het-ban'}});
 assert.deepEqual(ke.shopee.map(x => x.id), ['shopee:2', 'shopee:3', 'shopee:4']);
});

test('hut chi vi mon hong: ban moi it hon van duoc ghi', () => {
 const q = quyetDinhKe({items: day('tiki', 5)}, day('tiki', 4), {bo: {'tiki:4': 'het-hang'}});
 assert.equal(q.ghi, true); assert.equal(q.vi, 'DU_SAU_KHI_GO_MON_HONG');
});

test('ban cu qua han khong lam ha moc so', () => {
 const q = quyetDinhKe({items: day('tiki', 5, {expiresAt: gio(30)})}, day('tiki', 4));
 assert.equal(q.ghi, false); assert.equal(q.hut, 1);
});

test('lan dau chua co khoa: so voi goi dang chay, hut thi khong ghi (Worker lui ve goi)', async () => {
 const d = d1(), r = await ghiKeDeal(snap({}), {query: d.query, now, goiCu: {shopee: 6, lazada: 5, tiktokshop: 5, tiki: 5, cellphones: 5}});
 assert.equal(r.shopee.vi, 'LAN_DAU_HUT'); assert.equal(d.ghi.length, 4); assert.ok(!d.ghi.includes('ke-deal:shopee'));
});

test('hut thi bu bang mon vua doc cua chinh san do, khong lay mon qua 24 gio', async () => {
 const song = (i, h) => ({id: `cellphones:${i}`, platform: 'CellphoneS', name: 'Bù ' + i, priceVnd: 90000, goPath: `/go/snapshot-b${i}`, image: 'https://a/y.jpg', observedAt: gio(h), discountRate: 40, affiliateUrl: 'https://mang/x'});
 const d = d1(cu5()), r = await ghiKeDeal(snap({cellphones: 4}), {query: d.query, now, live: [song(90, 30), song(91, 2)]});
 assert.equal(r.cellphones.vi, 'DU');
 const x = d.doc('cellphones').items.find(y => y.id === 'cellphones:91');
 assert.ok(x && !d.doc('cellphones').items.some(y => y.id === 'cellphones:90'));
 assert.equal(x.source.checkedAt, gio(2)); assert.equal(x.expiresAt, gio(-22)); assert.equal(x.affiliateUrl, undefined);
});

test('mon d1-enrich thieu gio kiem duoc gan gio doc that; khong co gio thi khong len ke', () => {
 const {source, expiresAt, ...tron} = mon('lazada', 1);
 assert.equal(chuanMon(tron), null);
 assert.equal(chuanMon({...tron, observedAt: gio(5), verifiedAt: gio(1)}).source.checkedAt, gio(1));
});

test('mon khong co duong mua khong len ke; link ghi truoc, ke ghi sau', async () => {
 const d = d1(cu5()), thu = [];
 const r = await ghiKeDeal(snap({}), {query: async (s, p) => { if (/^INSERT/.test(s)) thu.push('ke'); return d.query(s, p); }, now, ghiLink: async ds => { thu.push('link'); return new Set(ds.map(x => x.goPath).filter(g => g !== '/go/snapshot-tiki0')); }});
 assert.equal(thu[0], 'link'); assert.equal(r.tiki.vi, 'GIU_CU'); assert.equal(r.shopee.vi, 'DU');
});

test('bo do: san phai giu ban cu qua 6 gio thi bao do', async () => {
 const {keCu, tomKe} = await import('../scripts/publish-d1-enrich.mjs');
 const r = {ke: {tiki: {vi: 'GIU_CU', truoc: 5, moi: 4, hut: 1, tuoiGio: 7.2}, shopee: {vi: 'DU', truoc: 5, moi: 6}}, d1: {doc: 9, ghi: 1}};
 assert.equal(keCu(r), 'tiki 7.2 gio');
 assert.equal(tomKe(r), 'tiki GIU_CU 5>4 hut 1 | shopee DU 5>6 | d1 doc 9 ghi 1');
});