import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {safeGo, snapshotGoPath, snapshotRegistry, safeImage, SHELVES, contextShelfOrder, saleSlotValid, schemaErrors, expiringIds, validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';

const now = Date.parse('2026-11-12T00:00:00Z');
const iso = n => new Date(now + n).toISOString();
const slot = {platform: 'shopee', source_url: 'https://shopee.vn/sale', label: 'Chọn món', start: iso(-1000), end: iso(1000), verified_at: iso(0)};
const snapshot = () => ({generatedAt: iso(0), fixtureOnly: false, shelves: Object.keys(SHELVES).map(id => ({id, status: 'EMPTY', items: []}))});
const expiry = n => [{items: [{id: 'x', expiresAt: iso(100000000), expires_at: iso(n)}]}];
const checkOrder = fn => assert.equal(fn(['meals'])[0], 'danang-places');
const checkSlot = fn => assert.equal(fn({...slot, end: iso(0), verified_at: iso(-1)}, now), false);
const checkSchema = fn => assert.deepEqual(fn(0, {type: 'number', minimum: 0}), []);
const checkExpiry = fn => assert.deepEqual(fn(expiry(86400000), {now}), ['x']);
const checkValidate = fn => assert.equal(fn({...snapshot(), generatedAt: iso(1)}, {}, {now}).status, 'FAIL');
const checkCurrent = fn => assert.deepEqual(fn({...snapshot(), studio: {slots: [slot]}}, {now: now + 1000}).studio.slots, []);

test('safeGo: đường hợp lệ -> nhận', () => {
 assert.equal(safeGo('/go/snapshot-a_1-2'), true);
 assert.equal(safeGo('/go/snapshot-a'), true);
});
test('safeGo: thiếu mã hoặc có truy vấn -> loại', () => {
 for (const value of ['/go/snapshot-', '/go/snapshot-a?x=1', null]) assert.equal(safeGo(value), false);
});
test('snapshotGoPath: đường cũ -> chuyển sang snapshot', () => {
 assert.equal(snapshotGoPath('/go/a_1-2'), '/go/snapshot-a_1-2');
 assert.equal(snapshotGoPath('/go/a'), '/go/snapshot-a');
});
test('snapshotGoPath: đường đã chuyển hoặc không hợp lệ -> giữ nguyên', () => {
 for (const value of ['/go/snapshot-a', '/go/', '/go/a?x=1', null]) assert.equal(snapshotGoPath(value), value);
});
test('snapshotRegistry: nhiều đường và trường phụ -> chuyển và giữ dữ liệu', () => {
 const links = [{id: 'a', goPath: '/go/a'}, {id: 'b', goPath: '/go/snapshot-b'}];
 assert.deepEqual(snapshotRegistry(links), [{id: 'a', goPath: '/go/snapshot-a'}, {id: 'b', goPath: '/go/snapshot-b'}]);
 assert.equal(links[0].goPath, '/go/a');
});
test('snapshotRegistry: rỗng và thiếu đường -> giữ dữ liệu', () => {
 assert.deepEqual(snapshotRegistry([]), []);
 assert.deepEqual(snapshotRegistry([{id: 'a'}]), [{id: 'a', goPath: undefined}]);
});
test('safeImage: đường nội bộ và HTTPS -> nhận', () => {
 for (const value of ['/a.webp', 'https://example.com/a.webp']) assert.equal(safeImage(value), true);
});
test('safeImage: đường giả, cổng riêng hoặc đầu vào rỗng -> loại', () => {
 for (const value of ['//example.com/a', 'https://example.com:444/a', '', null]) assert.equal(safeImage(value), false);
});

test('thứ tự: nhóm hợp lệ và rỗng -> giữ thứ tự', () => {
 checkOrder(contextShelfOrder);
 assert.deepEqual(contextShelfOrder([]), Object.keys(SHELVES));
 assert.deepEqual(contextShelfOrder(['budgets']), Object.keys(SHELVES));
});
test('thứ tự: kiểu sai và nhóm lạ -> lỗi hoặc thứ tự mặc định', () => {
 assert.throws(() => contextShelfOrder(null), TypeError);
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER]) assert.deepEqual(contextShelfOrder(value), Object.keys(SHELVES));
 assert.deepEqual(contextShelfOrder(['unknown']), Object.keys(SHELVES));
});
test('khung sale: đúng hạn và trước hạn -> loại và nhận', () => {
 checkSlot(saleSlotValid);
 assert.equal(saleSlotValid(slot, now), true);
 assert.equal(saleSlotValid(slot, now + 999), true);
});
test('khung sale: sai nguồn và đầu vào biên -> loại', () => {
 for (const value of [null, '', 0, -1, Number.MAX_SAFE_INTEGER]) assert.equal(saleSlotValid(value, now), false);
 for (const change of [{platform: 'tiki'}, {source_url: 'http://shopee.vn/'}, {verified_at: iso(1)}]) assert.equal(saleSlotValid({...slot, ...change}, now), false);
});
test('schema: số tại giới hạn -> nhận, ngoài giới hạn -> lỗi', () => {
 checkSchema(schemaErrors);
 for (const value of [-1, Number.MAX_SAFE_INTEGER]) assert.deepEqual(schemaErrors(value, {type: 'number', minimum: 0, maximum: 1}), [value < 0 ? '$:minimum' : '$:maximum']);
});
test('schema: rỗng, null và sai kiểu -> lỗi tương ứng', () => {
 assert.deepEqual(schemaErrors('', {type: 'string', minLength: 1}), ['$:minLength']);
 for (const value of [null, '0']) assert.deepEqual(schemaErrors(value, {type: 'number'}), ['$:type']);
 assert.deepEqual(schemaErrors([], {type: 'array', items: {type: 'number'}}), []);
});
test('hạn thật: đúng 24 giờ -> nhận, hết hạn -> loại', () => {
 checkExpiry(expiringIds);
 for (const n of [0, -1, 86400001]) assert.deepEqual(expiringIds(expiry(n), {now}), []);
 assert.deepEqual(expiringIds([], {now}), []);
});
test('hạn thật: dữ liệu sai và tải lớn -> loại hoặc giới hạn', () => {
 for (const value of [null, 0]) assert.throws(() => expiringIds(value, {now}), TypeError);
 assert.deepEqual(expiringIds([{items: [{id: 'x', expiresAt: null, expires_at: ''}]}], {now}), []);
 const many = Array.from({length: 100}, (_, i) => ({id: String(i), expiresAt: iso(1000), expires_at: iso(i + 1)}));
 assert.equal(expiringIds([{items: many}], {now}).length, 12);
});
test('kiểm snapshot: đồng hồ đúng và tương lai -> đạt và lỗi', () => {
 assert.equal(validateSnapshot(snapshot(), {}, {now}).status, 'PASS');
 checkValidate(validateSnapshot);
 assert.equal(validateSnapshot({...snapshot(), generatedAt: iso(-1)}, {}, {now}).status, 'PASS');
});
test('kiểm snapshot: sai schema và fixture -> lỗi', () => {
 assert.throws(() => validateSnapshot(null, {type: 'object'}, {now}), TypeError);
 for (const value of [0, -1, Number.MAX_SAFE_INTEGER, '']) assert.equal(validateSnapshot(value, {type: 'object'}, {now}).status, 'FAIL');
 assert.equal(validateSnapshot({...snapshot(), fixtureOnly: true}, {}, {now}).status, 'FAIL');
 assert.equal(validateSnapshot({...snapshot(), shelves: []}, {}, {now}).status, 'FAIL');
});
test('snapshot hiện tại: khung hết hạn -> loại', () => {
 checkCurrent(currentSnapshot);
 assert.equal(currentSnapshot({...snapshot(), studio: {slots: [slot]}}, {now}).studio.slots.length, 1);
});
test('snapshot hiện tại: sai dữ liệu và fixture -> lỗi hoặc rỗng', () => {
 for (const value of [null, 0, -1, Number.MAX_SAFE_INTEGER, '']) assert.throws(() => currentSnapshot(value, {now}), TypeError);
 assert.deepEqual(currentSnapshot({...snapshot(), fixtureOnly: true, studio: {slots: [slot]}}, {now}).studio.slots, []);
});

async function mutant(before, after) {
 const url = new URL('../lib/site-snapshot.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2);
 const changed = source.replace(before, after).replace(/(from\s+['"])(\.\.?\/[^'"]+)(['"])/g, (_, a, path, c) => a + new URL(path, url).href + c);
 return import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
}
for (const [name, before, after, check] of [
 ['safeGo', "snapshot-[A-Za-z0-9_-]+$", "snapshoT-[A-Za-z0-9_-]+$", fn => assert.equal(fn('/go/snapshot-a'), true)],
 ['snapshotGoPath', "'/go/snapshot-' + value.slice", "'/go/changed-' + value.slice", fn => assert.equal(fn('/go/a'), '/go/snapshot-a')],
 ['snapshotRegistry', 'goPath: snapshotGoPath(link.goPath)', 'goPath: link.goPath', fn => assert.deepEqual(fn([{goPath: '/go/a'}]), [{goPath: '/go/snapshot-a'}])],
 ['safeImage', '!u.username && !u.password && !u.port', '!u.username && !u.password', fn => assert.equal(fn('https://example.com:444/a'), false)],
 ['contextShelfOrder', "meals: ['danang-places', 'danang-coffee']", "meals: ['danang-coffee', 'danang-places']", checkOrder],
 ['saleSlotValid', 'end > now && checked <= now', 'end >= now && checked <= now', checkSlot],
 ['schemaErrors', 'value < schema.minimum', 'value <= schema.minimum', checkSchema],
 ['expiringIds', 'sourceTime(item.expires_at) <= now + 24 * 3600000', 'sourceTime(item.expires_at) < now + 24 * 3600000', checkExpiry],
 ['validateSnapshot', 'sourceTime(snapshot.generatedAt) > now || snapshot.fixtureOnly', 'sourceTime(snapshot.generatedAt) < now || snapshot.fixtureOnly', checkValidate],
 ['currentSnapshot', 'snapshot.studio.slots.filter(slot => saleSlotValid(slot, now))', 'snapshot.studio.slots.filter(slot => !saleSlotValid(slot, now))', checkCurrent]
]) test(`đột biến ${name}: đổi điều kiện -> test phát hiện`, async () => {
 const changed = await mutant(before, after);
 assert.throws(() => check(changed[name]), assert.AssertionError);
});
