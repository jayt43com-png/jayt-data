import {spawn} from 'node:child_process';
import {access, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pagesGates} from './pages-gates.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {affiliateHopAllowed, affiliateTracking, guardRecord} from '../lib/truth-and-affiliate-guard.mjs';

// Native CDP over a pipe: no npm install, external driver or listening port.
export async function launchBrowser({executable = process.env.CHROME_PATH, intercept} = {}) {
 const candidates = [executable, '/usr/bin/google-chrome', '/usr/bin/chromium',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
 let binary;
 for (const candidate of candidates) { try { await access(candidate); binary = candidate; break; } catch {} }
 if (!binary) throw Error('CHROMIUM_MISSING');
 const profile = await mkdtemp(join(tmpdir(), 'jayt-pages-'));
 const child = spawn(binary, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
  '--disable-background-networking', '--disable-component-update', '--remote-debugging-pipe', '--user-data-dir=' + profile],
 {stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true});
 let sequence = 0, buffer = '', ended = false;
 const pending = new Map(), listeners = new Set();
 const fail = () => { for (const {reject, timer} of pending.values()) { clearTimeout(timer); reject(Error('BROWSER_CLOSED')); } pending.clear(); };
 child.on('error', () => { ended = true; fail(); });
 child.on('exit', () => { ended = true; fail(); });
 child.stdio[3].on('error', fail);
 child.stdio[4].setEncoding('utf8');
 child.stdio[4].on('data', chunk => {
  buffer += chunk.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
   const event = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
   if (event.id) {
    const call = pending.get(event.id);
    if (call) { pending.delete(event.id); clearTimeout(call.timer); event.error ? call.reject(Error('CDP_FAILED')) : call.resolve(event.result); }
   } else for (const listener of listeners) listener(event);
  }
 });
 const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  if (ended || child.exitCode !== null || child.signalCode !== null) { reject(Error('BROWSER_CLOSED')); return; }
  const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('CDP_TIMEOUT')); }, 5000);
  pending.set(id, {resolve, reject, timer});
  child.stdio[3].write(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}) + '\0');
 });
 let closing;
 const browser = {send, listeners, close() {
  return closing ??= (async () => {
   if (!ended && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill(); await exited;
   }
   fail();
   await rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  })();
 }};
 // Test transport supplies responses to Chromium itself, including JS and redirects.
 listeners.add(event => {
  if (event.method === 'Fetch.requestPaused') void (async () => {
   const request = event.params.request;
   if (!['GET', 'HEAD'].includes(request.method)) {
    browser.writeBlocked = true;
    await send('Fetch.failRequest', {requestId: event.params.requestId, errorReason: 'BlockedByClient'}, event.sessionId);
    return;
   }
   if (!intercept) {
    await send('Fetch.continueRequest', {requestId: event.params.requestId}, event.sessionId);
    return;
   }
   const response = await intercept(request.url);
   await send('Fetch.fulfillRequest', {requestId: event.params.requestId, responseCode: response.status ?? 200,
    responseHeaders: Object.entries(response.headers ?? {'content-type': 'text/html'}).map(([name, value]) => ({name, value})),
    body: Buffer.from(response.body ?? '').toString('base64')}, event.sessionId);
  })().catch(() => { void send('Fetch.failRequest', {requestId: event.params.requestId, errorReason: 'BlockedByClient'}, event.sessionId).catch(() => {}); });
 });
 browser.intercept = true;
 return browser;
}

const pause = () => new Promise(resolve => setTimeout(resolve, 50));
const actionScript = `(() => {
 const merchant = ${JSON.stringify([...new Set(Object.values(permissions.channels).map(c => c.domain)), 'go.isclix.com', 's.shopee.vn', 's.lazada.vn'])};
 return [...document.querySelectorAll('a,button,[role="button"],input[type="button"],input[type="submit"]')].filter(el => {
  if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden' || getComputedStyle(el).opacity === '0') return false;
  let u; try { u = new URL(el.getAttribute('href'), location.href); } catch {}
  return (u && ((u.origin === location.origin && /^\\/go(?:\\/|$)/.test(u.pathname)) || merchant.some(d => u.hostname === d || u.hostname.endsWith('.' + d)))) ||
   /mua|(?:đến|tới|sang|mở|xem)\\s+(?:sàn|shopee|tik\\s*tok(?:\\s+shop)?|lazada|tiki)|xem giá|xem ưu đãi|săn deal|nguồn/i.test([el.textContent, el.value, el.getAttribute('aria-label')].filter(Boolean).join(' '));
 });
})()`;
const actionListScript = `JSON.stringify(${actionScript}.map(el =>
 [el.tagName, el.getAttribute('href'), el.textContent, el.value, el.getAttribute('aria-label'), Boolean(el.disabled)]))`;

// Install before application scripts: a quiet DOM alone cannot prove that a
// scheduled render has finished. Keep cancelled and nested work accounted for.
const renderWorkScript = `(() => {
 const pending = new Set();
 Object.defineProperty(window, '__jaytGateRenderPending', {get: () => pending.size});
 for (const [schedule, cancel] of [['setTimeout', 'clearTimeout'], ['requestAnimationFrame', 'cancelAnimationFrame'], ['requestIdleCallback', 'cancelIdleCallback']]) {
  if (!window[schedule]) continue;
  const start = window[schedule].bind(window), stop = window[cancel].bind(window), tasks = new Map();
  window[schedule] = (callback, ...args) => {
   const token = {}; pending.add(token);
   const id = start((...values) => {
    try { return typeof callback === 'function' ? callback(...values) : (0, eval)(callback); }
    finally { tasks.delete(id); pending.delete(token); }
   }, ...args);
   tasks.set(id, token); return id;
  };
  window[cancel] = id => { pending.delete(tasks.get(id)); tasks.delete(id); return stop(id); };
 }
})()`;

function trackedJourney(trace, site) {
 const go = trace.findIndex(url => new URL(url).origin === site.origin && /^\/go(?:\/|$)/.test(new URL(url).pathname));
 if (go < 0 || go + 2 >= trace.length) return false;
 const issued = new URL(trace[go + 1]);
 let source;
 try { source = new URL(issued.searchParams.get('url')); } catch { return false; }
 const channel = Object.keys(permissions.channels).find(key => permissions.channels[key].domain === source.hostname.replace(/^www\./, ''));
 if (!channel || guardRecord({platform: channel, product_url: source.href, aff_link: issued.href}).status !== 'AVAILABLE') return false;
 if (!trace.slice(go + 1).every(url => affiliateHopAllowed(url, channel))) return false;
 const final = new URL(trace.at(-1));
 return final.hostname.replace(/^www\./, '') === source.hostname.replace(/^www\./, '') && final.pathname === source.pathname &&
  affiliateTracking(final.href).found && [...source.searchParams].every(([key, value]) => final.searchParams.get(key) === value);
}

export async function browserPurchaseGate(url, {launch = launchBrowser, timeoutMs = 20000} = {}) {
 if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;
 let browser, expired = false;
 const timer = setTimeout(() => { expired = true; void browser?.close().catch(() => {}); }, timeoutMs);
 try {
  const siteUrl = new URL(url);
  if (siteUrl.protocol !== 'https:' || siteUrl.username || siteUrl.password || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;
  url = siteUrl.href;
  browser = await launch();
  if (expired) return false;
  const {send, listeners} = browser, site = new URL(url), actions = new Set();
  const evaluate = async (session, expression) => {
   const result = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, session);
   if (result.exceptionDetails) throw Error('PAGE_SCRIPT_FAILED');
   return result.result.value;
  };
  for (const width of [375, 1280]) {
   const context = await send('Target.createBrowserContext');
   const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId: context.browserContextId});
   const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
   const sessions = new Set([sessionId]), chains = new Map(), responses = new Map(), loading = new Map();
   let clicking = false, setupFailed = false;
   const setup = async session => {
    await send('Network.enable', {}, session);
    if (browser.intercept) await send('Fetch.enable', {patterns: [{urlPattern: '*'}]}, session);
   };
   const listener = event => {
    if (event.sessionId === sessionId) {
     if (event.method === 'Network.requestWillBeSent') loading.set(event.params.requestId, event.params.loaderId);
     if (['Network.loadingFinished', 'Network.loadingFailed'].includes(event.method)) loading.delete(event.params.requestId);
    }
    if (event.method === 'Target.attachedToTarget' && (event.sessionId === sessionId || event.params.targetInfo.openerId === targetId)) {
     sessions.add(event.params.sessionId);
     void setup(event.params.sessionId).then(() => send('Runtime.runIfWaitingForDebugger', {}, event.params.sessionId)).catch(() => { setupFailed = true; });
    }
    if (!clicking || !sessions.has(event.sessionId)) return;
    const p = event.params, key = event.sessionId + ':' + p.requestId;
    if (event.method === 'Network.requestWillBeSent' && p.type === 'Document') {
     const chain = chains.get(key) ?? [];
     chain.push(p.request.url); chains.set(key, chain);
    }
    if (event.method === 'Network.responseReceived' && p.type === 'Document') responses.set(key, {session: event.sessionId, ...p.response});
   };
   listeners.add(listener);
   try {
    await setup(sessionId);
    await send('Page.enable', {}, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', {source: renderWorkScript}, sessionId);
    await send('Target.setAutoAttach', {autoAttach: true, waitForDebuggerOnStart: true, flatten: true});
    await send('Emulation.setDeviceMetricsOverride', {width, height: width === 375 ? 812 : 800, deviceScaleFactor: 1, mobile: width === 375}, sessionId);
    let actionList;
    const load = async () => {
     clicking = false;
     loading.clear();
     await send('Page.bringToFront', {}, sessionId);
     const {loaderId} = await send('Page.navigate', {url}, sessionId);
     while (!expired) {
      if (await evaluate(sessionId, `document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`)) break;
      await pause();
     }
     // Wait for actual scheduled work and requests, then a quiet action list.
     // Poll from Node so the gate's own timer is not counted as page work.
     let previous, changed = Date.now();
     while (!expired) {
      const {current, pending} = await evaluate(sessionId, `({current: ${actionListScript}, pending: window.__jaytGateRenderPending})`);
      const inFlight = [...loading.values()].includes(loaderId);
      if (pending !== 0 || inFlight || current !== previous) changed = Date.now();
      if (pending === 0 && !inFlight && (actionList ? current === actionList : Date.now() - changed >= 250)) {
       // A matching DOM after reload can precede Chromium's painted hit targets.
       if (actionList && previous !== undefined && current !== previous) {
        await evaluate(sessionId, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))');
       }
       actionList ??= current;
       return;
      }
      previous = current;
      await pause();
     }
     throw Error('RENDER_DEADLINE');
    };
    await load();
    const count = JSON.parse(actionList).length;
    if (!count || count > 100) return false;
    for (let index = 0; index < count; index++) {
     if (index) await load();
     chains.clear(); responses.clear(); clicking = true;
     const point = await evaluate(sessionId, `(() => { const el = ${actionScript}[${index}]; if (!el || el.disabled) return null;
      el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
     if (!point) return false;
     await send('Input.dispatchMouseEvent', {type: 'mousePressed', button: 'left', clickCount: 1, ...point}, sessionId);
     await send('Input.dispatchMouseEvent', {type: 'mouseReleased', button: 'left', clickCount: 1, ...point}, sessionId);
     let passed = false;
     const deadline = Date.now() + 3000;
     while (!expired && Date.now() < deadline && !passed) {
      for (const [key, trace] of chains) {
       const response = responses.get(key);
       if (!response || response.url !== trace.at(-1) || response.status < 200 || response.status >= 300 ||
        !/text\/html/i.test(response.mimeType) || !trackedJourney(trace, site)) continue;
       const valid = await evaluate(response.session, `location.href === ${JSON.stringify(response.url)} && document.readyState === 'complete' && !/cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(?:captcha|login|đăng nhập)/i.test(document.documentElement.outerHTML)`);
       if (valid) { passed = true; actions.add(trace.find(value => new URL(value).origin === site.origin && /^\/go(?:\/|$)/.test(new URL(value).pathname))); }
      }
      if (!passed) await pause();
     }
     if (!passed || setupFailed || browser.writeBlocked) return false;
     for (const session of sessions) if (session !== sessionId) {
      await send('Runtime.evaluate', {expression: 'window.close()'}, session).catch(() => {});
      sessions.delete(session);
     }
    }
   } finally {
    listeners.delete(listener);
    await send('Target.setAutoAttach', {autoAttach: false, waitForDebuggerOnStart: false, flatten: true});
    await send('Target.disposeBrowserContext', context);
   }
  }
  return expired || browser.writeBlocked ? false : {actions: [...actions]};
 } catch { return false; }
 finally { clearTimeout(timer); await browser?.close().catch(() => {}); }
}

// Adapt to the PASS/FAIL contract consumed by guardPages({gates}).
export async function pagesBrowserGates(base, options = {}) {
 const checks = await pagesGates(base, options);
 if (checks.smoke !== 'PASS' || checks.purchase !== 'PASS') return checks;
 const result = await browserPurchaseGate(base, options);
 return {...checks, purchase: result ? 'PASS' : 'FAIL'};
}

// Read-only standalone entry; rollback API writes remain in pages-rollback.mjs.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 pagesBrowserGates(process.argv[2]).then(checks => {
  console.log(JSON.stringify(checks));
  process.exitCode = checks.smoke === 'PASS' && checks.purchase === 'PASS' ? 0 : 1;
 }).catch(() => { console.error('PAGES_BROWSER_GATE_FAILED'); process.exitCode = 1; });
}
