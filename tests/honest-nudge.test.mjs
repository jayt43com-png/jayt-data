import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {honestNudge, nudgeReport, NUDGE_LEVERS} from '../lib/honest-nudge.mjs';

const now = Date.parse('2026-11-21T03:00:00Z');
const deal = (extra = {}) => ({platform: 'shopee', observed_at: '2026-11-21T02:00:00Z', price: 200000, ...extra});

function checkExpiryBoundary(select) {
 const input = deal({sold: 100}), end = Date.parse('2026-11-24T02:00:00Z');
 assert.equal(select(input, {now: end - 1}).value, 100);
 assert.equal(select(input, {now: end}), null);
}

test('no real field -> no nudge', () => assert.equal(honestNudge(deal(), {now}), null));
test('lever 1: coupon ending within 24h', () => {
 const n = honestNudge(deal({coupon: {expiresInHours: 5.2}}), {now});
 assert.equal(n.lever, 'khan_hiem_that'); assert.equal(n.text, 'Mã hết hạn sau 6 giờ'); assert.equal(n.field, 'coupon.expiresInHours');
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 30}}), {now}), null);
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 0}}), {now}), null);
});
test('lever 2: platform sold / rating count verbatim and thresholds', () => {
 assert.equal(honestNudge(deal({sold: 1234}), {now}).text, 'Sàn ghi 1234 lượt bán');
 assert.equal(honestNudge(deal({rating_count: 50}), {now}).field, 'rating_count');
 assert.equal(honestNudge(deal({sold: 99, rating_count: 49}), {now}), null);
});
test('lever 3: price anchor only at lowest with >= 7 days', () => {
 assert.equal(honestNudge(deal({price_history_summary: {position: 'thap_nhat', days_observed: 12}}), {now}).text, 'Thấp nhất trong 12 ngày qua');
 assert.equal(honestNudge(deal({price_history_summary: {position: 'giua', days_observed: 12}}), {now}), null);
 assert.equal(honestNudge(deal({price_history_summary: {position: 'thap_nhat', days_observed: 3}}), {now}), null);
});
test('lever 4: cheapest of >= 2 platforms names the next one', () => {
 const n = honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}, {platform: 'lazada', gap_vnd: 45000}, {platform: 'tiki', gap_vnd: 20000}]}), {now});
 assert.equal(n.lever, 'so_sanh'); assert.equal(n.text, 'Rẻ hơn Tiki 20.000đ'); assert.equal(n.value, 20000);
 assert.equal(honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}]}), {now}), null);
 assert.equal(honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 5000}, {platform: 'lazada', gap_vnd: 0}]}), {now}), null);
});
test('lever 5: coupon saving must match the real difference', () => {
 const n = honestNudge(deal({price_after_coupon: 170000, saving_vnd: 30000}), {now});
 assert.equal(n.lever, 'tranh_mat'); assert.equal(n.text, 'Bớt 30.000đ khi dùng mã');
 assert.equal(honestNudge(deal({price_after_coupon: 170000, saving_vnd: 99}), {now}), null);
 assert.equal(honestNudge(deal({price_after_coupon: 200000}), {now}), null);
});
test('two levers fire -> fixed priority wins, only one nudge', () => {
 const n = honestNudge(deal({sold: 500, price_after_coupon: 150000, price_history_summary: {position: 'thap_nhat', days_observed: 10}}), {now});
 assert.equal(n.lever, 'bang_chung_xa_hoi');
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 3}, sold: 500}), {now}).lever, 'khan_hiem_that');
});
test('expired nudge is dropped (observation older than 72h, coupon already ended)', () => {
 assert.equal(honestNudge(deal({observed_at: '2026-11-17T00:00:00Z', sold: 500}), {now}), null);
 assert.equal(honestNudge(deal({coupon: {expiresInHours: 3, expires_at: '2026-11-21T02:30:00Z'}}), {now}), null);
 assert.equal(honestNudge(deal({sold: 500}), {now: now}).valid_until, '2026-11-24T02:00:00.000Z');
});
test('never emits stock or countdown claims and needs observed_at', () => {
 for (const d of [deal({sold: 900}), deal({coupon: {expiresInHours: 2}}), deal({price_after_coupon: 100000})]) assert.doesNotMatch(honestNudge(d, {now}).text, /sắp hết hàng|đếm ngược|còn \d+ suất/iu);
 assert.equal(honestNudge({price: 1, sold: 500}, {now}), null);
});
test('report counts deals per lever and without nudge', () => {
 const r = nudgeReport([deal({sold: 500}), deal(), deal({price_after_coupon: 1}), deal({coupon: {expiresInHours: 5}})], {now});
 assert.deepEqual([r.total, r.none, r.byLever.bang_chung_xa_hoi, r.byLever.tranh_mat, r.byLever.khan_hiem_that], [4, 1, 1, 1, 1]);
 assert.deepEqual(Object.keys(r.byLever), [...NUDGE_LEVERS]);
});

test('TL-01 thời gian: giờ kiểm snapshot hợp lệ -> giữ nguồn và hạn 72 giờ', () => {
 const n = honestNudge({source: {checkedAt: '2026-11-21T02:00:00Z'}, sold: 100}, {now});
 assert.deepEqual(n, {lever: 'bang_chung_xa_hoi', text: 'Sàn ghi 100 lượt bán', field: 'sold', value: 100, valid_until: '2026-11-24T02:00:00.000Z'});
});
test('TL-01 thời gian: bản ghi hoặc giờ kiểm lỗi -> không có lời nhắc', () => {
 for (const input of [null, undefined, 0, '', [], deal({observed_at: undefined, sold: 100}), deal({observed_at: '2026-02-30T02:00:00Z', sold: 100})]) {
  assert.equal(honestNudge(input, {now}), null);
 }
});
test('TL-01 thời gian: đúng hạn 72 giờ -> loại, trước hạn một mili giây -> giữ', () => {
 checkExpiryBoundary(honestNudge);
});

test('TL-01 hạn mã: đúng 24 giờ -> giữ giá trị gốc và hạn nguồn', () => {
 const n = honestNudge(deal({coupon: {expiresInHours: 24, expires_at: '2026-11-22T02:00:00Z'}}), {now});
 assert.equal(n.value, 24);
 assert.equal(n.text, 'Mã hết hạn sau 24 giờ');
 assert.equal(n.valid_until, '2026-11-22T02:00:00.000Z');
});
test('TL-01 hạn mã: thiếu hoặc sai kiểu số giờ -> không có lời nhắc', () => {
 for (const hours of [undefined, null, '2', NaN, Infinity, -1, 0, 24.001]) {
  assert.equal(honestNudge(deal({coupon: {expiresInHours: hours}}), {now}), null);
 }
});
test('TL-01 hạn mã: đúng giờ hết hạn -> chuyển sang bằng chứng còn hạn', () => {
 const input = deal({coupon: {expiresInHours: 2, expires_at: new Date(now).toISOString()}, sold: 100});
 assert.equal(honestNudge(input, {now: now - 1}).lever, 'khan_hiem_that');
 assert.equal(honestNudge(input, {now}).lever, 'bang_chung_xa_hoi');
 assert.equal(honestNudge(deal({expiresInHours: 1.5}), {now}).field, 'expiresInHours');
});

test('TL-01 xã hội: đúng ngưỡng 100 lượt bán hoặc 50 đánh giá -> giữ nguyên số', () => {
 assert.equal(honestNudge(deal({sold: 100, rating_count: 50}), {now}).value, 100);
 const n = honestNudge(deal({sold: 99, rating_count: 50}), {now});
 assert.equal(n.field, 'rating_count');
 assert.equal(n.value, 50);
 assert.equal(n.text, 'Sàn ghi 50 lượt đánh giá');
});
test('TL-01 xã hội: số không nguyên hoặc không an toàn -> không có lời nhắc', () => {
 for (const value of [null, '100', 100.5, -1, 0, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal(honestNudge(deal({sold: value, rating_count: value}), {now}), null);
 }
});
test('TL-01 xã hội: lượt bán lỗi nhưng đánh giá đủ ngưỡng -> giữ nhánh đánh giá', () => {
 assert.equal(honestNudge(deal({sold: '100', rating_count: 50}), {now}).value, 50);
 assert.equal(honestNudge(deal({sold: 100, rating_count: 1000}), {now}).field, 'sold');
});

test('TL-01 neo giá: đúng bảy ngày quan sát -> lời nhắc có đúng số ngày', () => {
 const n = honestNudge(deal({price_history_summary: {position: 'thap_nhat', days_observed: 7}}), {now});
 assert.equal(n.lever, 'neo_gia');
 assert.equal(n.text, 'Thấp nhất trong 7 ngày qua');
 assert.equal(n.field, 'price_history_summary.position');
 assert.equal(n.value, 'thap_nhat');
});
test('TL-01 neo giá: thiếu vị trí hoặc số ngày hợp lệ -> không có lời nhắc', () => {
 for (const summary of [{}, {position: 'thap_nhat'}, {days_observed: 7}, {position: 'thap_nhat', days_observed: '7'}, {position: 'thap_nhat', days_observed: 7.5}, {position: 'thap_nhat', days_observed: 6}]) {
  assert.equal(honestNudge(deal({price_history_summary: summary}), {now}), null);
 }
});

test('TL-01 so sánh: tên sàn khác hoa thường và chênh một đồng -> chọn sàn kế tiếp', () => {
 const n = honestNudge(deal({same_product_offers: [{platform: 'SHOPEE', gap_vnd: 0}, {platform: 'tiktokshop', gap_vnd: 1}]}), {now});
 assert.equal(n.lever, 'so_sanh');
 assert.equal(n.text, 'Rẻ hơn TikTok Shop 1đ');
 assert.equal(n.value, 1);
});
test('TL-01 so sánh: trùng một sàn hoặc chỉ đồng giá -> không có lời nhắc', () => {
 for (const offers of [[], [{platform: 'shopee', gap_vnd: 0}, {platform: 'SHOPEE', gap_vnd: 100}], [{platform: 'shopee', gap_vnd: 0}, {platform: 'tiki', gap_vnd: 0}]]) {
  assert.equal(honestNudge(deal({same_product_offers: offers}), {now}), null);
 }
});
test('TL-01 so sánh: chênh lệch thiếu hoặc sai kiểu -> không có lời nhắc', () => {
 for (const offer of [null, {}, {platform: 'tiki'}, {gap_vnd: 100}, {platform: 'tiki', gap_vnd: '100'}, {platform: 'tiki', gap_vnd: 1.5}]) {
  assert.equal(honestNudge(deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}, offer]}), {now}), null);
 }
});

test('TL-01 tiết kiệm: giá snapshot và chênh một đồng -> tính đúng số tiền', () => {
 const n = honestNudge({observed_at: '2026-11-21T02:00:00Z', priceVnd: 200000, price_after_coupon: 199999, saving_vnd: 1}, {now});
 assert.equal(n.lever, 'tranh_mat');
 assert.equal(n.value, 1);
 assert.equal(n.text, 'Bớt 1đ khi dùng mã');
 assert.equal(n.field, 'price_after_coupon');
});
test('TL-01 tiết kiệm: thiếu hoặc sai kiểu giá -> không có lời nhắc', () => {
 for (const extra of [{price: undefined, price_after_coupon: 100000}, {price_after_coupon: null}, {price_after_coupon: '100000'}, {price_after_coupon: 100000.5}, {price: '200000', price_after_coupon: 100000}, {price_after_coupon: 200001}]) {
  assert.equal(honestNudge(deal(extra), {now}), null);
 }
});
test('TL-01 tiết kiệm: mã hết hạn đúng ranh giới -> loại lời nhắc tiết kiệm', () => {
 const input = deal({price_after_coupon: 170000, coupon_expires_at: new Date(now).toISOString()});
 assert.equal(honestNudge(input, {now: now - 1}).value, 30000);
 assert.equal(honestNudge(input, {now}), null);
});

test('TL-01 ưu tiên: lần lượt bỏ bằng chứng -> đủ năm đòn bẩy đúng thứ tự', () => {
 const input = deal({coupon: {expiresInHours: 5}, sold: 100,
  price_history_summary: {position: 'thap_nhat', days_observed: 7},
  same_product_offers: [{platform: 'shopee', gap_vnd: 0}, {platform: 'tiki', gap_vnd: 20000}], price_after_coupon: 170000});
 const fields = ['coupon', 'sold', 'price_history_summary', 'same_product_offers', 'price_after_coupon'];
 for (const [index, lever] of NUDGE_LEVERS.entries()) {
  assert.equal(honestNudge(input, {now}).lever, lever);
  delete input[fields[index]];
 }
 assert.equal(honestNudge(input, {now}), null);
});
test('TL-01 bất biến: chọn và thống kê -> không đổi dữ liệu đầu vào', () => {
 const input = deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}, {platform: 'tiki', gap_vnd: 20000}, {platform: 'lazada', gap_vnd: 10000}]});
 const before = structuredClone(input);
 assert.equal(honestNudge(input, {now}).value, 10000);
 assert.equal(nudgeReport([input], {now}).byLever.so_sanh, 1);
 assert.deepEqual(input, before);
});
test('TL-01 báo cáo: không có bản ghi -> mọi bộ đếm bằng không', () => {
 const r = nudgeReport([], {now});
 assert.equal(r.total, 0);
 assert.equal(r.none, 0);
 assert.deepEqual(Object.values(r.byLever), NUDGE_LEVERS.map(() => 0));
});
test('TL-01 báo cáo: hai mươi bản ghi thiếu giờ kiểm -> đếm đủ bản ghi không có lời nhắc', () => {
 const inputs = Array.from({length: 20}, () => ({sold: 100}));
 const r = nudgeReport(inputs, {now});
 assert.equal(r.none, inputs.length);
 assert.equal(r.total, r.none);
 assert.equal(Object.values(r.byLever).reduce((a, b) => a + b, 0), 0);
});
test('TL-01 báo cáo: nhiều bản ghi lỗi trước bản ghi tốt -> vẫn xử lý đủ năm đòn bẩy', () => {
 const invalid = Array.from({length: 20}, () => null);
 const valid = [deal({coupon: {expiresInHours: 5}}), deal({sold: 100}),
  deal({price_history_summary: {position: 'thap_nhat', days_observed: 7}}),
  deal({same_product_offers: [{platform: 'shopee', gap_vnd: 0}, {platform: 'tiki', gap_vnd: 1}]}), deal({price_after_coupon: 199999})];
 const r = nudgeReport([...invalid, ...valid], {now});
 assert.equal(r.none, invalid.length);
 assert.equal(r.total - r.none, valid.length);
 assert.deepEqual(Object.values(r.byLever), NUDGE_LEVERS.map(() => 1));
 assert.equal(Object.values(r.byLever).reduce((a, b) => a + b, r.none), r.total);
});
test('TL-01 phát hiện lỗi: nới hạn hết hiệu lực -> phép kiểm ranh giới thất bại', async () => {
 const original = await readFile(new URL('../lib/honest-nudge.mjs', import.meta.url), 'utf8');
 const mutated = original.replace('c.valid_until > now', 'c.valid_until >= now');
 assert.notEqual(mutated, original);
 const source = mutated.replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 const copy = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 assert.throws(() => checkExpiryBoundary(copy.honestNudge), assert.AssertionError);
});

function checkReportConservation(report) {
 assert.equal(Object.values(report.byLever).reduce((sum, count) => sum + count, report.none), report.total);
}

test('TL-01 báo cáo: đủ năm đòn bẩy cùng mã định danh và hai bản ghi không đạt -> đếm từng bản ghi', () => {
 const common = {id: 'fixture-trung', source: 'fixture'};
 const inputs = [deal({...common, coupon: {expiresInHours: 5}}), deal({...common, sold: 100}),
  deal({...common, price_history_summary: {position: 'thap_nhat', days_observed: 7}}),
  deal({...common, same_product_offers: [{platform: 'shopee', gap_vnd: 0}, {platform: 'tiki', gap_vnd: 1}]}),
  deal({...common, price_after_coupon: 199999}), deal(common),
  deal({...common, observed_at: '2026-11-17T02:00:00Z', sold: 100})];
 const report = nudgeReport(inputs, {now});
 assert.equal(report.total, inputs.length);
 assert.equal(report.none, 2);
 assert.deepEqual(report.byLever, {khan_hiem_that: 1, bang_chung_xa_hoi: 1, neo_gia: 1, so_sanh: 1, tranh_mat: 1});
 checkReportConservation(report);
});

test('TL-01 báo cáo: mã chạm hạn rồi nguồn chạm 72 giờ -> chuyển nhóm và loại đúng ranh giới', () => {
 const input = deal({source: 'fixture', sold: 100, coupon: {expiresInHours: 2, expires_at: new Date(now).toISOString()}});
 const before = nudgeReport([input], {now: now - 1});
 assert.deepEqual(before.byLever, {khan_hiem_that: 1, bang_chung_xa_hoi: 0, neo_gia: 0, so_sanh: 0, tranh_mat: 0});
 const at = nudgeReport([input], {now});
 assert.deepEqual(at.byLever, {khan_hiem_that: 0, bang_chung_xa_hoi: 1, neo_gia: 0, so_sanh: 0, tranh_mat: 0});
 const end = Date.parse(input.observed_at) + 72 * 3600000;
 assert.deepEqual(nudgeReport([input], {now: end - 1}), at);
 const expired = nudgeReport([input], {now: end});
 assert.equal(expired.none, 1);
 assert.deepEqual(Object.values(expired.byLever), NUDGE_LEVERS.map(() => 0));
 for (const report of [before, at, expired]) checkReportConservation(report);
});

test('TL-01 báo cáo tải: một nghìn bản ghi thiếu giờ kiểm trước bản ghi hợp lệ -> không bỏ bản ghi cuối', () => {
 const invalid = Array.from({length: 1000}, () => ({source: 'fixture', sold: 100}));
 const valid = deal({source: 'fixture', rating_count: 50});
 const report = nudgeReport([...invalid, valid], {now});
 assert.equal(report.total, invalid.length + 1);
 assert.equal(report.none, invalid.length);
 assert.deepEqual(report.byLever, {khan_hiem_that: 0, bang_chung_xa_hoi: 1, neo_gia: 0, so_sanh: 0, tranh_mat: 0});
 checkReportConservation(report);
});

test('TL-01 báo cáo phát hiện lỗi: tăng bộ đếm hai lần -> phép kiểm tổng thất bại', async () => {
 const original = await readFile(new URL('../lib/honest-nudge.mjs', import.meta.url), 'utf8');
 const mutated = original.replace('byLever[n.lever]++', 'byLever[n.lever] += 2');
 assert.notEqual(mutated, original);
 const source = mutated.replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 const copy = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 assert.throws(() => checkReportConservation(copy.nudgeReport([deal({source: 'fixture', sold: 100})], {now})), assert.AssertionError);
});
