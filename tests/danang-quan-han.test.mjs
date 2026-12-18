import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {soatHan, CAN_GIA} from '../scripts/danang-quan-han.mjs';

const now = Date.parse('2026-12-18T08:00:00Z'), sau = n => new Date(now + n * 864e5).toISOString();
const quan = (i, doc = -1) => ({name: 'Quán Số ' + i, address: i + ' Lê Lợi, Đà Nẵng', verified: true, source_url: 'https://mia.vn/a', observed_at: sau(doc), price_per_person_min_vnd: 25000, price_checked_at: sau(doc)});
const du = n => Array.from({length: n}, (_, i) => quan(i + 1));

test('đủ quán có giá và Foody còn hạn thì không báo', () => {
 const k = soatHan({foody: {items: [{expires_at: sau(3)}]}, quanAn: du(CAN_GIA)}, now);
 assert.deepEqual([k.loi, k.nhac, k.quan_co_gia], [[], [], CAN_GIA]);
});
test('Foody quá hạn thì nhắc; còn dưới 7 ngày giữ thì lỗi', () => {
 const nhac = soatHan({foody: {items: [{expires_at: sau(-2)}]}, quanAn: du(CAN_GIA)}, now);
 assert.equal(nhac.loi.length, 0); assert.equal(nhac.nhac.length, 1);
 assert.equal(soatHan({foody: {items: [{expires_at: sau(-24)}]}, quanAn: du(CAN_GIA)}, now).loi.length, 1);
 assert.equal(soatHan({foody: null, quanAn: du(CAN_GIA)}, now).loi.length, 1);
});
test('thiếu quán có giá, hoặc giá sắp hết hạn, thì lỗi', () => {
 const f = {items: [{expires_at: sau(3)}]};
 assert.equal(soatHan({foody: f, quanAn: du(CAN_GIA - 1)}, now).loi.length, 1);
 assert.equal(soatHan({foody: f, quanAn: Array.from({length: CAN_GIA}, (_, i) => quan(i + 1, -8))}, now).loi.length, 1);
});
test('job đọc lại có gọi chuông, sau bước lưu', () => {
 const y = readFileSync(new URL('../.github/workflows/danang-quan-doc-lai.yml', import.meta.url), 'utf8');
 assert.ok(y.indexOf('danang-quan-han.mjs\n') > y.indexOf('Luu ngay doc moi') || y.indexOf('danang-quan-han.mjs\r\n') > y.indexOf('Luu ngay doc moi'));
});
