// 12/12 M4: flash sale đa sàn. Giá thật, % theo giá Lazada ghi, giữ giá thường để so; hết suất bỏ; sàn không nguồn ghi lý do.
import test from 'node:test';
import assert from 'node:assert/strict';
import {lazadaItem, parseLazadaFlash, buildFlashMulti, enclosingObject} from '../lib/flash-multi.mjs';

const NOW = Date.UTC(2026, 11, 11, 17, 0, 0);
const obj = (over = {}) => ({itemId: 298530450, itemTitle: 'Chảo chống dính Zebra 28cm', itemImg: 'https://vn-live-01.slatic.net/p/6545d45c12b6a24f75a790028fc9d100.jpg',
  itemUrl: '//www.lazada.vn/products/pdp-i298530450-s478006560.html?scm=1&clickTrackInfo=x',
  itemPrice: {itemPrice: '2.040.000', itemDiscountPrice: '908.650', itemDiscount: '55'}, itemSalePrice: {itemPrice: '1.069.000', itemDiscountPrice: '908.650'},
  itemSaleVolume: {itemTotalStock: 3, itemCurrentStock: 1, itemSoldCnt: 2}, itemTag: {priceTag: {l90dPriceTag: true}}, ...over});

test('món Lazada: giá flash, giá niêm yết, % Lazada ghi, giá thường để so, suất, link JayT', () => {
  const {item} = lazadaItem(obj(), NOW);
  assert.equal(item.price, 908650);
  assert.equal(item.before, 2040000);
  assert.equal(item.pct, 55);
  assert.equal(item.normalPrice, 1069000);
  assert.equal(item.pctVsNormal, 15);
  assert.equal(item.lowest90d, true);
  assert.equal(item.left, 1); assert.equal(item.total, 3);
  assert.equal(item.url, 'https://www.lazada.vn/products/pdp-i298530450-s478006560.html');
  assert.match(item.goUrl, /^https:\/\/go\.isclix\.com\/deep_link\/\d+\/\d+\?url=https%3A%2F%2Fwww\.lazada\.vn%2Fproducts%2F/);
});

test('hết suất, không giảm, không ảnh thì bỏ', () => {
  assert.equal(lazadaItem(obj({itemSaleVolume: {itemTotalStock: 3, itemCurrentStock: 0}}), NOW).drop, 'SOLD_OUT');
  assert.equal(lazadaItem(obj({itemPrice: {itemPrice: '908.650', itemDiscountPrice: '908.650'}}), NOW).drop, 'PRICE');
  assert.equal(lazadaItem(obj({itemImg: 'http://x.test/a.jpg', skuMainImg: ''}), NOW).drop, 'IMAGE');
});

test('đọc JSON nhúng trong HTML, bỏ trùng, xếp giảm sâu trước', () => {
  const a = JSON.stringify(obj()), b = JSON.stringify(obj({itemId: 111111, itemPrice: {itemPrice: '200.000', itemDiscountPrice: '150.000'}}));
  const html = `<script>window.x={"items":[${b},${a},${a}]};</script>`;
  const r = parseLazadaFlash(html, NOW);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].pct, 55);
  assert.equal(enclosingObject('{"a":"}{","b":{"itemTitle":"x"}}', 15).itemTitle, 'x');
});

test('sàn không nguồn: count 0 kèm lý do, không bịa món', () => {
  const d = buildFlashMulti({lazada: {source: 's', items: [lazadaItem(obj(), NOW).item]}, tiktok: {status: 'NO_SOURCE', reason: 'captcha'}}, NOW);
  assert.equal(d.platforms.lazada.status, 'OK');
  assert.equal(d.platforms.lazada.deep30, 1);
  assert.equal(d.platforms.tiktok.count, 0);
  assert.deepEqual(d.platforms.tiktok.items, []);
  assert.equal(d.platforms.tiktok.reason, 'captcha');
});
