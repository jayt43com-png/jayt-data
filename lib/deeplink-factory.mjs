import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from './truth-and-affiliate-guard.mjs';

export const DEEPLINK_CHANNELS = ['shopee', 'tiktokshop', 'tiki', 'cellphones', 'lazada'];
const junk = /^(utm_.+|fbclid|gclid|dclid|msclkid)$/i;
const held = reason => ({status: 'HELD', reason, aff_link: null});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function normalizeDestination(value, channel, config = permissions) {
 let url;
 try { url = new URL(value); } catch { throw Error('INVALID_SOURCE_URL'); }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) throw Error('INVALID_SOURCE_URL');
 const inferred = DEEPLINK_CHANNELS.find(key => [config.channels[key]?.domain, 'www.' + config.channels[key]?.domain, ...(config.channels[key]?.domain === 'tiktok.com' ? ['shop.tiktok.com'] : [])].includes(url.hostname));
 if (!inferred || (channel && channel !== inferred)) throw Error('UNKNOWN_OR_MISMATCHED_CHANNEL');
 if (/^\/api(?:\/|$)/i.test(url.pathname)) throw Error('SOURCE_IS_API_ENDPOINT');
 for (const key of [...url.searchParams.keys()]) if (junk.test(key)) url.searchParams.delete(key);
 url.hash = '';
 url.searchParams.sort();
 return {channel: inferred, url: url.href};
}

// Templates must be explicitly supplied with provenance. An issued example is
// never extrapolated into permission to mint arbitrary links for that channel.
export function createDeeplinkFactory({config = permissions, templates = {}, issuedLinks = [], cache = new Map(),
 transport, fixtureOnly = false, intervalMs = 250, maxRetries = 2, sleep = wait, clock = Date.now} = {}) {
 if (!Number.isFinite(intervalMs) || intervalMs < 0 || !Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) throw Error('FACTORY_LIMIT_INVALID');
 let haltReason = null, lastRequest = null, queue = Promise.resolve();
 const usable = proof => proof && proof.verified === true && typeof proof.source === 'string' && proof.source.trim() &&
  (proof.fixtureOnly !== true || fixtureOnly);
 async function one(value, channel) {
  if (haltReason) return held('BATCH_STOPPED_' + haltReason);
  let target;
  try { target = normalizeDestination(value, channel, config); } catch (error) { return held(error.message); }
  const policy = config.channels[target.channel];
  if (policy.campaign !== 'APPROVED' || policy.publication !== 'ALLOWED_WITH_GUARD') return held('CAMPAIGN_NOT_APPROVED');
  if (policy.link !== 'ISSUED_LINK_REQUIRED') return held('LINK_NOT_PERMITTED');
  const witness = issuedLinks.find(entry => {
   try { return usable(entry) && normalizeDestination(entry.url, target.channel, config).url === target.url; } catch { return false; }
  });
  const template = templates[target.channel];
  if (!witness && !usable(template)) return held('MISSING_LINK_TEMPLATE');
  let candidate = witness?.aff_link;
  if (!witness) {
   if (typeof template.url !== 'string' || !template.url.includes('{url}') ||
       /\{(?!url\}|publisherId\}|campaignId\})/.test(template.url)) return held('INVALID_LINK_TEMPLATE');
   candidate = template.url.replaceAll('{publisherId}', config.publisherId).replaceAll('{campaignId}', policy.campaignId)
    .replaceAll('{url}', encodeURIComponent(target.url));
  }
  const check = link => guardRecord({platform: target.channel, product_url: target.url, aff_link: link}, {config});
  if (check(candidate).status !== 'AVAILABLE') return held('INVALID_ISSUED_LINK_OR_TEMPLATE');
  const key = JSON.stringify([target, config.publisherId, policy.campaignId, candidate, witness?.source ?? template.source, fixtureOnly]);
  if (cache.has(key)) return {...cache.get(key), cacheHit: true};
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
   const delay = lastRequest === null ? 0 : Math.max(0, intervalMs - (clock() - lastRequest));
   if (delay > 0) await sleep(delay);
   lastRequest = clock();
   let response;
   try { response = transport ? await transport({...target, campaignId: policy.campaignId, publisherId: config.publisherId, candidate}) : {status: 200, aff_link: candidate}; }
   catch { response = {status: 0}; }
   const status = response?.status;
   if (status === 401 || status === 403) {
    haltReason = 'HTTP_' + status;
    return held(haltReason);
   }
   if (status === 200) {
    if (check(response.aff_link).status !== 'AVAILABLE') return held('INVALID_ISSUED_LINK');
    const result = {status: 'READY', reason: null, ...target, aff_link: response.aff_link, cacheHit: false,
     fixtureOnly, publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', verification: 'STRUCTURE_ONLY'};
    cache.set(key, result);
    return {...result};
   }
   if (![0, 429].includes(status) && !(status >= 500 && status <= 599)) return held('ISSUER_HTTP_ERROR');
   if (attempt < maxRetries) await sleep(Math.min(5000, Math.max(intervalMs, 100) * (attempt + 1)));
  }
  return held('ISSUER_RETRY_LIMIT');
 }
 // Serialise even concurrent callers: rate limiting and auth stop apply to the
 // whole factory/batch, including queued calls and previously cached URLs.
 function create(value, channel) {
  const result = queue.then(() => one(value, channel));
  queue = result.catch(() => {});
  return result;
 }
 return {create, async batch(rows) {
  const results = [];
  for (const row of rows) results.push(await create(typeof row === 'string' ? row : row.url, row.channel));
  return {results, stopped: haltReason !== null, reason: haltReason};
 }};
}
