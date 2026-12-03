// 04/12 TĐH: bìa sách thật (Tiki) có tên tác giả ở mép trên bị luật "dải trên đầu ảnh" loại nhầm -> 15/48 sách mất bìa.
import test from 'node:test';
import assert from 'node:assert/strict';
import {qualityForKind} from '../scripts/image-auto-harvester.mjs';
import {assessFeedImage} from '../scripts/image-fetch-host.mjs';

const q = (over = {}) => ({width: 1536, height: 2422, byteLength: 2219270, whiteRatio: .1, topBandRatio: .2, measurement: 'LOCAL_PIXELS',
 contentHash: 'a'.repeat(64), perceptualHash: 'b'.repeat(16), ...over});
const cand = {url: 'https://salt.tikicdn.com/ts/product/f1/74/92/cc7c5b57eaab002e22419cb9655b67f9.png'};

test('dương: bìa sách có chữ ở mép trên -> nhận, giữ số đo gốc để soát', () => {
 const book = qualityForKind(q(), 'book', 'tiki');
 assert.equal(book.topBandRatio, 0);
 assert.equal(book.topBandRaw, .2);
 assert.equal(assessFeedImage(cand, book).eligible, true);
});

test('âm: ảnh sản phẩm (deal) và ảnh sách người bán Shopee/Lazada có dải trên đầu vẫn bị loại', () => {
 const raw = q();
 assert.equal(qualityForKind(raw, 'deal', 'tiki'), raw);
 assert.equal(qualityForKind(raw, 'book', 'shopee'), raw);
 assert.equal(qualityForKind(raw, 'book', 'lazada'), raw);
 const r = assessFeedImage(cand, qualityForKind(raw, 'deal'));
 assert.equal(r.eligible, false);
 assert.ok(r.reasons.includes('TOP_BAND_SUSPECT'));
});

test('biên: sách vẫn qua các cổng khác (ảnh trắng, độ phân giải); không có số đo thì trả nguyên', () => {
 assert.equal(assessFeedImage(cand, qualityForKind(q({whiteRatio: .99}), 'book', 'tiki')).eligible, false);
 assert.equal(assessFeedImage(cand, qualityForKind(q({width: 300, height: 400}), 'book', 'tiki')).eligible, false);
 assert.equal(qualityForKind(undefined, 'book', 'tiki'), undefined);
 const clean = q({topBandRatio: 0});
 assert.equal(qualityForKind(clean, 'book', 'tiki'), clean);
});
