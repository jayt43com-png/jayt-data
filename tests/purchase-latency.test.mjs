import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {affiliateHopAllowed} from '../lib/truth-and-affiliate-guard.mjs';
const {measurePurchase, summarize, loadPurchasePaths, main} = createRequire(import.meta.url)('../scripts/do-duong-mua.cjs');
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
   body: '<title>Fixture product</title>', page_check: 'URL_REACHED', timing: {time_total: url === click ? partner : url === final ? merchant : 0.05}};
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

const storedSnapshot = JSON.parse(await readFile(new URL('./fixtures/V2-310/snapshot.json', import.meta.url), 'utf8'));
const snapshotNow = Date.parse(storedSnapshot.generatedAt);
// Exercise the available branch on the stored snapshot shape, without publishing test paths.
const availableSnapshot = () => ({...structuredClone(storedSnapshot), shelves: [{items: ['cellphones', 'tiki'].map(platform =>
 ({platform, status: 'AVAILABLE', expiresAt: new Date(snapshotNow + 1000).toISOString(), goPath: '/go/snapshot-TESTONLY-' + platform}))}]});
const snapshotGet = snapshot => async () => ({status: 200, body: JSON.stringify(snapshot)});

test('snapshot loader uses the real endpoint and accepts available same-origin purchase paths', async () => {
 const result = await loadPurchasePaths('https://jayt43.com', {now: snapshotNow, get: async url => {
  assert.equal(url, 'https://jayt43.com/studio-api/snapshot');
  return snapshotGet(availableSnapshot())();
 }});
 assert.equal(result.status, 'READY');
 assert.deepEqual(Object.keys(result.paths), ['cellphones', 'tiki']);
});

test('unavailable HTTP, transport, invalid JSON and non-live data skip with fixed reasons', async () => {
 for (const status of [301, 400, 404, 503]) {
  const result = await loadPurchasePaths('https://jayt43.com', {get: async () => ({status})});
  assert.equal(result.status, 'SKIPPED'); assert.equal(result.reason, 'SNAPSHOT_HTTP'); assert.equal(result.httpStatus, status);
 }
 for (const [get, reason] of [
  [async () => { throw Error('private transport detail'); }, 'SNAPSHOT_TRANSPORT_OR_TIMEOUT'],
  [async () => ({status: 200, body: '<html>'}), 'SNAPSHOT_INVALID_JSON'],
  ...[null, {}, {...availableSnapshot(), fixtureOnly: true}, {...availableSnapshot(), fixtureOnly: undefined},
   {...availableSnapshot(), shelves: {}}, {...availableSnapshot(), schema: 'other'}].map(value => [snapshotGet(value), 'REAL_SNAPSHOT_REQUIRED'])
 ]) {
  const result = await loadPurchasePaths('https://jayt43.com', {get});
  assert.equal(result.status, 'SKIPPED'); assert.equal(result.reason, reason);
  assert.doesNotMatch(JSON.stringify(result), /private/);
 }
});

test('stored empty snapshot and expired, missing or unsafe paths cannot start measurements', async () => {
 const empty = await loadPurchasePaths('https://jayt43.com', {get: snapshotGet(storedSnapshot), now: snapshotNow});
 assert.equal(empty.reason, 'MISSING_LIVE_PURCHASE_PATH');
 assert.deepEqual(empty.missingChannels, ['cellphones', 'tiki']);
 for (const patch of [{expiresAt: new Date(snapshotNow).toISOString()}, {expiresAt: 'invalid'}, {status: 'HELD'},
  {goPath: undefined}, {goPath: 'https://evil.invalid/go/x'}, {goPath: '//evil.invalid/go/x'},
  {goPath: 'https://user:pass@jayt43.com/go/x'}, {goPath: 'http://jayt43.com/go/x'}, {goPath: '/snapshot'}]) {
  const snapshot = availableSnapshot(); Object.assign(snapshot.shelves[0].items[0], patch);
  const result = await loadPurchasePaths('https://jayt43.com', {get: snapshotGet(snapshot), now: snapshotNow});
  assert.equal(result.status, 'SKIPPED'); assert.deepEqual(result.missingChannels, ['cellphones']);
 }
 const boundary = availableSnapshot(); boundary.shelves.unshift(null, {items: null});
 assert.equal((await loadPurchasePaths('https://jayt43.com', {get: snapshotGet(boundary), now: snapshotNow + 999})).status, 'READY');
});

test('live entrypoint logs skip without measuring; explicit live remains required', async () => {
 const logs = [];
 const options = {get: async () => ({status: 503}), measure() { assert.fail('MUST_NOT_MEASURE'); }, write: line => logs.push(JSON.parse(line))};
 await main(['--live', '--before'], options);
 assert.deepEqual(logs, [{phase: 'before', status: 'SKIPPED', reason: 'SNAPSHOT_HTTP', source: 'https://jayt43.com/studio-api/snapshot', httpStatus: 503}]);
 await assert.rejects(main([], options), /EXPLICIT_LIVE_REQUIRED/);
});

test('live entrypoint still takes forty measurements and holds failed affiliate proof', async () => {
 const snapshot = availableSnapshot();
 for (const item of snapshot.shelves[0].items) item.expiresAt = new Date(Date.now() + 60000).toISOString();
 const previous = process.exitCode;
 try {
  for (const verified of [true, false]) {
   process.exitCode = 0;
   const logs = [], calls = [];
   await main(['--live'], {get: snapshotGet(snapshot), write: line => logs.push(JSON.parse(line)),
    open: async () => ({close: async () => {}}), render: async () => ({status: 'PASS', browser_visibility: 'VISIBLE', browser_affiliate_verified: true}),
    measure: async (base, path, channel) => {
    calls.push({base, path, channel});
    return {channel, status: verified ? 'PASS' : 'HELD', affiliateVerified: verified, jaytSeconds: 0.1, partnerSeconds: 0.1, totalSeconds: 0.3};
   }});
   assert.equal(calls.length, 40); assert.equal(logs.length, 41);
   assert.ok(calls.every(call => call.path === '/go/snapshot-TESTONLY-' + call.channel));
   assert.ok(logs[40].summary.every(row => row.status === (verified ? 'PASS' : 'HELD')));
   assert.equal(process.exitCode, verified ? 0 : 2);
  }
 } finally { process.exitCode = previous; }
});


test('snapshot HTTP diagnostic: Tiki short hop -> separate timing and tracked arrival', async () => {
 const f = fixture('tiki'), short = 'https://ti.ki/fixture', click = 'https://click.accesstrade.vn/fixture';
 const result = await measurePurchase('https://jayt43.com', '/go/snapshot-fixture', 'tiki', {get: async url => {
  if (url === short) return {status: 302, headers: new Headers({location: f.final}), timing: {time_total: 0.2}};
  const response = await f.get(url);
  if (url === click) response.headers.set('location', short);
  return response;
 }});
 assert.equal(result.status, 'PASS');
 assert.equal(result.affiliateVerified, true);
 assert.equal(result.tikiPartnerSeconds, 0.2);
 assert.equal(result.steps.length, 5);
 assert.equal(result.finalUrl, f.final);
});

async function liveBrowserFixture({invoke = main, render, open} = {}) {
 const snapshot = availableSnapshot(), logs = [], rendered = [], closed = [];
 for (const item of snapshot.shelves[0].items) item.expiresAt = new Date(Date.now() + 60000).toISOString();
 const previous = process.exitCode;
 try {
  process.exitCode = 0;
  await invoke(['--live'], {get: snapshotGet(snapshot), write: line => logs.push(JSON.parse(line)),
   measure: async (base, path, channel) => ({channel, status: 'PASS', affiliateVerified: true,
    productUrl: 'https://' + permissions.channels[channel].domain + '/fixture-product',
    jaytSeconds: 0.1, partnerSeconds: 0.1, merchantSeconds: 0.1, totalSeconds: 0.3}),
   open: open ?? (async directory => ({close: async () => { closed.push(directory); }})),
   render: async (path, options) => {
    rendered.push({path, width: options.width});
    return render ? render(path, options, rendered.length - 1) :
     {status: 'PASS', browser_visibility: 'VISIBLE', browser_affiliate_verified: true, browser_visible_seconds: 0.8};
   }});
  return {logs, rendered, closed, exitCode: process.exitCode};
 } finally { process.exitCode = previous; }
}

test('AF-02 nối dây dương: --live đo trang thật cả hai khổ và giữ đích mua -> PASS', async () => {
 const result = await liveBrowserFixture();
 assert.equal(result.exitCode, 0);
 assert.equal(result.logs.at(-1).metric, 'BROWSER_VISIBLE_TRACKED_MERCHANT');
 assert.ok(result.logs.at(-1).summary.every(row => row.status === 'PASS' && row.browser.status === 'PASS'));
 assert.equal(result.rendered.length, result.logs.length - 1);
 assert.equal(result.closed.length, result.rendered.length);
 for (const platform of ['cellphones', 'tiki']) {
  const paths = result.rendered.filter(row => row.path.platform === platform);
  assert.deepEqual(new Set(paths.map(row => row.width)), new Set([375, 1280]));
  assert.ok(paths.every(({path}) => path.go_url === 'https://jayt43.com/go/snapshot-TESTONLY-' + platform &&
   path.product_url === 'https://' + permissions.channels[platform].domain + '/fixture-product'));
 }
});

test('AF-02 nối dây âm: HTTP nhanh nhưng thiếu hình hiện hoặc tracking trình duyệt -> HELD', async () => {
 for (const patch of [{browser_visibility: 'UNCONFIRMED'}, {browser_affiliate_verified: false},
  {browser_affiliate_verified: undefined}, {status: 'FAIL'}]) {
  const result = await liveBrowserFixture({render: async () =>
   ({status: 'PASS', browser_visibility: 'VISIBLE', browser_affiliate_verified: true, ...patch})});
  assert.equal(result.exitCode, 2);
  assert.ok(result.logs.at(-1).summary.every(row => row.status === 'HELD' && row.browser.status === 'FAIL'));
 }
});

test('AF-02 nối dây biên: bốn lần thấy trong nhóm năm đạt, ba lần -> HELD', async () => {
 for (const failures of [1, 2]) {
  const result = await liveBrowserFixture({render: async (path, options, index) =>
   ({status: Math.floor(index / 2) % 5 < failures ? 'FAIL' : 'PASS',
    browser_visibility: 'VISIBLE', browser_affiliate_verified: true})});
  assert.equal(result.exitCode, failures === 1 ? 0 : 2);
  assert.ok(result.logs.at(-1).summary.every(row => row.status === (failures === 1 ? 'PASS' : 'HELD')));
 }
});

test('AF-02 nối dây biên tải: mọi lần mở hoặc đo lỗi -> HELD, vẫn xử lý hết và đóng trình duyệt', async () => {
 for (const stage of ['open', 'render', 'close']) {
  let opened = 0, closed = 0;
  const result = await liveBrowserFixture({open: async () => {
   opened++;
   if (stage === 'open') throw Error('fixture browser unavailable');
   return {close: async () => { closed++; if (stage === 'close') throw Error('fixture close'); }};
  }, render: async () => { if (stage === 'render') throw Error('fixture render');
   return {status: 'PASS', browser_visibility: 'VISIBLE', browser_affiliate_verified: true};
  }});
  assert.equal(result.exitCode, 2);
  assert.equal(opened, result.logs.length - 1);
  assert.equal(closed, stage === 'open' ? 0 : opened);
  assert.ok(result.logs.slice(0, -1).every(row => row.browser.reason === 'BROWSER_MEASUREMENT_FAILED'));
  assert.ok(result.logs.at(-1).summary.every(row => row.status === 'HELD'));
 }
});

test('AF-02 nối dây tự bắt lỗi: bỏ điều kiện chặn kết quả trình duyệt -> test thất bại', async () => {
 const sourceUrl = new URL('../scripts/do-duong-mua.cjs', import.meta.url);
 const source = await readFile(sourceUrl, 'utf8');
 const condition = "browser.status === 'FAIL' ? 'HELD' : row.status";
 assert.equal(source.split(condition).length, 2);
 const guardModule = await import('../lib/truth-and-affiliate-guard.mjs');
 const sandbox = {require: createRequire(sourceUrl), module: {exports: {}}, process, URL, console, guardModule};
 runInNewContext(source.replace(condition, 'row.status').replaceAll("await import('../lib/truth-and-affiliate-guard.mjs')", 'guardModule'),
  sandbox, {filename: sourceUrl.href});
 const rejectsInvisible = async invoke => {
  const result = await liveBrowserFixture({invoke, render: async () => ({status: 'FAIL', browser_visibility: 'UNCONFIRMED'})});
  assert.equal(result.exitCode, 2);
  assert.ok(result.logs.at(-1).summary.every(row => row.status === 'HELD'));
 };
 await rejectsInvisible(main);
 await assert.rejects(() => rejectsInvisible(sandbox.module.exports.main), {code: 'ERR_ASSERTION'});
});
