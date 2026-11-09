import {ratingFields} from '../lib/product-ratings.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {https} from '../lib/importers/shopee-csv-importer.mjs';
import {readFixtureJson, plain, offlineResult, fixtureCli} from '../lib/fixture-http.mjs';

export const TIKI_PDP_LIMIT = 50;
const identifier = value => /^[1-9]\d{0,19}$/.test(String(value ?? ''));
const integer = value => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;

// RFC 4180 interchange for tiki.vn.csv; unknown column names remain untouched.
// Accepts the AccessTrade name/url/aff_link layout, without generating links.
export function importTikiCsv(input) {
 const rows = [];
 let cells = [], field = '', state = 'start';
 input = input.replace(/^\uFEFF/, '');
 for (let i = 0; i < input.length; i++) {
  const c = input[i];
  if (state === 'quoted') { if (c === '"') state = 'closed'; else field += c; }
  else if (state === 'closed' && c === '"') { field += c; state = 'quoted'; }
  else if (c === ',' || c === '\r' || c === '\n') {
   cells.push(field); field = ''; state = 'start';
   if (c !== ',') { if (cells.some(value => value !== '')) rows.push(cells); cells = []; if (c === '\r' && input[i + 1] === '\n') i++; }
  } else if (c === '"' && state === 'start') state = 'quoted';
  else { if (state === 'closed' || c === '"') throw Error('TIKI_CSV_INVALID'); field += c; state = 'plain'; }
 }
 if (state === 'quoted') throw Error('TIKI_CSV_INVALID');
 if (field || cells.length) { cells.push(field); rows.push(cells); }
 const [rawHeaders, ...body] = rows, headers = rawHeaders?.map(value => value.trim().toLowerCase());
 if (!headers || new Set(headers).size !== headers.length || !headers.includes('aff_link') ||
     !headers.some(key => ['url', 'product_url', 'sourceurl'].includes(key))) throw Error('TIKI_CSV_HEADER_INVALID');
 return body.map(cells => {
  if (cells.length !== headers.length) return {invalidCsvRow: true};
  const row = Object.fromEntries(headers.map((key, index) => [key, cells[index].trim()]));
  return {...row, sourceUrl: row.product_url || row.url || row.sourceurl};
 });
}

function identity(row, goRoutes, now) {
 const product = https(row.product_url || row.sourceUrl || row.source_url || row.url);
 const id = product?.pathname.match(/-p([1-9]\d{0,19})\.html$/)?.[1];
 const spids = product?.searchParams.getAll('spid') || [];
 if (!product || !['tiki.vn', 'www.tiki.vn'].includes(product.hostname) || !id || spids.length > 1 ||
     spids.length && !identifier(spids[0]) || row.product_id && String(row.product_id) !== id) throw Error('PRODUCT_IDENTITY_INVALID');
 const spid = spids[0] || null;
 if (row.spid && String(row.spid) !== spid || row.id?.startsWith('tiki:') && ![ 'tiki:' + id, 'tiki:' + id + ':' + spid].includes(row.id)) throw Error('PRODUCT_IDENTITY_INVALID');
 const aff_link = row.aff_link || row.affiliate_url || goRoutes[row.goPath];
 const publicLinks = {...row.publicLinks, source: aff_link};
 for (const [key, link] of Object.entries(publicLinks)) if (link === product.href) publicLinks[key] = aff_link;
 const guard = guardRecord({merchant: 'tiki', product_id: id, spid, product_url: product.href, aff_link, publicLinks}, {now, goRoutes});
 if (guard.status !== 'AVAILABLE') throw Error('AFFILIATE_INVALID');
 return {id, spid, product_url: product.href, aff_link, publicLinks, isBook: /sách/iu.test(row.category || ''),
  api: 'https://tiki.vn/api/v2/products/' + id + (spid ? '?spid=' + spid : '')};
}

export function parseTikiDetails(product, expected, observed_at) {
 if (String(product?.id) !== expected.id) throw Error('PRODUCT_ID_MISMATCH');
 const seller = product.current_seller;
 if (!seller || !plain(seller.name) || expected.spid && String(seller.product_id) !== expected.spid) throw Error('SELLER_MISMATCH');
 const specifications = (Array.isArray(product.specifications) ? product.specifications : []).flatMap(group =>
  (Array.isArray(group?.attributes) ? group.attributes : []).map(item => ({code: plain(item.code), label: plain(item.name), value: plain(item.value)})))
  .filter(item => item.label && item.value);
 const value = (...keys) => specifications.find(item => keys.includes(item.code) || keys.includes(item.label.toLowerCase()))?.value || null;
 const author = (Array.isArray(product.authors) ? product.authors : []).map(item => plain(item?.name)).filter(Boolean).join(', ') || value('author', 'tác giả');
 const publisher = value('publisher_vn', 'publisher', 'nhà xuất bản'), pageCount = integer(value('number_of_page', 'number_of_pages', 'số trang'));
 const coverType = value('book_cover', 'loại bìa'), publicationYear = value('publication_date', 'publication_year', 'năm xuất bản', 'ngày xuất bản');
 const images = [...new Set((Array.isArray(product.images) ? product.images : [])
  .map(item => https(item?.base_url || item?.large_url || item?.small_url)?.href).filter(Boolean))];
 const book = expected.isBook || author || publisher || pageCount || coverType ? {author, publisher, publicationYear, pageCount, coverType} : null;
 const missing = book ? Object.entries(book).filter(([, value]) => value === null).map(([key]) => 'book.' + key) : [];
 if (!images.length) missing.push('images');
 return {...ratingFields(product, 'tiki', {sourceUrl: expected.product_url, productUrl: expected.product_url, observedAt: observed_at, provider: 'TIKI_API_V2'}), specifications, book, sellerName: plain(seller.name), seller: {id: seller.id ?? null, productId: seller.product_id ?? null, name: plain(seller.name)},
  images, shortDescription: plain(product.short_description || product.description).slice(0, 500) || null,
  source: {provider: 'TIKI_API_V2', source_url: expected.api, observed_at},
  status: missing.length ? 'PARTIAL' : 'AVAILABLE', missing};
}

export async function enrichTikiPdp({items = [], csv, http, goRoutes = {}, limit = TIKI_PDP_LIMIT, now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isInteger(limit) || limit < 1 || limit > TIKI_PDP_LIMIT) throw Error('TIKI_ARGUMENT_INVALID');
 if (http?.fixtureOnly !== true) throw Error('MOCK_HTTP_REQUIRED');
 const candidates = [...items, ...(csv === undefined ? [] : importTikiCsv(csv))], records = [], held = [], seen = new Set();
 let requests = 0;
 for (const [index, row] of candidates.entries()) {
  if (requests >= limit) { held.push({row: index + 1, reason: 'CYCLE_LIMIT'}); continue; }
  try {
   const expected = identity(row, goRoutes, now);
   const key = expected.id + ':' + expected.spid;
   if (seen.has(key)) throw Error('DUPLICATE_PRODUCT');
   seen.add(key); requests++;
   const {data, observed_at} = await readFixtureJson(http, expected.api, now);
   const pdp = parseTikiDetails(data, expected, observed_at);
   // Replace public source hrefs too; raw API URLs live only in private provenance.
   const record = structuredClone(row);
   for (const field of ['sourceUrl', 'source_url', 'url']) if (field in record) record[field] = expected.aff_link;
   for (const field of ['discountEvidence', 'marketplaceEvidence']) if (record[field]?.sourceUrl) record[field].sourceUrl = expected.aff_link;
   Object.assign(record, {id: 'tiki:' + expected.id + (expected.spid ? ':' + expected.spid : ''), product_id: expected.id, spid: expected.spid,
    platform: 'Tiki', product_url: expected.product_url, aff_link: expected.aff_link, publicLinks: expected.publicLinks,
    ...ratingFields(data, 'tiki', {sourceUrl: expected.product_url, productUrl: expected.product_url, observedAt: observed_at, provider: 'TIKI_API_V2'}),
    pdp, sellerName: pdp.sellerName, images: pdp.images, specs: pdp.specifications,
    affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED'});
   records.push(record);
  } catch (error) {
   const reason = /^(?:PRODUCT_IDENTITY_INVALID|PRODUCT_ID_MISMATCH|SELLER_MISMATCH|AFFILIATE_INVALID|DUPLICATE_PRODUCT|SOURCE_\w+|FIXTURE_RESPONSE_MISSING)$/.test(error.message) ? error.message : 'TIKI_ENRICH_FAILED';
   held.push({row: index + 1, reason});
  }
 }
 return {...offlineResult('enrich-tiki-pdp', records, held), requests};
}

await fixtureCli(import.meta.url, enrichTikiPdp);
