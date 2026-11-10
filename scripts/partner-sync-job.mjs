import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {applyImageTermsReviews} from '../lib/campaign-image-terms.mjs';
import {get, envelope} from '../src/accesstrade.js';
import {collectShopeeProducts} from './shopee-product-job.mjs';
import {collectTikTokShopProducts} from './tiktokshop-feed-job.mjs';
import {collectLazadaProducts} from './lazada-feed-job.mjs';
import {parseInboxCsv} from '../lib/importers/inbox-csv.mjs';
import {partnerOfferIdentity} from '../lib/partner-offer-filter.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {publicationGate, redirectHttp} from './cloud-feed-jobs.mjs';

const ORIGIN = 'https://api.accesstrade.vn';
const targets = [
 ['lazada-143', row => row.id === permissions.channels.lazada.campaignId],
 ['highlands', row => /highlands/i.test(row.name ?? '')],
 ['thecoffeehouse', row => /the\s*coffee\s*house/i.test(row.name ?? '')],
 ['vexere', row => /vexere/i.test(row.name ?? '')]
];
const safe = (ok, reason) => { if (!ok) throw Error(reason); };
async function optional(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}
async function atomic(file, data) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(data, null, 1) + '\n');
 await rename(file + '.tmp', file);
}
export function campaignReport(rows, {now, complete, fixtureOnly = false} = {}) {
 return targets.map(([key, match]) => {
  const found = rows.filter(match);
  const status = !complete || !found.length ? 'unknown' : found.every(row => row.approval === 'successful' && String(row.status) === '1') ? 'approved' :
   found.some(row => row.approval === 'rejected') ? 'rejected' : 'pending';
  return {key, status, checked_at: new Date(now).toISOString(), fixtureOnly,
   campaigns: found.map(row => ({id: row.id, merchant: row.merchant, approval: row.approval, status: row.status})),
   reason: !complete ? 'CAMPAIGN_READ_INCOMPLETE' : !found.length ? 'CAMPAIGN_NOT_RETURNED' : 'SOURCE_STATUS_ONLY', publication: 'HELD_REDIRECT_AND_RIGHTS_REQUIRED'};
 });
}

// Preserve literal terms; API campaign approval never grants image rights.
export function imageTerms(rows, {now, fixtureOnly = false} = {}) {
 const campaigns = Object.entries(permissions.channels).map(([platform, policy]) => {
  const row = rows.find(row => row.id === policy.campaignId);
  const text = typeof row?.image_terms === 'string' ? row.image_terms : typeof row?.terms === 'string' ? row.terms : null;
  return {platform, provider: platform === 'lazaffiliate' ? 'LAZAFFILIATE' : platform === 'shopee-direct' ? 'SHOPEE_AFFILIATE' : 'ACCESSTRADE',
   campaignId: policy.campaignId ?? null, source_url: row ? ORIGIN + '/v1/campaigns' : null,
   checked_at: new Date(now).toISOString(), terms: text, permission: 'NOT_VERIFIED',
   status: text ? 'PENDING_REVIEW' : 'MISSING', reason: text ? 'CAMPAIGN_IMAGE_TERMS_REVIEW_REQUIRED' : 'IMAGE_TERMS_NOT_RETURNED'};
 });
 for (const [key, match] of [...targets.slice(1), ['kimdong', row => /kim\s*(?:đồng|dong)/iu.test(row.name ?? '')]]) {
  const found = rows.filter(match);
  for (const row of found.length ? found : [null]) campaigns.push({platform: key, provider: 'ACCESSTRADE', campaignId: row?.id ?? null,
   source_url: row ? ORIGIN + '/v1/campaigns' : null, checked_at: new Date(now).toISOString(), terms: typeof row?.image_terms === 'string' ? row.image_terms : typeof row?.terms === 'string' ? row.terms : null,
   permission: 'NOT_VERIFIED', status: row ? 'PENDING_REVIEW' : 'MISSING', reason: row ? 'CAMPAIGN_IMAGE_TERMS_REVIEW_REQUIRED' : 'IMAGE_TERMS_NOT_RETURNED'});
 }
 return {schema: 'jayt-campaign-image-terms-v1', checked_at: new Date(now).toISOString(), fixtureOnly, campaigns};
}

// URL must be the read-only export endpoint supplied by the partner, never a
// guessed portal API. No redirect can carry credentials to another origin.
export async function portalExport(platform, env, fetchImpl, statusOnly = false) {
 const prefix = platform === 'lazada' ? 'LAZAFFILIATE' : 'SHOPEE_AFFILIATE';
 safe(env[statusOnly ? 'SHOPEE_OPENAPI_STATUS_URL' : prefix + '_EXPORT_URL'], 'PORTAL_EXPORT_NOT_CONFIGURED');
 const url = new URL(env[statusOnly ? 'SHOPEE_OPENAPI_STATUS_URL' : prefix + '_EXPORT_URL']);
 const hosts = platform === 'lazada' ? ['adsense.lazada.vn', 'member.lazada.vn'] : ['affiliate.shopee.vn', 'open-api.affiliate.shopee.vn'];
 safe(url.protocol === 'https:' && hosts.includes(url.hostname) && !url.username && !url.password && !url.port, 'PORTAL_EXPORT_ORIGIN_REJECTED');
 const response = await fetchImpl(url.href, {method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000),
  headers: {Accept: 'text/csv, application/json', ...(env[prefix + '_EXPORT_TOKEN'] ? {Authorization: 'Bearer ' + env[prefix + '_EXPORT_TOKEN']} : {})}});
 safe(response.status === 200 && /^(?:application\/(?:json|csv)|text\/csv)(?:;|$)/i.test(response.headers.get('content-type') ?? ''), 'PORTAL_EXPORT_LOGIN_OR_HTTP');
 safe(Number(response.headers.get('content-length') ?? 0) <= 4 * 1024 * 1024, 'PORTAL_EXPORT_TOO_LARGE');
 const chunks = []; let bytes = 0;
 try {
  for await (const chunk of response.body) { bytes += chunk.length; safe(bytes <= 4 * 1024 * 1024, 'PORTAL_EXPORT_TOO_LARGE'); chunks.push(chunk); }
 } finally { await response.body?.cancel().catch(() => {}); }
 return {text: Buffer.concat(chunks).toString('utf8'), json: /application\/json/i.test(response.headers.get('content-type'))};
}

async function capturePages(token, endpoint, fetchImpl, now) {
 const rows = [], seen = new Set();
 for (let page = 1; page <= 12; page++) {
  const {text} = await get(endpoint + (endpoint.includes('?') ? '&' : '?') + 'limit=50&page=' + page, token, fetchImpl, () => now);
  const data = JSON.parse(text), parsed = envelope(data);
  safe(parsed.rows.length <= 50, 'PARTNER_PAGE_INVALID');
  const signature = JSON.stringify(parsed.rows);
  safe(!seen.has(signature), 'PARTNER_PAGE_REPEATED'); seen.add(signature);
  rows.push(...parsed.rows);
  if (parsed.rows.length < 50 || parsed.count !== null && rows.length >= parsed.count || Number.isInteger(data.total_page) && page >= data.total_page) return rows;
 }
 throw Error('PARTNER_PAGES_INCOMPLETE');
}

export async function runPartnerSync({root = '.', env = process.env, fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now(), fixture} = {}) {
 const fixtureOnly = fixture !== undefined, directory = join(root, fixtureOnly ? 'state/cloud-fixtures/partners' : 'state/cloud/partners');
 const statuses = {}, campaignRows = [], accepted = {};
 let shopeeOpenApi = {status: 'unknown', reason: 'OPENAPI_APPROVAL_ENDPOINT_NOT_CONFIGURED', publication: 'HELD'};
 const previous = fixtureOnly ? null : await optional(join(directory, 'accepted.json'));
 async function attempt(key, action) {
  try { const result = await action(); statuses[key] = {status: 'READY', ...result}; }
  catch (error) { statuses[key] = {status: 'HELD', reason: /^(?:PORTAL_|PARTNER_|CAMPAIGN_)[A-Z_]+$/.test(error.message) ? error.message : 'PARTNER_READ_FAILED'}; }
 }
 await attempt('accesstrade-campaigns', async () => {
  safe(fixtureOnly || env.ACCESSTRADE_API_TOKEN, 'PARTNER_TOKEN_MISSING');
  campaignRows.push(...(fixtureOnly ? fixture.campaigns ?? [] : await capturePages(env.ACCESSTRADE_API_TOKEN, ORIGIN + '/v1/campaigns', fetchImpl, now)));
  return {rows: campaignRows.length};
 });
 async function accept(key, result) {
  safe(result.records?.length, 'PARTNER_PARSE_GATE_HELD');
  safe(guardFeed(result.records, {now}).status === 'AVAILABLE', 'PARTNER_TRUTH_GATE_HELD');
  safe(fixtureOnly || !result.records.some(row => row.fixtureOnly), 'PARTNER_FIXTURE_FORBIDDEN');
  const records = result.records.map(row => ({...row, observed_at: row.observed_at ?? row.observedAt, expires_at: row.expires_at ?? (partnerOfferIdentity(row) ? null : new Date(Date.parse(row.observedAt ?? row.observed_at) + 72 * 3600000).toISOString())}));
  // Partner sources can contain a single offer; retain their existing whole-source rollback.
  const gates = fixtureOnly ? {snapshotLinks: [], fixtureOnly: true} : await publicationGate({records, guard: {status: 'AVAILABLE'}, total_rows: records.length}, {http: redirectHttp(fetchImpl), now, minimumRecords: 1});
  safe(fixtureOnly || gates.acceptedRecords.length === records.length, 'PARTNER_REDIRECT_HELD');
  safe(!previous?.sources?.[key]?.records?.length || records.length * 2 >= previous.sources[key].records.length, 'PARTNER_ROWS_BELOW_HALF');
  accepted[key] = {records, links: gates.snapshotLinks, checked_at: new Date(now).toISOString(), fixtureOnly};
  return {records: records.length, publication: fixtureOnly ? 'HELD_FIXTURE' : 'SNAPSHOT_INPUT_ONLY'};
 }
 for (const platform of ['shopee', 'tiktokshop']) await attempt('at-' + platform, async () => {
  safe(fixtureOnly || env.ACCESSTRADE_API_TOKEN, 'PARTNER_TOKEN_MISSING');
  const data = fixtureOnly ? fixture[platform] : await capturePages(env.ACCESSTRADE_API_TOKEN,
   ORIGIN + (platform === 'shopee' ? '/v1/datafeeds?domain=shopee.vn' : '/v1/tiktokshop_product_feeds'), fetchImpl, now);
  const feed = {data, observed_at: new Date(now).toISOString(), fixtureOnly};
  return accept('at-' + platform, platform === 'shopee' ? collectShopeeProducts(feed, {now}) : collectTikTokShopProducts(feed, {now}));
 });
 for (const platform of ['lazada', 'shopee']) await attempt('direct-' + platform, async () => {
  const source = fixtureOnly ? fixture['direct-' + platform] : await portalExport(platform, env, fetchImpl);
  safe(source, 'PORTAL_EXPORT_NOT_CONFIGURED');
  let result;
  if (source.json) {
   safe(platform === 'lazada', 'PORTAL_JSON_LAYOUT_UNVERIFIED');
   result = collectLazadaProducts({lazaffiliate: JSON.parse(source.text)}, {now});
  } else result = parseInboxCsv(Buffer.from(source.text), {platform, source: 'automatic-partner-export.csv', now});
  result.records = result.records.map(row => {
   const metrics = row.marketplaceEvidence;
   const ratings = ratingFields({rating_avg: metrics?.rating, review_count: metrics?.reviewCount, sold: metrics?.sold ?? metrics?.productSold, freeship: metrics?.freeship}, platform,
    {sourceUrl: row.product_url, productUrl: row.product_url, observedAt: metrics?.observedAt, provider: metrics?.provider});
   return {...row, ...ratings, marketplaceEvidence: {...metrics, ...ratings.marketplaceEvidence}, fieldEvidence: {...row.fieldEvidence, ...ratings.fieldEvidence}};
  });
  return accept('direct-' + platform, result);
 });
 await attempt('shopee-openapi', async () => {
  const source = fixtureOnly ? fixture.openapi : await portalExport('shopee', env, fetchImpl, true);
  safe(source?.json, 'PORTAL_STATUS_JSON_REQUIRED');
  const data = JSON.parse(source.text), checked = sourceTime(data.checked_at);
  safe(data.account === permissions.channels['shopee-direct'].account && data.service === 'affiliate-openapi' &&
   ['approved', 'pending', 'rejected'].includes(data.status) && checked <= now && now - checked < 86400000, 'PORTAL_STATUS_UNVERIFIED');
  shopeeOpenApi = {status: data.status, checked_at: data.checked_at, fixtureOnly, publication: 'HELD_LINK_VERIFICATION_REQUIRED'};
  return shopeeOpenApi;
 });
 // A source failure retains its last accepted batch with ORIGINAL source times.
 // Revocation/expiry and redirect gates still apply when building a snapshot.
 const sources = {...previous?.sources, ...accepted};
 for (const [key, source] of Object.entries(sources)) {
  const platform = key === 'at-shopee' ? 'shopee' : key === 'at-tiktokshop' ? 'tiktokshop' : null;
  if (!platform) continue;
  const rows = campaignRows.filter(row => row.id === permissions.channels[platform].campaignId);
  // Retain rollback data, but exclude an explicitly revoked campaign from input.
  if (rows.some(row => row.approval !== 'successful' || String(row.status) !== '1')) sources[key] = {...source, publication: 'HELD_CAMPAIGN_REVOKED'};
 }
 const report = {schema: 'jayt-partner-sync-v1', checked_at: new Date(now).toISOString(), fixtureOnly, sources: statuses,
  campaigns: campaignReport(campaignRows, {now, fixtureOnly, complete: statuses['accesstrade-campaigns'].status === 'READY'}),
  shopeeOpenApi,
  status: Object.values(statuses).some(row => row.status === 'HELD') ? 'HELD' : 'READY'};
 await atomic(join(directory, 'accepted.json'), {schema: 'jayt-partner-accepted-v1', fixtureOnly, sources});
 await atomic(join(root, 'state/out/campaign-image-terms.json'), applyImageTermsReviews(imageTerms(campaignRows, {now, fixtureOnly}), await optional(join(root, 'state/inbox/campaign-image-terms-reviewed.json')), {now}));
 await atomic(join(root, 'state/out/partner-sync-status.json'), report);
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  safe(process.argv.length === 3 && ['--live', '--fixtures'].includes(process.argv[2]), 'PARTNER_ARGUMENT_INVALID');
  const fixture = process.argv[2] === '--fixtures' ? JSON.parse(await readFile(new URL('../fixtures/partner-sync.sample.json', import.meta.url), 'utf8')) : undefined;
  const report = await runPartnerSync({fixture, ...(fixture ? {now: Date.parse(fixture.observed_at)} : {})});
  process.stdout.write(JSON.stringify({status: report.status, sources: report.sources}) + '\n');
 } catch { process.stderr.write('PARTNER_SYNC_FAILED\n'); process.exitCode = 1; }
}
