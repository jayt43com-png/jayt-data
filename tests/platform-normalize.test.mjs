import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizePlatform, CANONICAL_PLATFORMS} from '../lib/platform-normalize.mjs';
import {buildSnapshot, couponRecords} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const CASES = [
 // 5 nhãn chuẩn
 ['shopee', 'shopee'],
 ['lazada', 'lazada'],
 ['tiktokshop', 'tiktokshop'],
 ['tiki', 'tiki'],
 ['cellphones', 'cellphones'],

 // Biến thể Shopee
 ['shopee.vn', 'shopee'],
 ['Shopee Mall', 'shopee'],
 ['s.shopee', 'shopee'],
 ['s.shopee.vn', 'shopee'],
 ['SHOPEE', 'shopee'],
 ['  Shopee_Mall  ', 'shopee'],
 ['shopee-cps', 'shopee'],
 ['shp.ee', 'shopee'],
 ['https://shopee.vn/san-pham-i.123.456', 'shopee'],
 ['https://s.shopee.vn/abc123XYZ', 'shopee'],
 ['http://www.shopee.vn/flash_sale', 'shopee'],
 ['shopee.vn/product/123', 'shopee'],

 // Biến thể Lazada
 ['lazada.vn', 'lazada'],
 ['lzd', 'lazada'],
 ['LZD', 'lazada'],
 ['Lazada Mall', 'lazada'],
 ['LazMall', 'lazada'],
 ['lazaffiliate', 'lazada'],
 ['https://www.lazada.vn/products/demo-i123.html', 'lazada'],
 ['HTTPS://WWW.LAZADA.VN/products/demo-i123.html', 'lazada'],
 ['https://s.lazada.vn/s.abc12', 'lazada'],
 ['s.lazada', 'lazada'],
 ['lzd.co/promo', 'lazada'],

 // Biến thể TikTok Shop
 ['TikTok Shop', 'tiktokshop'],
 ['tiktok-shop', 'tiktokshop'],
 ['tiktok_cps', 'tiktokshop'],
 ['TIKTOK', 'tiktokshop'],
 ['Tik Tok Shop', 'tiktokshop'],
 ['https://shop.tiktok.com/view/product/1729384', 'tiktokshop'],
 ['https://www.tiktok.com/@brand/video/123', 'tiktokshop'],
 ['https://vt.tiktok.com/ZS12345/', 'tiktokshop'],
 ['shop.tiktok.com/view/product/1', 'tiktokshop'],

 // Biến thể Tiki
 ['tiki.vn', 'tiki'],
 ['tikivn', 'tiki'],
 ['TIKI', 'tiki'],
 ['Tiki Trading', 'tiki'],
 ['https://tiki.vn/sach-hay-p12345.html', 'tiki'],
 ['https://ti.ki/abc123', 'tiki'],

 // Biến thể CellphoneS
 ['cellphones.com.vn', 'cellphones'],
 ['CellphoneS', 'cellphones'],
 ['Cellphone S', 'cellphones'],
 ['cellphones_cps', 'cellphones'],
 ['https://cellphones.com.vn/iphone-16.html', 'cellphones'],
 ['cellphones.vn/khuyen-mai', 'cellphones'],

 // Chuỗi rỗng, khoảng trắng, null, undefined, sai kiểu
 ['', null],
 ['   ', null],
 [null, null],
 [undefined, null],
 [123, null],
 [{platform: 'shopee'}, null],

 // Nhãn lạ và tên miền giả mạo
 ['sendo', null],
 ['fptshop', null],
 ['thegioididong', null],
 ['amazon.com', null],
 ['https://example.com/shopee', null],
 ['https://evilshopee.vn/item/1', null],
 ['https://shopee.vn.evil.com/item/1', null],
 ['https://notlazada.vn/deal', null],
];

for (const [input, expected] of CASES) {
 test(`normalizePlatform(${JSON.stringify(input)}) -> ${JSON.stringify(expected)}`, () => {
  assert.equal(normalizePlatform(input), expected);
 });
}

test('buildSnapshot: chuẩn hoá nhãn biến thể cho vouchers và deals trên fixture offline', async () => {
 const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11423/platform-variants.json', import.meta.url), 'utf8'));
 assert.equal(fixture.source, 'fixture');
 assert.ok(Number.isFinite(Date.parse(fixture.observed_at)));

 const input = await snapshotSample();
 const voucherAliasByPlatform = new Map(fixture.voucherAliases.map(row => [row.canonical, row.raw]));
 const dealAliasByPlatform = new Map(fixture.dealAliases.map(row => [row.canonical, row.raw]));

 // Đổi nhãn sàn của vouchers sang biến thể/alias/URL (kể cả trường merchant) + thêm mã nhãn lạ
 const baseCoupons = input.feeds.coupons.records.map((row, idx) => {
  const alias = voucherAliasByPlatform.get(row.platform) ?? row.platform;
  return {
   ...row,
   ...(idx % 2 === 0 ? {platform: alias, merchant: alias} : {platform: undefined, merchant: alias}),
  };
 });
 const unknownCoupons = fixture.unknownLabels.map((label, idx) => ({
  ...input.feeds.coupons.records[0],
  id: 'unknown-voucher-' + idx,
  code: 'UNKNOWN' + idx,
  platform: label,
  merchant: label,
 }));
 input.feeds.coupons.records = [...baseCoupons, ...unknownCoupons];

 // Đổi nhãn sàn của deals sang biến thể/alias/URL + thêm deal nhãn lạ
 const baseDeals = input.catalog.records.map(row => ({
  ...row,
  platform: dealAliasByPlatform.get(row.platform) ?? row.platform,
  merchant: dealAliasByPlatform.get(row.platform) ?? row.merchant,
 }));
 const unknownDeals = fixture.unknownLabels.map((label, idx) => ({
  ...input.catalog.records[0],
  id: 'unknown-deal-' + idx,
  platform: label,
  merchant: label,
 }));
 input.catalog.records = [...baseDeals, ...unknownDeals];

 const normalizedCoupons = couponRecords(input, now);
 assert.ok(normalizedCoupons.length >= 3);
 assert.ok(normalizedCoupons.every(row => CANONICAL_PLATFORMS.includes(row.platform)));
 assert.equal(normalizedCoupons.filter(row => String(row.id).startsWith('unknown-voucher-')).length, 0);

 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(schemaErrors(snapshot, schema), []);

 // ma_theo_san: các kệ vouchers-* có từ 3 sàn trở lên và không còn nhãn ngoài 5 sàn
 const voucherShelves = snapshot.shelves.filter(s => s.id.startsWith('vouchers-'));
 const maTheoSan = Object.fromEntries(voucherShelves.map(s => [s.id.slice('vouchers-'.length), s.items.length]));
 const activeVoucherPlatforms = Object.entries(maTheoSan).filter(([, count]) => count > 0);
 assert.ok(activeVoucherPlatforms.length >= 3, `ma_theo_san chỉ có ${activeVoucherPlatforms.length} sàn: ${JSON.stringify(maTheoSan)}`);
 for (const shelf of voucherShelves) {
  for (const item of shelf.items) {
   assert.ok(CANONICAL_PLATFORMS.includes(item.platform), `Nhãn voucher ngoài 5 sàn: ${item.platform}`);
   assert.equal(item.platform, shelf.id.slice('vouchers-'.length));
  }
 }

 // deals: các deal biến thể lên kệ đúng nhãn chuẩn, không có nhãn ngoài 5 sàn, giữ nguyên trường price_original/deal_tier
 const dealShelf = snapshot.shelves.find(s => s.id === 'deals');
 assert.ok(dealShelf.items.length >= 3);
 const dealPlatforms = new Set(dealShelf.items.map(item => item.platform));
 assert.ok(dealPlatforms.size >= 3);
 for (const item of dealShelf.items) {
  assert.ok(CANONICAL_PLATFORMS.includes(item.platform), `Nhãn deal ngoài 5 sàn: ${item.platform}`);
  assert.equal(String(item.id).includes('unknown-deal-'), false);
 }
 assert.ok(dealShelf.items.some(item => Number.isSafeInteger(item.price_original) && item.deal_tier));
});

test('buildSnapshot: thiếu hoặc sai nhãn sàn -> bị loại sạch khỏi vouchers và deals', async () => {
 const input = await snapshotSample();
 input.feeds.coupons.records = input.feeds.coupons.records.map(row => ({...row, platform: 'sendo', merchant: 'sendo'}));
 input.catalog.records = input.catalog.records.map(row => ({...row, platform: 'fptshop', merchant: 'fptshop'}));

 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(schemaErrors(snapshot, schema), []);

 const voucherItems = snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items);
 const dealItems = snapshot.shelves.find(s => s.id === 'deals').items;
 assert.equal(voucherItems.length, 0);
 assert.equal(dealItems.length, 0);
});
