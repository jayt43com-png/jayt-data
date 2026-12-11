import test from 'node:test';
import assert from 'node:assert/strict';
import {lapBaoCao, hut} from '../scripts/bao-cao-sang.mjs';
import {xet} from '../scripts/bao-cao-sang-do.mjs';

const now = Date.parse('2026-12-12T01:15:00Z');
const so = {deal: {Shopee: 200, Lazada: 111, TikTok: 40, Tiki: 242, CellphoneS: 207}, dealSau30: {Shopee: 95, Lazada: 111, TikTok: 0, Tiki: 201, CellphoneS: 193}, ma: {Shopee: 148, Lazada: 12, TikTok: 7, Tiki: 22, CellphoneS: 18}, quan: 30};
const v = {
  now,
  khachThay: {verdict: 'FAIL', failed: ['deal-moi-san-100', 'ma-moi-san-10'], at: '2026-12-12T01:09:00Z', so},
  bam: [{kind: 'snap:deals', platform: 'shopee', clicks: 3}, {kind: 'snap', platform: 'Tiki', clicks: 2}],
  kenh: {telegram: 4, home: 1},
  nhom: {mainPass: 5, gate: {sach: {dat: false, phu: false}, 'hoc-tap-van-phong': {dat: false, phu: false}, 'cong-nghe-phu': {dat: false, phu: true}, 'an-vat-do-uong': {dat: true, phu: false}}},
  tuoiDeal: {Shopee: '2026-12-12T01:00:00Z', Tiki: '2026-12-11T20:15:00Z'},
  tuoiMa: {Shopee: '2026-12-11T22:15:00Z'},
  doDo: [{path: '.github/workflows/deal-floor-check.yml'}, {path: '.github/workflows/deal-floor-check.yml'}, {path: '.github/workflows/dao-keo-cloud.yml'}, {path: '.github/workflows/x.yml'}],
  chu: {'deal-floor-check.yml': ['đo sàn deal mỗi giờ', 'TĐH'], 'dao-keo-cloud.yml': ['đào kèo Đà Nẵng', 'M5']}
};

test('hụt ghi bằng lời và số, không mã máy', () => {
  assert.equal(hut(so), 'món giảm ≥ 30% Shopee 95, TikTok 0 (cần 100); mã TikTok 7 (cần 10)');
  const t = lapBaoCao(v);
  assert.doesNotMatch(t, /deal-moi-san|ma-moi-san|hoc-tap-van-phong|\.yml/);
});

test('đủ nguồn: ≤ 15 dòng, 4 mục, số đúng, không chữ cấm', () => {
  const t = lapBaoCao(v);
  assert.ok(t.split('\n').length <= 15);
  assert.match(t, /Hụt: món giảm ≥ 30% Shopee 95, TikTok 0 \(cần 100\); mã TikTok 7 \(cần 10\)/);
  assert.match(t, /Lượt bấm mua hôm qua 11\/12: 5 — Shopee 3 · Tiki 2/);
  assert.match(t, /Theo kênh: Telegram 4 · trang chủ 1; theo khối: kệ deal 3 · không gắn khối 2/);
  assert.match(t, /5\/8 đạt; chưa đạt: sách; học tập và văn phòng phẩm$/m, 'nhóm phụ công nghệ không tính');
  assert.match(t, /3 workflow đỏ trong 24 giờ \(4 lượt\); nhiều nhất: đo sàn deal mỗi giờ 2 lượt \(TĐH\), đào kèo Đà Nẵng 1 lượt \(M5\), x 1 lượt \(chưa có chủ\)/);
  assert.match(t, /Tuổi deal theo nguồn: Shopee 15 phút · Lazada \? · TikTok \? · Tiki 5 giờ/);
  assert.match(t, /Tuổi mã theo nguồn: Shopee 3 giờ/);
  assert.doesNotMatch(t, /hoa hồng/i);
});

test('thiếu nguồn: ghi "chưa có số", không bịa', () => {
  const t = lapBaoCao({now, khachThay: null, bam: null, kenh: null, nhom: null, tuoiDeal: null, tuoiMa: null, doDo: null});
  assert.equal((t.match(/chưa có số/g) || []).length, 6);
});

test('0 lượt bấm: nói rõ bộ đếm chưa ghi', () => {
  assert.match(lapBaoCao({...v, bam: [], kenh: null}), /: 0 \(bộ đếm chưa ghi.*\n   Theo kênh: chưa có số/);
});

test('bộ dò: khóa cũ > 26 giờ hoặc không gửi được -> lỗi', () => {
  assert.match(xet(null, now).loi, /chưa có khóa/);
  assert.match(xet({generated_at: '2026-12-10T22:00:00Z', payload: '{"gui":{"ok":true}}'}, now).loi, /cũ 27 giờ/);
  assert.match(xet({generated_at: '2026-12-12T01:13:00Z', payload: '{"gui":{"ok":false,"loi":"chat not found"}}'}, now).loi, /chat not found/);
  assert.equal(xet({generated_at: '2026-12-12T01:13:00Z', payload: '{"gui":{"ok":true}}'}, now).loi, null);
});
