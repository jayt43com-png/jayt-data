import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flashItemToRecord, runShopeeFlash} from '../scripts/shopee-flash-deals.mjs';

const now = Date.parse('2026-12-10T06:00:00Z');
const sec = ms => Math.floor(ms / 1000);
const item = (o = {}) => ({itemid: 27626748474, shopid: 1024026797, name: 'Hat cho meo 1kg', image: 'vn-11134207-81ztc-abcdefgh', price: 16500000000, price_before_discount: 25000000000,
 flash_sale_stock: 30, start_time: sec(now - 3600e3), end_time: sec(now + 3600e3), promotionid: 1, ...o});

test('duong: mon flash >= 30% dang chay -> ban ghi co han that, link qua JayT', () => {
 const {record} = flashItemToRecord(item(), {now});
 assert.equal(record.price_vnd, 165000);
 assert.equal(record.price_original, 250000);
 assert.equal(record.sale_pct_declared, 34);
 assert.equal(record.expires_at, new Date(sec(now + 3600e3) * 1000).toISOString());
 assert.match(record.aff_link, /^https:\/\/go\.isclix\.com\/deep_link\//);
 assert.match(record.image, /^https:\/\/down-vn\.img\.susercontent\.com\/file\//);
});

test('am: giam duoi 30%, het hang, an gia, het phien, chua toi phien -> bo', () => {
 assert.equal(flashItemToRecord(item({price: 20000000000}), {now}).drop, 'PCT_OUT');
 assert.equal(flashItemToRecord(item({flash_sale_stock: 0, stock: 0}), {now}).drop, 'SOLD_OUT');
 assert.equal(flashItemToRecord(item({hidden_price_display: '?'}), {now}).drop, 'PRICE_HIDDEN');
 assert.equal(flashItemToRecord(item({end_time: sec(now - 1000)}), {now}).drop, 'NOT_RUNNING');
 assert.equal(flashItemToRecord(item({start_time: sec(now + 60e3)}), {now}).drop, 'NOT_RUNNING');
});

test('bien: giam 90% van nhan, 91% nghi gia ao -> bo', () => {
 assert.ok(flashItemToRecord(item({price: 2500000000}), {now}).record);
 assert.equal(flashItemToRecord(item({price: 2250000000}), {now}).drop, 'PCT_OUT');
});

test('nguon 403 -> trang thai loi, khong ghi tep', async () => {
 const r = await runShopeeFlash({now, out: 'state/tmp-never.json', fetchImpl: async () => new Response('{}', {status: 403}), pauseMs: 0});
 assert.equal(r.status, 'HTTP_403');
 assert.equal(r.count, 0);
});
