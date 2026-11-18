import test from 'node:test';
import assert from 'node:assert/strict';
import {browserPurchaseGate, launchBrowser, pagesBrowserGates} from '../scripts/pages-browser-gate.mjs';
import {guardPages} from '../scripts/pages-rollback.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = async () => { throw Error('NETWORK_FORBIDDEN'); };
const site = 'https://jayt-studio-preview.pages.dev/';
const source = 'https://tiki.vn/book-p123.html?spid=123';
const issued = `https://go.isclix.com/deep_link/${permissions.publisherId}/${permissions.channels.tiki.campaignId}?url=${encodeURIComponent(source)}`;
const tracked = source + '&af_siteid=' + permissions.publisherId;
// The intercepted fixture fulfills all requests without external networking.
function fixture({broken = false, popup = false, missingTracking = false, bypass = false, login = false, staticAction = false, label = 'Mua ngay', count = 1, ariaLabel = false, delayMs = 0} = {}) {
 const visited = [];
 const html = `<html><head><meta charset="utf-8"><script src="/app.js" defer></script></head><body>${staticAction ? '<a href="/go/book" rel="sponsored">Xem ưu đãi</a>' : ''}<div id="app"></div></body></html>`;
 const script = `for(let i=0;i<${count};i++){ const a=document.createElement('button');
 a.style.display='block'; a.textContent=${JSON.stringify(ariaLabel ? '→' : label)};
 a.setAttribute('aria-label',${JSON.stringify(label)});
 a.onclick=()=>{${broken ? 'throw Error("broken buy button")' : popup ? 'window.open("/go/book", "_blank")' : `location.href=${JSON.stringify(bypass ? tracked : '/go/book')}`}}; document.querySelector('#app').append(a); }`;
 const intercept = async url => {
  visited.push(url);
  if (url === site) return {body: html};
  if (url === site + 'app.js') return {headers: {'content-type': 'text/javascript'}, body: delayMs ? `setTimeout(() => {${script}}, ${delayMs});` : script};
  if (url === site + 'go/book') return {status: 302, headers: {location: issued}};
  if (url === issued) return {status: 302, headers: {location: missingTracking ? source : tracked}};
  if ([source, tracked].includes(url)) return {headers: {'content-type': 'text/html; charset=utf-8'}, body: login ? '<html><title>Đăng nhập</title><body>Login</body></html>' : '<html><body>Book</body></html>'};
  return {status: 404, body: 'Fixture: no external network'};
 };
 const fetchImpl = async url => {
  if (String(url) === site + 'studio-api/snapshot') return Response.json({schema: 'site-snapshot-v1', fixtureOnly: false,
   shelves: [{items: [{platform: 'tiki', status: 'AVAILABLE', goPath: '/go/book',
    source: {goPath: '/go/book', checkedAt: '2026-11-09T00:00:00Z'}, expiresAt: '2026-11-10T00:00:00Z'}]}]});
  const value = await intercept(String(url));
  return new Response(value.body ?? null, {status: value.status ?? 200, headers: value.headers ?? {'content-type': 'text/html'}});
 };
 const browserGate = url => browserPurchaseGate(url, {launch: () => launchBrowser({intercept})});
 return {visited, browserGate, fetchImpl, intercept};
}

test('real Chromium clicks a JS-only purchase at mobile and desktop sizes and follows tracking', async () => {
 for (const popup of [false, true]) {
  const f = fixture({popup});
  assert.deepEqual(await f.browserGate(popup ? site.slice(0, -1) : site), {actions: [site + 'go/book']}, popup ? 'popup, bare origin' : 'same tab');
  assert.ok(f.visited.filter(url => url === tracked).length >= 2, 'two browser viewports');
 }
});

test('action count: empty or over limit -> fail before clicking', async () => {
 for (const count of [0, 101]) {
  const f = fixture({count});
  assert.equal(await f.browserGate(site), false);
  assert.equal(f.visited.includes(tracked), false);
 }
});

test('read only: POST attempted by page -> blocked before transport and gate fails', async () => {
 const f = fixture();
 const intercept = async url => url === site + 'app.js'
  ? {headers: {'content-type': 'text/javascript'}, body: `fetch('/write', {method:'POST'}).catch(()=>{}); const a=document.createElement('a'); a.href='/go/book'; a.textContent='Mua'; document.body.append(a);`}
  : f.intercept(url);
 assert.equal(await browserPurchaseGate(site, {launch: () => launchBrowser({intercept})}), false);
 assert.equal(f.visited.includes(site + 'write'), false);
});

test('browser lifecycle: launch error, invalid URL, protocol and expired launch -> fail closed', async () => {
 assert.equal(await browserPurchaseGate(site, {launch: async () => { throw Error('missing browser'); }}), false);
 for (const url of ['invalid', 'http://example.test/', 'https://user:pass@example.test/']) {
  assert.equal(await browserPurchaseGate(url, {launch: async () => { assert.fail('must not launch'); }}), false);
 }
 let closed = 0;
 assert.equal(await browserPurchaseGate(site, {timeoutMs: 1, launch: async () => {
  await new Promise(resolve => setTimeout(resolve, 10));
  return {close: async () => { closed++; }};
 }}), false);
 assert.equal(closed, 1);
 for (const timeoutMs of [0, -1, NaN, Infinity]) assert.equal(await browserPurchaseGate(site, {timeoutMs,
  launch: async () => assert.fail('invalid deadline must not launch')}), false);
});

test('journey: malformed wrapper, unsafe hop, wrong product, query loss and HTTP failure -> FAIL', async () => {
 for (const issue of ['wrapper', 'hop', 'product', 'query', 'status', 'mime', 'challenge', 'disabled']) {
  const f = fixture();
  const intercept = async url => {
   if (issue === 'wrapper' && url === site + 'go/book') return {status: 302, headers: {location: tracked}};
   if (url === issued) {
    const location = issue === 'hop' ? 'https://unknown.test/' : issue === 'product'
     ? tracked.replace('book-p123', 'other-p456') : issue === 'query' ? tracked.replace('spid=123&', '') : tracked;
    return {status: 302, headers: {location}};
   }
   if (url === site + 'app.js' && issue === 'disabled') return {headers: {'content-type': 'text/javascript'},
    body: `document.body.innerHTML='<button disabled>Mua ngay</button>';`};
   if (![site, site + 'app.js', site + 'go/book', issued].includes(url)) {
    return {status: issue === 'status' ? 503 : 200,
     headers: {'content-type': issue === 'mime' ? 'application/json' : 'text/html'},
     body: issue === 'challenge' ? '<html>verify you are human</html>' : '<html>Product</html>'};
   }
   return f.intercept(url);
  };
  assert.equal(await browserPurchaseGate(site, {launch: () => launchBrowser({intercept}), timeoutMs: 1800}), false, issue);
 }
});

test('HTTP adapter: valid browser -> PASS; broken browser or HTTP -> FAIL', async () => {
 for (const broken of [false, true]) {
  const f = fixture({broken});
  assert.deepEqual(await pagesBrowserGates(site, {fetchImpl: f.fetchImpl, now: Date.parse('2026-11-09T01:00:00Z'),
   launch: () => launchBrowser({intercept: f.intercept})}), {smoke: 'PASS', purchase: broken ? 'FAIL' : 'PASS'});
 }
 assert.deepEqual(await pagesBrowserGates(site, {fetchImpl: async () => new Response('', {status: 503}),
  launch: async () => assert.fail('HTTP failure must skip browser')}), {smoke: 'FAIL', purchase: 'FAIL'});
});

test('rollback adapter: browser failure -> rollback; restored browser -> recovery PASS', async () => {
 const deployment = (id, digit, day) => ({id, environment: 'production', latest_stage: {status: 'success'},
  created_on: `2026-11-${day}T00:00:00Z`, deployment_trigger: {metadata: {commit_hash: digit.repeat(40)}}});
 const current = deployment('current', 'b', '09'), previous = deployment('previous', 'a', '08');
 let active = current;
 const records = [], messages = [];
 const result = await guardPages({project: 'jayt-studio', deploymentId: current.id, expectedSha: 'b'.repeat(40),
  previousDeploymentId: previous.id, previousSha: 'a'.repeat(40),
  gates: async () => {
   const f = fixture({broken: active === current});
   return pagesBrowserGates(site, {fetchImpl: f.fetchImpl, now: Date.parse('2026-11-09T01:00:00Z'),
    launch: () => launchBrowser({intercept: f.intercept})});
  }, api: async (project, path, method) => {
   if (method === 'POST') { assert.equal(path, '/deployments/previous/rollback'); active = previous; return previous; }
   return path ? previous : {canonical_deployment: active};
  }, record: async value => records.push(structuredClone(value)),
  telegram: async line => { messages.push(line); return {status: 'SENT'}; }
 });
 assert.equal(result.status, 'ROLLED_BACK');
 assert.deepEqual(result.checks, {smoke: 'PASS', purchase: 'FAIL'});
 assert.deepEqual(result.recovery, {smoke: 'PASS', purchase: 'PASS'});
 assert.equal(records.at(-1).afterSha, 'a'.repeat(40));
 assert.equal(messages.length, 1);
});

test('real Chromium rejects broken JS, direct bypass, missing tracking and merchant login', async () => {
 for (const change of [{broken: true}, {broken: true, staticAction: true}, {bypass: true}, {missingTracking: true}, {login: true}]) {
  assert.equal(await fixture(change).browserGate(site), false, JSON.stringify(change));
 }
});

test('merchant-labelled JS buttons are checked even alongside a working purchase link', async () => {
 for (const label of ['Đến Shopee', 'Tới TikTok Shop', 'Sang Lazada', 'Mở Tiki']) {
  const f = fixture({label, broken: true, staticAction: true, ariaLabel: label === 'Mở Tiki'});
  assert.equal(await f.browserGate(site), false, label);
 }
 assert.notEqual(await fixture({label: 'Đến Shopee', staticAction: true}).browserGate(site), false);
});

test('41 valid JS purchase buttons pass both viewports within the unchanged 20 second deadline', async () => {
 const started = Date.now(), f = fixture({count: 41, label: 'Đến Shopee'});
 assert.notEqual(await f.browserGate(site), false);
 assert.ok(f.visited.filter(url => url === tracked).length >= 82, 'all 82 browser clicks plus HTTP verification');
 assert.ok(Date.now() - started < 20000);
 console.log(`Offline Chromium 41 buttons at two viewports: ${Date.now() - started} ms`);
});

test('asynchronous purchase buttons are awaited before counting and after each reload', async () => {
 for (const delayMs of [100, 300, 800]) {
  const broken = fixture({staticAction: true, label: 'Đến Shopee', broken: true, delayMs});
  assert.equal(await broken.browserGate(site), false, `a working static link must not hide a broken button rendered after ${delayMs} ms`);
 }
 for (const staticAction of [false, true]) {
  const valid = fixture({staticAction, label: 'Đến Shopee', delayMs: 300});
  assert.notEqual(await valid.browserGate(site), false, 'delayed valid buttons must pass both viewports');
  assert.ok(valid.visited.filter(url => url === tracked).length >= (staticAction ? 4 : 2));
 }
});

test('reload ignores a pending favicon from the previous merchant document', async () => {
 const f = fixture({staticAction: true, label: 'Đến Shopee', delayMs: 300});
 let release, icons = 0;
 const pendingIcon = new Promise(resolve => { release = resolve; });
 const intercept = async url => {
  if (url === new URL('/favicon.ico', tracked).href) {
   icons++; await pendingIcon;
   return {status: 404, body: ''};
  }
  const response = await f.intercept(url);
  return url === tracked ? {...response, body: '<html><head><link rel="icon" href="/favicon.ico"></head><body>Book</body></html>'} : response;
 };
 try {
  assert.notEqual(await browserPurchaseGate(site, {launch: () => launchBrowser({intercept})}), false);
  assert.ok(icons > 0, 'the merchant favicon stays in flight during reload');
  assert.ok(f.visited.filter(url => url === tracked).length >= 4, 'both actions reach the merchant at both viewports');
 } finally { release(); }
});

test('discovery awaits in-flight render requests and ignores cancelled render timers', async () => {
 for (const broken of [false, true]) {
  const f = fixture({staticAction: true, label: 'Đến Shopee', broken});
  const intercept = async url => {
   if (url === site + 'app.js') return {headers: {'content-type': 'text/javascript'},
    body: `clearTimeout(setTimeout(() => {}, 60000)); fetch('/render.js').then(r => r.text()).then(code => {
     requestAnimationFrame(() => setTimeout(() => { (0, eval)(code); }, 300));
    });`};
   if (url === site + 'render.js') {
    await new Promise(resolve => setTimeout(resolve, 500));
    return f.intercept(site + 'app.js');
   }
   return f.intercept(url);
  };
  assert.equal(await browserPurchaseGate(site, {launch: () => launchBrowser({intercept})}) !== false, !broken);
  if (!broken) {
   assert.ok(f.visited.filter(url => url === tracked).length >= 4, 'both actions reach the tracked merchant at both viewports');
   assert.ok(f.visited.filter(url => url === site).length >= 4, 'rendering is awaited on the initial load and every reload');
  }
 }
});

test('unfinished render work fails closed within the gate deadline', async () => {
 const f = fixture({staticAction: true, delayMs: 60000});
 const started = Date.now();
 assert.equal(await browserPurchaseGate(site, {launch: () => launchBrowser({intercept: f.intercept}), timeoutMs: 1500}), false);
 assert.ok(Date.now() - started < 20000);
 assert.equal(f.visited.includes(tracked), false, 'do not click before rendering completes');
});

