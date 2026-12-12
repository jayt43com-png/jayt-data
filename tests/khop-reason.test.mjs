// 12/12 M1: chữ khách thấy không được ghi số tiết kiệm khác saving_vnd (giá giả).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {khopReasonTietKiem, khopReasonSnapshot, demReasonLech} from '../lib/khop-reason.mjs';

const mon = o => ({priceVnd: 115000, price_original: 150000, saving_vnd: 35000, reason: 'Giảm 62% · tiết kiệm 195.000đ · kiểm chưa đầy 1 giờ trước', ...o});

test('M7 3049_35603: reason ghi 195.000đ, saving_vnd 35.000đ -> viết lại theo saving_vnd', () => {
 const it = mon();
 assert.equal(khopReasonTietKiem(it), true);
 assert.equal(it.reason, 'Giảm 23% · tiết kiệm 35.000đ · kiểm chưa đầy 1 giờ trước');
 assert.equal(demReasonLech([it]), 0);
});

test('đã khớp thì không đổi; bớt hàng triệu ghi đúng dấu chấm', () => {
 const it = mon({priceVnd: 6900000, price_original: 11900000, saving_vnd: 5000000, reason: 'Giảm 42% · tiết kiệm 5.000.000đ · kiểm 5 phút trước'});
 assert.equal(khopReasonTietKiem(it), false);
 assert.equal(it.reason, 'Giảm 42% · tiết kiệm 5.000.000đ · kiểm 5 phút trước');
});

test('không còn khoản bớt chứng minh được (saving_vnd null/0, giá gạch bị gỡ) -> bỏ hẳn phần số, giữ giờ kiểm', () => {
 for (const o of [{saving_vnd: null}, {saving_vnd: 0}, {saving_vnd: 35000, price_original: undefined, priceVnd: 0}]) {
  const it = mon(o); khopReasonTietKiem(it);
  assert.equal(it.reason, 'kiểm chưa đầy 1 giờ trước', JSON.stringify(o));
 }
});

test('reason khác mẫu (sàn tự khai %, chữ thường) không bị đụng', () => {
 const it = {reason: 'Giảm 30% · kiểm 10 phút trước', saving_vnd: 1};
 assert.equal(khopReasonTietKiem(it), false); assert.equal(it.reason, 'Giảm 30% · kiểm 10 phút trước');
});

test('cả gói: mọi kệ đều khớp sau bước cuối', () => {
 const snap = {shelves: [{id: 'deals', items: [mon(), mon({id: 2})]}, {id: 'books', items: [mon({saving_vnd: 59000, priceVnd: 99000, price_original: 158000, reason: 'Giảm 50% · tiết kiệm 99.000đ · kiểm 1 giờ trước'})]}]};
 assert.equal(demReasonLech(snap.shelves.flatMap(s => s.items)), 3);
 assert.equal(khopReasonSnapshot(snap), 3);
 assert.equal(demReasonLech(snap.shelves.flatMap(s => s.items)), 0);
 assert.equal(snap.shelves[1].items[0].reason, 'Giảm 37% · tiết kiệm 59.000đ · kiểm 1 giờ trước');
});

test('build-snapshot và export-studio-bundle gọi bước khớp trước khi ghi gói', () => {
 const bs = fs.readFileSync(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
 const ex = fs.readFileSync(new URL('../scripts/export-studio-bundle.mjs', import.meta.url), 'utf8');
 assert.ok(bs.indexOf('khopReasonSnapshot(d1Snapshot)') > 0 && bs.indexOf('khopReasonSnapshot(d1Snapshot)') < bs.indexOf('const body = compactPayloadBody({snapshot: d1Snapshot'));
 assert.match(ex, /khopReasonSnapshot\(snapshot\);/);
});
