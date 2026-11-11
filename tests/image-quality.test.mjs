import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {scoreImage, hashDistance} from '../lib/image-quality.mjs';

const good = {width: 480, height: 480, whiteRatio: .5, topBandRatio: 0, sharpness: 100,
 contentHash: 'a'.repeat(64), perceptualHash: '0123456789abcdef'};
const score = (patch = {}, options) => scoreImage({...good, ...patch}, options);
const fails = (patch, reason, options) => assert.deepEqual(score(patch, options).reasons, [reason]);

for (const [kind, side] of Object.entries({product: 480, venue: 720, restaurant: 720, cafe: 720, poster: 360, cover: 360})) {
 test(`resolution ${kind}: exact boundary and above -> PASS; below and missing -> FAIL`, () => {
  for (const width of [side, side + 1]) assert.equal(score({width, height: side}, {kind}).pass, true);
  fails({width: side - 1, height: side}, 'LOW_RESOLUTION', {kind});
  fails({width: side, height: side - 1}, 'LOW_RESOLUTION', {kind});
  fails({width: undefined}, 'DIMENSIONS_INVALID', {kind});
 });
}

test('white ratio: zero and just below boundary -> PASS; exact and above -> FAIL', () => {
 for (const whiteRatio of [0, .979999]) assert.equal(score({whiteRatio}).pass, true);
 for (const whiteRatio of [.98, 1]) fails({whiteRatio}, 'WHITE_IMAGE');
 for (const whiteRatio of [undefined, null, NaN, Infinity, -.1, 1.01, '0']) fails({whiteRatio}, 'WHITE_RATIO_INVALID');
});

test('top band: zero and just below boundary -> PASS; exact and above -> FAIL', () => {
 for (const topBandRatio of [0, .034999]) assert.equal(score({topBandRatio}).pass, true);
 for (const topBandRatio of [.035, 1]) fails({topBandRatio}, 'TOP_WHITE_BAND');
 for (const topBandRatio of [undefined, null, NaN, Infinity, -.1, 1.01]) fails({topBandRatio}, 'TOP_BAND_RATIO_INVALID');
});

test('sharpness: boundary and above -> PASS; below and unknown -> FAIL', () => {
 for (const sharpness of [100, 100.01]) assert.equal(score({sharpness}).pass, true);
 for (const sharpness of [99.99, 0]) fails({sharpness}, 'LOW_SHARPNESS');
 for (const sharpness of [undefined, null, NaN, Infinity, -1]) fails({sharpness}, 'SHARPNESS_INVALID');
 assert.equal(score({sharpness: 200}, {minSharpness: 200}).pass, true);
 fails({sharpness: 199.99}, 'LOW_SHARPNESS', {minSharpness: 200});
 for (const minSharpness of [-1, NaN, Infinity, '100']) fails({}, 'SHARPNESS_THRESHOLD_INVALID', {minSharpness});
});

test('metadata: missing hashes and invalid dimensions -> separate FAIL reasons', () => {
 for (const width of [0, -1, 480.5, NaN, Infinity, '480']) fails({width}, 'DIMENSIONS_INVALID');
 fails({width: 4001, height: 4000}, 'DIMENSIONS_INVALID');
 for (const contentHash of [null, undefined, 'a'.repeat(63), 'z'.repeat(64)]) fails({contentHash}, 'CONTENT_HASH_INVALID');
 for (const perceptualHash of [null, undefined, 'a'.repeat(15), 'z'.repeat(16)]) fails({perceptualHash}, 'PERCEPTUAL_HASH_INVALID');
 fails({}, 'KIND_INVALID', {kind: 'unknown'});
 assert.equal(scoreImage({}).pass, false);
 for (const input of [null, undefined, [], 1, 'image']) assert.ok(scoreImage(input).reasons.includes('IMAGE_INPUT_INVALID'));
});

test('pHash: same shelf distance 0/6 -> FAIL; distance 7 and other shelf -> PASS', () => {
 const perceptualHash = '0000000000000000';
 for (const [other, distance] of [['0000000000000000', 0], ['000000000000003f', 6], ['000000000000007f', 7]]) {
  assert.equal(hashDistance(perceptualHash, other), distance);
  const options = {shelfId: 'deals', peers: [{shelfId: 'deals', perceptualHash: other}]};
  assert.equal(score({perceptualHash}, options).pass, distance > 6);
  if (distance <= 6) fails({perceptualHash}, 'DUPLICATE_IN_SHELF', options);
  assert.equal(score({perceptualHash}, {...options, shelfId: 'books'}).pass, true);
 }
 assert.equal(hashDistance(null, null), Infinity);
 assert.equal(hashDistance('x'.repeat(16), perceptualHash), Infinity);
});

test('shelf comparison: empty, full and overflow -> bounded; missing evidence -> FAIL', () => {
 assert.equal(score({}, {peers: []}).pass, true);
 const peer = {shelfId: 'other', perceptualHash: good.perceptualHash};
 assert.equal(score({}, {shelfId: 'deals', peers: Array(2000).fill(peer)}).pass, true);
 fails({}, 'PEERS_INVALID', {shelfId: 'deals', peers: Array(2001).fill(peer)});
 fails({}, 'PEERS_INVALID', {peers: {}});
 fails({}, 'SHELF_ID_REQUIRED', {peers: [peer]});
 fails({}, 'PEER_HASH_INVALID', {shelfId: 'deals', peers: [{shelfId: 'deals'}]});
 fails({}, 'PEER_HASH_INVALID', {shelfId: 'deals', peers: Array(2000).fill({shelfId: 'deals', perceptualHash: null})});
});

function raster(width = 480, height = 480, top = 0, invert = false) {
 const data = Buffer.alloc(width * height * 4);
 for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const i = (y * width + x) * 4;
  const v = y < top ? 255 : ((Math.floor(x / 13) + Math.floor(y / 17) + (invert ? 1 : 0)) % 2) * 180;
  data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
 }
 return {width, height, data};
}

function png(image, level = 6) {
 const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
   crc ^= byte;
   for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, body, checksum]);
 };
 const header = Buffer.alloc(13); header.writeUInt32BE(image.width); header.writeUInt32BE(image.height, 4); header[8] = 8; header[9] = 6;
 const rows = Array.from({length: image.height}, (_, y) => Buffer.concat([Buffer.from([0]), image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4)]));
 return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows), {level})), chunk('IEND', Buffer.alloc(0))]);
}

test('RGBA measurements: real pixels -> dimensions, exact ratios, sharpness and deterministic hashes', () => {
 const image = raster(480, 1000, 34), before = Buffer.from(image.data), result = scoreImage(image);
 assert.equal(result.pass, true);
 assert.equal(result.width, 480); assert.equal(result.height, 1000);
 assert.equal(result.whiteRatio, .034); assert.equal(result.topBandRatio, .034);
 assert.ok(result.sharpness >= 100);
 assert.match(result.contentHash, /^[a-f0-9]{64}$/); assert.match(result.perceptualHash, /^[a-f0-9]{16}$/);
 assert.deepEqual(scoreImage(image), result); assert.deepEqual(image.data, before);
 assert.deepEqual(scoreImage(raster(480, 1000, 35)).reasons, ['TOP_WHITE_BAND']);
 assert.notEqual(scoreImage(raster(480, 1000, 34, true)).contentHash, result.contentHash);
});

test('raster: white, transparent and flat -> rejected; malformed and over limit -> rejected', () => {
 for (const alpha of [0, 255]) {
  const image = raster(); image.data.fill(255);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = alpha;
  const result = scoreImage(image);
  assert.equal(result.whiteRatio, 1); assert.equal(result.topBandRatio, 1); assert.equal(result.sharpness, 0);
  assert.equal(result.pass, false); assert.ok(result.reasons.includes('WHITE_IMAGE')); assert.ok(result.reasons.includes('LOW_SHARPNESS'));
 }
 const flat = raster(); flat.data.fill(0);
 for (let i = 3; i < flat.data.length; i += 4) flat.data[i] = 255;
 assert.equal(scoreImage(flat).sharpness, 0); assert.equal(scoreImage(flat).pass, false);
 for (const image of [{width: 480, height: 480, data: []}, {width: 4001, height: 4000, data: Buffer.alloc(0)}, {...raster(), data: Buffer.alloc(1)}]) {
  assert.ok(scoreImage(image).reasons.includes('RASTER_INVALID'));
 }
});

test('PNG buffer: re-encoded content -> different SHA256, same pHash and quality', () => {
 const image = raster(), bytes = png(image), alternate = png(image, 1), result = scoreImage(bytes), other = scoreImage(alternate);
 assert.equal(result.pass, true); assert.equal(other.pass, true);
 assert.equal(result.contentHash, createHash('sha256').update(bytes).digest('hex'));
 assert.notEqual(other.contentHash, result.contentHash);
 assert.equal(hashDistance(result.perceptualHash, other.perceptualHash), 0);
 assert.equal(scoreImage(alternate, {shelfId: 'a', peers: [{shelfId: 'a', ...result}]}).pass, false);
 assert.ok(hashDistance(result.perceptualHash, scoreImage(raster(480, 480, 0, true)).perceptualHash) > 6);
});

test('PNG buffer: empty, truncated, unsupported and oversized -> FAIL without decoder process', () => {
 for (const input of [Buffer.alloc(0), Buffer.from('jpeg'), png(raster()).subarray(0, 40), Buffer.alloc(10 * 1024 * 1024 + 1)]) {
  assert.equal(scoreImage(input).pass, false);
 }
 assert.ok(scoreImage(Buffer.alloc(0)).reasons.includes('IMAGE_BYTES_LIMIT'));
 assert.ok(scoreImage(Buffer.from('jpeg')).reasons.includes('IMAGE_NOT_PNG'));
});

test('output contract: measured metadata -> exact fields, stable values and no input mutation', () => {
 const input = Object.freeze({...good}), options = Object.freeze({peers: Object.freeze([])});
 assert.deepEqual(scoreImage(input, options), {...good, pass: true, reasons: []});
 const rejected = score({width: 479, whiteRatio: .98, topBandRatio: .035, sharpness: 99});
 assert.deepEqual(rejected.reasons, ['LOW_RESOLUTION', 'WHITE_IMAGE', 'TOP_WHITE_BAND', 'LOW_SHARPNESS']);
 assert.equal(rejected.pass, false);
});
