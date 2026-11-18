import assert from 'node:assert/strict';
import {test} from 'node:test';
import {shortenEventTitle} from '../lib/event-title.mjs';
import {titleShortGate} from '../lib/title-shortener.mjs';

const cases = [
 ['Cuộc thi “Dệt ánh sáng 2026”: Sáng tạo từ di sản đèn lồng Hội An', 'Cuộc thi “Dệt ánh sáng 2026”'],
 ['Lễ hội Đèn lồng Quốc tế Hội An 2026: Hẹn nhau giữa sắc màu di sản', 'Lễ hội Đèn lồng Quốc tế Hội An 2026'],
 ['Hội An cuối năm 2026 – Trải nghiệm di sản từ bảo tàng đến phố cổ', 'Hội An cuối năm 2026'],
 ['Đà Nẵng miễn phí vé tham quan các bảo tàng nhân Ngày Văn hóa Việt Nam 24/11/2026', 'Đà Nẵng miễn phí vé tham quan các bảo tàng'],
 ['Trưng bày tác phẩm mỹ thuật do Hội Mỹ thuật Việt Nam chuyển giao năm 2026 tại Bảo tàng Mỹ thuật Đà Nẵng', 'Trưng bày tác phẩm mỹ thuật']
];
test('event short title: cut at the headline, literal words only, no dangling connector', () => {
 for (const [title, expected] of cases) {
  const short = shortenEventTitle(title);
  assert.equal(short, expected);
  assert.ok(titleShortGate(title, short), title);
  assert.ok(short.length <= 52);
 }
});
test('event short title: short titles stay as they are, unbalanced quotes are never produced', () => {
 assert.equal(shortenEventTitle('Khám phá văn hóa Xơ Đăng'), undefined);
 assert.equal(shortenEventTitle(''), undefined);
 assert.equal(shortenEventTitle(null), undefined);
 const long = 'Chương trình “Di sản văn hóa Đà Nẵng – Mạch nguồn và dòng chảy” tại Bảo tàng Đà Nẵng – Cơ sở 2';
 const short = shortenEventTitle(long);
 if (short) assert.equal((short.match(/“/g) ?? []).length, (short.match(/”/g) ?? []).length);
});