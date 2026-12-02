// tests/danang-open-adapter.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateVenuesOpenState,
  annotateVenueOpenState,
} from '../lib/danang-open-adapter.mjs';

const P = (d, o, c, dc = d) => ({ open: { day: d, time: o }, close: { day: dc, time: c } });
const vnMs = (s) => Date.parse(`${s}+07:00`);

// Quán đêm 18:00–02:00 mọi ngày
const quanDem = {
  id: 'dn-dem',
  name: 'Quán đêm Hải Châu',
  periods: [0, 1, 2, 3, 4, 5, 6].map((d) => P(d, '1800', '0200', (d + 1) % 7)),
};

// Cơm trưa T2–T7 10:00–14:00, nghỉ Chủ nhật
const comTrua = {
  id: 'dn-trua',
  name: 'Cơm trưa Sơn Trà',
  periods: [1, 2, 3, 4, 5, 6].map((d) => P(d, '1000', '1400')),
};

// Hai ca: 07:00–11:00 và 16:00–21:00
const haiCa = {
  id: 'dn-haica',
  name: 'Mì Quảng hai ca',
  periods: [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [P(d, '0700', '1100'), P(d, '1600', '2100')]),
};

// Mở 24/7 kiểu Google Places
const suot247 = {
  id: 'dn-247',
  name: 'Cà phê 24/7',
  periods: [{ open: { day: 0, time: '0000' } }],
};

// Đóng đúng nửa đêm 18:00–00:00
const denNuaDem = {
  id: 'dn-00h',
  name: 'Bánh tráng đêm',
  periods: [0, 1, 2, 3, 4, 5, 6].map((d) => P(d, '1800', '0000', (d + 1) % 7)),
};

test('01 đang mở trong ca thường trả Đang mở · tới HH:MM', () => {
  const [v] = annotateVenuesOpenState([comTrua], vnMs('2026-12-01T12:00:00'));
  assert.equal(v.is_open, true);
  assert.equal(v.open_state, 'open');
  assert.equal(v.closing_soon, false);
  assert.equal(v.open_label, 'Đang mở · tới 14:00');
});

test('02 sắp đóng trong 30 phút cuối trả Sắp đóng · tới HH:MM', () => {
  const [v] = annotateVenuesOpenState([comTrua], vnMs('2026-12-01T13:40:00'));
  assert.equal(v.is_open, true);
  assert.equal(v.open_state, 'closing_soon');
  assert.equal(v.closing_soon, true);
  assert.equal(v.open_label, 'Sắp đóng · tới 14:00');
});

test('03 biên sắp đóng 31 phút (đang mở) và 30 phút (sắp đóng)', () => {
  const [mo] = annotateVenuesOpenState([comTrua], vnMs('2026-12-01T13:29:00'));
  const [sap] = annotateVenuesOpenState([comTrua], vnMs('2026-12-01T13:30:00'));
  assert.equal(mo.open_state, 'open');
  assert.equal(mo.open_label, 'Đang mở · tới 14:00');
  assert.equal(sap.open_state, 'closing_soon');
  assert.equal(sap.open_label, 'Sắp đóng · tới 14:00');
});

test('04 qua nửa đêm lúc 23:30 (+07:00, truyền bằng UTC 16:30Z)', () => {
  const utcMs = Date.parse('2026-12-04T16:30:00Z'); // 2026-12-04 23:30 +07:00
  const [v] = annotateVenuesOpenState([quanDem], utcMs);
  assert.equal(v.is_open, true);
  assert.equal(v.open_state, 'open');
  assert.equal(v.open_label, 'Đang mở · tới 02:00');
});

test('05 qua nửa đêm lúc 00:30 (+07:00, truyền bằng UTC 17:30Z ngày hôm trước)', () => {
  const utcMs = Date.parse('2026-12-04T17:30:00Z'); // 2026-12-05 00:30 +07:00
  const [v] = annotateVenuesOpenState([quanDem], utcMs);
  assert.equal(v.is_open, true);
  assert.equal(v.open_state, 'open');
  assert.equal(v.open_label, 'Đang mở · tới 02:00');
});

test('06 qua nửa đêm sắp đóng lúc 01:40 và đã đóng lúc 02:00 (+07:00)', () => {
  const [sap] = annotateVenuesOpenState([quanDem], Date.parse('2026-12-04T18:40:00Z'));
  const [dong] = annotateVenuesOpenState([quanDem], Date.parse('2026-12-04T19:00:00Z'));
  assert.equal(sap.open_state, 'closing_soon');
  assert.equal(sap.open_label, 'Sắp đóng · tới 02:00');
  assert.equal(dong.is_open, false);
  assert.equal(dong.open_state, 'closed');
  assert.equal(dong.open_label, 'Đóng cửa · mở 18:00');
});

test('07 ranh giới cuối tuần T7 sang CN 00:30 vẫn mở nhờ ca T7', () => {
  const utcMs = Date.parse('2026-12-05T17:30:00Z'); // CN 2026-12-06 00:30 +07:00
  const [v] = annotateVenuesOpenState([quanDem], utcMs);
  assert.equal(v.is_open, true);
  assert.equal(v.open_label, 'Đang mở · tới 02:00');
});

test('08 ranh giới 23:59 và 00:00 theo +07:00 cho quán đóng 00:00', () => {
  const [truoc] = annotateVenuesOpenState([denNuaDem], Date.parse('2026-12-04T16:59:00Z'));
  const [dung] = annotateVenuesOpenState([denNuaDem], Date.parse('2026-12-04T17:00:00Z'));
  assert.equal(truoc.is_open, true);
  assert.equal(truoc.open_state, 'closing_soon');
  assert.equal(truoc.open_label, 'Sắp đóng · tới 00:00');
  assert.equal(dung.is_open, false);
  assert.equal(dung.open_label, 'Đóng cửa · mở 18:00');
});

test('09 quán hai ca: nghỉ giữa ca và trước ca sáng trả Đóng cửa · mở HH:MM', () => {
  const [truocSang] = annotateVenuesOpenState([haiCa], vnMs('2026-12-01T06:00:00'));
  const [giuaCa] = annotateVenuesOpenState([haiCa], vnMs('2026-12-01T13:00:00'));
  assert.equal(truocSang.is_open, false);
  assert.equal(truocSang.open_label, 'Đóng cửa · mở 07:00');
  assert.equal(giuaCa.is_open, false);
  assert.equal(giuaCa.open_label, 'Đóng cửa · mở 16:00');
});

test('10 ngày nghỉ hàng tuần: CN trả mở ngày mai, chiều T7 trả mở T2', () => {
  const [cn] = annotateVenuesOpenState([comTrua], vnMs('2026-12-06T12:00:00'));
  const [t7Chieu] = annotateVenuesOpenState([comTrua], vnMs('2026-12-05T15:00:00'));
  assert.equal(cn.is_open, false);
  assert.equal(cn.open_label, 'Đóng cửa · mở 10:00 ngày mai');
  assert.equal(t7Chieu.is_open, false);
  assert.equal(t7Chieu.open_label, 'Đóng cửa · mở 10:00 T2');
});

test('11 ngoại lệ ngày lễ đóng và ngoại lệ đổi giờ trong ngày', () => {
  const leDong = { ...comTrua, ngoai_le: [{ ngay: '2026-12-25', dong: true }] };
  const leGio = { ...comTrua, ngoai_le: [{ ngay: '2027-01-01', khoang: [{ mo: '1600', dong: '2000' }] }] };
  const [vDong] = annotateVenuesOpenState([leDong], vnMs('2026-12-25T12:00:00'));
  const [vCho] = annotateVenuesOpenState([leGio], vnMs('2027-01-01T12:00:00'));
  const [vMo] = annotateVenuesOpenState([leGio], vnMs('2027-01-01T17:00:00'));
  assert.equal(vDong.is_open, false);
  assert.equal(vDong.open_label, 'Đóng cửa · mở 10:00 ngày mai');
  assert.equal(vCho.is_open, false);
  assert.equal(vCho.open_label, 'Đóng cửa · mở 16:00');
  assert.equal(vMo.is_open, true);
  assert.equal(vMo.open_label, 'Đang mở · tới 20:00');
});

test('12 ngoại lệ T7 đóng nhưng 00:30 sáng T7 vẫn mở nhờ ca T6', () => {
  const demLe = { ...quanDem, ngoai_le: [{ ngay: '2026-12-05', dong: true }] };
  const [sang] = annotateVenuesOpenState([demLe], vnMs('2026-12-05T00:30:00'));
  const [toi] = annotateVenuesOpenState([demLe], vnMs('2026-12-05T19:00:00'));
  assert.equal(sang.is_open, true);
  assert.equal(sang.open_label, 'Đang mở · tới 02:00');
  assert.equal(toi.is_open, false);
  assert.equal(toi.open_label, 'Đóng cửa · mở 18:00 ngày mai');
});

test('13 mở 24/7 và 24/7 sắp đóng trước ngày lễ', () => {
  const [vThuong] = annotateVenuesOpenState([suot247], vnMs('2026-12-02T03:30:00'));
  const suotLe = { ...suot247, ngoai_le: [{ ngay: '2026-12-25', dong: true }] };
  const [vTruocLe] = annotateVenuesOpenState([suotLe], vnMs('2026-12-24T23:40:00'));
  const [vTrongLe] = annotateVenuesOpenState([suotLe], vnMs('2026-12-25T12:00:00'));
  assert.equal(vThuong.is_open, true);
  assert.equal(vThuong.open_label, 'Đang mở · 24/7');
  assert.equal(vTruocLe.is_open, true);
  assert.equal(vTruocLe.open_state, 'closing_soon');
  assert.equal(vTruocLe.open_label, 'Sắp đóng · tới 00:00');
  assert.equal(vTrongLe.is_open, false);
  assert.equal(vTrongLe.open_label, 'Đóng cửa · mở 00:00 ngày mai');
});

test('14 dữ liệu thiếu và open_label rỗng hoặc null trả nhãn an toàn', () => {
  const list = [
    { id: 'v1', periods: [], open_label: null },
    { id: 'v2', periods: null, open_label: '' },
    { id: 'v3', open_label: '   ' },
    { id: 'v4', periods: [{ open: { day: 2, time: '1000' } }], open_label: null },
    { id: 'v5', open_label: 'Mở theo mùa!' },
    { id: 'v6', open_label: 'Nhận hoa hồng 10%' },
  ];
  const out = annotateVenuesOpenState(list, vnMs('2026-12-01T12:00:00'));
  assert.equal(out.length, 6);
  for (const idx of [0, 1, 2, 3, 5]) {
    assert.equal(out[idx].is_open, null);
    assert.equal(out[idx].open_state, 'unknown');
    assert.equal(out[idx].open_label, 'Chưa rõ giờ mở cửa');
  }
  assert.equal(out[4].open_state, 'unknown');
  assert.equal(out[4].open_label, 'Mở theo mùa');
});

test('15 đầu vào không hợp lệ (venues rỗng/null, phần tử null, nowMs lỗi/1e20) không văng lỗi', () => {
  assert.deepEqual(annotateVenuesOpenState(null, vnMs('2026-12-01T12:00:00')), []);
  assert.deepEqual(annotateVenuesOpenState(undefined, vnMs('2026-12-01T12:00:00')), []);
  const mixed = annotateVenuesOpenState([null, comTrua, undefined], vnMs('2026-12-01T12:00:00'));
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].open_label, 'Đang mở · tới 14:00');

  const badNull = annotateVenueOpenState(comTrua, null);
  const badHuge = annotateVenueOpenState(comTrua, 1e20);
  assert.equal(badNull.is_open, null);
  assert.equal(badNull.open_state, 'unknown');
  assert.equal(badNull.open_label, 'Chưa rõ giờ mở cửa');
  assert.equal(badHuge.open_state, 'unknown');
  assert.equal(badHuge.open_label, 'Chưa rõ giờ mở cửa');
});

test('16 hàm thuần không đột biến đầu vào và mọi nhãn không có dấu chấm than hoặc từ cấm', () => {
  const input = [
    { ...comTrua, open_label: null },
    { ...quanDem, open_label: '' },
    { id: 'dn-empty', open_label: null },
  ];
  const snapshot = structuredClone(input);
  const out = annotateVenuesOpenState(input, vnMs('2026-12-04T23:30:00'));
  assert.deepEqual(input, snapshot);
  assert.equal(out.length, 3);
  for (const v of out) {
    assert.equal(typeof v.open_label, 'string');
    assert.ok(v.open_label.length > 0);
    assert.equal(v.open_label.includes('!'), false);
    assert.equal(/hoa\s+hồng/i.test(v.open_label), false);
  }
});
