import assert from 'node:assert/strict';
import {test} from 'node:test';
import {observationSources, observationMatchesRow} from '../lib/observation-sources.mjs';

const aff = 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fcellphones.com.vn%2Fa.html';
const row = {affiliate_url: aff};
test('an observation may carry the product page URL or the affiliate link the feed row came with', () => {
 const sources = observationSources(row, 'https://cellphones.com.vn/a.html');
 assert.deepEqual([...sources].sort(), [aff, 'https://cellphones.com.vn/a.html'].sort());
 assert.equal(observationMatchesRow({source_url: aff}, row, 'https://cellphones.com.vn/a.html'), true);
 assert.equal(observationMatchesRow({source_url: 'https://cellphones.com.vn/a.html'}, row, 'https://cellphones.com.vn/a.html'), true);
});
test('another product, an empty URL or no URL never matches', () => {
 for (const source_url of ['https://cellphones.com.vn/other.html', '', undefined, null])
  assert.equal(observationMatchesRow({source_url}, row, 'https://cellphones.com.vn/a.html'), false);
 assert.equal(observationMatchesRow({source_url: undefined}, {}, null), false);
});
test('aff_link and affiliateUrl spellings of the same row are both honoured', () => {
 assert.equal(observationMatchesRow({source_url: 'https://x.test/1'}, {aff_link: 'https://x.test/1'}, null), true);
 assert.equal(observationMatchesRow({source_url: 'https://x.test/2'}, {affiliateUrl: 'https://x.test/2'}, null), true);
});
