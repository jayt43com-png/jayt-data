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
