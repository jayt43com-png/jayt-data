import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {scoreImage, hashDistance} from '../lib/image-quality.mjs';

const good = () => ({width: 480, height: 480, whiteRatio: 0, topBandRatio: 0, sharpness: 100, contentHash: 'a'.repeat(64), perceptualHash: '0'.repeat(16)});
const has = (input, reason, options) => assert.ok(scoreImage(input, options).reasons.includes(reason));

test('scoreImage: metadata hợp lệ và sát ngưỡng -> đạt', () => {
 assert.deepEqual(scoreImage({...good(), whiteRatio: .979, topBandRatio: .034}).reasons, []);
 assert.equal(scoreImage(good()).pass, true);
});
test('scoreImage: đầu vào sai và rỗng -> có lý do', () => {
 for (const input of [null, 0, -1, '', [], 'ảnh']) has(input, 'IMAGE_INPUT_INVALID');
 has(Buffer.alloc(0), 'IMAGE_BYTES_LIMIT');
 has(Buffer.from('không phải PNG'), 'IMAGE_NOT_PNG');
});
test('scoreImage: kích thước và số đo biên -> phân loại đúng', () => {
 for (const width of [null, 0, -1, 16000001]) has({...good(), width}, 'DIMENSIONS_INVALID');
 has({...good(), width: 479}, 'LOW_RESOLUTION');
 has({...good(), whiteRatio: .98}, 'WHITE_IMAGE');
 has({...good(), topBandRatio: .035}, 'TOP_WHITE_BAND');
 has({...good(), sharpness: 99}, 'LOW_SHARPNESS');
 for (const value of [null, -1, 2, Infinity]) has({...good(), whiteRatio: value}, 'WHITE_RATIO_INVALID');
});
test('scoreImage: raster sai và tùy chọn sai -> có lý do', () => {
 has({width: 1, height: 1, data: new Uint8Array(0)}, 'RASTER_INVALID');
 has({width: -1, height: 1, data: new Uint8Array(4)}, 'RASTER_INVALID');
 has(good(), 'KIND_INVALID', {kind: 'unknown'});
 has(good(), 'SHARPNESS_THRESHOLD_INVALID', {minSharpness: -1});
 has(good(), 'PEERS_INVALID', {peers: 'invalid'});
});
test('scoreImage: trùng ảnh đúng kệ ở ranh giới -> loại', () => {
 const peer = {shelfId: 'a', perceptualHash: '000000000000003f'};
 has(good(), 'DUPLICATE_IN_SHELF', {shelfId: 'a', peers: [peer]});
 assert.equal(scoreImage(good(), {shelfId: 'b', peers: [peer]}).pass, true);
 assert.equal(scoreImage(good(), {shelfId: 'a', peers: [{...peer, perceptualHash: '000000000000007f'}]}).pass, true);
});
test('hashDistance: bằng nhau và khác một bit -> khoảng cách đúng', () => {
 assert.equal(hashDistance('0'.repeat(16), '0'.repeat(16)), 0);
 assert.equal(hashDistance('0'.repeat(16), '0000000000000001'), 1);
 assert.equal(hashDistance('0'.repeat(16), 'f'.repeat(16)), 64);
});
test('hashDistance: giá trị sai hoặc rỗng -> vô cực', () => {
 for (const value of [null, '', -1, 'g'.repeat(16), '0'.repeat(15)]) assert.equal(hashDistance(value, '0'.repeat(16)), Infinity);
});
test('đột biến: đổi ngưỡng trắng trên bản sao -> kiểm tra bắt lỗi', async () => {
 let source = await readFile(new URL('../lib/image-quality.mjs', import.meta.url), 'utf8');
 source = source.replace("'./image-raster.mjs'", JSON.stringify(new URL('../lib/image-raster.mjs', import.meta.url).href))
  .replace("'./image-picker.mjs'", JSON.stringify(new URL('../lib/image-picker.mjs', import.meta.url).href));
 const mutated = source.replace('whiteRatio >= .98', 'whiteRatio > .98');
 assert.notEqual(mutated, source);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => assert.ok(copy.scoreImage({...good(), whiteRatio: .98}).reasons.includes('WHITE_IMAGE')), assert.AssertionError);
});
test('đột biến: đổi phép XOR trên bản sao hashDistance -> kiểm tra bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/image-picker.mjs', import.meta.url), 'utf8');
 const original = source.match(/export function hashDistance\(a, b\) \{[\s\S]*?\n\}/)?.[0];
 assert.ok(original);
 const mutated = original.replace(" ^ BigInt('0x' + b)", " | BigInt('0x' + b)");
 assert.notEqual(mutated, original);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.throws(() => assert.equal(copy.hashDistance('f'.repeat(16), 'f'.repeat(16)), 0), assert.AssertionError);
});
