import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectVenueSources, fetchVenueSources, renderVenueReport} from '../scripts/venue-source-job.mjs';
import {guardVenueFact} from '../lib/truth-and-affiliate-guard.mjs';
import {collectFeedJobs} from '../scripts/feed-jobs.mjs';
import {sample, now, fact} from '../fixtures/venue-source.sample.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const collect = input => collectVenueSources(input, {now});
test('visible text with an explicit applicability range publishes', () => {
 const result = collect(sample('<p>Giá vé 55.000 đồng; áp dụng từ 2026-11-01 đến 2026-11-30</p>'));
 assert.equal(result.records[0].price, 55000);
 assert.equal(result.records[0].status, 'PUBLISHED');
 assert.equal(result.records[0].expires_at, '2026-11-15T09:00:00.000Z');
});
test('review finding: historical 2020 ticket price cannot publish', () => {
 const result = collect(sample('<p>CGV Vincom Đà Nẵng giá vé 55.000 đồng năm 2020</p>'));
 assert.equal(result.records.length, 0);
 assert.equal(result.venues[0].facts[0].price, null);
 assert.equal(result.venues[0].facts[0].reason, 'APPLICABILITY_UNKNOWN');
});
test('review finding: structured menu price preserves the dish name', () => {
 const input = sample(JSON.stringify({items: [fact]}));
 Object.assign(input.sources[0], {kind: 'official-menu', official_host: 'brand.example', reviewed_by: 'fixture', source_url: 'https://brand.example/menu'});
 assert.equal(collect(input).records[0].name, 'Cà phê sữa (mẫu)');
 assert.equal(collect(input).records[0].price, 35000);
});
test('review finding: another offer cannot supply a ticket price applicability range', () => {
 for (const body of [
  '<p>CGV Vincom Đà Nẵng giá vé 55.000 đồng năm 2020</p><p>Ưu đãi bỏng nước áp dụng từ 2026-11-01 đến 2026-11-30</p>',
  '<p>Giá vé 55.000 đồng</p><p>áp dụng từ 2026-11-01 đến 2026-11-30</p>',
  '<p>Giá vé 55.000 đồng năm 2020; ưu đãi khác áp dụng từ 2026-11-01 đến 2026-11-30</p>',
  '<p>Giá vé 55.000 đồng; ưu đãi bỏng nước áp dụng từ 2026-11-01 đến 2026-11-30</p>'
 ]) {
  const result = collect(sample(body));
  assert.equal(result.records.length, 0);
  assert.equal(result.venues[0].status, 'NEEDS_MANUAL');
  assert.equal(result.venues[0].facts[0].price, null);
  assert.equal(result.venues[0].facts[0].reason, 'APPLICABILITY_UNKNOWN');
 }
});

test('inline markup preserves the range belonging to the same price', () => {
 const result = collect(sample('<p>Giá vé <strong>55.000 đồng</strong>; áp dụng từ <b>2026-11-01</b> đến 2026-11-30</p>'));
 assert.equal(result.records[0].price, 55000);
});

test('manual report lists held venues, source URLs and missing real data', () => {
 const result = collect(sample('<img src="u22.jpg">'));
 result.status = 'NEEDS_DATA';
 result.needs_data = ['Nạp snapshot thật trên HOST'];
 const report = renderVenueReport(result);
 assert.ok(report.includes('NEEDS_MANUAL'));
 assert.ok(report.includes(result.venues[0].name));
 assert.ok(report.includes(result.venues[0].source_url));
 assert.ok(report.includes('IMAGE_PRICE_OR_TEXT_MISSING'));
 assert.ok(report.includes('NEEDS_DATA: Nạp snapshot thật trên HOST'));
 assert.ok(report.includes('GIẢ ĐỊNH'));
 assert.ok(!report.includes('55000'));
});

test('review finding: published venues still report every fact needing manual review', () => {
 const result = collect(sample({items: [
  {...fact, name: 'Giá vé đã xác minh (mẫu)'},
  {...fact, name: 'Ưu đãi U22 (mẫu)', valid_until: null},
  {...fact, name: 'Ưu đãi sinh viên (mẫu)', price: null},
  {...fact, name: 'Giá cũ (mẫu)', valid_until: '2026-11-02T00:00:00+07:00'}
 ]}));
 assert.equal(result.venues[0].status, 'PUBLISHED');
 assert.equal(result.records.length, 1);
 const report = renderVenueReport(result);
 for (const text of [result.venues[0].name, result.venues[0].source_url,
  'Ưu đãi U22 (mẫu)', 'APPLICABILITY_UNKNOWN', 'Ưu đãi sinh viên (mẫu)', 'PRICE_NAME_OR_SOURCE_MISSING']) {
  assert.ok(report.includes(text), text);
 }
 for (const text of ['Không có mục NEEDS_MANUAL', 'Giá vé đã xác minh (mẫu)', 'Giá cũ (mẫu)', '35000']) {
  assert.ok(!report.includes(text), text);
 }
});

test('image-only page has no published price', () => {
 const result = collect(sample('<img src="u22.jpg" alt="Giá vé 55.000 đồng">'));
 assert.equal(result.venues[0].status, 'NEEDS_MANUAL');
 assert.equal(result.venues[0].price, null);
 assert.deepEqual(result.records, []);
});
test('seven day boundary is stale and the price is hidden', () => {
 const input = sample(); input.sources[0].snapshot.observed_at = new Date(now - 7 * 86400000).toISOString();
 const result = collect(input);
 assert.equal(result.venues[0].status, 'STALE');
 assert.equal(result.venues[0].facts[0].price, null);
 assert.equal(result.records.length, 0);
});
test('expired applicability is stale despite a fresh HTTP check', () => {
 const result = collect(sample({items: [{...fact, valid_from: '2020-01-01T00:00:00Z', valid_until: '2020-12-31T23:59:59Z'}]}));
 assert.equal(result.venues[0].status, 'STALE'); assert.equal(result.records.length, 0);
});
test('source URL, menu item name and applicability are mandatory', () => {
 for (const patch of [{name: ''}, {valid_from: null}, {valid_until: null}, {price: null}]) assert.equal(collect(sample({items: [{...fact, ...patch}]})).records.length, 0);
 const input = sample(); input.sources[0].source_url = null;
 assert.equal(collect(input).records.length, 0);
});
test('third party sources and unreviewed brand hosts are held', () => {
 for (const source_url of ['https://foody.vn/menu', 'https://www.cgv.vn.evil.example/menu', 'http://www.cgv.vn/menu']) {
  const input = sample(); input.sources[0].source_url = source_url;
  assert.equal(collect(input).venues[0].reason, 'OFFICIAL_SOURCE_NOT_VERIFIED');
 }
});
test('host HTTP transport is injected; redirect refusal and observation are retained', async () => {
 const result = await fetchVenueSources(sample(), {now, http: async (url, options) => {
  assert.equal(options.redirect, 'error'); return {status: 200, text: async () => JSON.stringify({items: [fact]})};
 }});
 assert.equal(result.records[0].observed_at, new Date(now).toISOString());
});
test('failed HTTP cannot reuse an old snapshot', async () => {
 const result = await fetchVenueSources(sample(), {now, http: async () => { throw Error('offline'); }});
 assert.equal(result.records.length, 0);
 assert.equal(result.venues[0].reason, 'SOURCE_SNAPSHOT_MISSING');
});
test('truth-guard and honesty-gate check structured facts without customer links', () => {
 const result = collect(sample());
 assert.equal(result.truthGuard.status, 'PASS'); assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(guardVenueFact({...result.records[0], source_url: null}, {now}).status, 'NEEDS_MANUAL');
 assert.ok(result.records.every(row => row.source_url && !row.action_url));
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.writes, 0);
});
test('feed-jobs accepts opt-in venue job and preserves fixture hold', async () => {
 const result = await collectFeedJobs({venueSources: sample()}, {jobs: ['venue-source'], now});
 assert.equal(result.venueSources.records.length, 1);
 assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.writes, 0);
 assert.equal(result.sources.find(s => s.job === 'venue-source').fresh_count, 1);
});
