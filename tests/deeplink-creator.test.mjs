import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeepLinks, eligibleUrl, DAILY_CAP} from '../lib/deeplink-creator.mjs';

const now = Date.parse('2026-11-17T05:00:00Z');
const ok = body => ({status: 200, json: {data: {success_link: body.urls.map(url => ({url_origin: url, aff_link: 'https://go.isclix.com/deep_link/1/' + body.campaign_id + '?url=' + encodeURIComponent(url)}))}}});

test('only https product URLs of approved campaigns are eligible; tracking query is stripped', () => {
 assert.equal(eligibleUrl('https://shopee.vn/product/1/2?utm_source=x&sp_atk=y').url, 'https://shopee.vn/product/1/2');
 assert.equal(eligibleUrl('http://shopee.vn/product/1/2').reason, 'URL_NOT_HTTPS');
 assert.equal(eligibleUrl('https://evil.example/x').reason, 'CAMPAIGN_NOT_APPROVED');
 assert.equal(eligibleUrl('https://u:p@shopee.vn/x').reason, 'URL_NOT_HTTPS');
 assert.equal(eligibleUrl('not a url').reason, 'URL_INVALID');
});
test('creates links per campaign, sends no personal data, and counts them', async () => {
 const bodies = [];
 const out = await createDeepLinks(['https://shopee.vn/product/1/2', 'https://tiki.vn/p-p1.html?spid=9'], null, {now, transport: async b => { bodies.push(b); return ok(b); }});
 assert.equal(Object.keys(out.links).length, 2); assert.equal(out.createdToday, 2); assert.equal(bodies.length, 2);
 assert.ok(bodies.every(b => Object.keys(b).sort().join() === 'campaign_id,create_shorten_link,sub1,urls'));
});
test('a URL is created once: second call reuses the stored link without calling the API', async () => {
 const first = await createDeepLinks(['https://shopee.vn/product/1/2'], null, {now, transport: async b => ok(b)});
 const second = await createDeepLinks(['https://shopee.vn/product/1/2'], first.state, {now, transport: async () => { throw Error('must not call'); }});
 assert.equal(Object.keys(second.links).length, 1);
});
test('daily cap of 500 holds the rest and resets next Vietnam day', async () => {
 const urls = Array.from({length: 520}, (_, i) => 'https://shopee.vn/product/1/' + (1000 + i));
 const out = await createDeepLinks(urls, null, {now, transport: async b => ok(b)});
 assert.equal(out.createdToday, DAILY_CAP); assert.equal(out.held.DAILY_CAP, 20);
 const next = await createDeepLinks(urls.slice(500), out.state, {now: now + 86400000, transport: async b => ok(b)});
 assert.equal(next.createdToday, 20);
});
test('API failure or non-isclix link is held, nothing is stored', async () => {
 const bad = await createDeepLinks(['https://shopee.vn/product/1/2'], null, {now, transport: async () => ({status: 429, json: {}})});
 assert.equal(Object.keys(bad.links).length, 0); assert.equal(bad.held.API_429, 1);
 const odd = await createDeepLinks(['https://shopee.vn/product/1/3'], null, {now, transport: async b => ({status: 200, json: {data: {success_link: [{url_origin: b.urls[0], aff_link: 'https://evil.example/x'}]}}})});
 assert.equal(odd.held.NO_LINK_RETURNED, 1);
});
