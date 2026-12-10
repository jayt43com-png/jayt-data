import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcile, sanOf, fetchOrders} from '../scripts/at-doi-soat.mjs';

const now = Date.parse('2026-12-10T05:00:00Z');
const days = ['2026-12-08', '2026-12-09'];

test('dem don theo ngay VN va san, tach duyet/cho/huy, khong giu ma don', () => {
  const orders = [
    {merchant: 'shopee', sales_time: '2026-12-08T18:30:00Z', order_approved: 1, order_id: 'X1'}, // 09/12 gio VN
    {merchant: 'lazada', sales_time: '2026-12-08T03:00:00Z', order_reject: 1},
    {merchant: 'tikivn', sales_time: '2026-12-07T10:00:00Z'}]; // ngoai cua so
  const r = reconcile({orders, clicks: [{day: '2026-12-09', platform: 'shopee', clicks: 12}], days, now});
  assert.deepEqual(r.theoNgay['2026-12-09'].Shopee, {don: 1, duyet: 1, cho: 0, huy: 0, bam: 12});
  assert.equal(r.theoNgay['2026-12-08'].Lazada.huy, 1);
  assert.equal(JSON.stringify(r).includes('X1'), false);
  assert.equal(sanOf('tiktokshop'), 'TikTok');
});

test('canh bao khi click_daily ngung ghi va san 0 don', () => {
  const r = reconcile({orders: [], clicks: [{day: '2026-11-10', platform: 'x', clicks: 0}], days, now});
  assert.match(r.canhBao[0], /click_daily ghi lan cuoi 2026-11-10/);
  assert.equal(r.canhBao.filter(x => / 0 don /.test(x)).length, 5);
  assert.equal(r.tong.x, undefined);
});

test('lat het trang order-list va bao loi khi AccessTrade hong', async () => {
  const pages = {1: {total: 3, data: [{}, {}]}, 2: {total: 3, data: [{}]}};
  const fetchImpl = async u => ({status: 200, json: async () => pages[new URL(u).searchParams.get('page')]});
  const r = await fetchOrders({token: 't', since: 'a', until: 'b', fetchImpl, sleep: async () => {}});
  assert.equal(r.orders.length, 3); assert.equal(r.pages, 2);
  await assert.rejects(fetchOrders({token: 't', since: 'a', until: 'b', fetchImpl: async () => ({status: 401}), sleep: async () => {}}), /http 401/);
});
