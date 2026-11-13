import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {decodeImage, decodePng, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunk(type, data = Buffer.alloc(0)) {
 const result = Buffer.alloc(data.length + 12);
 result.writeUInt32BE(data.length); result.write(type, 4, 'ascii'); data.copy(result, 8);
 return result;
}
function png({width = 1, height = 1, color = 6, depth = 8, raw = [0, 10, 20, 30, 40], extra = [], end = true} = {}) {
 const header = Buffer.alloc(13);
 header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = depth; header[9] = color;
 return Buffer.concat([signature, chunk('IHDR', header), ...extra, chunk('IDAT', deflateSync(Buffer.from(raw))), ...(end ? [chunk('IEND')] : [])]);
}

test('PNG: pixel RGBA hợp lệ -> giữ đúng giá trị', async () => {
 const image = await decodeImage(png(), {decoder: null});
 assert.deepEqual([image.width, image.height, ...image.data], [1, 1, 10, 20, 30, 40]);
});

test('PNG: bộ lọc 0 đến 4 -> khôi phục pixel qua hai hàng', () => {
 for (const [filter, second] of [[0, 20], [1, 20], [2, 10], [3, 15], [4, 10]]) {
  const image = decodePng(png({color: 0, height: 2, raw: [0, 10, filter, second]}));
  assert.deepEqual([...image.data], [10, 10, 10, 255, 20, 20, 20, 255], `filter ${filter}`);
 }
});

test('PNG: bảng màu và alpha -> giữ đúng màu và độ trong suốt', () => {
 const image = decodePng(png({width: 2, color: 3, raw: [0, 0, 1], extra: [chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6])), chunk('tRNS', Buffer.from([0]))]}));
 assert.deepEqual([...image.data], [1, 2, 3, 0, 4, 5, 6, 255]);
});

test('PNG: thiếu hoặc sai bảng màu -> từ chối', () => {
 assert.throws(() => decodePng(png({color: 3, raw: [0, 0]})), /IMAGE_PNG_INVALID/);
 assert.throws(() => decodePng(png({color: 3, raw: [0, 1], extra: [chunk('PLTE', Buffer.from([1, 2, 3]))]})), /IMAGE_PNG_PALETTE_INVALID/);
});

test('PNG: kích thước bằng không hoặc vượt giới hạn -> từ chối', () => {
 for (const [width, height] of [[0, 1], [1, 0], [4001, 4000]]) assert.throws(() => decodePng(png({width, height})), /IMAGE_DIMENSIONS_LIMIT/);
});

test('PNG: dữ liệu thiếu, bộ lọc sai hoặc kích thước sai -> từ chối', () => {
 assert.throws(() => decodePng(png({end: false})), /IMAGE_PNG_INVALID/);
 assert.throws(() => decodePng(png({raw: [5, 1, 2, 3, 4]})), /IMAGE_PNG_FILTER_INVALID/);
 assert.throws(() => decodePng(png({raw: [0, 1, 2, 3]})), /IMAGE_PNG_INVALID/);
 assert.throws(() => decodePng(Buffer.concat([signature, Buffer.from([0, 0, 0, 13, 73, 72, 68, 82])])), /IMAGE_PNG_INVALID/);
});

test('Giải mã: PNG không hỗ trợ và không có bộ giải mã -> báo cần bộ giải mã', async () => {
 await assert.rejects(decodeImage(png({depth: 16}), {decoder: null}), /IMAGE_DECODER_REQUIRED/);
 await assert.rejects(decodeImage(Buffer.from([255, 216, 255]), {decoder: null}), /IMAGE_DECODER_REQUIRED/);
});

test('Giải mã: dữ liệu rỗng, quá lớn hoặc sai định dạng -> từ chối', async () => {
 for (const input of [null, Buffer.alloc(0), Buffer.alloc(MAX_IMAGE_BYTES + 1)]) await assert.rejects(decodeImage(input), /IMAGE_BYTES_LIMIT/);
 await assert.rejects(decodeImage(Buffer.from('not an image')), /IMAGE_FORMAT_UNSUPPORTED/);
});
