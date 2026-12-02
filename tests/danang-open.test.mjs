// tests/danang-open.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isOpenAt,
  vnParts,
  trangThaiTuPhieu,
  phieuQuaHan,
} from '../lib/danang-open.mjs';

const P = (d, o, c, dc = d) => ({ open: { day: d, time: o }, close: { day: dc, time: c } });
const vn = (s) => new Date(s + '+07:00');

// Quán nhậu 18:00–02:00 mọi ngày
const quanDem = { periods: [0, 1, 2, 3, 4, 5, 6].map((d) => P(d, '1800', '0200', (d + 1) % 7)) };
// Cơm trưa T2–T7 10:00–14:00, nghỉ Chủ nhật
const comTrua = { periods: [1, 2, 3, 4, 5, 6].map((d) => P(d, '1000', '1400')) };
// Hai ca: 07:00–11:00 và 16:00–21:00
const haiCa = { periods: [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [P(d, '0700', '1100'), P(d, '1600', '2100')]) };
// Mở 24/7 (Google: một ca không có close)
const suot = { periods: [{ open: { day: 0, time: '0000' } }] };

// --- 20 ca gốc isOpenAt theo đặc tả B8 ---
test('01 qua đêm: T7 01:00 mở (nhập giờ UTC 18:00 thứ 6)', () =>
  assert.equal(isOpenAt(quanDem, new Date('2026-12-04T18:00:00Z')), true));
test('02 qua đêm: T7 01:59 mở', () =>
  assert.equal(isOpenAt(quanDem, vn('2026-12-05T01:59:00')), true));
test('03 qua đêm: T7 02:00 đã đóng', () =>
  assert.equal(isOpenAt(quanDem, vn('2026-12-05T02:00:00')), false));
test('04 trước ca: T6 17:59 đóng', () =>
  assert.equal(isOpenAt(quanDem, vn('2026-12-04T17:59:00')), false));
test('05 đầu ca: T6 18:00 mở', () =>
  assert.equal(isOpenAt(quanDem, vn('2026-12-04T18:00:00')), true));
test('06 qua tuần: CN 00:00 mở nhờ ca T7', () =>
  assert.equal(isOpenAt(quanDem, vn('2026-12-06T00:00:00')), true));
test('07 giữa ca: T3 12:00 mở', () =>
  assert.equal(isOpenAt(comTrua, vn('2026-12-01T12:00:00')), true));
test('08 trước giờ mở: T3 09:59 đóng', () =>
  assert.equal(isOpenAt(comTrua, vn('2026-12-01T09:59:00')), false));
test('09 đúng giờ đóng: T3 14:00 đóng', () =>
  assert.equal(isOpenAt(comTrua, vn('2026-12-01T14:00:00')), false));
test('10 ngày nghỉ: CN 12:00 đóng', () =>
  assert.equal(isOpenAt(comTrua, vn('2026-12-06T12:00:00')), false));
test('11 hai ca: 13:00 nghỉ giữa ca', () =>
  assert.equal(isOpenAt(haiCa, vn('2026-12-01T13:00:00')), false));
test('12 hai ca: 16:00 mở ca chiều', () =>
  assert.equal(isOpenAt(haiCa, vn('2026-12-01T16:00:00')), true));
test('13 mở 24/7: T4 03:30 mở', () =>
  assert.equal(isOpenAt(suot, vn('2026-12-02T03:30:00')), true));
test('14 không có periods: đóng', () =>
  assert.equal(isOpenAt({ periods: [] }, vn('2026-12-01T12:00:00')), false));

const leDong = { ...comTrua, ngoai_le: [{ ngay: '2026-12-25', dong: true }] };
test('15 ngoại lệ đóng: T6 25/12 12:00 đóng dù lịch thường mở', () =>
  assert.equal(isOpenAt(leDong, vn('2026-12-25T12:00:00')), false));
test('16 ngoại lệ không ảnh hưởng ngày khác: T6 18/12 12:00 mở', () =>
  assert.equal(isOpenAt(leDong, vn('2026-12-18T12:00:00')), true));

const leGio = { ...comTrua, ngoai_le: [{ ngay: '2027-01-01', khoang: [{ mo: '1600', dong: '2000' }] }] };
test('17 ngoại lệ đổi giờ: 01/01/2027 12:00 đóng', () =>
  assert.equal(isOpenAt(leGio, vn('2027-01-01T12:00:00')), false));
test('18 ngoại lệ đổi giờ: 01/01/2027 17:00 mở', () =>
  assert.equal(isOpenAt(leGio, vn('2027-01-01T17:00:00')), true));

const demLeDong = { ...quanDem, ngoai_le: [{ ngay: '2026-12-05', dong: true }] };
test('19 ngoại lệ T7 đóng: 01:00 sáng T7 vẫn mở nhờ ca thứ 6', () =>
  assert.equal(isOpenAt(demLeDong, vn('2026-12-05T01:00:00')), true));
test('20 ngoại lệ T7 đóng: 19:00 tối T7 đóng', () =>
  assert.equal(isOpenAt(demLeDong, vn('2026-12-05T19:00:00')), false));

// --- 4 ca bổ sung biên 00:00 / 23:59 / +07:00 và an toàn dữ liệu thiếu/null ---
const denNuaDem = { periods: [0, 1, 2, 3, 4, 5, 6].map((d) => P(d, '1800', '0000', (d + 1) % 7)) };
test('21 biên 23:59 và 00:00 theo UTC -> VN (+07:00)', () => {
  const truocNuaDem = new Date('2026-12-04T16:59:59Z'); // 2026-12-04 23:59:59 +07:00
  const dungNuaDem = new Date('2026-12-04T17:00:00Z');  // 2026-12-05 00:00:00 +07:00
  assert.deepEqual(vnParts(truocNuaDem), { ymd: '2026-12-04', day: 5, min: 1439 });
  assert.deepEqual(vnParts(dungNuaDem), { ymd: '2026-12-05', day: 6, min: 0 });
  assert.equal(isOpenAt(denNuaDem, truocNuaDem), true);
  assert.equal(isOpenAt(denNuaDem, dungNuaDem), false);
});

test('22 chấp nhận mốc thời gian dạng số ms và chuỗi ISO', () => {
  assert.equal(isOpenAt(quanDem, Date.parse('2026-12-04T18:00:00Z')), true);
  assert.equal(isOpenAt(quanDem, '2026-12-04T19:00:00Z'), false);
});

test('23 dữ liệu thiếu, null hoặc phần tử lỗi không văng ngoại lệ', () => {
  const t = vn('2026-12-01T12:00:00');
  assert.equal(isOpenAt(null, t), false);
  assert.equal(isOpenAt(undefined, t), false);
  assert.equal(isOpenAt({}, t), false);
  assert.equal(isOpenAt(comTrua, null), false);
  assert.equal(isOpenAt(comTrua, 'khong-hop-le'), false);
  assert.equal(
    isOpenAt({ periods: [null, { open: null }, { open: { day: 2, time: '9999' } }], ngoai_le: [null] }, t),
    false,
  );
});

test('24 quán mở 24/7 vẫn đóng khi có ngoại lệ ngày lễ', () => {
  const suotLeDong = { ...suot, ngoai_le: [{ ngay: '2026-12-25', dong: true }] };
  assert.equal(isOpenAt(suotLeDong, vn('2026-12-25T12:00:00')), false);
  assert.equal(isOpenAt(suotLeDong, vn('2026-12-26T00:00:00')), true);
});

// --- 6 ca luật "Báo sai" theo đặc tả B8 ---
test('25 báo sai: không có phiếu hoặc đầu vào rỗng -> binh_thuong', () => {
  assert.equal(trangThaiTuPhieu([]), 'binh_thuong');
  assert.equal(trangThaiTuPhieu(null), 'binh_thuong');
  assert.equal(trangThaiTuPhieu(undefined), 'binh_thuong');
});

test('26 báo sai: 1 phiếu mở -> hang_kiem', () => {
  const reports = [
    { venue_id: 'dn-1', user_hash: 'u1', loai: 'dong_cua', ts: '2026-12-01T10:00:00Z', xu_ly: '' },
  ];
  assert.equal(trangThaiTuPhieu(reports), 'hang_kiem');
});

test('27 báo sai: 2 phiếu mở từ 2 user_hash khác nhau -> an', () => {
  const reports = [
    { venue_id: 'dn-1', user_hash: 'u1', loai: 'dong_cua', ts: '2026-12-01T10:00:00Z', xu_ly: '' },
    { venue_id: 'dn-1', user_hash: 'u2', loai: 'sai_gio', ts: '2026-12-01T11:00:00Z', xu_ly: null },
  ];
  assert.equal(trangThaiTuPhieu(reports), 'an');
});

test('28 báo sai: 2 phiếu từ cùng 1 user_hash hoặc cùng thiếu user_hash -> hang_kiem', () => {
  const cungNguoi = [
    { venue_id: 'dn-1', user_hash: 'u1', loai: 'dong_cua', ts: '2026-12-01T10:00:00Z', xu_ly: '' },
    { venue_id: 'dn-1', user_hash: 'u1', loai: 'sai_gio', ts: '2026-12-01T10:05:00Z', xu_ly: '' },
  ];
  const thieuHash = [
    { venue_id: 'dn-1', user_hash: '', loai: 'dong_cua', ts: '2026-12-01T10:00:00Z', xu_ly: '' },
    { venue_id: 'dn-1', user_hash: null, loai: 'sai_gio', ts: '2026-12-01T10:05:00Z', xu_ly: '' },
  ];
  assert.equal(trangThaiTuPhieu(cungNguoi), 'hang_kiem');
  assert.equal(trangThaiTuPhieu(thieuHash), 'hang_kiem');
});

test('29 báo sai: 2 phiếu nhưng 1 phiếu đã xac_minh_quan -> hang_kiem', () => {
  const reports = [
    { venue_id: 'dn-1', user_hash: 'u1', loai: 'dong_cua', ts: '2026-12-01T10:00:00Z', xu_ly: 'xac_minh_quan' },
    { venue_id: 'dn-1', user_hash: 'u2', loai: 'sai_gio', ts: '2026-12-01T11:00:00Z', xu_ly: '' },
  ];
  assert.equal(trangThaiTuPhieu(reports), 'hang_kiem');
});

test('30 báo sai: phieuQuaHan trả phiếu mở > 48 giờ, bỏ qua <= 48 giờ, đã xử lý hoặc thiếu ts', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const reports = [
    { venue_id: 'dn-1', user_hash: 'u_49h', loai: 'dong_cua', ts: '2026-12-01T11:00:00Z', xu_ly: '' },
    { venue_id: 'dn-1', user_hash: 'u_48h', loai: 'sai_gio', ts: '2026-12-01T12:00:00Z', xu_ly: '' },
    { venue_id: 'dn-1', user_hash: 'u_da_xu_ly', loai: 'dong_cua', ts: '2026-12-01T09:00:00Z', xu_ly: 'xac_minh_quan' },
    { venue_id: 'dn-1', user_hash: 'u_thieu_ts', loai: 'sai_gio', ts: null, xu_ly: '' },
  ];
  const quaHan = phieuQuaHan(reports, now);
  assert.equal(quaHan.length, 1);
  assert.equal(quaHan[0].user_hash, 'u_49h');
  assert.deepEqual(phieuQuaHan(null, now), []);
});
