import test from 'node:test';
import assert from 'node:assert/strict';
import {SITES, stepOf, toDeal, merge, run, parseFeed} from '../src/gom-deal.js';
const now = Date.UTC(2026, 11, 9, 3), iso = new Date(now).toISOString();
const tiki = (o = {}) => ({price: 200000, discount: 100000, name: 'Binh giu nhiet thep khong gi', url: 'https://tiki.vn/binh-p1.html?spid=2', image: 'https://salt.tikicdn.com/a.jpg', product_id: '62_2', update_time: '09-12-2026T06:00:00', ...o});
const shopee = (o = {}) => ({...tiki(), price: 100000, discount: 40, url: 'https://shopee.vn/product/1/22', image: 'https://cf.shopee.vn/file/x', product_id: '322_22', ...o});
test('loc dung muc giam, gia, anh, do moi', () => {
 assert.equal(toDeal(tiki(), SITES.tiki, now).discountRate, 50);
 for (const bad of [{discount: 150000}, {discount: 50000}, {image: 'https://x.com/a.jpg'}, {update_time: '15-09-2021T18:20:10'}, {url: 'https://evil.vn/p'}, {name: 'Vien thuoc giảm cân abc'}]) assert.equal(toDeal(tiki(bad), SITES.tiki, now), null);
});
test('Shopee: price la gia ban, khong tu suy gia goc', () => {
 const d = toDeal(shopee(), SITES.shopee, now);
 assert.equal(d.priceVnd, 100000); assert.equal(d.listingPriceVnd, null); assert.match(d.image, /down-vn\.img\.susercontent/); assert.ok(d.ids.includes('shopee:shopee:22'));
});
test('mon moi co link JayT khop /go', async () => {
 const m = await merge(toDeal(tiki(), SITES.tiki, now), null, iso);
 assert.match(m.goPath, /^\/go\/snapshot-[0-9a-f]{24}$/); assert.equal(new URL(m.route.aff_link).searchParams.get('url'), m.route.destination_url); assert.match(m.route.aff_link, /deep_link\/7056405346456083290\/4348614231480407268\?/);
});
test('gia doi thi bo ma ghep cu, gia giu thi giu', async () => {
 const d = toDeal(tiki(), SITES.tiki, now), old = {id: 'a', priceVnd: 100000, best_coupon: {x: 1}, goPath: '/go/a'};
 assert.ok((await merge(d, old, iso)).best_coupon);
 const c = await merge(d, {...old, priceVnd: 90000}, iso); assert.equal(c.best_coupon, undefined); assert.equal(c.priceVnd, 100000); assert.equal(c.goPath, '/go/a');
});
test('M3: gia may kiem da sua thi nguon cu khong ghi de (24 gio), gia nguon moi thi theo nguon', async () => {
 const d = toDeal(tiki(), SITES.tiki, now); // nguon 100000
 const old = {id: 'a', priceVnd: 95000, verifiedPriceVnd: 95000, priceFixedFrom: 100000, priceFixedAt: new Date(now - 3600e3).toISOString(), goPath: '/go/a'};
 assert.equal((await merge(d, old, iso)).priceVnd, 95000);
 assert.equal((await merge(d, {...old, priceFixedAt: new Date(now - 25 * 3600e3).toISOString()}, iso)).priceVnd, 100000);
 assert.equal((await merge(d, {...old, priceFixedFrom: 110000}, iso)).priceVnd, 100000);
});
test('buoc xoay du 3 san, trang hop le; JSON NaN doc duoc', () => {
 const s = Array.from({length: 18}, (_, i) => stepOf(i, now)); assert.equal(new Set(s.map(x => x.key + x.page)).size, 18); assert.ok(s.every(x => x.page >= 1));
 assert.equal(parseFeed('{"data":[{"desc": NaN,"name":"NaN"}]}').data[0].name, 'NaN');
});
test('loi nguon: khong dung toi bang deal, ghi trang thai; du 150 thi khong them', async () => {
 const mk = vis => { const w = []; return {w, prepare: sql => ({bind: (...a) => ({first: async () => /COUNT/.test(sql) ? {n: vis} : {details: '{"i":1}'}, all: async () => ({results: []}), run: async () => { w.push(sql); }})})}; };
 let db = mk(0); const bad = await run({db, token: 'x', now, fetchImpl: async () => new Response('', {status: 429})}); assert.equal(bad.loiLienTiep, 1); assert.ok(db.w.every(s => /health_state/.test(s)));
 const ok = async () => new Response(JSON.stringify({data: [tiki()]}));
 db = mk(150); assert.equal((await run({db, token: 'x', now, fetchImpl: ok})).rec.them, 0);
 db = mk(10); assert.equal((await run({db, token: 'x', now, fetchImpl: ok})).rec.them, 1); assert.ok(db.w.some(s => /INSERT INTO live_deals_multi/.test(s))); assert.equal(db.w.filter(s => /INSERT INTO resolver_links/.test(s)).length, 1); // 13/12 M1: mon moi co khoa /go
});