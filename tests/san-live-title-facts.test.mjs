// 12/12 M4 (A2): ngành, giá "deal 1K", trần voucher chỉ đọc từ chữ hãng ghi trên tên phiên/tên shop; không có chữ thì không ghi.
import test from 'node:test';
import assert from 'node:assert/strict';
import {titleFacts, buildSanLive} from '../workers/san-live/worker.mjs';

test('ngành theo từ khóa có trong tên phiên hoặc tên shop', () => {
  assert.equal(titleFacts('12.12 Chốt Đơn Với Cơn Mưa Voucher', 'Apple Flagship Store').category, 'Công nghệ');
  assert.equal(titleFacts('DEAL GIẢM 50% | TRÙM DEAL LÊN LIVE', 'ShopeeFood VN').category, 'Đồ ăn');
  assert.equal(titleFacts('VOUCHER 23% - TẠP HÓA SÀN S IDOL MUKBANG', 'Shopee Idol VN Official').category, 'Đồ ăn, tạp hóa');
  assert.equal(titleFacts('VOUCHER ĐẾN 35% | SHOPEE STYLE - MẶC TREND SỐNG CHẤT', 'Shopee VN').category, 'Thời trang');
  assert.equal(titleFacts('Sale skincare chính hãng', 'X').category, 'Làm đẹp');
  // Không đoán theo tên thương hiệu khi chữ không nói ngành.
  assert.equal(titleFacts('SIÊU SALE SIÊU BÙNG NỔ CÙNG IDOL', 'Mẫu Đơn Mado').category, undefined);
});

test('giá deal và trần voucher chỉ khi tên phiên ghi số', () => {
  assert.equal(titleFacts('THỨ 4 SIÊU RẺ – RƯỚC DEAL 1K', '').deal_from_vnd, 1000);
  assert.equal(titleFacts('Cơn Mưa Voucher Lên Đến 4tr Cùng Apple', '').voucher_max_vnd, 4000000);
  assert.equal(titleFacts('Voucher tới 500K', '').voucher_max_vnd, 500000);
  const f = titleFacts('VOUCHER 23% - MEGA IDOL LIVE', '');
  assert.equal(f.deal_from_vnd, undefined); assert.equal(f.voucher_max_vnd, undefined);
});

test('phiên mang trường kèm nguồn; phiên không chữ không có trường', () => {
  const NOW = Date.UTC(2026, 11, 12, 13, 0, 0);
  const p = (title, username) => ({plan_id: title.length, uid: String(100 + title.length), username, title, start_time: String(NOW + 3600e3)});
  const o = buildSanLive({plan: [p('THỨ 4 SIÊU RẺ – RƯỚC DEAL 1K', 'Shopee Idol VN Official'), p('SIÊU SALE CÙNG IDOL', 'Yến Lâm')]}, NOW);
  const a = o.sessions.find((s) => s.deal_from_vnd), b = o.sessions.find((s) => s.shop_name === 'Yến Lâm');
  assert.equal(a.deal_from_vnd, 1000); assert.equal(a.facts_source, 'tên phiên live.shopee.vn'); assert.ok(a.facts_observed_at);
  assert.equal(b.category, undefined); assert.equal(b.facts_source, undefined);
  assert.equal(o.counts.category, 0); assert.equal(o.counts.deal_from, 1);
});
