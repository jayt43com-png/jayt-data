import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {safeGo, snapshotGoPath, snapshotRegistry, safeImage, saleSlotValid, schemaErrors, expiringIds} from '../lib/site-snapshot.mjs';

const now = Date.parse('2026-11-12T00:00:00Z');
const iso = offset => new Date(now + offset).toISOString();
const slot = {platform: 'shopee', source_url: 'https://shopee.vn/sale', label: 'Chọn món', start: iso(-3600000), end: iso(3600000), verified_at: iso(0)};

const assertSaleEndBoundary = validate => assert.equal(validate({...slot, end: iso(0), verified_at: iso(-1)}, now), false);
const assertExpiryBoundary = select => {
 const shelves = [{items: [{id: 'boundary', expires_at: iso(86400000), expiresAt: iso(86400000)}]}];
 assert.deepEqual(select(shelves, {now}), ['boundary']);
};

test('đường affiliate: đường hợp lệ -> giữ và chuyển đường cũ', () => {
 assert.equal(safeGo('/go/snapshot-abc_1'), true);
 assert.deepEqual(snapshotRegistry([{goPath: '/go/abc_1', id: 1}]), [{goPath: '/go/snapshot-abc_1', id: 1}]);
 assert.equal(snapshotGoPath('/go/snapshot-abc_1'), '/go/snapshot-abc_1');
});
test('đường affiliate: đầu vào hỏng và rỗng -> không nhận', () => {
 for (const value of ['', null, '/go/abc', '//go/snapshot-a', '/go/snapshot-a?x=1']) assert.equal(safeGo(value), false);
 assert.equal(snapshotGoPath('/go/a?x=1'), '/go/a?x=1');
 assert.deepEqual(snapshotRegistry([]), []);
});
test('ảnh: đường an toàn -> nhận; đường giả và thông tin đăng nhập -> loại', () => {
 for (const value of ['/img/a.webp', 'https://example.com/a.png']) assert.equal(safeImage(value), true);
 for (const value of [null, '', '//evil.test/a', 'https://u:p@example.com/a', 'https://example.com:444/a', 'javascript:alert(1)']) assert.equal(safeImage(value), false);
});
test('khung sale: nguồn và thời gian hợp lệ -> nhận', () => {
 assert.equal(saleSlotValid(slot, now), true);
 assert.equal(saleSlotValid({...slot, source_url: 'https://mall.shopee.vn/a'}, now), true);
});
test('khung sale: nguồn hỏng, sai sàn hoặc chưa kiểm -> loại', () => {
 for (const change of [{source_url: 'https://shopee.vn.evil.test/'}, {source_url: 'http://shopee.vn/'}, {source_url: ''}, {verified_at: iso(1)}, {platform: 'tiki'}]) assert.equal(saleSlotValid({...slot, ...change}, now), false);
 assert.equal(saleSlotValid(null, now), false);
});
test('khung sale: đúng hạn cuối hoặc thời gian đảo -> loại', () => {
 assertSaleEndBoundary(saleSlotValid);
 assert.equal(saleSlotValid({...slot, start: iso(3600000)}, now), false);
 assert.equal(saleSlotValid({...slot, end: iso(1)}, now), true);
});
test('schema: đối tượng đủ trường -> đúng; thiếu, thừa và sai kiểu -> lỗi cụ thể', () => {
 const schema = {type: 'object', required: ['name'], additionalProperties: false, properties: {name: {type: 'string', minLength: 1}}};
 assert.deepEqual(schemaErrors({name: 'Đà Nẵng'}, schema), []);
 assert.deepEqual(schemaErrors({}, schema), ['$:required:name']);
 assert.deepEqual(schemaErrors({name: 0, extra: true}, schema), ['$.name:type', '$:additional:extra']);
 assert.deepEqual(schemaErrors({name: ''}, schema), ['$.name:minLength']);
});
test('sắp hết hạn: chỉ hạn thật trong 24 giờ -> sắp thứ tự và bỏ trùng', () => {
 const item = (id, expiry, display = expiry) => ({id, expires_at: iso(expiry), expiresAt: iso(display)});
 const shelves = [{items: [item('sau', 86400000), item('trước', 1), item('trước', 2), item('hết', 0), item('xa', 86400001), item('ẩn', 1, 0)]}];
 assert.deepEqual(expiringIds(shelves, {now}), ['trước', 'sau']);
 assert.deepEqual(expiringIds([], {now}), []);
 assertExpiryBoundary(expiringIds);
});
test('sắp hết hạn: tải lớn -> giới hạn 12 và giữ hạn gần nhất', () => {
 const items = Array.from({length: 1000}, (_, i) => ({id: String(i), expires_at: iso(1000 - i), expiresAt: iso(1000 - i)}));
 assert.deepEqual(expiringIds([{items}], {now}), Array.from({length: 12}, (_, i) => String(999 - i)));
});

async function mutatedModule(before, after) {
 const url = new URL('../lib/site-snapshot.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2, 'điều kiện đột biến phải tồn tại đúng một lần');
 source = source.replace(before, after).replace(/(from\s+['"])(\.\.?\/[^'"]+)(['"])/g,
  (_, prefix, path, suffix) => prefix + new URL(path, url).href + suffix);
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('đột biến khung sale: cho phép đúng hạn cuối -> kiểm thử phát hiện', async () => {
 const mutant = await mutatedModule('end > now && checked <= now', 'end >= now && checked <= now');
 assert.throws(() => assertSaleEndBoundary(mutant.saleSlotValid), assert.AssertionError);
});

test('đột biến hạn thật: loại đúng 24 giờ -> kiểm thử phát hiện', async () => {
 const mutant = await mutatedModule('sourceTime(item.expires_at) <= now + 24 * 3600000', 'sourceTime(item.expires_at) < now + 24 * 3600000');
 assert.throws(() => assertExpiryBoundary(mutant.expiringIds), assert.AssertionError);
});
