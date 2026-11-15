import test from 'node:test';
import assert from 'node:assert/strict';
import {attachVoucherItems, voucherItemErrors, APPLIES_MAX} from '../lib/theme-combos.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const deal = (id, voucher, after) => ({id, best_coupon: voucher ? {voucher_id: voucher} : undefined, price_after_coupon: after});
const shelves = () => [{id: 'deals', items: [deal('d1', 'v1', 80000), deal('d2', 'v1', 50000), deal('d3', 'v2', 10000), deal('d4', null)]},
 {id: 'vouchers-shopee', items: [{id: 'v1'}, {id: 'v2'}, {id: 'v3'}]}];
test('voucher↔món: món rẻ sau mã đứng trước, voucher không món thì không có trường', () => {
 const s = shelves(); attachVoucherItems(s);
 const [v1, v2, v3] = s[1].items;
 assert.deepEqual(v1.applies_to, ['d2', 'd1']); assert.equal(v1.applies_count, 2);
 assert.deepEqual(v2.applies_to, ['d3']);
 assert.equal(Object.hasOwn(v3, 'applies_to'), false); assert.equal(Object.hasOwn(v3, 'applies_count'), false);
 assert.deepEqual(voucherItemErrors(s), []);
});
test('trần 20 món, applies_count giữ tổng thật', () => {
 const s = [{id: 'deals', items: Array.from({length: 30}, (_, i) => deal('d' + String(i).padStart(2, '0'), 'v1', 1000 + i))}, {id: 'vouchers-shopee', items: [{id: 'v1'}]}];
 attachVoucherItems(s);
 assert.equal(s[1].items[0].applies_to.length, APPLIES_MAX); assert.equal(s[1].items[0].applies_count, 30);
});
test('cổng bắt applies_to trỏ món không dùng voucher đó; chạy lại không cộng dồn', () => {
 const s = shelves(); attachVoucherItems(s); attachVoucherItems(s);
 assert.equal(s[1].items[0].applies_to.length, 2);
 s[1].items[0].applies_to.push('d3');
 assert.deepEqual(voucherItemErrors(s), ['VOUCHER_ITEMS_INVALID']);
 const t = shelves(); attachVoucherItems(t); t[1].items[0].applies_to = []; assert.deepEqual(voucherItemErrors(t), ['VOUCHER_ITEMS_INVALID']);
});
test('build-snapshot: mã tốt nhất của món -> voucher liệt kê món đó, qua schema và cổng', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const withCoupon = snapshot.shelves.find(s => s.id === 'deals').items.filter(i => i.best_coupon);
 assert.ok(withCoupon.length);
 const voucher = snapshot.shelves.find(s => s.id === 'vouchers-' + withCoupon[0].platform).items.find(v => v.id === withCoupon[0].best_coupon.voucher_id);
 assert.ok(voucher.applies_to.includes(withCoupon[0].id));
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});
test('đọc snapshot: món hết hạn khỏi kệ -> voucher bỏ liên kết (không còn trường khi hết món)', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 snapshot.fixtureOnly = false;
 const links = input.links.map(link => ({...link, fixtureOnly: false, redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 const later = currentSnapshot(snapshot, {links, now: now + 30 * 3600000});
 for (const shelf of later.shelves.filter(s => s.id.startsWith('vouchers-'))) for (const v of shelf.items) assert.equal(Object.hasOwn(v, 'applies_to'), false);
});