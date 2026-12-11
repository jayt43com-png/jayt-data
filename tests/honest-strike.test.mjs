import test from 'node:test';
import assert from 'node:assert/strict';
import {honestStrikeFlags} from '../lib/honest-strike.mjs';

const day = (d, price) => ({observed_at: `2026-12-${String(d).padStart(2, '0')}T03:00:00.000Z`, price_vnd: price});

test('Lock&Lock Tiki 62_1734499: gia dung yen 8 ngay, gach 759.000 chua tung la gia ban', () => {
  const series = [3, 4, 5, 6, 7, 8, 9, 10].map(d => day(d, 440220));
  assert.deepEqual(honestStrikeFlags({series, priceVnd: 440220, strikeVnd: 759000}), {gia_dung_yen_ngay: 8, gach_co_trong_lich_su: false});
});

test('gach tung la gia ban that (sai so 3%) thi true; dung yen chi dem chuoi ngay cuoi', () => {
  const series = [day(1, 750000), day(2, 740000), ...[3, 4, 5, 6, 7].map(d => day(d, 500000)), day(8, 450000), day(9, 450000)];
  assert.deepEqual(honestStrikeFlags({series, priceVnd: 450000, strikeVnd: 759000}), {gia_dung_yen_ngay: 2, gach_co_trong_lich_su: true});
});

test('chua du 7 ngay lich su thi ca hai null; khong co gia gach thi gach null', () => {
  assert.deepEqual(honestStrikeFlags({series: [day(1, 100), day(2, 100)], priceVnd: 100, strikeVnd: 200}), {gia_dung_yen_ngay: null, gach_co_trong_lich_su: null});
  const s7 = [1, 2, 3, 4, 5, 6, 7].map(d => day(d, 100));
  assert.deepEqual(honestStrikeFlags({series: s7, priceVnd: 100, strikeVnd: null}), {gia_dung_yen_ngay: 7, gach_co_trong_lich_su: null});
});

test('gia hien tai khac diem cuoi trong lich su thi dung yen = 0', () => {
  const s7 = [1, 2, 3, 4, 5, 6, 7].map(d => day(d, 100));
  assert.equal(honestStrikeFlags({series: s7, priceVnd: 90, strikeVnd: 200}).gia_dung_yen_ngay, 0);
});
