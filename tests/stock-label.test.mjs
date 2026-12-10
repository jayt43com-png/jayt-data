// 10/12 M3: nhan so luong chi co khi co so that + gio doc <= 2 gio; copy-gate khop luat do.
import test from 'node:test';
import assert from 'node:assert/strict';
import {stockLabel, voucherUsedLabel} from '../lib/stock-label.mjs';
import {copyGate} from '../lib/copy-gate.mjs';

const NOW = Date.parse('2026-12-10T03:53:00Z'); // 10:53 gio VN
const at = (minAgo) => new Date(NOW - minAgo * 60000).toISOString();

test('stockLabel: so that, con it, doc <= 2 gio => "Còn 12 cái · JayT xem lúc 10:53"', () => {
  assert.equal(stockLabel({stock_left: 12, stock_read_at: at(0)}, NOW).text, 'Còn 12 cái · JayT xem lúc 10:53');
  assert.equal(stockLabel({stock_left: 12, stock_read_at: at(121)}, NOW), null, 'qua 2 gio');
  assert.equal(stockLabel({stock_left: 1000, stock_read_at: at(0)}, NOW), null, 'con nhieu thi khong hien');
  assert.equal(stockLabel({stock_left: 0, stock_read_at: at(0)}, NOW), null);
  assert.equal(stockLabel({stock_left: 12}, NOW), null, 'khong gio doc');
  assert.equal(stockLabel({}, NOW), null);
});

test('voucherUsedLabel: "Mã đã dùng 87%" chi khi co so + gio doc', () => {
  assert.equal(voucherUsedLabel({voucher_used_pct: 87.6, voucher_read_at: at(30)}, NOW).text, 'Mã đã dùng 87% · JayT xem lúc 10:23');
  assert.equal(voucherUsedLabel({voucher_used_pct: 30, voucher_read_at: at(0)}, NOW), null);
  assert.equal(voucherUsedLabel({voucher_used_pct: 87, voucher_read_at: at(200)}, NOW), null);
});

test('copyGate: so luong qua cong khi khop so that moi, chan khi khong co hoac lech', () => {
  const stock = {stock_left: 12, stock_read_at: at(10), voucher_used_pct: 87, voucher_read_at: at(10)};
  assert.equal(copyGate('Còn 12 cái · JayT xem lúc 10:43', {stock, now: NOW}), true);
  assert.equal(copyGate('Chỉ còn 12 cái', {stock, now: NOW}), true);
  assert.equal(copyGate('Mã đã dùng 87%', {stock, now: NOW}), true);
  assert.equal(copyGate('Còn 12 cái', {now: NOW}), false, 'khong bang chung');
  assert.equal(copyGate('Còn 9 cái', {stock, now: NOW}), false, 'lech so');
  assert.equal(copyGate('Còn 12 cái', {stock: {...stock, stock_read_at: at(180)}, now: NOW}), false, 'cu qua 2 gio');
  assert.equal(copyGate('Mã đã dùng 90%', {stock, now: NOW}), false);
  assert.equal(copyGate('Chỉ còn hôm nay', {stock, now: NOW}), false, '"chi con" khong co so van cam');
  assert.equal(copyGate('Bớt 120.000đ còn 3 ngày', {now: NOW}), true, 'han ngay khong bi dong cham');
});
