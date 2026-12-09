import test from 'node:test';
import assert from 'node:assert/strict';
import {collectAtDeepDeals} from '../scripts/at-deep-deals-job.mjs';

const NOW = Date.parse('2026-12-10T02:00:00Z');
const OBS = '2026-12-10T01:00:00.000Z';
const item = (id, patch = {}) => ({
 product_id: id, domain: 'shopee.vn', name: `Shopee item ${id}`, price_original: 100000, price_vnd: 70000, price_evidence_kind: 'EXPLICIT_PRICE_PAIR',
 image: `https://cf.shopee.vn/file/${id}.jpg`, url: `https://shopee.vn/product/800001/${id}`,
 aff_link: `https://go.isclix.com/deep_link/7056405346456083290?url=${encodeURIComponent(`https://shopee.vn/product/800001/${id}`)}`,
 ...patch
});
const block = (items, total_pages = 40) => ({schema: 'jayt-at-scan-v1', at: OBS, total_pages, items});

test('Shopee deep deal: explicit source price pair at 30 percent is retained', () => {
 const result = collectAtDeepDeals({'shopee.vn-b0.json': block([item('1')])}, {now: NOW});
 const record = result.records.find(row => row.platform === 'shopee');
 assert.equal(record.price_original, 100000);
 assert.equal(record.price_vnd, 70000);
 assert.equal(record.sale_pct_declared, 30);
});

test('Shopee deep deal: declared discount without an original price is rejected', () => {
 const result = collectAtDeepDeals({'shopee.vn-b0.json': block([item('2', {price_original: null, declared_pct: 70})])}, {now: NOW});
 assert.equal(result.platforms.shopee.kept, 0);
 assert.equal(result.platforms.shopee.dropped.ORIGINAL_PRICE_UNVERIFIED, 1);
});

test('Shopee deep deal: a true discount below the 30 percent boundary is rejected', () => {
 const result = collectAtDeepDeals({'shopee.vn-b0.json': block([item('3', {price_vnd: 70001})])}, {now: NOW});
 assert.equal(result.platforms.shopee.kept, 0);
 assert.equal(result.platforms.shopee.dropped.DISCOUNT_BELOW_THRESHOLD, 1);
});

test('Shopee deep deal: collector reads rotated blocks and reports a missing page block', () => {
 const result = collectAtDeepDeals({
  'shopee.vn-b0.json': block([item('4')], 60),
  'shopee.vn-b2.json': block([item('5')], 60)
 }, {now: NOW});
 assert.equal(result.platforms.shopee.files_expected, 3);
 assert.equal(result.platforms.shopee.files_used, 2);
 assert.equal(result.platforms.shopee.files_missing, 1);
 assert.ok(result.diagnostics.missing_files.includes('shopee.vn-b1.json'));
});
