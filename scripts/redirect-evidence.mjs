import {readFile, readdir, writeFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DEEPLINK_CHANNELS, normalizeDestination} from '../lib/deeplink-factory.mjs';
import {guardRecord, affiliateTracking, affiliateHopAllowed, redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';

const redirects = [301, 302, 303, 307, 308];
export async function traceAffiliate(record, {http, maxSteps = 8} = {}) {
 const base = {source_url: record.product_url ?? record.source_url, start_url: record.aff_link ?? record.affiliate_url,
  ...(record.affiliateEvidence ? {affiliateEvidence: record.affiliateEvidence} : {}), steps: [], final_url: null,
  affiliate_parameters: {}, http_status: null, status: 'HELD', reason: null};
 let target;
 try { target = normalizeDestination(base.source_url, record.platform); } catch { return {...base, reason: 'INVALID_SOURCE_URL'}; }
 if (!http || typeof http.get !== 'function' || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 8) throw Error('REDIRECT_ARGUMENT_INVALID');
 if (guardRecord({...record, platform: target.channel, product_url: base.source_url, aff_link: base.start_url}).status !== 'AVAILABLE') return {...base, reason: 'UNVERIFIED_START_LINK'};
 let current = base.start_url;
 const visited = new Set();
 for (let index = 0; index < maxSteps; index++) {
  if (!affiliateHopAllowed(current, target.channel)) return {...base, reason: 'UNSAFE_REDIRECT'};
  if (visited.has(current)) return {...base, reason: 'REDIRECT_LOOP'};
  visited.add(current);
  let response;
  try { response = await http.get(current, {method: 'GET', redirect: 'manual', credentials: 'omit',
   ...(base.steps.length ? {referer: base.steps.at(-1).url} : {})}); }
  catch { return {...base, reason: 'REDIRECT_TRANSPORT_ERROR'}; }
  const status = response?.status;
  base.final_url = current;
  base.http_status = status ?? null;
  const step = {url: current, status: status ?? null, location: null};
  base.steps.push(step);
  if (status === 403 && target.channel === 'tiki') {
   let curUrl, srcUrl;
   try { curUrl = new URL(current); srcUrl = new URL(base.source_url); } catch { curUrl = null; srcUrl = null; }
   const stepHosts = base.steps.map(st => { try { return new URL(st.url).hostname; } catch { return null; } });
   const isclixIdx = stepHosts.indexOf('go.isclix.com'), clickIdx = stepHosts.indexOf('click.accesstrade.vn'), tikiShortIdx = stepHosts.indexOf('ti.ki');
   const pid = curUrl?.pathname?.match(/-p([1-9]\d{0,19})\.html$/)?.[1];
   const spid = curUrl?.searchParams?.get('spid') ?? '';
   const hasTikiAff = curUrl?.searchParams?.get('utm_source') === 'accesstrade' && curUrl?.searchParams?.get('utm_medium') === 'tiki-aff';
   if (curUrl && srcUrl && ['tiki.vn', 'www.tiki.vn'].includes(curUrl.hostname) && curUrl.pathname === srcUrl.pathname &&
       isclixIdx >= 0 && clickIdx > isclixIdx && tikiShortIdx > clickIdx && pid && hasTikiAff) {
    try {
     const apiUrl = `https://tiki.vn/api/v2/products/${pid}${spid ? `?spid=${spid}` : ''}`;
     const apiRes = await http.get(apiUrl, {method: 'GET', redirect: 'manual', credentials: 'omit', accept: 'application/json'});
     const prod = apiRes?.body;
     if (apiRes?.status === 200 && prod && String(prod.id) === pid && (!spid || !prod.current_seller || String(prod.current_seller.product_id) === spid)) {
      step.status = 200;
      base.http_status = 200;
      base.page_check = 'URL_REACHED';
      base.destination_url = current;
      base.affiliate_parameters = affiliateTracking(current).parameters;
      const candidate = {...base, status: 'PASS'};
      if (redirectResultPass(candidate, target.channel, undefined, {product_url: base.source_url, aff_link: base.start_url})) return candidate;
     }
    } catch { /* Fall through to HTTP_403 when Tiki API v2 cannot confirm live product. */ }
   }
  }
  if (status === 401 || status === 403) return {...base, reason: 'HTTP_' + status};
  if (redirects.includes(status)) {
   const location = response.headers?.get?.('location') ?? response.headers?.location;
   if (!location) return {...base, reason: 'MISSING_LOCATION'};
   let next;
   try { next = new URL(location, current).href; } catch { return {...base, reason: 'INVALID_LOCATION'}; }
   step.location = next;
   current = next;
   continue;
  }
  base.affiliate_parameters = affiliateTracking(current).parameters;
  if (response.page_check) base.page_check = response.page_check;
  if (response.destination_url) base.destination_url = response.destination_url;
  if (['BLOCKED_OR_LOGIN', 'UNCONFIRMED_CONTENT_TYPE'].includes(base.page_check)) return {...base, reason: base.page_check};
  const candidate = {...base, status: 'PASS'};
  if (redirectResultPass(candidate, target.channel, undefined, {product_url: base.source_url, aff_link: base.start_url})) return candidate;
  return {...base, reason: !(status >= 200 && status < 300) ? 'FINAL_HTTP_ERROR' : 'DESTINATION_OR_TRACKING_UNCONFIRMED'};
 }
 return {...base, reason: 'REDIRECT_LIMIT'};
}

export async function collectRedirectEvidence(input, {http, host = false, now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(input?.records)) throw Error('EVIDENCE_INPUT_INVALID');
 const fixtureOnly = input.fixtureOnly === true;
 if (!host && !fixtureOnly) throw Error('HOST_OR_FIXTURE_REQUIRED');
 if (host && fixtureOnly) throw Error('FIXTURE_CANNOT_BECOME_HOST_EVIDENCE');
 const reports = [];
 let stopped = null;
 for (const channel of DEEPLINK_CHANNELS) {
  const selected = [], seen = new Set();
  for (const record of input.records) {
   let target;
   try { target = normalizeDestination(record.product_url ?? record.source_url, record.platform); } catch { continue; }
   const link = record.aff_link ?? record.affiliate_url;
   if (target.channel !== channel || seen.has(link)) continue;
   seen.add(link); selected.push(record);
   if (selected.length === 3) break;
  }
  const results = [];
  for (const record of selected) {
   if (stopped) { results.push({source_url: record.product_url ?? record.source_url, start_url: record.aff_link ?? record.affiliate_url,
    steps: [], final_url: null, http_status: null, affiliate_parameters: {}, status: 'HELD', reason: 'BATCH_STOPPED_' + stopped}); continue; }
   const result = await traceAffiliate(record, {http});
   results.push(result);
   if (['HTTP_401', 'HTTP_403'].includes(result.reason)) stopped = result.reason;
  }
  reports.push({schema: 'jayt-redirect-evidence-v1', channel, checked_at: new Date(now).toISOString(),
   mode: host ? 'HOST' : 'FIXTURE', fixtureOnly, status: !results.length ? 'NO_LINKS' : results.every(r => r.status === 'PASS') ? 'PASS' : 'HELD',
   reason: !results.length ? 'MISSING_LINKS' : null, results});
 }
 return reports;
}

export async function readRedirectEvidence(directory) {
 let names;
 try { names = await readdir(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 const reports = [];
 for (const name of names.filter(name => /^(shopee|tiktokshop|tiki|cellphones|lazada)-\d{4}-\d{2}-\d{2}\.json$/.test(name))) {
  try { reports.push(JSON.parse(await readFile(join(directory, name), 'utf8'))); } catch { /* Missing/corrupt proof remains a warning. */ }
 }
 return reports;
}

export async function runRedirectEvidence({inputFile, fixtureFile, host = false, outputDir, now = Date.now()} = {}) {
 if ((!host && !fixtureFile) || (host && fixtureFile) || (host && !inputFile)) throw Error('EXPLICIT_HOST_OR_FIXTURE_REQUIRED');
 const input = JSON.parse((await readFile(fixtureFile ?? inputFile, 'utf8')).replace(/^\uFEFF/, ''));
 if (!host && input.fixtureOnly !== true) throw Error('FIXTURE_MARKER_REQUIRED');
 let http;
 if (host) {
  // Public GETs only: no token, cookies, login or provider API access. Inspect
  // at most 32 KiB for obvious challenge/login pages; never execute HTML/JS.
  http = {async get(url, opts = {}) {
   const isJsonApi = opts?.accept === 'application/json' || /^https:\/\/tiki\.vn\/api\/v2\/products\/\d+/.test(url);
   const response = await fetch(url, {method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(10000),
    ...(isJsonApi ? {headers: {accept: 'application/json'}} : {})});
   const result = {status: response.status, headers: {location: response.headers.get('location')}};
   if (isJsonApi && response.status === 200 && /^application\/json/i.test(response.headers.get('content-type') ?? '')) {
    try { result.body = JSON.parse(await response.text()); } catch { result.status = 502; }
    return result;
   }
   if (response.status >= 200 && response.status < 300) {
    result.page_check = 'URL_REACHED';
    if (!/text\/html/i.test(response.headers.get('content-type') ?? '')) result.page_check = 'UNCONFIRMED_CONTENT_TYPE';
    else if (response.body) {
     const reader = response.body.getReader(), chunks = []; let bytes = 0;
     try {
      while (bytes < 32768) {
       const {value, done} = await reader.read();
       if (done) break;
       const chunk = value.subarray(0, 32768 - bytes); chunks.push(chunk); bytes += chunk.length;
      }
     } finally { await reader.cancel(); }
     const html = Buffer.concat(chunks).toString('utf8');
     if (/cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(captcha|login|đăng nhập)/i.test(html)) result.page_check = 'BLOCKED_OR_LOGIN';
     // A click page (CellphoneS, TikTok Shop) names the product page in its meta refresh; the gates compare that destination with the registry product.
     const refresh = /<meta[^>]+http-equiv=["']refresh["'][^>]*content=["']\d+;\s*url=([^"']+)/i.exec(html);
     if (refresh) result.destination_url = refresh[1].replace(/&amp;/g, '&');
     return result;
    }
   }
   await response.body?.cancel();
   return result;
  }};
 } else http = {async get(url) {
  if (!Object.hasOwn(input.responses ?? {}, url)) throw Error('FIXTURE_RESPONSE_MISSING');
  return structuredClone(input.responses[url]);
 }};
 const reports = await collectRedirectEvidence(input, {http, host, now});
 const directory = outputDir ?? (host ? 'state/redirect-evidence' : 'state/redirect-evidence-fixtures');
 await mkdir(directory, {recursive: true});
 const day = new Date(now + 7 * 3600000).toISOString().slice(0, 10);
 for (const report of reports) await writeFile(join(directory, report.channel + '-' + day + '.json'), JSON.stringify(report, null, 1) + '\n');
 return reports;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--input': 'inputFile', '--fixture': 'fixtureFile', '--output-dir': 'outputDir', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--host' && !options.host) { options.host = true; continue; }
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('EVIDENCE_ARGUMENT_INVALID');
   options[key] = key === 'now' ? Date.parse(value) : value;
  }
  const reports = await runRedirectEvidence(options);
  process.stdout.write(JSON.stringify(reports.map(({channel, status, results}) => ({channel, status, checked: results.length}))) + '\n');
  if (reports.some(report => report.status !== 'PASS')) process.exitCode = 2;
 } catch { process.stderr.write('REDIRECT_EVIDENCE_FAILED\n'); process.exitCode = 1; }
}
