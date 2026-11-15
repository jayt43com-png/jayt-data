import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dealFreshness} from '../scripts/deal-freshness-gate.mjs';
import {productUrlOf} from '../scripts/deal-image-ledger-job.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';

const now = Date.parse('2026-11-14T12:00:00Z');
const snap = (...items) => ({generatedAt: '2026-11-14T11:00:00Z', shelves: [{id: 'deals', items}]});
const deal = (checkedAt, extra = {}) => ({source: {checkedAt}, priceVnd: 100000, image: 'https://salt.tikicdn.com/a.jpg', media: {src: 'https://salt.tikicdn.com/a.jpg'}, ...extra});

test('deal freshness: newest check within 6 hours is FRESH, older is STALE, no deals is EMPTY', () => {
 assert.equal(dealFreshness(snap(deal('2026-11-14T08:00:00Z'), deal('2026-11-13T01:00:00Z')), {now}).status, 'FRESH');
 const stale = dealFreshness(snap(deal('2026-11-14T05:00:00Z')), {now});
 assert.equal(stale.status, 'STALE'); assert.equal(stale.ageHours, 7);
 assert.equal(dealFreshness(snap(), {now}).status, 'EMPTY');
 assert.equal(dealFreshness(snap(deal('2026-11-14T11:59:00Z')), {now, maxAgeHours: 6}).status, 'FRESH');
});

test('deal freshness counts cards with a picture and cards up to 500k', () => {
 const report = dealFreshness(snap(deal('2026-11-14T11:00:00Z'), deal('2026-11-14T11:00:00Z', {image: null, media: {src: null}, priceVnd: 900000})), {now});
 assert.deepEqual([report.deals, report.withImage, report.under500k], [2, 1, 1]);
});

test('product url comes from the affiliate deep link, https only', () => {
 const aff = 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent('https://tiki.vn/p1.html?spid=9');
 assert.equal(productUrlOf(aff), 'https://tiki.vn/p1.html?spid=9');
 assert.equal(productUrlOf('https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent('http://tiki.vn/p')), null);
 assert.equal(productUrlOf('not a url'), null);
});

test('official feed picture becomes media.src, without it the fallback stays active', () => {
 const image = {aiGenerated: false, feedUrl: 'https://salt.tikicdn.com/ts/x/a.jpg'};
 const media = deriveMedia({kind: 'product', title: 'A', platform: 'tiki', image});
 assert.equal(media.src, image.feedUrl); assert.equal(media.fallback.active, false);
 assert.equal(deriveMedia({kind: 'product', title: 'A', platform: 'tiki', image: {aiGenerated: false}}).src, null);
 assert.equal(deriveMedia({kind: 'product', title: 'A', platform: 'tiki', image: {aiGenerated: false, feedUrl: 'http://x.vn/a.jpg'}}).src, null);
 assert.equal(deriveMedia({kind: 'venue', title: 'A', platform: 'tiki', image}).src, null);
 assert.equal(deriveMedia({kind: 'book', title: 'A', platform: 'tiki', image}).src, image.feedUrl, 'book covers use the feed picture too');
});