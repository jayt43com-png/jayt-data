import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle } from '../lib/title-clean.mjs';
import { titleShortGate } from '../lib/title-shortener.mjs';

const cases = [
 ['Tiki: tên sản phẩm', 'Sách Nhà Giả Kim - Paulo Coelho', 'Sách Nhà Giả Kim - Paulo Coelho'],
 ['CellphoneS: tên điện thoại', 'Điện thoại iPhone 15 128GB', 'Điện thoại iPhone 15 128GB'],
 ['emoji: riêng', '🎁 Sách hay', 'Sách hay'],
 ['emoji: dính từ', '🎁Sách hay', 'hay'],
 ['emoji: toàn bộ', '🎁 ✨', null],
 ['dấu gạch: riêng', 'Áo | xanh', 'Áo xanh'],
 ['dấu gạch: dính từ', 'Áo|xanh đẹp', 'đẹp'],
 ['quảng cáo: nhập khẩu', 'Áo hàng nhập khẩu đẹp', 'Áo đẹp'],
 ['quảng cáo: chính hãng', 'Máy chính hãng 100% mới', 'Máy mới'],
 ['quảng cáo: giá sỉ', 'Áo giá sỉ xanh', 'Áo xanh'],
 ['quảng cáo: không khớp cụm', 'Áo nhập khẩu đẹp', 'Áo nhập khẩu đẹp'],
 ['lặp: liên tiếp', 'áo áo xanh', 'áo xanh'],
 ['lặp: không liên tiếp', 'áo xanh áo', 'áo xanh áo'],
 ['chữ hoa: toàn bộ', 'ĐIỆN THOẠI SAMSUNG A15', 'Điện Thoại Samsung A15'],
 ['chữ hoa: hỗn hợp', 'Điện thoại SAMSUNG A15', 'Điện thoại SAMSUNG A15'],
 ['thiếu: null', null, null],
 ['thiếu: số', 42, null],
 ['thiếu: khoảng trắng', '   ', null],
 ['giới hạn: đúng 60', 'a'.repeat(60), 'a'.repeat(60)],
 ['giới hạn: từ quá dài', 'a'.repeat(61), null],
 ['giới hạn: không cắt giữa từ', `${'a'.repeat(59)} bb`, 'a'.repeat(59)],
 ['giới hạn: chữ hoa 80', 'A'.repeat(80), `A${'a'.repeat(79)}`],
 ['giới hạn: chữ hoa quá 80', 'A'.repeat(81), null],
];
for (const [name, input, expected] of cases) test(name, () => {
 const actual = cleanTitle(input);
 assert.equal(actual, expected);
 if (actual && input !== input.toLocaleUpperCase('vi')) assert.equal(titleShortGate(input, actual), true);
});

test('đột biến: bỏ giới hạn độ dài -> kiểm thử bắt lỗi', async () => {
 const { readFile } = await import('node:fs/promises');
 const source = await readFile(new URL('../lib/title-clean.mjs', import.meta.url), 'utf8');
 const mutated = source.replace("'./title-shortener.mjs'", JSON.stringify(new URL('../lib/title-shortener.mjs', import.meta.url).href)).replace('(upper ? 80 : 60)', '(upper ? 81 : 60)');
 assert.notEqual(mutated, source);
 const { cleanTitle: broken } = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.notEqual(broken('A'.repeat(81)), null);
});
