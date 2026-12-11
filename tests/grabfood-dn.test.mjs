import test from 'node:test'; import assert from 'node:assert/strict';
import { sitemapLinks, quanTuTrangMon, monGiam, quanDayDu, congGoi, linkQuan } from '../lib/grabfood-dn.mjs';

const nd = merchants => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { initialReduxState: { pageCityCuisineRestaurants: { entities: { cityCuisineRestaurants: { a: { merchants } } } } } } })}</script></html>`;

test('sitemap: chi lay trang mon an Da Nang', () => {
 const x = '<loc>https://food.grab.com/vn/vi/da-nang/cuisines/pho-delivery/1</loc><loc>https://food.grab.com/vn/vi/ha-noi/cuisines/pho/2</loc><loc>https://evil.com/vn/vi/da-nang/cuisines/x/3</loc>';
 assert.deepEqual(sitemapLinks(x), ['https://food.grab.com/vn/vi/da-nang/cuisines/pho-delivery/1']);
});

test('trang mon: lay quan Da Nang co co uu dai, bo quan ngoai thanh pho', () => {
 const qs = quanTuTrangMon(nd([{ id: '5-A', name: 'Pho A', city: 'Da Nang', hasPromo: true, rating: 4.7, openHours: { displayedHours: '06:00-22:00' } }, { id: '5-B', name: 'Pho B', city: 'Ha Noi', hasPromo: true }]));
 assert.equal(qs.length, 1); assert.equal(qs[0].id, '5-A'); assert.equal(qs[0].gio, '06:00-22:00'); assert.equal(qs[0].co_uu_dai, true);
 assert.equal(quanTuTrangMon('<html>khong co</html>'), null);
});

const mer = items => ({ name: 'Pho A', address: { combined_address: '74 Thai Phien', suburb: 'Quận Hải Châu' }, openingHours: { displayedHours: '06:45-23:59' }, menu: { categories: [{ items }] } });

test('mon giam: chi mon con ban, gia sau < gia truoc, bot >= 1.000d; xep giam sau truoc', () => {
 const m = monGiam(mer([
  { ID: '1', name: 'Pho Nam', available: true, priceInMinorUnit: 65000, discountedPriceInMin: 60000, campaigns: [{ campaignTags: [{ tag: 'Giảm 5.000₫' }] }] },
  { ID: '2', name: 'Pho Ga', available: true, priceInMinorUnit: 62000, discountedPriceInMin: 24000 },
  { ID: '3', name: 'Het', available: false, priceInMinorUnit: 50000, discountedPriceInMin: 10000 },
  { ID: '4', name: 'Khong giam', available: true, priceInMinorUnit: 50000 },
  { ID: '5', name: 'Bot 500d', available: true, priceInMinorUnit: 10000, discountedPriceInMin: 9500 },
  { ID: '2', name: 'Pho Ga', available: true, priceInMinorUnit: 62000, discountedPriceInMin: 24000 }
 ]));
 assert.deepEqual(m.map(x => x.ten), ['Pho Ga', 'Pho Nam']);
 assert.equal(m[0].phan_tram, 61); assert.equal(m[1].bot, 5000); assert.equal(m[1].nhan, 'Giảm 5.000₫');
});

test('quan day du: link mo dung quan, dia chi va quan huyen tu trang quan', () => {
 const d = quanDayDu({ id: '5-A', ten: 'x', sao: 4.5 }, mer([{ ID: '1', name: 'Pho', available: true, priceInMinorUnit: 50000, discountedPriceInMin: 25000 }]));
 assert.equal(d.link, linkQuan('5-A')); assert.equal(d.link, 'https://food.grab.com/vn/vi/restaurant/online-delivery/5-A');
 assert.equal(d.quan_huyen, 'Quận Hải Châu'); assert.equal(d.so_mon_giam, 1); assert.equal(d.bot_nhieu_nhat, 50);
});

test('cong: duoi 50 quan hoac nguon chan la LOI, du 50 thi dat', () => {
 const q = { mon_giam: [{ gia: 50000, gia_giam: 25000 }] };
 assert.match(congGoi({ quan: Array(49).fill(q) }), /49 quan/);
 assert.equal(congGoi({ quan: Array(50).fill(q) }), '');
 assert.match(congGoi({ quan: Array(60).fill(q), chan: '3 lan lien 403' }), /chan/);
 assert.match(congGoi({ quan: Array(60).fill({ mon_giam: [] }) }), /0 quan/);
});
