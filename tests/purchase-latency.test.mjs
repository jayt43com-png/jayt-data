import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {affiliateHopAllowed} from '../lib/truth-and-affiliate-guard.mjs';
const {measurePurchase, summarize} = createRequire(import.meta.url)('../scripts/do-duong-mua.cjs');
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };

function fixture(channel, {partner = 0.1, tracking = true, interstitial = false, publisher = permissions.publisherId, merchant = 0.1} = {}) {
 const source = 'https://' + permissions.channels[channel].domain + '/fixture-product';
 const affiliate = `https://go.isclix.com/deep_link/${publisher}/${permissions.channels[channel].campaignId}?url=${encodeURIComponent(source)}`;
 const click = 'https://click.accesstrade.vn/fixture';
 const final = source + (tracking ? '?af_siteid=' + permissions.publisherId : '');
 const calls = [];
 const get = async url => {
  calls.push(url);
  const next = url.includes('/go/') ? affiliate : url === affiliate ? click : url === click && !interstitial ? final : null;
  return {status: next ? 302 : 200, headers: new Headers(next ? {location: next} : {'content-type': 'text/html'}),
   page_check: 'URL_REACHED', timing: {time_total: url === click ? partner : url === final ? merchant : 0.05}};
 };
 return {get, calls, final};
}

test('exact AccessTrade intermediate host is allowed; spoofed hosts and insecure hops stay rejected', () => {
 for (const channel of ['cellphones', 'tiki']) {
  assert.equal(affiliateHopAllowed('https://click.accesstrade.vn/redirect', channel), true);
  for (const url of ['http://click.accesstrade.vn/redirect', 'https://click.accesstrade.vn.evil.invalid/',
   'https://click.accesstrade.vn@evil.invalid/', 'https://click.accesstrade.vn/login']) {
   assert.equal(affiliateHopAllowed(url, channel), false);
  }
 }
});

for (const channel of ['cellphones', 'tiki']) test(channel + ': measure each hop and require tracked merchant HTML', async () => {
 const f = fixture(channel), result = await measurePurchase('https://jayt43.com', '/go/snapshot-fixture', channel, f);
 assert.equal(result.status, 'PASS'); assert.equal(result.affiliateVerified, true);
 assert.equal(result.finalUrl, f.final); assert.equal(result.steps.length, 4);
 assert.equal(result.jaytSeconds, 0.05); assert.ok(Math.abs(result.partnerSeconds - 0.15) < 0.001);
 for (const options of [{tracking: false}, {interstitial: true}, {publisher: '1234'}]) {
  const bad = fixture(channel, options);
  const held = await measurePurchase('https://jayt43.com', '/go/snapshot-fixture', channel, bad);
  assert.equal(held.status, 'HELD'); assert.equal(held.affiliateVerified, false);
  if (options.publisher) assert.equal(bad.calls.length, 1);
 }
});

test('slow external partner is explained with data; slow merchant is not blamed on AccessTrade', async () => {
 const samples = [];
 for (const channel of ['cellphones', 'tiki']) for (let i = 0; i < 20; i++) {
  samples.push(await measurePurchase('https://jayt43.com', '/go/snapshot-fixture', channel, fixture(channel, {partner: 2.8})));
 }
 assert.ok(summarize(samples).every(row => row.status === 'EXTERNAL_SLOW' && row.count === 20));
 const slowMerchant = await measurePurchase('https://jayt43.com', '/go/snapshot-fixture', 'tiki', fixture('tiki', {merchant: 4}));
 assert.equal(summarize(Array(20).fill(slowMerchant)).find(row => row.channel === 'tiki').status, 'HELD');
 assert.equal(summarize(samples.slice(0, 1))[0].status, 'HELD');
});

test('each group of five needs four fast runs; missing affiliate proof always holds', () => {
 const samples = ['cellphones', 'tiki'].flatMap(channel => Array.from({length: 20}, (_, index) =>
  ({channel, status: index % 5 ? 'PASS' : 'SLOW', affiliateVerified: true, jaytSeconds: 0.1,
   partnerSeconds: index % 5 ? 0.1 : 0.7, totalSeconds: index % 5 ? 0.3 : 0.9})));
 assert.ok(summarize(samples).every(row => row.status === 'PASS'));
 samples[1].affiliateVerified = false;
 assert.equal(summarize(samples)[0].status, 'HELD');
});

test('off-origin and non-go inputs are rejected before any request', async () => {
 for (const path of ['https://evil.invalid/go/x', '/studio-api/snapshot']) {
  await assert.rejects(measurePurchase('https://jayt43.com', path, 'tiki', {get() { throw Error('MUST_NOT_FETCH'); }}), /GO_PATH_REQUIRED/);
 }
});
