// Public GET measurements only. No live requests unless --live is explicit.
// HTTP arrival is measured here; browser rendering/JS interstitials need browser evidence.
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);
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
 const {traceAffiliate} = await import('./redirect-evidence.mjs');
 const origin = new URL(base).origin, start = new URL(path, origin);
 if (start.origin !== origin || !start.pathname.startsWith('/go/')) throw Error('GO_PATH_REQUIRED');
 const steps = [], at = new Date().toISOString(), deadline = Date.now() + 10000;
 const request = async url => {
  const timeoutSeconds = (deadline - Date.now()) / 1000;
  if (timeoutSeconds <= 0) throw Error('MEASUREMENT_TIMEOUT');
  const response = await get(url, {timeoutSeconds});
  if (!Number.isFinite(response.timing?.time_total) || response.timing.time_total < 0) throw Error('TIMING_MISSING');
  steps.push({url, status: response.status, ...response.timing});
  return response;
 };
 let proof = {status: 'HELD', reason: 'JAYT_REDIRECT_REQUIRED'};
 try {
  const response = await request(start.href), location = response.headers.get('location');
  if (REDIRECTS.includes(response.status) && location) {
   const affiliate = new URL(location, start).href;
   const source = new URL(affiliate).searchParams.get('url');
   proof = await traceAffiliate({platform: channel, product_url: source, aff_link: affiliate}, {http: {get: request}});
  }
 } catch { proof = {status: 'HELD', reason: 'TRANSPORT_OR_TIMEOUT'}; }
 const sum = rows => rows.reduce((total, step) => total + (step.time_total ?? 0), 0);
 const jaytSeconds = sum(steps.slice(0, 1)), partnerSeconds = sum(steps.filter(step =>
  ['go.isclix.com', 'click.accesstrade.vn'].includes(new URL(step.url).hostname)));
 const totalSeconds = sum(steps);
 const status = proof.status !== 'PASS' ? 'HELD' : totalSeconds <= 3 && partnerSeconds < 0.5 ? 'PASS' : 'SLOW';
 return {channel, at, status, reason: proof.reason, jaytSeconds, partnerSeconds, totalSeconds,
  affiliateVerified: proof.status === 'PASS', finalUrl: proof.final_url ?? null, steps};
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

async function main(args, {get = curlGet, measure = measurePurchase, write = line => process.stdout.write(line + '\n')} = {}) {
 if (!args.includes('--live')) throw Error('EXPLICIT_LIVE_REQUIRED');
 const phase = args.includes('--before') ? 'before' : 'after';
 const base = 'https://jayt43.com';
 const loaded = await loadPurchasePaths(base, {get});
 if (loaded.status === 'SKIPPED') {
  write(JSON.stringify({phase, ...loaded}));
  return;
 }
 const {paths} = loaded;
 const samples = [];
 // Interleave merchants to avoid measuring one entire set during a transient outage.
 for (let index = 0; index < 20; index++) for (const channel of CHANNELS) {
  const sample = await measure(base, paths[channel], channel);
  samples.push(sample);
  write(JSON.stringify({phase, sample: index + 1, ...sample}));
 }
 const summary = summarize(samples);
 write(JSON.stringify({phase, source: loaded.source, metric: 'HTTP_HTML_ARRIVAL_NOT_BROWSER_RENDER', summary}));
 if (summary.some(row => row.status !== 'PASS')) process.exitCode = 2;
}

module.exports = {curlGet, measurePurchase, summarize, loadPurchasePaths, main};
if (require.main === module) main(process.argv.slice(2)).catch(error => {
 process.stderr.write((/^[A-Z_]+$/.test(error.message) ? error.message : 'PURCHASE_MEASUREMENT_FAILED') + '\n');
 process.exitCode = 1;
});
