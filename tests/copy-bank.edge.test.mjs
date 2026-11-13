import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {renderCopy} from '../lib/copy-bank.mjs';

const renderTitle = (value, variant = 0) => renderCopy('swipe:title', variant, {title: value});

test('renderCopy: giá trị hợp lệ -> thay đúng nội dung', () => {
 assert.equal(renderTitle('Đà Nẵng'), 'Đà Nẵng');
 assert.equal(renderTitle('0'), '0');
});
test('renderCopy: giá trị rỗng hoặc thiếu -> null', () => {
 assert.equal(renderTitle(''), null);
 assert.equal(renderCopy('swipe:title', 0, {}), null);
 assert.equal(renderTitle(null), null);
});
test('renderCopy: số và kiểu sai -> null', () => {
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER, false, [], {}]) assert.equal(renderTitle(value), null);
 assert.equal(renderCopy('swipe:title', 0, null), null);
 assert.equal(renderCopy('swipe:title', 0, 'sai'), null);
});
test('renderCopy: khóa thừa -> null', () => {
 assert.equal(renderCopy('swipe:title', 0, {title: 'món', extra: 'x'}), null);
});
test('renderCopy: chỉ số ngoài biên -> null', () => {
 for (const variant of [-1, 1, Number.MAX_SAFE_INTEGER, null]) assert.equal(renderTitle('món', variant), null);
});
test('renderCopy: mẫu không tồn tại hoặc sai kiểu -> từ chối', () => {
 assert.equal(renderCopy('', 0, {}), null);
 assert.equal(renderCopy('không tồn tại', 0, {}), null);
 assert.throws(() => renderCopy(null, 0, {}), TypeError);
 assert.throws(() => renderCopy(0, 0, {}), TypeError);
});
test('renderCopy: chuỗi lớn -> giữ nguyên', () => {
 const title = 'món'.repeat(10000);
 assert.equal(renderTitle(title), title);
});
test('renderCopy: bỏ kiểm tra chuỗi rỗng trên bản sao -> test bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/copy-bank.mjs', import.meta.url), 'utf8');
 const original = '!values[key]';
 assert.ok(source.includes(original));
 const jsonUrl = new URL('../data/copy/tip-bank-v2.json', import.meta.url).href;
 const mutated = source.replace("'../data/copy/tip-bank-v2.json'", JSON.stringify(jsonUrl)).replace(original, 'false');
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => assert.equal(copy.renderCopy('swipe:title', 0, {title: ''}), null), assert.AssertionError);
});
