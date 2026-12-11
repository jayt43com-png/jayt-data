import test from 'node:test';
import assert from 'node:assert/strict';
import {tongHop, bangTra, khoangGia} from '../scripts/nhu-cau.mjs';

const H = '0123456789abcdef01234567', H2 = 'abcdefabcdefabcdefabcdef';
const bang = bangTra({deals: [{goPath: '/go/snapshot-' + H, platform: 'Tiki', category: 'Sách', priceVnd: 41000, name: 'Sách A'}], ma: [{goPath: '/go/snapshot-' + H2, platform: 'shopee', title: 'Mã X'}]});

test('gộp theo ngày: sàn, loại, nhóm hàng, khoảng giá, top món', () => {
  const r = tongHop([
    {day: '2026-12-11', kind: 'snap:deals', item_id: 'snapshot-' + H, platform: 'tiki', clicks: 3},
    {day: '2026-12-11', kind: 'snap:vouchers', item_id: 'snapshot-' + H2, platform: 'shopee', clicks: 2},
    {day: '2026-12-11', kind: 'snap:danang', item_id: 'snapshot-ffffffffffffffffffffffff', platform: '', clicks: 1},
    {day: '2026-12-10', kind: 'snap', item_id: 'snapshot-' + H, platform: 'tiki', clicks: 9}
  ], bang, '2026-12-11');
  assert.equal(r.tong, 6);
  assert.deepEqual(r.theo_loai, {deal: 3, ma: 2, quan: 1});
  assert.equal(r.theo_san.Tiki, 3);
  assert.equal(r.theo_san.Shopee, 2);
  assert.deepEqual(r.theo_nhom, {'Sách': 3});
  assert.deepEqual(r.khoang_gia, {'<100k': 3});
  assert.equal(r.top_mon[0].luot, 3);
  assert.equal(r.chua_ro, 1);
});

test('khoảng giá', () => {
  assert.equal(khoangGia(99000), '<100k');
  assert.equal(khoangGia(1e6), '1tr-5tr');
  assert.equal(khoangGia(null), 'chua-ro');
});

test('không có định danh người dùng trong kết quả', () => {
  const r = tongHop([{day: 'd', kind: 'snap', item_id: 'snapshot-' + H, platform: 'tiki', clicks: 1}], bang, 'd');
  assert.doesNotMatch(JSON.stringify(r), /ip|user|visitor|session/i);
});
