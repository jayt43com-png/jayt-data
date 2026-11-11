import {CABINET_STATES} from '../lib/copy-bank.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {liveCabinet, cabinetResponse} from '../lib/live-cabinet.mjs';
import {cabinetFixture, now} from './fixtures/V2-327/cabinet.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import worker from '../src/index.js';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type:'json'};
import {copyGate} from '../lib/copy-gate.mjs';

const select = (fixture, ids = ['shopee:item-0'], clock = now) => liveCabinet(fixture.snapshot, fixture.current, ids, clock);
const response = (fixture, path = '/tu?i=shopee:item-0', headers) => cabinetResponse(new Request('https://jayt.local' + path, {headers}), {...fixture, now});
test('id: id hợp lệ -> giá và đường mua snapshot', () => {
 const item = select(cabinetFixture()).items[0];
 assert.equal(item.price, 100000); assert.equal(item.goPath, '/go/snapshot-item-0');
});
test('id: id lạ, rỗng, trùng -> bỏ và giữ thứ tự', () => {
 assert.deepEqual(select(cabinetFixture(), ['x', '', 'shopee:item-1', 'shopee:item-1']).items.map(i => i.item_id), ['shopee:item-1']);
});
test('id: trên 12 id hợp lệ -> cắt 12 sau khi bỏ id lạ', () => {
 const fixture = cabinetFixture();
 const ids = fixture.snapshot.shelves[0].items.map(i => i.id);
 assert.deepEqual(select(fixture, ['x', ...ids]).items.map(i => i.item_id), ids.slice(0, 12));
});
test('id: tất cả id lỗi -> danh sách rỗng', () => {
 assert.deepEqual(select(cabinetFixture(), Array(1000).fill('bad')).items, []);
});
test('món: thiếu nguồn, giá 0 hoặc link ngoài -> không xuất hành động', () => {
 for (const mutate of [i => i.source.checkedAt = '', i => i.priceVnd = 0, i => i.goPath = 'https://shopee.vn/raw']) {
  const fixture = cabinetFixture(); mutate(fixture.snapshot.shelves[0].items[0]); mutate(fixture.current.shelves[0].items[0]);
  assert.deepEqual(select(fixture).items, []);
 }
});
const expired = () => {
 const fixture = cabinetFixture(); fixture.snapshot.shelves[0].items[0].expiresAt = new Date(now).toISOString();
 fixture.current.shelves[0].items.shift(); return fixture;
};
test('hết hạn: đúng ranh giới -> hết deal và một món tương tự thật', () => {
 const item = select(expired()).items[0];
 assert.equal(item.status, 'EXPIRED'); assert.equal(item.statusLabel, 'Hết deal · món tương tự');
 assert.equal(item.price, null); assert.equal(item.goPath, null); assert.equal(item.similar.price, 101000);
});
test('tương tự: hết hạn, khác danh mục, khác giá hoặc thiếu -> null', () => {
 for (const mutate of [r => r.expiresAt = new Date(now).toISOString(), r => r.category = 'khác',
  r => r.price_vnd = 999999, r => r.itemId = 'unknown']) {
  const fixture = expired(); mutate(fixture.snapshot.productDetails[0].similar[0]);
  assert.equal(select(fixture).items[0].similar, null);
 }
});
test('tương tự: giá 120% được nhận, vượt một đồng bị loại', () => {
 for (const [price, accepted] of [[120000, true], [120001, false], [80000, true], [79999, false]]) {
  const fixture = expired(); fixture.current.shelves[0].items[0].priceVnd = price;
  fixture.snapshot.productDetails[0].similar[0].price_vnd = price;
  assert.equal(Boolean(select(fixture).items[0].similar), accepted);
 }
});
const withCoupon = () => {
 const fixture = cabinetFixture(); const item = fixture.current.shelves[0].items[0];
 const voucher = {id:'shopee:voucher', platform:'shopee', code:'FIXTURE', terms:'Điều kiện mẫu', status:'AVAILABLE',
  goPath:'/go/snapshot-voucher', source:{label:'fixture', checkedAt:new Date(now - 3600000).toISOString()},
  expiresAt:new Date(now + 3600000).toISOString()};
 item.bestCouponInline = {couponId:voucher.id, code:voucher.code, terms:voucher.terms, source:{...voucher.source, goPath:voucher.goPath},
  discountVnd:10000, remainingVnd:90000, expiresAt:voucher.expiresAt};
 fixture.current.shelves.push({id:'vouchers-shopee', items:[voucher]}); return fixture;
};
test('mã: ghép đã chứng minh -> giữ danh tính và tiền sau mã', () => {
 const coupon = select(withCoupon()).items[0].best_coupon;
 assert.equal(coupon.voucher_id, 'shopee:voucher'); assert.equal(coupon.price_after_coupon, 90000);
});
test('mã: thiếu danh tính, sai phép tính, hết hạn -> ẩn mã', () => {
 for (const mutate of [c => delete c.couponId, c => c.remainingVnd = 1, c => c.expiresAt = new Date(now).toISOString(),
  c => c.source.checkedAt = new Date(now - 86400000).toISOString(), c => c.discountVnd = 100000]) {
  const fixture = withCoupon(); mutate(fixture.current.shelves[0].items[0].bestCouponInline);
  assert.equal(select(fixture).items[0].best_coupon, null);
 }
});
test('riêng tư: header, query và thuộc tính riêng -> không phản chiếu hay lưu cookie', async () => {
 const result = response(cabinetFixture(), '/tu?i=shopee:item-0&email=secret', {Cookie:'uid=secret', Authorization:'secret'});
 assert.equal(result.headers.get('Cache-Control'), 'no-store'); assert.equal(result.headers.get('Set-Cookie'), null);
 assert.doesNotMatch(await result.text(), /secret|private|source_url|email|Cookie|Authorization/);
});
test('OG: tên và giá chính xác -> meta và SVG cùng dữ liệu', async () => {
 const fixture = cabinetFixture();
 const json = await response(fixture).json();
 assert.equal(json.og['og:title'], 'Món thật 0 · 100.000đ');
 assert.match(await response(fixture, '/tu/og?i=shopee:item-0').text(), /Món thật 0 · 100.000đ/);
 const svg = response(fixture, '/tu/og.svg?i=shopee:item-0');
 assert.match(svg.headers.get('Content-Type'), /image\/svg\+xml/);
 assert.match(await svg.text(), /Món thật 0 · 100.000đ/);
 assert.match(await response(fixture, '/tu?i=shopee:item-0', {Accept:'text/html'}).text(), /og:image/);
});
test('OG: rỗng và hết hạn -> không tái dùng giá cũ', async () => {
 assert.equal((await response(cabinetFixture(), '/tu?i=bad').json()).og['og:title'], 'JayT');
 assert.doesNotMatch(await response(expired(), '/tu/og?i=shopee:item-0').text(), /100\.000đ/);
});
test('câu "hết deal" của Tủ: một nguồn duy nhất, qua cổng chữ, snapshot build vẫn hợp lệ', () => {
 assert.ok(copyGate(CABINET_STATES.expiredDeal));
 assert.equal(CABINET_STATES.expiredDeal, 'Hết deal · món tương tự');
 assert.deepEqual(schemaErrors(buildSnapshot({}, {now}), schema), []);
});
test('Worker: đọc mỗi lần, chặn fixture, lỗi kho và POST -> phản hồi đúng', async () => {
 let reads = 0, snapshot = buildSnapshot({}, {now});
 const db = {prepare() {reads++; return {first:async () => ({payload:JSON.stringify({snapshot, routes:[]})})};}};
 const req = new Request('https://jayt.local/tu?i=x');
 assert.equal((await worker.fetch(req, {JAYT_DATA_DB:db})).status, 200);
 assert.equal((await worker.fetch(req, {JAYT_DATA_DB:db})).status, 200); assert.equal(reads, 2);
 assert.equal((await snapshotFetch(new Request(req, {method:'POST'}), {db, now})).status, 405);
 assert.equal((await snapshotFetch(req, {now})).status, 503);
 const input = await snapshotSample(); snapshot = buildSnapshot(input, {now, allowFixtures:true});
 assert.equal((await snapshotFetch(req, {db, now})).status, 503);
});
test('route: giá snapshot mới -> lần đọc sau và /go cùng registry mới', async () => {
 const input = await snapshotSample();
 const {now:clock} = await import('../fixtures/site-snapshot.sample.mjs');
 const snapshot = buildSnapshot(input, {now:clock, allowFixtures:true}); snapshot.fixtureOnly = false;
 const routes = input.links.map(link => ({...link, fixtureOnly:false,
  redirect_report:{...link.redirect_report, fixtureOnly:false, mode:'HOST'}}));
 const item = snapshot.shelves.flatMap(shelf => shelf.items).find(i => i.goPath && i.status === 'AVAILABLE' && copyGate(i.title) && Number.isSafeInteger(i.priceVnd) && i.priceVnd > 0);
 const req = new Request('https://jayt.local/tu?i=' + encodeURIComponent(item.id));
 const read = () => snapshotFetch(req, {data:snapshot, routes, now:clock});
 const first = await read(); assert.equal(first.status, 200); assert.equal((await first.json()).items[0].price, item.priceVnd);
 const result = await snapshotFetch(new Request('https://jayt.local' + item.goPath), {data:snapshot, routes, now:clock});
 assert.equal(result.status, 302); assert.equal(result.headers.get('Location'), routes.find(r => r.goPath === item.goPath).aff_link);
 // Main's snapshot gate binds copy to each item, so an edited title now holds the snapshot (503) instead of being served: the cabinet never shows an edited, unproven item.
 assert.equal((await (await read()).json()).items[0].title, item.title);
 item.title = 'Tên mới của món';
 assert.equal((await read()).status, 503);
});

test('trang /tu (HTML): món còn hạn có thẻ món, giá và nút "Mở ở {sàn}" qua /go với rel an toàn; CSP không cho script', async () => {
 const res = response(cabinetFixture(), '/tu?i=shopee:item-0', {Accept: 'text/html'});
 assert.equal(res.status, 200);
 assert.match(res.headers.get('content-type'), /^text\/html/);
 const csp = res.headers.get('content-security-policy');
 assert.match(csp, /default-src 'none'/); assert.match(csp, /style-src 'unsafe-inline'/); assert.doesNotMatch(csp, /script-src|img-src|connect-src/);
 const html = await res.text();
 assert.match(html, /<article><h2>[^<]+<\/h2><p class="p">100\.000đ<\/p>/);
 assert.match(html, /<a class="b" href="\/go\/snapshot-item-0" rel="sponsored nofollow noopener">Mở ở Shopee<\/a>/);
 assert.doesNotMatch(html, /<script|<img|https?:\/\/(?!jayt\.local)[^"' <]*\.(?:shopee|lazada|tiki)/i);
 for (const [, href] of html.matchAll(/<a class="b" href="([^"]*)"/g)) assert.match(href, /^\/go\/snapshot-[A-Za-z0-9_-]+$/);
 for (const [, href] of html.matchAll(/<a [^>]*href="([^"]*)"/g)) assert.ok(href === "/" || /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(href), href);
});

test('trang /tu (HTML): món hết hạn không in giá, chỉ câu "hết deal" và món tương tự nếu có', async () => {
 const html = await response(expired(), '/tu?i=shopee:item-0', {Accept: 'text/html'}).text();
 assert.ok(html.includes(CABINET_STATES.expiredDeal));
 assert.doesNotMatch(html, /100\.000đ/);
 assert.doesNotMatch(html, /href="\/go\/snapshot-item-0"/);
});

test('trang /tu (HTML): tên món có <script> hoặc dấu nháy bị escape, không sinh thẻ', async () => {
 const fixture = cabinetFixture(), evil = '<script>alert(1)</script> "x" & \'y\'';
 for (const side of [fixture.snapshot, fixture.current]) side.shelves[0].items[0].title = evil;
 const res = response(fixture, '/tu?i=shopee:item-0', {Accept: 'text/html'});
 const html = await res.text();
 // The copy gate may drop the item altogether; either way no raw tag or unescaped quote reaches the page.
 assert.doesNotMatch(html, /<script>alert|<script\b(?![^>]*>)/i);
 assert.equal((html.match(/<script/gi) ?? []).length, 0);
 assert.doesNotMatch(html, /alert\(1\)<\/script>/);
});
