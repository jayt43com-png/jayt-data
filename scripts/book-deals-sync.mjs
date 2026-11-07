import {readFile, writeFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {csvRows, isBook} from './price-feed-job.mjs';
import {parseTikiDetails} from './enrich-tiki-pdp.mjs';
import {runPartnerOffersJob} from './partner-offers-job.mjs';
import {fixtureHttp, plain} from '../lib/fixture-http.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {windowFor} from '../src/normalize.js';
import {discoveryReason, inventoryHealth, redirectVerified, TTL} from '../src/discovery.js';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const HOUR = 3600000;
const need = (ok, code) => { if (!ok) throw Error(code); };
const iso = time => new Date(time).toISOString();
const positive = value => /^\d+(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
const excluded = /thực phẩm chức năng|tpcn|cá cược|crypto|cho vay|vay tiền/iu;
const crossSell = /ly giữ nhiệt|bình giữ nhiệt|cà phê (?:gói|văn phòng|hòa tan|hoà tan)|sạc dự phòng|đèn đọc sách|củ sạc|cáp(?:\s|$)/iu;
const coffee = /ly giữ nhiệt|bình giữ nhiệt|cà phê (?:gói|văn phòng|hòa tan|hoà tan)/iu;

// Sources are captured files, not live requests. Their clocks must survive replay.
export async function collectDiscovery(input = {}, {now = Date.now()} = {}) {
 need(Number.isFinite(now), 'CLOCK_INVALID');
 const fixtureOnly = input.fixtureOnly === true || input.tiki?.fixtureOnly === true || input.partnerOffers?.fixtureOnly === true ||
  input.bookCoupons?.fixtureOnly === true || input.manual?.fixtureOnly === true || (input.products ?? []).some(row => row.fixtureOnly === true);
 const records = [], held = [], seen = new Set();
 const accept = record => {
  const reason = discoveryReason(record, now);
  const key = record.id;
  if (reason || seen.has(key)) held.push({id: record.id, reason: reason || 'DUPLICATE_RECORD'});
  else { seen.add(key); records.push({...record, fixtureOnly}); }
 };
 const feed = input.tiki;
 if (feed) {
  const feedTime = sourceTime(feed.observed_at);
  need(feedTime <= now && now - feedTime < 24 * HOUR, 'TIKI_FEED_STALE');
  let header = false, requests = 0;
  for await (const cells of csvRows(Readable.from([Buffer.from(feed.csv || '', 'utf8')]))) {
   if (!header) {
    need(JSON.stringify(cells) === JSON.stringify(['sku', 'name', 'url', 'price', 'discount', 'image', 'desc', 'category']), 'TIKI_HEADER_INVALID');
    header = true; continue;
   }
   const [spid, title, source_url, listing, sale, , , category] = cells;
   if (cells.length !== 8 || !/^\d+$/.test(spid) || !positive(listing) || !positive(sale)) { held.push({id: spid, reason: 'TIKI_ROW_INVALID'}); continue; }
   if (!isBook(category) || excluded.test(title) || BigInt(Number(sale)) * 100n > BigInt(Number(listing)) * 80n) continue;
   if (requests >= 40) { held.push({id: spid, reason: 'CYCLE_LIMIT_40'}); continue; }
   const capture = feed.products?.[spid], observed = sourceTime(capture?.observed_at), product = capture?.body;
   const product_id = source_url.match(/-p([1-9]\d*)\.html(?:\?|$)/)?.[1];
   try {
    requests++;
    need(capture?.status === 200 && observed <= now && now - observed < 24 * HOUR, 'TIKI_PRICE_CAPTURE_REQUIRED');
    const source = new URL(source_url);
    need(source.origin === 'https://tiki.vn' && source.searchParams.getAll('spid').length === 1 && source.searchParams.get('spid') === spid, 'TIKI_IDENTITY_INVALID');
    need(product?.inventory_status === 'available' && positive(product.price) && positive(product.original_price) &&
     product.current_seller?.price === product.price && product.name === title && product.price === Number(sale) && product.original_price === Number(listing), 'TIKI_PRICE_OR_STOCK_MISMATCH');
    const pdp = parseTikiDetails(product, {id: product_id, spid, isBook: true, api: 'https://tiki.vn/api/v2/products/' + product_id + '?spid=' + spid}, iso(observed));
    need(pdp.book?.author && pdp.images.length, 'BOOK_METADATA_REQUIRED');
    accept({id: 'book-tiki-' + spid, bucket: 'books', status: 'AVAILABLE', title: plain(title), merchant: 'tiki', product_id, spid,
     source_url, affiliate_url: feed.affiliates?.[spid], observed_at: iso(Math.min(observed, feedTime)),
     expires_at: iso(Math.min(observed + 72 * HOUR, feedTime + 36 * HOUR)),
     price_vnd: product.price, listing_price_vnd: product.original_price, in_stock: true, image_url: pdp.images[0], book: pdp.book,
     editorial: input.booksCurated?.[spid] ?? null});
   } catch (error) { held.push({id: spid, reason: /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'TIKI_RECORD_INVALID'}); }
  }
 }
 // The existing adapter checks approved campaigns, exact source/link and terms.
 if (input.partnerOffers) {
  const bundle = input.partnerOffers;
  const offers = await runPartnerOffersJob({...bundle, now, http: fixtureHttp(bundle.responses)});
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
    expires_at: iso(Math.min(sourceTime(offer.conservative_time_window.stop_display_at), sourceTime(offer.observed_at) + 48 * HOUR))});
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
 for (const row of input.products ?? []) {
  if (!crossSell.test(row.title || '') || excluded.test(row.title || '')) continue;
  const base = {...row, bucket: 'cross_sell', product_deal: true};
  accept(base);
  if (coffee.test(row.title || '')) accept({...base, id: 'coffee-' + row.id, bucket: 'coffee_offers', expires_at: iso(Math.min(sourceTime(row.expires_at), sourceTime(row.observed_at) + TTL.cross_sell))});
 }
 for (const row of input.manual?.records ?? []) {
  if (!['cinema_dn', 'events_dn'].includes(row.bucket)) { held.push({id: row.id, reason: 'MANUAL_BUCKET_INVALID'}); continue; }
  accept(row);
 }
 need(records.length <= 500, 'RECORD_LIMIT_500');
 const verified = records.every(record => redirectVerified(record, input.redirectWitnesses?.[record.id], now));
 const publication = fixtureOnly ? 'HELD_FIXTURE' : verified && records.length ? 'READY_TO_PUBLISH' : 'HELD_REDIRECT_NOT_CHECKED';
 return {schema: 'jayt-discovery-v1', item: 'V2-247', mode: 'DRY_RUN', writes: 0, fixtureOnly, publication, records, held,
  buckets: inventoryHealth(records, {now, fixtureOnly, publication}),
  honestyGate: {status: records.length ? 'PASS' : 'NO_DATA'}, affiliateGate: {status: records.length ? 'PASS' : 'NO_DATA', redirectVerification: verified && records.length ? 'WITNESSED' : 'NOT_CHECKED_OFFLINE'}};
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
 const input = inputFile ? await optional(inputFile) : {...await optional(new URL('../state/inbox/discovery.json', import.meta.url)), manual: await optional(new URL('../state/editorial/discovery-manual.json', import.meta.url))};
 need(!inputFile || input, 'INPUT_FILE_MISSING');
 const result = await collectDiscovery(input, {now});
 if (statusFile) await writeFile(statusFile, JSON.stringify({schema: result.schema, item: result.item, mode: result.mode, prepared_at: iso(now), fixtureOnly: result.fixtureOnly,
  publication: result.publication, writes: 0, buckets: result.buckets, honestyGate: result.honestyGate, affiliateGate: result.affiliateGate}, null, 1) + '\n');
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
