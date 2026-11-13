import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as guard from '../lib/truth-and-affiliate-guard.mjs';

const now = Date.parse('2026-11-12T05:00:00Z');
const iso = n => new Date(n).toISOString();
const config = {publisherId: '123', channels: {shopee: {domain: 'shopee.vn', campaignId: '456',
 campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'}}};
const options = {now, config};
const destination = 'https://shopee.vn/fixture';
const link = 'https://go.isclix.com/deep_link/123/456?url=' + encodeURIComponent(destination);
const record = {id: 'fixture', platform: 'shopee', product_url: destination, aff_link: link};
const venue = {name: 'fixture', currency: 'VND', unit: 'ly', source_url: 'https://fixture.invalid/menu',
 price: 1, observed_at: iso(now), expires_at: iso(now + 10000), valid_from: iso(now - 1), valid_until: iso(now + 10000)};
const final = destination + '?af_siteid=123';
const redirect = {status: 'PASS', source_url: destination, start_url: link, final_url: final, http_status: 200,
 steps: [{url: link, status: 302, location: final}, {url: final, status: 200}]};

test('guardVenueFact: giá biên và dữ liệu sai -> trạng thái đúng', () => {
 for (const price of [1, Number.MAX_SAFE_INTEGER]) assert.equal(guard.guardVenueFact({...venue, price}, options).status, 'PUBLISHED');
 for (const price of [0, -1, null, '', Number.MAX_SAFE_INTEGER + 1]) assert.equal(guard.guardVenueFact({...venue, price}, options).status, 'NEEDS_MANUAL');
 assert.equal(guard.guardVenueFact(null, options).status, 'NEEDS_MANUAL');
 assert.equal(guard.guardVenueFact({...venue, valid_until: iso(now)}, options).status, 'STALE');
});
test('guardRecord: bản ghi và đồng hồ biên -> trạng thái đúng', () => {
 assert.equal(guard.guardRecord(record, options).status, 'AVAILABLE');
 for (const value of [null, '', 0, -1, Number.MAX_SAFE_INTEGER, []]) assert.deepEqual(guard.guardRecord(value, options).reasons, ['INVALID_RECORD']);
 assert.deepEqual(guard.guardRecord(record, {...options, now: null}).reasons, ['INVALID_GUARD_CLOCK']);
 assert.deepEqual(guard.guardRecord({...record, aff_link: ''}, options).reasons, ['MISSING_AFF_LINK']);
});
test('guardFeed: rỗng, hỗn hợp và sai kiểu -> kết quả tương ứng', () => {
 assert.deepEqual(guard.guardFeed([], options), {status: 'AVAILABLE', checked: 0, held: []});
 const rows = [record, null, 0, -1, Number.MAX_SAFE_INTEGER];
 const result = guard.guardFeed(rows, options);
 assert.equal(result.status, 'HELD'); assert.equal(result.checked, rows.length);
 assert.equal(result.held.length, rows.length - 1);
 assert.ok(result.held.every(row => row.reasons.includes('INVALID_RECORD')));
 for (const value of [null, 0]) assert.throws(() => guard.guardFeed(value, options), TypeError);
});
test('affiliateTracking: tham số hợp lệ và sai -> kết quả đúng', () => {
 for (const [query, expected] of [['af_siteid=123', true], ['uls_trackid=0', true], ['', false],
  ['af_siteid=0', false], ['af_siteid=-1', false], ['af_siteid=999999999999999999999', false],
  ['af_siteid=123&af_siteid=123', false]]) assert.equal(guard.affiliateTracking(destination + '?' + query, config).found, expected);
 for (const value of [null, 0, -1, Number.MAX_SAFE_INTEGER]) assert.equal(guard.affiliateTracking(value, config).found, false);
});
test('affiliateHopAllowed: máy chủ và đường dẫn -> kết quả đúng', () => {
 for (const [value, expected] of [[destination, true], [destination + '/cart', false],
  ['https://evilshopee.vn/fixture', false], ['', false], [null, false], [0, false], [-1, false], [Number.MAX_SAFE_INTEGER, false]]) {
  assert.equal(guard.affiliateHopAllowed(value, 'shopee', config), expected);
 }
});
test('redirectResultPass: chuỗi và mã HTTP biên -> kết quả đúng', () => {
 assert.equal(guard.redirectResultPass(redirect, 'shopee', config), true);
 for (const value of [null, {}, 0, -1, Number.MAX_SAFE_INTEGER, {...redirect, http_status: 0},
  {...redirect, http_status: 300}, {...redirect, steps: []}, {...redirect, final_url: destination}]) {
  assert.equal(guard.redirectResultPass(value, 'shopee', config), false);
 }
});

async function mutant(before, after) {
 const url = new URL('../lib/truth-and-affiliate-guard.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2);
 const changed = source.replace(before, after).replace(/from '([^']+)'/g,
  (match, path) => path.startsWith('.') ? `from '${new URL(path, url).href}'` : match);
 return import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
}
const mutations = [
 ['guardVenueFact', 'until <= now', 'until < now', api => assert.equal(api.guardVenueFact({...venue, valid_until: iso(now)}, options).status, 'STALE')],
 ['guardRecord', "link.hostname !== 'go.isclix.com'", "!link.hostname.endsWith('go.isclix.com')", api => assert.deepEqual(api.guardRecord({...record, aff_link: link.replace('go.isclix.com', 'evilgo.isclix.com')}, options).reasons, ['UNWRAPPED_AFF_LINK'])],
 ['guardFeed', "held.length ? 'HELD' : 'AVAILABLE'", "held.length ? 'AVAILABLE' : 'HELD'", api => assert.equal(api.guardFeed([record, null], options).status, 'HELD')],
 ['affiliateTracking', 'parameters.af_siteid === config.publisherId', 'parameters.af_siteid !== config.publisherId', api => assert.equal(api.affiliateTracking(final, config).found, true)],
 ['affiliateHopAllowed', 'hosts.includes(url.hostname)', '!hosts.includes(url.hostname)', api => assert.equal(api.affiliateHopAllowed(destination, 'shopee', config), true)],
 ['redirectResultPass', 'result.http_status < 300', 'result.http_status < 200', api => assert.equal(api.redirectResultPass(redirect, 'shopee', config), true)]
];
for (const [name, before, after, contract] of mutations) test(`${name}: đổi điều kiện -> test bắt lỗi`, async () => {
 contract(guard);
 const changed = await mutant(before, after);
 assert.throws(() => contract(changed), {code: 'ERR_ASSERTION'});
});
