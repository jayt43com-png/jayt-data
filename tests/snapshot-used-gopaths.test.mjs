// 04/12 TĐH: build-snapshot ghi snapshot-routes và snapshot-gate soát lại phải tính CÙNG một tập /go.
// 14:11 build-snapshot gom thêm mọi /go/snapshot- (góc sách) còn cổng không -> SNAPSHOT_REGISTRY_MISMATCH, vòng dữ liệu đứng 7 giờ.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {snapshotUsedGoPaths} from '../lib/snapshot-used-gopaths.mjs';

test('dương: gom goPath của kệ, mã ghép, combo và mọi /go/snapshot- ở khối mới (góc sách)', () => {
 const used = snapshotUsedGoPaths({
  shelves: [{items: [{goPath: '/go/snapshot-a', best_coupon: {source: {goPath: '/go/snapshot-c1'}}}]}],
  assistantCombos: {budgets: {x: {answer: {product: {goPath: '/go/snapshot-p'}, coupon: {goPath: '/go/snapshot-q'}}}}, tonight: [{goPath: '/go/snapshot-t'}]},
  bookCorner: {items: [{buy: {href: '/go/snapshot-sach-1'}}]}
 });
 for (const p of ['/go/snapshot-a', '/go/snapshot-c1', '/go/snapshot-p', '/go/snapshot-q', '/go/snapshot-t', '/go/snapshot-sach-1']) assert.ok(used.has(p), p);
});

test('âm: không thêm undefined/null, goPath khác dạng ở kệ vẫn được giữ', () => {
 const used = snapshotUsedGoPaths({shelves: [{items: [{goPath: '/go/khac-1'}, {}]}], listingOffers: [{goPath: null}]});
 assert.ok(used.has('/go/khac-1'));
 assert.ok(!used.has(undefined) && !used.has(null));
});

test('biên: snapshot rỗng/thiếu khối không lỗi; hai nơi dùng chung đúng một hàm', async () => {
 assert.equal(snapshotUsedGoPaths(null).size, 0);
 assert.equal(snapshotUsedGoPaths({}).size, 0);
 const build = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
 const gate = await readFile(new URL('../scripts/snapshot-gate.mjs', import.meta.url), 'utf8');
 assert.match(build, /const used = snapshotUsedGoPaths\(snapshot\);/);
 assert.match(gate, /const used = snapshotUsedGoPaths\(expected\);/);
});
