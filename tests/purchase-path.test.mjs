import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {guardRecord, affiliateTracking} from '../lib/truth-and-affiliate-guard.mjs';
const {validatePaths, measurePath, measureBrowser, openBrowser, summarizeBrowser: summarize, parseCurl} = createRequire(import.meta.url)('../scripts/do-duong-mua.cjs');

// Synthetic transport only; these are not issued links or live timing evidence.
const path = {platform: 'tiki', go_url: 'https://jayt43.com/go/test-only', product_url: 'https://tiki.vn/test-only-p123.html?spid=456'};
const wrapper = 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent(path.product_url);
const click = 'https://click.accesstrade.vn/test-only';
const final = path.product_url + '&af_siteid=7056405346456083290';
const response = (status, seconds, location = null) => ({status, seconds, location, content_type: 'text/html', html: '<title>Test fixture</title>'});
const chain = () => new Map([[path.go_url, response(302, 0.04, wrapper)], [wrapper, response(302, 0.08, click)],
 [click, response(302, 0.12, final)], [final, response(200, 0.3)]]);
async function measure(map) {
 const requested = [];
 const result = await measurePath(path, {guardRecord, affiliateTracking, get: async url => {
  requested.push(url);
  assert.ok(map.has(url), 'unexpected network destination');
  return map.get(url);
 }});
 return {result, requested};
}

test('requires both real merchant routes, rejects credentials and foreign hosts', () => {
 const cellphones = {platform: 'cellphones', go_url: 'https://jayt43.com/go/test-cellphones', product_url: 'https://cellphones.com.vn/test-only.html'};
 assert.equal(validatePaths([path, cellphones]).length, 2);
 assert.throws(() => validatePaths([path, path]), /TWO_MERCHANT/);
 assert.throws(() => validatePaths([{...path, go_url: 'https://elsewhere.test/go/test'}, cellphones]), /INVALID_PURCHASE/);
 assert.throws(() => validatePaths([{...path, go_url: 'https://user:pass@jayt43.com/go/test'}, cellphones]), /UNSAFE_URL/);
});

test('parses curl timing rather than treating wall-clock time as server time', () => {
 const result = parseCurl('HTTP/1.1 302 Found\r\n\r\n\nJAYT_TIMING:' + JSON.stringify({http_code: 302,
  redirect_url: wrapper, time_total: 0.42, time_namelookup: 0.01, time_connect: 0.02, time_appconnect: 0.06, time_starttransfer: 0.4}), '');
 assert.equal(result.status, 302);
 assert.equal(result.location, wrapper);
 assert.equal(result.seconds, 0.42);
 assert.equal(result.first_byte_seconds, 0.4);
 assert.throws(() => parseCurl('no timing', ''), /CURL_TIMING_MISSING/);
});

test('times every hop including click.accesstrade, preserves tracking and marks browser unmeasured', async () => {
 const {result, requested} = await measure(chain());
 assert.equal(result.status, 'HTTP_PASS');
 assert.equal(result.browser_visibility, 'UNMEASURED');
 assert.equal(requested.length, 4);
 assert.ok(Math.abs(result.accesstrade_seconds - 0.2) < 1e-8);
 assert.ok(Math.abs(result.total_seconds - 0.54) < 1e-8);
});

test('attributes AccessTrade slowness without reporting a pass', async () => {
 const map = chain();
 map.get(click).seconds = 2.8;
 const {result} = await measure(map);
 assert.equal(result.status, 'SLOW');
 assert.equal(result.reason, 'HTTP_PATH_OVER_3_SECONDS');
 assert.equal(result.jayt_seconds, 0.04);
 assert.ok(result.accesstrade_seconds > 2.8);
});

test('observed Tiki ti.ki hop is timed separately and never bypasses affiliate verification', async () => {
 const map = chain(), short = 'https://ti.ki/test-only';
 map.get(click).location = short;
 map.set(short, response(302, 2.7, final));
 const {result, requested} = await measure(map);
 assert.equal(result.status, 'SLOW');
 assert.equal(result.partner_seconds, 2.7);
 assert.equal(result.jayt_seconds, 0.04);
 assert.equal(requested.length, 5);
 const summary = summarize(Array.from({length: 20}, () => result))[1];
 assert.equal(summary.slowest_layer_counts.partner, 20);
 assert.equal(summary.external_over_budget, 20);
 assert.equal(summary.status, 'FAIL');
 assert.equal(summary.browser_visibility, 'UNCONFIRMED');
 // A faster short hop passes only after reaching the original tracked product.
 map.get(short).seconds = 0.1;
 assert.equal((await measure(map)).result.status, 'HTTP_PASS');
 map.get(short).location = path.product_url;
 map.set(path.product_url, response(200, 0.1));
 assert.equal((await measure(map)).result.reason, 'FINAL_AFFILIATE_UNCONFIRMED');
 // Starting /go at an unproven short URL remains forbidden.
 map.get(path.go_url).location = short;
 assert.equal((await measure(map)).result.reason, 'JAYT_AFFILIATE_UNCONFIRMED');
});

test('Tiki short host is not allowed for CellphoneS or lookalike hosts', async () => {
 const cellphones = {platform: 'cellphones', go_url: path.go_url, product_url: 'https://cellphones.com.vn/test-only.html'};
 const cellWrapper = wrapper.replace('4348614231480407268', '6259155740535091857')
  .replace(encodeURIComponent(path.product_url), encodeURIComponent(cellphones.product_url));
 for (const [purchase, first, short] of [[path, wrapper, 'https://ti.ki.evil.test/test-only'],
  [cellphones, cellWrapper, 'https://ti.ki/test-only']]) {
  const requested = [];
  const result = await measurePath(purchase, {guardRecord, affiliateTracking, get: async url => {
   requested.push(url);
   return response(302, 0.01, url === path.go_url ? first : short);
  }});
  assert.equal(result.reason, 'UNSAFE_REDIRECT');
  assert.equal(requested.length, 2);
 }
});

test('cannot skip wrapper or use a different publisher', async () => {
 for (const destination of [final, wrapper.replace('7056405346456083290', '123')]) {
  const map = chain();
  map.get(path.go_url).location = destination;
  const {result, requested} = await measure(map);
  assert.equal(result.reason, 'JAYT_AFFILIATE_UNCONFIRMED');
  assert.equal(requested.length, 1);
 }
});

test('rejects an unsafe hop before sending a request', async () => {
 const map = chain();
 map.get(click).location = 'https://untrusted.test/';
 const {result, requested} = await measure(map);
 assert.equal(result.reason, 'UNSAFE_REDIRECT');
 assert.equal(requested.length, 3);
});

test('HTML/JavaScript interstitial is unmeasured rather than silently bypassed', async () => {
 const map = chain();
 map.set(click, response(200, 0.2));
 assert.equal((await measure(map)).result.reason, 'CLIENT_REDIRECT_UNMEASURED');
});

test('rejects stripped tracking, wrong product variant, and merchant challenges', async () => {
 for (const destination of [path.product_url, final.replace('spid=456', 'spid=999')]) {
  const map = chain();
  map.get(click).location = destination;
  map.set(destination, response(200, 0.2));
  assert.equal((await measure(map)).result.reason, 'FINAL_AFFILIATE_UNCONFIRMED');
 }
 const map = chain();
 map.get(final).html = '<title>Captcha</title>';
 assert.equal((await measure(map)).result.reason, 'BLOCKED_OR_LOGIN');
});

test('requires twenty observations and four successes in each group of five', () => {
 const samples = ['tiki', 'cellphones'].flatMap(platform => Array.from({length: 20}, (_, i) => ({platform, status: i % 5 ? 'PASS' : 'SLOW', browser_visibility: 'VISIBLE', browser_affiliate_verified: true})));
 assert.ok(summarize(samples).every(row => row.status === 'PASS'));
 samples[1].status = 'SLOW';
 assert.equal(summarize(samples).find(row => row.platform === 'tiki').status, 'FAIL');
 assert.ok(summarize(samples.slice(0, 19)).every(row => row.status === 'FAIL'));
});

test('summary separates completed traces from failures and attributes slow hops without waiving the gate', async () => {
 const fast = (await measure(chain())).result;
 const map = chain();
 map.get(click).seconds = 2.8;
 const slow = (await measure(map)).result;
 const rows = Array.from({length: 20}, () => slow);
 const summary = summarize(rows).find(row => row.platform === 'tiki');
 assert.equal(summary.status, 'FAIL');
 assert.equal(summary.completed, 20);
 assert.equal(summary.slowest_layer_counts.accesstrade, 20);
 assert.equal(summary.timing.jayt_seconds.p95, 0.04);
 assert.equal(summary.timing.accesstrade_seconds.p50, slow.accesstrade_seconds);
 assert.equal(summary.reasons.HTTP_PATH_OVER_3_SECONDS, 20);
 const partial = summarize([fast, {...slow, status: 'FAIL', reason: 'TRANSPORT_ERROR', total_seconds: 99}])[1];
 assert.equal(partial.completed, 1);
 assert.equal(partial.timing.total_seconds.max, fast.total_seconds);
 assert.equal(partial.reasons.TRANSPORT_ERROR, 1);
 const missing = summarize([])[0];
 assert.equal(missing.timing.total_seconds.p95, null);
 assert.equal(missing.status, 'FAIL');
});

async function browserFixture({visible = true, seconds = 0.8, atSeconds = 0.2, destination = final,
 first = wrapper, title = 'Test product', httpStatus = 200, foreignFrame = false} = {}) {
 let listener, clock = 0;
 const browser = {on: fn => { listener = fn; }, send: async (method, params) => {
  if (method === 'Page.getFrameTree') return {frameTree: {frame: {id: 'main'}}};
  if (method === 'Page.navigate') {
   for (const [url, time] of [[path.go_url, 0.01], [first, 0.04], [destination, 0.04 + atSeconds]]) {
    clock = time * 1000;
    listener({method: 'Network.requestWillBeSent', params: {type: 'Document', frameId: foreignFrame ? 'child' : 'main', request: {url}}});
   }
   listener({method: 'Network.responseReceived', params: {type: 'Document', frameId: 'main', response: {status: httpStatus}}});
  }
  if (method === 'Runtime.evaluate') {
   // Parse the exact browser expression too: a CDP stub must not hide a syntax error.
   new Function('return ' + params.expression);
   clock = visible && !foreignFrame ? seconds * 1000 : 11000;
   return {result: {value: {visible, url: destination, title, text: 'Test product details'}}};
  }
  return {};
 }};
 return measureBrowser(path, {browser, guardRecord, affiliateTracking, now: () => clock});
}

test('browser visibility and browser AccessTrade dwell determine the gate', async () => {
 const fast = await browserFixture();
 assert.equal(fast.status, 'PASS');
 assert.equal(fast.browser_visibility, 'VISIBLE');
 assert.equal(fast.browser_visible_seconds, 0.8);
 assert.ok(Math.abs(fast.browser_accesstrade_seconds - 0.2) < 1e-8);
 assert.equal((await browserFixture({seconds: 3.01})).reason, 'BROWSER_VISIBLE_OVER_3_SECONDS');
 assert.equal((await browserFixture({atSeconds: 0.51})).reason, 'BROWSER_ACCESSTRADE_OVER_0_5_SECONDS');
 assert.equal((await browserFixture({seconds: 3})).status, 'PASS');
 assert.equal((await browserFixture({visible: false})).reason, 'MERCHANT_NOT_VISIBLE');
 assert.equal((await browserFixture({foreignFrame: true})).status, 'FAIL');
});

test('browser rejects lost tracking, wrong publisher, wrong product, unsafe redirects and challenges', async () => {
 for (const destination of [path.product_url, final.replace('spid=456', 'spid=999')]) {
  assert.equal((await browserFixture({destination})).reason, 'FINAL_AFFILIATE_UNCONFIRMED');
 }
 assert.equal((await browserFixture({first: wrapper.replace('7056405346456083290', '123')})).reason, 'JAYT_AFFILIATE_UNCONFIRMED');
 assert.equal((await browserFixture({destination: 'https://tiki.vn.evil.test/product'})).reason, 'UNSAFE_REDIRECT');
 assert.equal((await browserFixture({title: 'Captcha'})).reason, 'BLOCKED_OR_LOGIN');
 assert.equal((await browserFixture({httpStatus: 403})).reason, 'FINAL_AFFILIATE_UNCONFIRMED');
});

test('twenty fast HTTP traces without browser evidence can never pass the purchase gate', async () => {
 const http = (await measure(chain())).result;
 assert.equal(summarize(Array.from({length: 20}, () => http))[1].status, 'FAIL');
 const browser = await browserFixture();
 const rows = Array.from({length: 20}, () => ({...http, ...browser}));
 assert.equal(summarize(rows)[1].status, 'PASS');
 rows[0] = {...rows[0], ...await browserFixture({visible: false})};
 rows[1] = {...rows[1], ...await browserFixture({seconds: 3.1})};
 assert.equal(summarize(rows)[1].status, 'FAIL');
});

test('twenty tracked visible arrivals accept evidenced AccessTrade delay without calling it fast', async () => {
 // Contract fixture based on the reported 2.8-second AccessTrade delay; not live measurements.
 const map = chain();
 map.get(click).seconds = 2.8;
 const http = (await measure(map)).result;
 const browser = await browserFixture({seconds: 3.2, atSeconds: 2.88});
 assert.equal(browser.browser_affiliate_verified, true);
 const sample = {...http, http_status: http.status, http_reason: http.reason, ...browser};
 const rows = Array.from({length: 20}, () => ({...sample}));
 const summary = summarize(rows)[1];
 assert.equal(summary.status, 'EXTERNAL_SLOW');
 assert.ok(summary.groups.every(group => group.external_slow === 5 && group.browser_pass === 0));
 assert.match(summary.external_delay_explanation, /AccessTrade/);
 assert.equal(summary.timing.browser_visible_seconds.max, 3.2);
 for (const broken of [
  {browser_affiliate_verified: false}, {http_status: 'FAIL'}, {http_status: undefined},
  {browser_visibility: 'UNCONFIRMED'}, {status: 'FAIL'}, {jayt_seconds: 0.6},
  {total_seconds: 4}, {accesstrade_seconds: NaN}, {browser_steps: undefined},
  {browser_accesstrade_seconds: 0.2}, {browser_accesstrade_seconds: 4},
  {...await browserFixture({destination: path.product_url})},
  {...await browserFixture({visible: false})}
 ]) {
  // One broken proof must invalidate the exception, even among nineteen explained samples.
  assert.equal(summarize([{...sample, ...broken}, ...rows.slice(1)])[1].status, 'FAIL', JSON.stringify(broken));
 }
 assert.equal(summarize(rows.slice(1))[1].status, 'FAIL');
 const fastHttp = (await measure(chain())).result;
 const mixed = rows.map((row, index) => index % 5 ? row : {...fastHttp, http_status: fastHttp.status, ...browser});
 assert.equal(summarize(mixed)[1].status, 'FAIL', 'fast HTTP cannot explain a slow browser');
});

test('tracked visible arrivals explain merchant and Tiki partner delay with both traces', async () => {
 // GIẢ ĐỊNH: regression contracts from the review timings, not twenty live measurements.
 for (const layer of ['merchant', 'partner']) {
  const map = chain();
  if (layer === 'merchant') {
   map.get(path.go_url).seconds = 0.1;
   map.get(final).seconds = 2.8;
  } else {
   map.get(click).location = 'https://ti.ki/test-only';
   map.set('https://ti.ki/test-only', response(302, 2.7, final));
  }
  const http = (await measure(map)).result;
  const browser = await browserFixture({seconds: 3.2});
  if (layer === 'partner') browser.browser_steps.splice(2, 0,
   {url: 'https://ti.ki/test-only', layer: 'partner', at_seconds: 0.24});
  if (layer === 'partner') browser.browser_steps.at(-1).at_seconds = 2.94;
  const sample = {...http, http_status: http.status, ...browser};
  const rows = Array.from({length: 20}, () => sample);
  const summary = summarize(rows)[1];
  assert.equal(summary.status, 'EXTERNAL_SLOW', layer);
  assert.equal(summary.slowest_layer_counts[layer], 20);
  assert.ok(summary.groups.every(group => group.external_slow === 5 && group.browser_pass === 0));
  assert.match(summary.external_delay_explanation, /outside JayT/);
  for (const broken of [
   {browser_affiliate_verified: false}, {http_status: 'FAIL'}, {jayt_seconds: 0.6},
   {browser_steps: []}, {browser_steps: sample.browser_steps.map((step, i) => i === 1 ? {...step, at_seconds: 0.6} : step)},
   {browser_visible_seconds: 0.1}, {total_seconds: NaN}, {merchant_seconds: -1}
  ]) assert.equal(summarize([{...sample, ...broken}, ...rows.slice(1)])[1].status, 'FAIL', layer + JSON.stringify(broken));
  assert.equal(summarize(rows.slice(1))[1].status, 'FAIL');
  const fastHttp = (await measure(chain())).result;
  assert.equal(summarize(rows.map(() => ({...sample, ...fastHttp, http_status: fastHttp.status, ...browser})))[1].status,
   'FAIL', 'fast HTTP cannot explain external browser delay');
 }
});

test('visibility predicate rejects empty pages, hidden placeholders, unloaded images and challenges', async () => {
 let expression;
 const browser = {on() {}, send: async (method, params) => {
  if (method === 'Page.getFrameTree') return {frameTree: {frame: {id: 'main'}}};
  if (method === 'Runtime.evaluate') { expression = params.expression; throw Error('capture'); }
  return {};
 }};
 let ticks = 0;
 await measureBrowser(path, {browser, guardRecord, affiliateTracking, now: () => ticks++ * 2000});
 const element = () => ({innerText: 'Test product', parentElement: null, closest: () => null,
  getBoundingClientRect: () => ({width: 200, height: 100, top: 0, bottom: 100, left: 0, right: 200})});
 const heading = element(), image = {...element(), complete: true, naturalWidth: 200, width: 200, height: 100};
 const body = {...element(), innerText: 'Test product details '.repeat(8)};
 const context = {requestAnimationFrame: fn => fn(), location: {href: final}, innerHeight: 812, innerWidth: 375,
  getComputedStyle: el => ({visibility: 'visible', display: 'block', opacity: el.hidden ? '0' : '1'}),
  document: {title: 'Test product', body, images: [image], querySelectorAll: () => [heading]}};
 assert.equal((await runInNewContext(expression, context)).visible, true);
 heading.parentElement = {hidden: true};
 assert.equal((await runInNewContext(expression, context)).visible, false);
 heading.parentElement = null;
 heading.closest = () => ({});
 assert.equal((await runInNewContext(expression, context)).visible, false);
 heading.closest = () => null;
 image.complete = false;
 assert.equal((await runInNewContext(expression, context)).visible, false);
 image.complete = true;
 body.innerText = '';
 assert.equal((await runInNewContext(expression, context)).visible, false);
});

test('real Chrome offline redirects: visible product passes, blank/late/untracked pages fail', {skip: !process.env.CHROME_PATH}, async () => {
 for (const scenario of ['fast', 'late', 'blank', 'untracked', 'client-redirect', 'external-slow', 'merchant-slow']) {
  const directory = await mkdtemp(join(process.cwd(), '.jayt-browser-test-'));
  let browser;
  try {
   browser = await openBrowser(directory);
   await browser.send('Fetch.enable', {patterns: [{urlPattern: '*'}]});
   const destination = scenario === 'untracked' ? path.product_url : final;
   const product = '<h1>Test product</h1><img width="200" height="100" src="data:image/svg+xml,' +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="black"/></svg>') + '">' +
    '<p>' + 'Offline product fixture. '.repeat(10) + '</p>';
   browser.on(({method, params}) => {
    if (method !== 'Fetch.requestPaused') return;
    const clientRedirect = scenario === 'client-redirect' && params.request.url === wrapper;
    const next = params.request.url === path.go_url ? wrapper : params.request.url === wrapper && !clientRedirect ? destination : null;
    const html = '<!doctype html><title>Test product</title>' + (scenario === 'blank' ? '' : scenario === 'late' ?
     '<script>setTimeout(() => document.body.innerHTML = ' + JSON.stringify(product) + ', 3200)</script>' : product);
    const fulfill = () => browser.send('Fetch.fulfillRequest', {requestId: params.requestId, responseCode: next ? 302 : 200,
     responseHeaders: next ? [{name: 'Location', value: next}] : [{name: 'Content-Type', value: 'text/html; charset=utf-8'}],
     body: Buffer.from(next ? '' : clientRedirect ? '<script>setTimeout(() => location.href = ' + JSON.stringify(destination) + ', 150)</script>' : html).toString('base64')}).catch(() => {});
    if (scenario === 'external-slow' && params.request.url === wrapper) setTimeout(fulfill, 2800);
    else if (scenario === 'merchant-slow' && params.request.url === destination) setTimeout(fulfill, 3200);
    else void fulfill();
   });
   const result = await measureBrowser(path, {browser, guardRecord, affiliateTracking, width: scenario === 'late' ? 1280 : 375});
   assert.equal(result.status, ['fast', 'client-redirect'].includes(scenario) ? 'PASS' : ['late', 'external-slow', 'merchant-slow'].includes(scenario) ? 'SLOW' : 'FAIL', JSON.stringify(result));
   if (scenario === 'late') assert.ok(result.browser_visible_seconds > 3);
   if (scenario === 'external-slow') {
    const map = chain();
    map.get(click).seconds = 2.8;
    const http = (await measure(map)).result;
    const summary = summarize(Array.from({length: 20}, () => ({...http, http_status: http.status, ...result})))[1];
    assert.equal(summary.status, 'EXTERNAL_SLOW', JSON.stringify(summary));
    assert.ok(result.browser_accesstrade_seconds >= 2.8);
   }
   if (scenario === 'merchant-slow') {
    const map = chain();
    map.get(final).seconds = 3.2;
    const http = (await measure(map)).result;
    const summary = summarize(Array.from({length: 20}, () => ({...http, http_status: http.status, ...result})))[1];
    assert.equal(summary.status, 'EXTERNAL_SLOW', JSON.stringify(summary));
    assert.ok(result.browser_visible_seconds > 3);
    assert.ok(result.browser_accesstrade_seconds < 0.5);
   }
  } finally {
   if (browser) await browser.close();
   await rm(directory, {recursive: true, force: true});
  }
 }
});


test('AccessTrade threshold: below, equal, above and missing timing -> exact gate', async () => {
 for (const [seconds, expected] of [[0.419, 'HTTP_PASS'], [0.42, 'SLOW'], [0.421, 'SLOW'], [undefined, 'FAIL']]) {
  const map = chain(); map.get(click).seconds = seconds;
  const result = (await measure(map)).result;
  assert.equal(result.status, expected);
  if (seconds === 0.42) assert.equal(result.accesstrade_seconds, 0.5);
 }
 assert.equal((await browserFixture({atSeconds: 0.5})).status, 'SLOW');
});

test('HTTP transport and redirect bounds: invalid timing, loops and all failures -> held', async () => {
 for (const seconds of [NaN, -1, Infinity]) {
  const map = chain(); map.get(click).seconds = seconds;
  assert.equal((await measure(map)).result.reason, 'INVALID_TIMING');
 }
 const loop = chain(); loop.get(click).location = wrapper;
 assert.equal((await measure(loop)).result.reason, 'REDIRECT_LOOP');
 const missing = chain(); missing.get(click).location = null;
 assert.equal((await measure(missing)).result.reason, 'MISSING_LOCATION');
 const failure = await measurePath(path, {guardRecord, affiliateTracking, get: async () => { throw Error('fixture transport'); }});
 assert.equal(failure.reason, 'TRANSPORT_ERROR');
 assert.equal(summarize(Array.from({length: 20}, () => failure))[1].status, 'FAIL');
 await assert.rejects(measurePath({...path, go_url: 'https://jayt43.com/product'}, {get() { assert.fail('must not request'); }}), /INVALID_PURCHASE_PATH/);
});


test('merchant HTML: content type, nonempty body and login checks -> fail closed', async () => {
 for (const [patch, reason] of [
  [{html: ''}, 'MERCHANT_HTML_UNCONFIRMED'],
  [{content_type: null}, 'MERCHANT_HTML_UNCONFIRMED'],
  [{html: '<p>Sign in to continue</p>'}, 'BLOCKED_OR_LOGIN'],
  [{html: '<p>Log in to continue</p>'}, 'BLOCKED_OR_LOGIN']
 ]) {
  const map = chain(); Object.assign(map.get(final), patch);
  assert.equal((await measure(map)).result.reason, reason);
 }
 const browser = await browserFixture();
 assert.equal(summarize(Array.from({length: 20}, () => ({platform: 'tiki', ...browser, browser_affiliate_verified: false})))[1].status, 'FAIL');
});
