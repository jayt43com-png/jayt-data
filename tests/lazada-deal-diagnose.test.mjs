import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseLazadaDeals} from '../scripts/lazada-deal-diagnose.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const now = Date.parse('2026-11-15T12:00:00Z');
const row = (id, extra = {}) => ({source: 'fixture', observed_at: '2026-11-15T12:00:00Z', domain: 'lazada.vn', product_id: String(id), name: 'Tui dung do', cate: 'health_and_beauty', price: 100000, discount: 70000, discount_rate: 0.3, status_discount: 1, update_time: '15-11-2026', aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/5087153089503673507?url=https%3A%2F%2Fwww.lazada.vn%2Fproducts%2Fitem.html', ...extra});
const options = {now, approvedCategories: ['health_and_beauty']};

test('feed: danh muc duoc duyet -> qua cong feed', () => {
 const input = row(1), result = diagnoseLazadaDeals([input], options);
 assert.ok(parseDealRow(input, 'lazada.vn', options.approvedCategories, now).record);
 assert.equal(result.reasons.NOT_A_JAYT_VERTICAL, undefined);
 assert.equal(result.total, 1);
});
test('feed: thieu danh muc -> dem ly do cong feed', () => {
 const result = diagnoseLazadaDeals([row(1, {cate: ''})], options);
 assert.equal(result.reasons.NOT_A_JAYT_VERTICAL.count, 1);
 assert.equal(result.reasons.NOT_A_JAYT_VERTICAL.samples[0].product_id, '1');
});
test('feed: rong va trung id -> dem nhu job', () => {
 assert.equal(diagnoseLazadaDeals([], options).total, 0);
 const result = diagnoseLazadaDeals([row(1), row(1), row('', {})], options);
 assert.equal(result.reasons.DUPLICATE_ID.count, 1);
 assert.equal(result.reasons.MISSING_ID.count, 1);
});
test('mau: nhieu dong bi loai -> gioi han nam mau', () => {
 const result = diagnoseLazadaDeals(Array.from({length: 20}, (_, i) => row(i, {cate: ''})), options);
 assert.equal(result.reasons.NOT_A_JAYT_VERTICAL.count, 20);
 assert.equal(result.reasons.NOT_A_JAYT_VERTICAL.samples.length, 5);
});
test('affiliate: chien dich chua duyet -> dem ly do guard', () => {
 const config = structuredClone(permissions); config.channels.lazada.campaign = 'NOT_APPROVED';
 const result = diagnoseLazadaDeals([row(1)], {...options, guardOptions: {config}});
 assert.equal(result.reasons.CAMPAIGN_NOT_APPROVED.count, 1);
});
test('chon deal: du bang chung -> duoc chon', () => {
 const result = diagnoseLazadaDeals([row(1)], options);
 assert.equal(result.feedAccepted, 1);
 assert.equal(result.selectorEligible, 1);
 assert.deepEqual(result.reasons, {});
});
test('chon deal: thieu link affiliate -> loai o cong feed', () => {
 const result = diagnoseLazadaDeals([row(1, {aff_link: ''})], options);
 assert.equal(result.feedAccepted, 0);
 assert.equal(result.reasons.AFFILIATE_LINK_INVALID.count, 1);
});
test('chon deal: gia bang gia niem yet -> khong la deal', () => {
 const result = diagnoseLazadaDeals([row(1, {discount: 100000})], options);
 assert.equal(result.reasons.DISCOUNT_RATE_MISSING.count, 1);
 assert.equal(result.selectorEligible, 0);
});
test('chon deal: nhieu dong danh gia thap -> dem va giu nam mau', () => {
 // Rating survives the feed projection and is checked by the selector.
 const inputs = Array.from({length: 40}, (_, i) => row(i, {name: `San pham ${i}`, rating: 1}));
 const result = diagnoseLazadaDeals(inputs, options);
 assert.equal(result.total, inputs.length);
 assert.equal(result.feedAccepted, inputs.length);
 assert.equal(result.reasons.SOURCE_LOW_RATING.count, inputs.length);
 assert.equal(result.reasons.SOURCE_LOW_RATING.samples.length, 5);
 assert.equal(result.selectorEligible + Object.values(result.reasons).reduce((n, entry) => n + entry.count, 0), inputs.length);
 for (const entry of Object.values(result.reasons)) assert.ok(entry.samples.length <= 5);
});
