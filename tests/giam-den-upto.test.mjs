// 02/12 TĐH: '\bđến\b' không bao giờ khớp (\b chỉ hiểu chữ ASCII) -> 'giảm đến 12 triệu' bị ghi thành bớt cố định 12.000.000đ.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseDiscountFields} from '../scripts/tiktok-offers-job.mjs';

test('giảm ĐẾN X -> upto, trần = X', () => {
 const r = parseDiscountFields('[12.12 Sale] Voucher TikTok Shop giảm đến 12 Triệu đại tiệc mua sắm cuối năm');
 assert.equal(r.upto, true);
 assert.equal(r.max_discount_vnd, 12000000);
});

test('giảm X cố định -> không upto (kể cả có "đơn tối thiểu")', () => {
 const r = parseDiscountFields('Voucher TikTok Shop giảm 50.000đ cho đơn tối thiểu 200.000đ');
 assert.equal(r.upto, false);
 assert.equal(r.discount_vnd, 50000);
});

test('% tối đa X -> upto, giữ phần trăm', () => {
 const r = parseDiscountFields('Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ');
 assert.equal(r.upto, true);
 assert.equal(r.discount_pct, 30);
 assert.equal(r.max_discount_vnd, 120000);
});

test('không còn \\b quanh chữ tiếng Việt trong các job ưu đãi', () => {
 for (const f of ['tiktok-offers-job.mjs', 'lazada-offers-job.mjs', 'cellphones-partner-offers-job.mjs']) {
  const src = fs.readFileSync(new URL('../scripts/' + f, import.meta.url), 'utf8');
  assert.equal(/\\b\(?\??:?đến/u.test(src), false, f);
 }
});

test('export: món upto không mang discount_vnd, liveCoupons không lấy trần làm số bớt', () => {
 const src = fs.readFileSync(new URL('../scripts/export-studio-bundle.mjs', import.meta.url), 'utf8');
 assert.equal((src.match(/isUptoOffer\(o\) && !isPct \? \{max_discount: o\.discount_vnd, upto: true\}/g) || []).length, 3);
 assert.match(src, /const isUptoOffer = o => o\?\.upto === true \|\| UPTO_TITLE_RE\.test/);
 assert.match(src, /const discVal = it\.upto === true \? null :/);
});

test('"đến" trước ngày tháng không phải trần', () => {
 const r = parseDiscountFields('Voucher TikTok Shop giảm 50.000đ áp dụng đến 31/12 cho đơn từ 300.000đ');
 assert.equal(r.upto, false);
 assert.equal(r.discount_vnd, 50000);
});