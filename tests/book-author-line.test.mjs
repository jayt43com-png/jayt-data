import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookAuthorLine } from '../lib/book-author-line.mjs';

test('đầy đủ: metadata hợp lệ -> nối đúng thứ tự', () => assert.equal(bookAuthorLine({author:'Nguyễn Nhật Ánh', publisher:'NXB Trẻ', pageCount:274, coverType:'Bìa mềm'}), 'Nguyễn Nhật Ánh · NXB Trẻ · 274 trang · Bìa mềm'));
test('danh tính: chỉ tác giả -> giữ tác giả', () => assert.equal(bookAuthorLine({author:'An'}), 'An'));
test('danh tính: chỉ nhà xuất bản -> giữ nhà xuất bản', () => assert.equal(bookAuthorLine({publisher:'NXB Trẻ'}), 'NXB Trẻ'));
test('danh tính: thiếu cả hai -> null', () => assert.equal(bookAuthorLine({pageCount:1, coverType:'Bìa cứng'}), null));
test('danh tính: chuỗi trắng -> null', () => assert.equal(bookAuthorLine({author:' ', publisher:'\n'}), null));
test('đầu vào: null -> null', () => assert.equal(bookAuthorLine(null), null));
test('số trang: số nguyên dương nhỏ nhất -> hiển thị', () => assert.equal(bookAuthorLine({author:'An', pageCount:1}), 'An · 1 trang'));
test('số trang: bằng không -> bỏ', () => assert.equal(bookAuthorLine({author:'An', pageCount:0}), 'An'));
test('số trang: âm -> bỏ', () => assert.equal(bookAuthorLine({author:'An', pageCount:-1}), 'An'));
test('số trang: phân số -> bỏ', () => assert.equal(bookAuthorLine({author:'An', pageCount:2.5}), 'An'));
test('số trang: chuỗi số -> bỏ', () => assert.equal(bookAuthorLine({author:'An', pageCount:'274'}), 'An'));
test('chữ: khoảng trắng thừa -> chuẩn hóa', () => assert.equal(bookAuthorLine({author:'  Nguyễn   An ', coverType:' Bìa  mềm '}), 'Nguyễn An · Bìa mềm'));
test('độ dài: đúng 90 ký tự -> giữ nguyên', () => assert.equal(bookAuthorLine({author:'a'.repeat(90)}), 'a'.repeat(90)));
test('độ dài: vượt 90 -> không cắt giữa từ', () => assert.equal(bookAuthorLine({author:'Tác giả', publisher:'Nhà xuất bản ' + 'sách '.repeat(30)}), ('Tác giả · Nhà xuất bản ' + 'sách '.repeat(30)).slice(0,90).replace(/\s+\S*$/, '').replace(/\s*·\s*$/, '')));
test('độ dài: một từ quá dài -> null', () => assert.equal(bookAuthorLine({author:'a'.repeat(91)}), null));
