// HTTP traces diagnose latency; the browser decides the purchase-path gate.
const {execFile, spawn} = require('node:child_process');
const {promisify} = require('node:util');
const {mkdtemp, readFile, rm} = require('node:fs/promises');
const {join} = require('node:path');
const run = promisify(execFile);
const redirects = new Set([301, 302, 303, 307, 308]);
const domains = {cellphones: 'cellphones.com.vn', tiki: 'tiki.vn'};

// Chrome's debugging pipe uses NUL-delimited CDP messages, without a dependency.
async function openBrowser(directory) {
 const child = spawn(process.env.CHROME_PATH || 'google-chrome', ['--headless=new', '--no-sandbox',
  '--disable-dev-shm-usage', '--disable-background-networking', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
  '--user-data-dir=' + directory, 'about:blank'], {stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe']});
 let serial = 0, buffer = '';
 const pending = new Map(), listeners = new Set();
 const fail = () => { for (const entry of pending.values()) entry.reject(Error('BROWSER_CLOSED')); pending.clear(); };
 child.on('error', fail);
 child.on('exit', fail);
 child.stdio[3].on('error', fail);
 child.stdio[4].setEncoding('utf8');
 child.stdio[4].on('data', chunk => {
  buffer += chunk.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
   const message = JSON.parse(buffer.slice(0, end));
   buffer = buffer.slice(end + 1);
   if (message.id) {
    const entry = pending.get(message.id);
    if (entry) { pending.delete(message.id); message.error ? entry.reject(Error(message.error.message)) : entry.resolve(message.result); }
   } else for (const listener of listeners) listener(message);
  }
 });
 const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++serial;
  const timer = setTimeout(() => { pending.delete(id); reject(Error('BROWSER_COMMAND_TIMEOUT')); }, 12000);
  pending.set(id, {resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); }});
  child.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + '\0');
 });
 try {
  const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
  await send('Target.activateTarget', {targetId});
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
  return {send: (method, params) => send(method, params, sessionId),
   on: listener => listeners.add(message => { if (message.sessionId === sessionId) listener(message); }),
   close: async () => { child.kill(); await new Promise(resolve => child.exitCode !== null || child.signalCode !== null ? resolve() : child.once('exit', resolve)); }};
 } catch (error) { child.kill(); throw error; }
}

function pathLayer(value, path) {
 const url = secure(value), merchant = domains[path.platform];
 if (/\/(login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname)) throw Error('UNSAFE_REDIRECT');
 if (value === path.go_url) return 'jayt';
 if (['go.isclix.com', 'click.accesstrade.vn'].includes(url.hostname)) return 'accesstrade';
 if (path.platform === 'tiki' && url.hostname === 'ti.ki') return 'partner';
 if ([merchant, 'www.' + merchant].includes(url.hostname)) return 'merchant';
 throw Error('UNSAFE_REDIRECT');
}

async function measureBrowser(path, {browser, guardRecord, affiliateTracking, width = 375, now = () => performance.now()}) {
 const result = {status: 'FAIL', reason: null, browser_visibility: 'UNCONFIRMED', browser_steps: [],
  browser_visible_seconds: null, browser_accesstrade_seconds: 0, browser_width: width, browser_affiliate_verified: false};
 let started, failure, firstLink = false, merchantStatus = 0;
 const elapsed = () => (now() - started) / 1000;
 try {
  await browser.send('Page.enable');
  await browser.send('Network.enable');
  await browser.send('Emulation.setDeviceMetricsOverride', {width, height: width === 375 ? 812 : 800, deviceScaleFactor: 1, mobile: width === 375});
  const {frameTree} = await browser.send('Page.getFrameTree');
  browser.on(({method, params}) => {
   if (method === 'Network.responseReceived' && params.type === 'Document' && params.frameId === frameTree.frame.id) merchantStatus = params.response.status;
   if (method !== 'Network.requestWillBeSent' || params.type !== 'Document' || params.frameId !== frameTree.frame.id) return;
   try {
    const url = params.request.url, steps = result.browser_steps, layer = pathLayer(url, path);
    if (steps.length >= 8 || steps.some(step => step.url === url)) throw Error('REDIRECT_LIMIT_OR_LOOP');
    if (!steps.length && url !== path.go_url) throw Error('JAYT_AFFILIATE_UNCONFIRMED');
    if (steps.length === 1) {
     if (guardRecord({platform: path.platform, product_url: path.product_url, aff_link: url}).status !== 'AVAILABLE') throw Error('JAYT_AFFILIATE_UNCONFIRMED');
     firstLink = true;
    }
    const at = elapsed();
    if (steps.at(-1)?.layer === 'accesstrade') result.browser_accesstrade_seconds += at - steps.at(-1).at_seconds;
    merchantStatus = 0;
    steps.push({url, layer, at_seconds: at});
   } catch (error) { failure = error.message; }
  });
  started = now();
  await browser.send('Page.navigate', {url: path.go_url});
  while (elapsed() < 10 && !failure) {
   let snapshot;
   try {
    const evaluated = await browser.send('Runtime.evaluate', {returnByValue: true, awaitPromise: true,
     expression: `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const visible = el => { if (!el) return false; const r = el.getBoundingClientRect();
       for (let parent = el; parent; parent = parent.parentElement) { const style = getComputedStyle(parent);
        if (style.opacity === '0' || style.visibility !== 'visible' || style.display === 'none') return false; }
       return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth &&
        !el.closest('[aria-hidden="true"], [aria-busy="true"]'); };
      const heading = [...document.querySelectorAll('h1')].find(el => visible(el) && el.innerText.trim().length > 2);
      const image = [...document.images].some(el => visible(el) && el.complete && el.naturalWidth >= 80 && el.width >= 80 && el.height >= 80);
      resolve({url: location.href, title: document.title, text: document.body?.innerText || '',
       visible: visible(document.body) && !!heading && image && document.body.innerText.trim().length >= 80});
     })))`});
    snapshot = evaluated.result?.value;
   } catch { /* A navigation can destroy the execution context; retry in the new document. */ }
   if (snapshot && result.browser_steps.at(-1)?.layer === 'merchant' && snapshot.visible) {
    if (/captcha|verify you are human|access denied|just a moment|đăng nhập|login/i.test(snapshot.title) ||
        /verify you are human|access denied|cf-chl-/i.test(snapshot.text)) throw Error('BLOCKED_OR_LOGIN');
    const source = secure(path.product_url), final = secure(snapshot.url);
    if (!firstLink || result.browser_steps.at(-1).url !== final.href || merchantStatus < 200 || merchantStatus >= 300 ||
        source.pathname !== final.pathname || !affiliateTracking(final.href).found ||
        [...source.searchParams].some(([key, value]) => !/^utm_/i.test(key) && final.searchParams.get(key) !== value)) throw Error('FINAL_AFFILIATE_UNCONFIRMED');
    result.browser_affiliate_verified = true;
    result.browser_visibility = 'VISIBLE';
    result.browser_visible_seconds = elapsed();
    result.status = result.browser_visible_seconds <= 3 && result.browser_accesstrade_seconds < 0.5 ? 'PASS' : 'SLOW';
    result.reason = result.browser_visible_seconds > 3 ? 'BROWSER_VISIBLE_OVER_3_SECONDS' : result.browser_accesstrade_seconds >= 0.5 ? 'BROWSER_ACCESSTRADE_OVER_0_5_SECONDS' : null;
    return result;
   }
   await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(failure || 'MERCHANT_NOT_VISIBLE');
 } catch (error) { return {...result, reason: error.message}; }
}

function secure(value) {
 const url = new URL(value);
 if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) throw Error('UNSAFE_URL');
 return url;
}

function validatePaths(paths) {
 if (!Array.isArray(paths) || paths.length !== 2 || new Set(paths.map(p => p.platform)).size !== 2) throw Error('TWO_MERCHANT_PATHS_REQUIRED');
 for (const path of paths) {
  const go = secure(path.go_url), source = secure(path.product_url);
  if (!domains[path.platform] || !['jayt43.com', 'www.jayt43.com'].includes(go.hostname) || !go.pathname.startsWith('/go/') ||
      ![domains[path.platform], 'www.' + domains[path.platform]].includes(source.hostname)) throw Error('INVALID_PURCHASE_PATH');
 }
 return paths;
}

async function curlGetPath(url, directory) {
 const body = join(directory, 'body'), cookies = join(directory, 'cookies');
 const {stdout} = await run('curl', ['--disable', '--silent', '--show-error', '--proto', '=https', '--connect-timeout', '5', '--max-time', '10',
  '--max-filesize', '2097152', '--cookie', cookies, '--cookie-jar', cookies, '--dump-header', '-', '--output', body,
  '--write-out', '\nJAYT_TIMING:%{json}', url], {maxBuffer: 262144});
 return parseCurl(stdout, await readFile(body, 'utf8'));
}

function parseCurl(stdout, body) {
 const marker = '\nJAYT_TIMING:';
 const split = stdout.lastIndexOf(marker);
 if (split < 0) throw Error('CURL_TIMING_MISSING');
 const timing = JSON.parse(stdout.slice(split + marker.length));
 const status = Number(timing.http_code);
 return {status, location: timing.redirect_url || null, seconds: timing.time_total,
  dns_seconds: timing.time_namelookup, connect_seconds: timing.time_connect,
  tls_seconds: timing.time_appconnect, first_byte_seconds: timing.time_starttransfer,
  // curl fields above are cumulative from request start, not independent phases.
  wait_after_tls_seconds: Math.max(0, timing.time_starttransfer - timing.time_appconnect),
  download_seconds: Math.max(0, timing.time_total - timing.time_starttransfer),
  html: status >= 200 && status < 300 ? body.slice(0, 65536) : '',
  content_type: timing.content_type};
}

async function measurePath(path, {get, guardRecord, affiliateTracking, now = () => new Date().toISOString()}) {
 const result = {platform: path.platform, checked_at: now(), steps: [], status: 'FAIL', reason: null,
  jayt_seconds: 0, accesstrade_seconds: 0, partner_seconds: 0, merchant_seconds: 0, total_seconds: 0, browser_visibility: 'UNMEASURED'};
 const start = secure(path.go_url);
 if (!domains[path.platform] || !['jayt43.com', 'www.jayt43.com'].includes(start.hostname) || !start.pathname.startsWith('/go/')) throw Error('INVALID_PURCHASE_PATH');
 const merchant = domains[path.platform], visited = new Set();
 let current = path.go_url, startLink = null;
 const fail = reason => ({...result, reason});
 for (let i = 0; i < 8; i++) {
  let url;
  try { url = secure(current); } catch { return fail('UNSAFE_REDIRECT'); }
  const layer = i === 0 ? 'jayt' : ['go.isclix.com', 'click.accesstrade.vn'].includes(url.hostname) ? 'accesstrade' :
   path.platform === 'tiki' && url.hostname === 'ti.ki' ? 'partner' :
   [merchant, 'www.' + merchant].includes(url.hostname) ? 'merchant' : null;
  if (!layer || (i > 0 && /\/(login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname))) return fail('UNSAFE_REDIRECT');
  if (visited.has(current)) return fail('REDIRECT_LOOP');
  visited.add(current);
  let response;
  try { response = await get(current); } catch { return fail('TRANSPORT_ERROR'); }
  if (!Number.isFinite(response.seconds) || response.seconds < 0) return fail('INVALID_TIMING');
  const {html, ...step} = response;
  result.steps.push({url: current, layer, ...step});
  result[layer + '_seconds'] += response.seconds;
  result.total_seconds += response.seconds;
  if (redirects.has(response.status)) {
   if (!response.location) return fail('MISSING_LOCATION');
   let next;
   try { next = new URL(response.location, current).href; } catch { return fail('INVALID_LOCATION'); }
   if (i === 0) {
    if (guardRecord({platform: path.platform, product_url: path.product_url, aff_link: next}).status !== 'AVAILABLE') return fail('JAYT_AFFILIATE_UNCONFIRMED');
    startLink = next;
   }
   result.steps.at(-1).location = next;
   current = next;
   continue;
  }
  if (layer !== 'merchant') return fail(response.status === 200 ? 'CLIENT_REDIRECT_UNMEASURED' : 'INTERMEDIATE_HTTP_ERROR');
  if (!startLink) return fail('JAYT_AFFILIATE_UNCONFIRMED');
  if (!/text\/html/i.test(response.content_type ?? '') || !html?.trim()) return fail('MERCHANT_HTML_UNCONFIRMED');
  if (/cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|\u0111\u0103ng nh\u1eadp \u0111\u1ec3 ti\u1ebfp t\u1ee5c|<title[^>]*>[^<]*(captcha|login|đăng nhập)/i.test(html)) return fail('BLOCKED_OR_LOGIN');
  const source = secure(path.product_url);
  if (!(response.status >= 200 && response.status < 300) || source.pathname !== url.pathname || !affiliateTracking(current).found ||
      [...source.searchParams].some(([key, value]) => !/^utm_/i.test(key) && url.searchParams.get(key) !== value)) return fail('FINAL_AFFILIATE_UNCONFIRMED');
  return {...result, status: result.total_seconds <= 3 && result.accesstrade_seconds < 0.5 ? 'HTTP_PASS' : 'SLOW',
   reason: result.total_seconds > 3 ? 'HTTP_PATH_OVER_3_SECONDS' : result.accesstrade_seconds >= 0.5 ? 'ACCESSTRADE_OVER_0_5_SECONDS' : null};
 }
 return fail('REDIRECT_LIMIT');
}

function summarizeBrowser(samples) {
 return Object.keys(domains).map(platform => {
  const rows = samples.filter(row => row.platform === platform);
  // Both traces must prove tracking and isolate delay outside JayT, including the merchant.
  const externalSlow = row => {
   if (!(row.status === 'SLOW' && row.browser_visibility === 'VISIBLE' && row.browser_affiliate_verified === true &&
   ['HTTP_PASS', 'SLOW'].includes(row.http_status) &&
   ['jayt_seconds', 'accesstrade_seconds', 'partner_seconds', 'merchant_seconds', 'total_seconds', 'browser_visible_seconds', 'browser_accesstrade_seconds']
    .every(key => Number.isFinite(row[key]) && row[key] >= 0))) return false;
   const steps = row.browser_steps;
   if (!Array.isArray(steps) || steps.length < 3 || steps[0].layer !== 'jayt' || steps.at(-1).layer !== 'merchant' ||
    steps.some((step, index) => !Number.isFinite(step.at_seconds) || step.at_seconds < 0 ||
     step.at_seconds > row.browser_visible_seconds || index > 0 &&
     (!['accesstrade', 'partner', 'merchant'].includes(step.layer) || step.at_seconds < steps[index - 1].at_seconds))) return false;
   const browserJayt = steps[1].at_seconds;
   const browserAccessTrade = steps.reduce((sum, step, index) => sum + (step.layer === 'accesstrade' ?
    steps[index + 1].at_seconds - step.at_seconds : 0), 0);
   const external = row.accesstrade_seconds + row.partner_seconds + row.merchant_seconds;
   return row.jayt_seconds <= 0.5 && browserJayt <= 0.5 &&
    Math.abs(row.total_seconds - row.jayt_seconds - external) < 1e-6 &&
    Math.abs(row.browser_accesstrade_seconds - browserAccessTrade) < 1e-6 &&
    (row.accesstrade_seconds >= 0.5 && browserAccessTrade >= 0.5 || row.total_seconds > 3 && row.browser_visible_seconds > 3);
  };
  const groups = [];
  for (let i = 0; i < rows.length; i += 5) {
   const group = rows.slice(i, i + 5);
   groups.push({samples: group.length, browser_pass: group.filter(row => row.status === 'PASS' && row.browser_visibility === 'VISIBLE' && row.browser_affiliate_verified === true).length,
    external_slow: group.filter(externalSlow).length});
  }
  const completed = rows.filter(row => ['HTTP_PASS', 'PASS', 'SLOW'].includes(row.status));
  const timing = Object.fromEntries(['jayt_seconds', 'accesstrade_seconds', 'partner_seconds', 'merchant_seconds', 'total_seconds', 'browser_visible_seconds', 'browser_accesstrade_seconds'].map(key => {
   const values = completed.map(row => row[key]).filter(Number.isFinite).sort((a, b) => a - b);
   const percentile = fraction => values.length ? values[Math.ceil(values.length * fraction) - 1] : null;
   return [key, {samples: values.length, min: values[0] ?? null, p50: percentile(0.5), p95: percentile(0.95), max: values.at(-1) ?? null}];
  }));
  const reasons = {};
  for (const row of rows) if (row.reason) reasons[row.reason] = (reasons[row.reason] || 0) + 1;
  return {platform, samples: rows.length, completed: completed.length, groups, timing, reasons,
   // Attribution remains visible even when the evidenced external-delay exception applies.
   slowest_layer_counts: Object.fromEntries(['jayt', 'accesstrade', 'partner', 'merchant'].map(layer => [layer,
    completed.filter(row => row.status === 'SLOW' && row[layer + '_seconds'] ===
     Math.max(row.jayt_seconds, row.accesstrade_seconds, row.partner_seconds, row.merchant_seconds)).length])),
   // External requests alone exceed the budget; removing JayT could not fix these samples.
   external_over_budget: completed.filter(row => row.accesstrade_seconds >= 0.5 ||
    row.accesstrade_seconds + row.partner_seconds + row.merchant_seconds > 3).length,
   status: rows.length === 20 && groups.every(group => group.samples === 5 && group.browser_pass >= 4) ? 'PASS' :
    rows.length === 20 && rows.every(row => row.browser_visibility === 'VISIBLE' && row.browser_affiliate_verified === true &&
     (row.status === 'PASS' || externalSlow(row))) ? 'EXTERNAL_SLOW' : 'FAIL',
   external_delay_explanation: rows.some(externalSlow) ? 'HTTP and browser traces confirm delay outside JayT (AccessTrade, partner or merchant); tracked merchant is visible, JayT takes at most 0.5 seconds in both traces. See per-layer timings and browser_steps.' : null,
   browser_visibility: rows.length && rows.every(row => row.browser_visibility === 'VISIBLE') ? 'VISIBLE' : 'UNCONFIRMED'};
 });
}

async function mainBrowser(args) {
 if (!args.includes('--live')) throw Error('EXPLICIT_LIVE_REQUIRED');
 const phase = process.env.JAYT_PURCHASE_PHASE || 'periodic';
 if (!['before', 'after', 'periodic'].includes(phase)) throw Error('INVALID_MEASUREMENT_PHASE');
 const paths = validatePaths(JSON.parse(process.env.JAYT_PURCHASE_PATHS || 'null'));
 const {guardRecord, affiliateTracking} = await import('../lib/truth-and-affiliate-guard.mjs');
 const samples = [];
 for (let round = 1; round <= 20; round++) {
  for (const path of paths) {
   const directory = await mkdtemp(join(process.cwd(), '.jayt-path-'));
   let result, browser;
   try {
    const http = await measurePath(path, {get: url => curlGetPath(url, directory), guardRecord, affiliateTracking});
    browser = await openBrowser(join(directory, 'chrome'));
    const rendered = await measureBrowser(path, {browser, guardRecord, affiliateTracking, width: round % 2 ? 375 : 1280});
    result = {...http, http_status: http.status, http_reason: http.reason, ...rendered};
   }
   catch { result = {platform: path.platform, status: 'FAIL', reason: 'BROWSER_MEASUREMENT_FAILED', browser_visibility: 'UNCONFIRMED'}; }
   finally {
    if (browser) await browser.close();
    await rm(directory, {recursive: true, force: true});
   }
   samples.push(result);
   console.log(JSON.stringify({phase, round, ...result}));
  }
 }
 const summaries = summarizeBrowser(samples);
 console.log(JSON.stringify({phase, summaries}));
 process.exitCode = summaries.every(row => ['PASS', 'EXTERNAL_SLOW'].includes(row.status)) ? 0 : 1;
}

// Public GET measurements only. No live requests unless --live is explicit.
// HTTP arrival is measured here; browser rendering/JS interstitials need browser evidence.
const REDIRECTS = [301, 302, 303, 307, 308];
const CHANNELS = ['cellphones', 'tiki'];

async function curlGet(url, {timeoutSeconds = 10} = {}) {
 const marker = '\nJAYT_CURL_TIMING:';
 const {stdout} = await run('curl', ['--disable', '--silent', '--show-error', '--proto', '=https',
  '--max-time', String(timeoutSeconds), '--dump-header', '-', '--output', '-', '--write-out', marker + '%{json}', url],
 {encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: Math.ceil(timeoutSeconds * 1000) + 2000});
 const cut = stdout.lastIndexOf(marker), timing = JSON.parse(stdout.slice(cut + marker.length));
 const raw = stdout.slice(0, cut), headers = new Headers();
 // curl may emit proxy CONNECT and informational headers before the actual response.
 let body = raw;
 while (/^HTTP\/\S+ \d{3}/.test(body)) {
  const end = body.search(/\r?\n\r?\n/);
  if (end < 0) throw Error('CURL_HEADERS_INVALID');
  for (const line of body.slice(0, end).split(/\r?\n/).slice(1)) {
   const colon = line.indexOf(':');
   if (colon > 0) headers.set(line.slice(0, colon), line.slice(colon + 1).trim());
  }
  body = body.slice(end).replace(/^\r?\n\r?\n/, '');
 }
 const page_check = !/text\/html/i.test(headers.get('content-type') ?? '') ? 'UNCONFIRMED_CONTENT_TYPE' :
  /cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(captcha|login|đăng nhập)/i.test(body) ? 'BLOCKED_OR_LOGIN' : 'URL_REACHED';
 return {status: timing.http_code, headers, body, page_check,
  timing: Object.fromEntries(['time_namelookup', 'time_connect', 'time_appconnect', 'time_starttransfer', 'time_total']
   .map(key => [key, timing[key]]))};
}

async function measurePurchase(base, path, channel, {get = curlGet} = {}) {
 const {guardRecord, affiliateTracking} = await import('../lib/truth-and-affiliate-guard.mjs');
 const origin = new URL(base).origin, start = new URL(path, origin);
 if (start.protocol !== 'https:' || start.username || start.password || start.hash || start.origin !== origin || !start.pathname.startsWith('/go/')) throw Error('GO_PATH_REQUIRED');
 const at = new Date().toISOString(), deadline = Date.now() + 10000;
 let source;
 const result = await measurePath({platform: channel, go_url: start.href, get product_url() { return source; }}, {
  guardRecord, affiliateTracking, get: async url => {
   const timeoutSeconds = (deadline - Date.now()) / 1000;
   if (timeoutSeconds <= 0) throw Error('MEASUREMENT_TIMEOUT');
   const response = await get(url, {timeoutSeconds});
   const location = response.headers.get('location');
   if (url === start.href && location) source = new URL(location, start).searchParams.get('url');
   return {...response.timing, status: response.status, seconds: response.timing?.time_total, location,
    content_type: response.headers.get('content-type'), html: response.body};
  }
 });
 const status = result.status === 'HTTP_PASS' ? 'PASS' : result.status === 'SLOW' ? 'SLOW' : 'HELD';
 return {channel, at, status, reason: result.reason, productUrl: source, jaytSeconds: result.jayt_seconds,
  partnerSeconds: result.accesstrade_seconds, tikiPartnerSeconds: result.partner_seconds,
  merchantSeconds: result.merchant_seconds, totalSeconds: result.total_seconds,
  affiliateVerified: ['HTTP_PASS', 'SLOW'].includes(result.status),
  finalUrl: result.steps.at(-1)?.url ?? null,
  steps: result.steps.map(({seconds, ...step}) => ({...step, time_total: seconds}))};
}

function summarize(samples) {
 return CHANNELS.map(channel => {
  const rows = samples.filter(row => row.channel === channel);
  const windows = Array.from({length: Math.ceil(rows.length / 5)}, (_, index) => rows.slice(index * 5, index * 5 + 5));
  const valid = rows.length >= 20 && rows.every(row => row.affiliateVerified);
  const fast = windows.every(window => window.length === 5 && window.filter(row => row.status === 'PASS').length >= 4);
  const external = valid && rows.some(row => row.status === 'SLOW') && rows.every(row =>
   row.status === 'PASS' || row.partnerSeconds >= 0.5 && row.totalSeconds - row.partnerSeconds <= 0.5);
  return {channel, count: rows.length, status: valid && fast ? 'PASS' : external ? 'EXTERNAL_SLOW' : 'HELD',
   fastPerFive: windows.map(window => window.filter(row => row.status === 'PASS').length),
   maxJaytSeconds: rows.length ? Math.max(...rows.map(row => row.jaytSeconds)) : null,
   maxPartnerSeconds: rows.length ? Math.max(...rows.map(row => row.partnerSeconds)) : null,
   maxTotalSeconds: rows.length ? Math.max(...rows.map(row => row.totalSeconds)) : null};
 });
}

async function loadPurchasePaths(base, {get = curlGet, now = Date.now()} = {}) {
 const source = base + '/studio-api/snapshot';
 const skipped = reason => ({status: 'SKIPPED', reason, source});
 let response;
 try { response = await get(source); }
 catch { return skipped('SNAPSHOT_TRANSPORT_OR_TIMEOUT'); }
 if (response.status !== 200) return {...skipped('SNAPSHOT_HTTP'), httpStatus: response.status};
 let snapshot;
 try { snapshot = JSON.parse(response.body); }
 catch { return skipped('SNAPSHOT_INVALID_JSON'); }
 if (!snapshot || snapshot.fixtureOnly !== false || snapshot.schema !== 'site-snapshot-v1' || !Array.isArray(snapshot.shelves)) {
  return skipped('REAL_SNAPSHOT_REQUIRED');
 }
 const items = snapshot.shelves.flatMap(shelf => Array.isArray(shelf?.items) ? shelf.items : []);
 const paths = Object.fromEntries(CHANNELS.map(channel => [channel, items.find(item => {
  if (item?.platform !== channel || item.status !== 'AVAILABLE' || !(Date.parse(item.expiresAt) > now) || typeof item.goPath !== 'string') return false;
  try {
   const url = new URL(item.goPath, base);
   return url.protocol === 'https:' && !url.username && !url.password && url.origin === new URL(base).origin && url.pathname.startsWith('/go/');
  } catch { return false; }
 })?.goPath]));
 const missingChannels = CHANNELS.filter(channel => !paths[channel]);
 return missingChannels.length ? {...skipped('MISSING_LIVE_PURCHASE_PATH'), missingChannels} : {status: 'READY', source, paths};
}

async function main(args, {get = curlGet, measure = measurePurchase, open = openBrowser, render = measureBrowser, write = line => process.stdout.write(line + '\n')} = {}) {
 if (!args.includes('--live')) throw Error('EXPLICIT_LIVE_REQUIRED');
 if (args.includes('--browser')) return mainBrowser(args);
 const phase = args.includes('--before') ? 'before' : 'after';
 const base = 'https://jayt43.com';
 const loaded = await loadPurchasePaths(base, {get});
 if (loaded.status === 'SKIPPED') {
  write(JSON.stringify({phase, ...loaded}));
  return;
 }
 const {paths} = loaded;
 const samples = [];
 const {guardRecord, affiliateTracking} = await import('../lib/truth-and-affiliate-guard.mjs');
 // Interleave merchants to avoid measuring one entire set during a transient outage.
 for (let index = 0; index < 20; index++) for (const channel of CHANNELS) {
  const sample = await measure(base, paths[channel], channel);
  const directory = await mkdtemp(join(process.cwd(), '.jayt-path-'));
  let browser;
  const failed = {status: 'FAIL', reason: 'BROWSER_MEASUREMENT_FAILED', browser_visibility: 'UNCONFIRMED'};
  try {
   browser = await open(join(directory, 'chrome'));
   sample.browser = await render({platform: channel, go_url: new URL(paths[channel], base).href, product_url: sample.productUrl},
    {browser, guardRecord, affiliateTracking, width: index % 2 ? 1280 : 375});
  } catch { sample.browser = failed; }
  finally {
   try { await browser?.close(); } catch { sample.browser = failed; }
   await rm(directory, {recursive: true, force: true});
  }
  samples.push(sample);
  write(JSON.stringify({phase, sample: index + 1, ...sample}));
 }
 const browserSummary = summarizeBrowser(samples.map(sample => ({platform: sample.channel,
  http_status: sample.status === 'PASS' ? 'HTTP_PASS' : sample.status, jayt_seconds: sample.jaytSeconds,
  accesstrade_seconds: sample.partnerSeconds, partner_seconds: sample.tikiPartnerSeconds ?? 0,
  merchant_seconds: sample.merchantSeconds, total_seconds: sample.totalSeconds, ...sample.browser})));
 const summary = summarize(samples).map(row => {
  const browser = browserSummary.find(result => result.platform === row.channel);
  return {...row, status: browser.status === 'FAIL' ? 'HELD' : row.status, browser};
 });
 write(JSON.stringify({phase, source: loaded.source, metric: 'BROWSER_VISIBLE_TRACKED_MERCHANT', summary}));
 if (summary.some(row => row.status !== 'PASS')) process.exitCode = 2;
}

module.exports = {curlGet, measurePurchase, summarize, loadPurchasePaths, main,
 validatePaths, measurePath, measureBrowser, openBrowser, summarizeBrowser, parseCurl};
if (require.main === module) main(process.argv.slice(2)).catch(error => {
 process.stderr.write((/^[A-Z_]+$/.test(error.message) ? error.message : 'PURCHASE_MEASUREMENT_FAILED') + '\n');
 process.exitCode = 1;
});
