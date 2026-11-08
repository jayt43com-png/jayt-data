import {readFile, writeFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {createReadStream} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {isBook} from './price-feed-job.mjs';
import {importTikiCsvStream} from '../lib/importers/tiki-csv-stream.mjs';
import {runPartnerOffersJob} from './partner-offers-job.mjs';
import {fixtureHttp, plain} from '../lib/fixture-http.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {windowFor} from '../src/normalize.js';
import {discoveryReason, inventoryHealth, redirectVerified, TTL} from '../src/discovery.js';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {inventoryRecords, bookEditorial, confirmBook, BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {selectCrossSell, readCrossSellPicks, CROSS_SELL_CONTEXTS, crossSellCategory} from '../lib/cross-sell.mjs';
import {coffeeVouchers, coffeeGoods, coffeeInventoryStatus} from '../lib/coffee-inventory.mjs';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {discoveryStatus} from '../lib/discovery-status.mjs';

const HOUR = 3600000;
const need = (ok, code) => { if (!ok) throw Error(code); };
const iso = time => new Date(time).toISOString();
const excluded = /thực phẩm chức năng|tpcn|cá cược|crypto|cho vay|vay tiền/iu;

// Sources are captured files, not live requests. Their clocks must survive replay.
export async function collectDiscovery(input = {}, {now = Date.now()} = {}) {
 need(Number.isFinite(now), 'CLOCK_INVALID');
 const marketplaceRows = Array.isArray(input.marketplaceFeed) ? input.marketplaceFeed : input.marketplaceFeed?.records ?? input.marketplaceFeed?.data ?? [];
 let fixtureOnly = input.fixtureOnly === true || input.tiki?.fixtureOnly === true || input.partnerOffers?.fixtureOnly === true ||
  input.bookCoupons?.fixtureOnly === true || input.manual?.fixtureOnly === true || input.booksInventory?.fixtureOnly === true ||
  (input.booksInventory?.candidates ?? []).some(row => row.fixtureOnly === true) || (input.products ?? []).some(row => row.fixtureOnly === true) ||
  input.marketplaceFeed?.fixtureOnly === true || Array.isArray(marketplaceRows) && marketplaceRows.some(row => row?.fixtureOnly === true) ||
  input.crossSellPicks?.fixtureOnly === true;
 fixtureOnly ||= (input.manual?.records ?? []).some(row => row?.fixtureOnly === true);
 const records = [], books = [], held = [], seen = new Set();
 const coffeeTracked = [], coffeeHeld = [];
 const accept = record => {
  if (record.bucket === 'books' && Number.isFinite(sourceTime(record.expires_at)) && Number.isFinite(sourceTime(record.observed_at))) record = {...record,
   expires_at: iso(Math.min(sourceTime(record.expires_at), sourceTime(record.observed_at) + 24 * HOUR))};
  const reason = discoveryReason(record, now);
  const key = record.id;
  if (reason || seen.has(key)) held.push({id: record.id, reason: reason || 'DUPLICATE_RECORD'});
  else { seen.add(key); (record.bucket === 'books' ? books : records).push({...record, fixtureOnly}); }
 };
 if (input.booksInventory) {
  for (const record of inventoryRecords(input.booksInventory, {now, curated: input.booksCurated, blurbs: input.booksBlurbs})) accept(record);
 }
 const feed = input.booksInventory?.candidates?.length ? null : input.tiki;
 if (feed) {
  const feedTime = sourceTime(feed.observed_at);
  need(feedTime <= now && now - feedTime < 24 * HOUR, 'TIKI_FEED_STALE');
  const imported = await importTikiCsvStream(feed.csvFile ? createReadStream(feed.csvFile) : Readable.from([Buffer.from(feed.csv || '', 'utf8')]), {fixtureOnly});
  let requests = 0;
  for (const candidate of imported.candidates) {
   const {spid, product_id} = candidate;
   if (requests >= 50) { held.push({id: spid, reason: 'CYCLE_LIMIT_50'}); continue; }
   const capture = feed.products?.[spid], observed = sourceTime(capture?.observed_at);
   try {
    requests++;
    need(capture?.status === 200 && observed <= now && now - observed < 24 * HOUR, 'TIKI_PRICE_CAPTURE_REQUIRED');
    const record = confirmBook(candidate, capture.body, {observed_at: iso(observed), now, affiliate_url: feed.affiliates?.[spid],
     api: 'https://tiki.vn/api/v2/products/' + product_id + '?spid=' + spid});
    const editorial = bookEditorial(record, input.booksCurated, input.booksBlurbs);
    need(editorial, 'BOOK_NEED_REQUIRED');
    accept({...record, editorial});
   } catch (error) { held.push({id: spid, reason: /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'TIKI_RECORD_INVALID'}); }
  }
 }
 // The existing adapter checks approved campaigns, exact source/link and terms.
 if (input.partnerOffers) {
  const bundle = input.partnerOffers;
  const offers = await runPartnerOffersJob({...bundle, now, http: fixtureHttp(bundle.responses)});
  fixtureOnly ||= offers.campaignStatusFixtureOnly;
  for (const row of [...offers.records, ...offers.held]) if (['highlands', 'thecoffeehouse', 'phela'].includes(row.partner)) coffeeTracked.push({merchant: row.partner});
  coffeeHeld.push(...offers.held.filter(row => ['highlands', 'thecoffeehouse', 'phela'].includes(row.partner)));
  held.push(...offers.held);
  for (const offer of offers.records) {
   if (!['highlands', 'thecoffeehouse', 'phela', 'kimdong'].includes(offer.partner)) continue;
   const campaign = bundle.campaigns.data.find(row => row.id === offer.provenance.campaign_id);
   const source = new URL(offer.provenance.source_url);
   const bucket = offer.partner === 'kimdong' ? 'book_coupons' : 'coffee_offers';
   accept({id: 'partner-' + offer.id, bucket, status: 'AVAILABLE', title: offer.name, kind: offer.kind, terms: offer.terms, codes: offer.codes,
    merchant: offer.partner, source_url: source.href, affiliate_url: offer.aff_link,
    partner_channel: {domain: source.hostname.replace(/^www\./, ''), campaignId: campaign.id, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'},
    observed_at: offer.observed_at, not_before: offer.conservative_time_window.not_before,
    expires_at: iso(Math.min(sourceTime(offer.conservative_time_window.stop_display_at), sourceTime(offer.observed_at) + 48 * HOUR,
     sourceTime(offer.campaign_checked_at) + 24 * HOUR))});
  }
 }
 // Explicit book category only; never apply a general coupon to every book.
 for (const row of input.bookCoupons?.data ?? []) {
  const channel = permissions.channels[row.merchant], window = windowFor(row);
  const observed_at = input.bookCoupons.observed_at;
  if (!row.id || !channel || row.status !== 1 || String(row.campaign_id) !== channel.campaignId || !isBook(row.category || '') || !window || excluded.test(row.name || '')) { held.push({id: row.id, reason: 'BOOK_COUPON_SCOPE_INVALID'}); continue; }
  const codes = (row.coupons ?? []).map(coupon => coupon.coupon_code).filter(code => typeof code === 'string' && /^[A-Za-z0-9_-]{2,100}$/.test(code));
  if (!codes.length || !plain(row.content)) { held.push({id: row.id, reason: 'COUPON_TERMS_REQUIRED'}); continue; }
  accept({id: 'book-coupon-' + row.id, bucket: 'book_coupons', status: 'AVAILABLE', title: plain(row.name), kind: 'COPY_CODE', terms: plain(row.content), codes,
   merchant: row.merchant, source_url: row.link, affiliate_url: row.aff_link, observed_at, not_before: window.not_before,
   expires_at: iso(Math.min(sourceTime(window.stop_display_at), sourceTime(observed_at) + 48 * HOUR))});
 }
 const products = input.marketplaceFeed ?? {records: input.products ?? []};
 for (const offers of [coffeeVouchers(products, {now}), coffeeGoods(products, {now})]) {
  for (const row of offers.records) accept(row);
  coffeeTracked.push(...offers.tracked);
  coffeeHeld.push(...offers.held);
  held.push(...offers.held);
 }
 const picks = input.crossSellPicks === undefined ? await readCrossSellPicks() : input.crossSellPicks;
 fixtureOnly ||= picks?.fixtureOnly === true;
 const crossSell = Object.fromEntries(Object.keys(CROSS_SELL_CONTEXTS).map(context => [context, selectCrossSell(products, context, {now, picks})]));
 const deals = marketplaceDeals(products, {now});
 held.push(...deals.held);
 for (const row of deals.records) if (crossSellCategory(row)) accept(row);
 for (const row of input.manual?.records ?? []) {
  if (!['cinema_dn', 'events_dn'].includes(row.bucket)) { held.push({id: row.id, reason: 'MANUAL_BUCKET_INVALID'}); continue; }
  accept(row);
 }
 need(records.length <= 500, 'RECORD_LIMIT_500');
 // Reserve actual space for every other group, then share the remainder across book needs.
 const groups = BOOK_NEEDS.map(need => books.filter(record => record.editorial?.need === need));
 for (let index = 0; records.length < 500 && groups.some(group => index < group.length); index++) {
  for (const group of groups) {
   if (index < group.length && records.length < 500) records.push(group[index]);
  }
 }
 const selected = new Set(records.map(record => record.id));
 for (const record of books) if (!selected.has(record.id)) held.push({id: record.id, reason: 'BOOK_DISCOVERY_LIMIT'});
 const verified = records.every(record => redirectVerified(record, input.redirectWitnesses?.[record.id], now));
 const publication = fixtureOnly ? 'HELD_FIXTURE' : verified && records.length ? 'READY_TO_PUBLISH' : 'HELD_REDIRECT_NOT_CHECKED';
 return {schema: 'jayt-discovery-v1', item: 'V2-247', mode: 'DRY_RUN', writes: 0, fixtureOnly, publication, records, held,
  buckets: inventoryHealth(records, {now, fixtureOnly, publication}),
  crossSell: Object.fromEntries(Object.entries(crossSell).map(([context, shelf]) => [context, {status: shelf.status, records: shelf.records}])),
  coffeeInventory: coffeeInventoryStatus(records, {now, fixtureOnly, publication, tracked: coffeeTracked, held: coffeeHeld}),
  honestyGate: {status: records.length ? 'PASS' : 'NO_DATA'}, affiliateGate: {status: records.length ? 'PASS' : 'NO_DATA',
   scope: 'STRUCTURE_ONLY; PUBLICATION_REQUIRES_REDIRECT_WITNESSES',
   held_actions: records.filter(record => !redirectVerified(record, input.redirectWitnesses?.[record.id], now)).map(record => record.id),
   redirectVerification: verified && records.length ? fixtureOnly ? 'FIXTURE_WITNESSED' : 'WITNESSED' : 'NOT_CHECKED_OFFLINE'}};
}

// Explicit API for a future runner; a fixture can never reach D1. Batch is atomic.
export async function publishDiscovery(result, db, {now = Date.now(), redirectWitnesses = {}} = {}) {
 need(result.fixtureOnly === false && result.publication === 'READY_TO_PUBLISH' && result.records.length > 0 && result.records.length <= 500, 'PUBLICATION_HELD');
 const statements = result.records.map(record => {
  need(!record.fixtureOnly && !discoveryReason(record, now) && redirectVerified(record, redirectWitnesses[record.id], now), 'PUBLICATION_REVALIDATION_FAILED');
  return db.prepare(`INSERT INTO discovery_records (id,bucket_key,status,observed_at,expires_at,source_url,payload,redirect_witness) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET bucket_key=excluded.bucket_key,status=excluded.status,observed_at=excluded.observed_at,expires_at=excluded.expires_at,source_url=excluded.source_url,payload=excluded.payload,redirect_witness=excluded.redirect_witness WHERE excluded.observed_at >= discovery_records.observed_at`)
   .bind(record.id, record.bucket, record.status, record.observed_at, record.expires_at, record.source_url, JSON.stringify(record), JSON.stringify(redirectWitnesses[record.id] ?? null));
 });
 await db.batch(statements);
 return {writes: statements.length, buckets: inventoryHealth(result.records, {now, publication: 'PUBLISHED'})};
}

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
export async function runDiscoveryJob({inputFile, statusFile, now = Date.now()} = {}) {
 const input = inputFile ? await optional(inputFile) : {...await optional(new URL('../state/inbox/discovery.json', import.meta.url)),
  booksInventory: await optional(new URL('../state/books.status.json', import.meta.url)),
  booksCurated: await optional(new URL('../state/editorial/books-curated.json', import.meta.url)),
  booksBlurbs: await optional(new URL('../state/editorial/books-blurbs.json', import.meta.url)),
  manual: await optional(new URL('../state/editorial/discovery-manual.json', import.meta.url))};
 need(!inputFile || input, 'INPUT_FILE_MISSING');
 if (!inputFile) {
  input.marketplaceFeed ??= await optional(new URL('../state/inbox/discovery-marketplace.json', import.meta.url));
  input.bookCoupons ??= await optional(new URL('../state/inbox/book-coupons.json', import.meta.url));
  input.partnerOffers ??= await optional(new URL('../state/inbox/partner-offers.json', import.meta.url));
 }
 if (!inputFile) input.redirectWitnesses = {...input.redirectWitnesses,
  ...await optional(new URL('../state/inbox/books-redirects.json', import.meta.url))};
 const result = await collectDiscovery(input, {now});
 if (statusFile) await writeFile(statusFile, JSON.stringify(discoveryStatus(result, {now}), null, 1) + '\n');
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, flags = {'--input': 'inputFile', '--status-file': 'statusFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   const key = flags[args[i]], value = args[++i];
   need(key && !Object.hasOwn(options, key) && value && !value.startsWith('--'), 'ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  const result = await runDiscoveryJob(options);
  process.stdout.write(JSON.stringify({publication: result.publication, buckets: result.buckets, accepted: result.records.length, held: result.held.length}) + '\n');
 } catch { process.stderr.write('DISCOVERY_JOB_FAILED\n'); process.exitCode = 1; }
}
