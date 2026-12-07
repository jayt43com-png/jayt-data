import {readdir, readFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const LAZADA_D1_WINDOW_MS = 72 * 3600000;
export const DEFAULT_LAZADA_D1_LIMIT = 60;
export const DEFAULT_LAZADA_MERGED_FILE = 'state/out/lazada-offers-d1.json';
export const DEFAULT_LAZADA_INBOX_DIR = 'state/inbox/lazada-affiliate';
export const LAZADA_D1_SOURCE_TAG = 'lazada-d1-offers';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INBOX_FILE_RE = /^lazada-portal-offers.*\.json$/i;
const FILENAME_DATE_RE = /(\d{4}-\d{2}-\d{2})/;
const HELD_STATUS_RE = /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/;
const IGNORED_HELD_STATUSES = new Set(['HELD_REDIRECT_NOT_CHECKED', 'HELD_FIXTURE']);
const GO_PATH_RE = /^\/go\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const PRODUCT_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const UNSAFE_TEXT_RE = /[<>]|https?:\/\/|javascript:|data:/i;

function cleanText(value) {
 if (typeof value !== 'string') return null;
 const trimmed = value.replace(/\s+/g, ' ').trim();
 if (!trimmed || UNSAFE_TEXT_RE.test(trimmed)) return null;
 return trimmed;
}

function parseTimeMs(value) {
 if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
 if (typeof value !== 'string' || !value.trim()) return NaN;
 return Date.parse(value);
}

function positiveInt(value) {
 const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
 if (typeof n !== 'number' || !Number.isFinite(n)) return null;
 const rounded = Math.round(n);
 return rounded > 0 ? rounded : null;
}

function nonNegInt(value) {
 const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
 if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return 0;
 return Math.round(n);
}

function parsePct(value) {
 const raw = typeof value === 'string' ? value.replace(/%$/, '').trim() : value;
 const n = typeof raw === 'string' && raw !== '' ? Number(raw) : raw;
 if (typeof n !== 'number' || !Number.isFinite(n)) return null;
 const rounded = Math.round(n);
 return rounded > 0 && rounded <= 99 ? rounded : null;
}

function isFixtureValue(obj) {
 return Boolean(obj && typeof obj === 'object' && (obj.fixtureOnly === true || obj.publication === 'HELD_FIXTURE'));
}

function isHeldDoc(obj) {
 if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
 return [obj.status, obj.source_status, obj.publication, obj.truthGuard?.status, obj.honestyGate?.status]
  .some(status => typeof status === 'string' && !IGNORED_HELD_STATUSES.has(status) && HELD_STATUS_RE.test(status));
}

function parseHttpsUrl(value, {lazadaHostOnly = false} = {}) {
 if (typeof value !== 'string') return null;
 let raw = value.trim();
 if (!raw) return null;
 if (raw.startsWith('//')) raw = `https:${raw}`;
 let parsed;
 try { parsed = new URL(raw); } catch { return null; }
 if (parsed.protocol !== 'https:') return null;
 const host = parsed.hostname.toLowerCase();
 if (!host) return null;
 if (lazadaHostOnly && host !== 'lazada.vn' && !host.endsWith('.lazada.vn')) return null;
 return parsed.toString();
}

function parseGoPath(value) {
 if (typeof value !== 'string') return null;
 const trimmed = value.trim();
 return GO_PATH_RE.test(trimmed) ? trimmed : null;
}

function extractProductId(offer) {
 const raw = offer?.product_id ?? offer?.productId ?? offer?.id ?? offer?.offer_id ?? offer?.item_id;
 if (raw === null || raw === undefined) return null;
 let id = String(raw).trim();
 if (id.toLowerCase().startsWith('lazada:')) id = id.slice(7).trim();
 return PRODUCT_ID_RE.test(id) ? id : null;
}

function slimAffiliateEvidence(raw) {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
 const out = {};
 if (typeof raw.provider === 'string' && raw.provider.trim()) out.provider = raw.provider.trim();
 if (raw.memberId !== undefined && raw.memberId !== null && String(raw.memberId).trim()) out.memberId = String(raw.memberId).trim();
 const issuedLink = parseHttpsUrl(raw.issuedLink);
 if (issuedLink) out.issuedLink = issuedLink;
 return Object.keys(out).length ? out : null;
}

function platformOf(row) {
 const raw = row?.platform ?? row?.merchant ?? row?.partner;
 return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function normalizeLazadaOffer(offer, {
 now = Date.now(),
 sourceObservedAt = undefined,
 existingLinksByGoPath = null,
 sourceName = LAZADA_D1_SOURCE_TAG
} = {}) {
 if (!offer || typeof offer !== 'object' || Array.isArray(offer)) return null;
 if (isFixtureValue(offer) || isHeldDoc(offer)) return null;
 if (offer.platform !== undefined && platformOf(offer) !== 'lazada') return null;

 const productId = extractProductId(offer);
 if (!productId) return null;

 const title = cleanText(offer.name_vi) ?? cleanText(offer.title) ?? cleanText(offer.name);
 if (!title) return null;

 const priceVnd = positiveInt(offer.price_vnd ?? offer.priceVnd ?? offer.price);
 if (priceVnd === null) return null;

 let obsMs = NaN;
 for (const candidate of [offer.observed_at, offer.observedAt, offer.verified_at, offer.checked_at, sourceObservedAt]) {
  const parsed = parseTimeMs(candidate);
  if (Number.isFinite(parsed)) {
   obsMs = parsed;
   break;
  }
 }
 if (!Number.isFinite(obsMs) || obsMs > now || now - obsMs >= LAZADA_D1_WINDOW_MS) return null;

 const observedAtIso = new Date(obsMs).toISOString();
 const rawExpMs = parseTimeMs(offer.expires_at ?? offer.expiresAt);
 const expMs = Number.isFinite(rawExpMs) && rawExpMs > now ? rawExpMs : obsMs + LAZADA_D1_WINDOW_MS;
 const expiresAtIso = new Date(expMs).toISOString();

 const rawLink = typeof offer.link === 'string' ? offer.link.trim() : '';
 const rawExplicitGoPath = offer.goPath ?? offer.go_path ?? (rawLink.startsWith('/go/') ? rawLink : null);
 if (rawExplicitGoPath !== null && rawExplicitGoPath !== undefined && String(rawExplicitGoPath).trim() !== '' && !parseGoPath(String(rawExplicitGoPath))) {
  return null;
 }
 const explicitGoPath = parseGoPath(rawExplicitGoPath);
 const linkedEntry = explicitGoPath && existingLinksByGoPath ? existingLinksByGoPath.get(explicitGoPath) : null;

 const destCandidates = [
  offer.product_url,
  offer.destination_url,
  offer.url,
  rawLink && !rawLink.startsWith('/go/') ? rawLink : null,
  linkedEntry?.destination_url,
  linkedEntry?.url
 ];
 let destUrl = null;
 for (const candidate of destCandidates) {
  destUrl = parseHttpsUrl(candidate, {lazadaHostOnly: true});
  if (destUrl) break;
 }
 if (!destUrl) return null;

 const goPath = explicitGoPath ?? parseGoPath(`/go/lazada-${productId.toLowerCase()}`);
 if (!goPath) return null;

 const affLink = parseHttpsUrl(offer.aff_link ?? offer.affiliate_url ?? offer.affiliateEvidence?.issuedLink ?? linkedEntry?.aff_link ?? linkedEntry?.affiliate_url);
 const affiliateEvidence = slimAffiliateEvidence(offer.affiliateEvidence ?? linkedEntry?.affiliateEvidence);

 // Never fabricate a strike price from declared percent: keep list price only when observed in source and > price_vnd.
 const rawListPrice = positiveInt(offer.listing_price_vnd ?? offer.original_price_vnd ?? offer.price_original ?? offer.list_price_vnd);
 const listPrice = rawListPrice !== null && rawListPrice > priceVnd ? rawListPrice : null;

 const rawSalePct = parsePct(offer.sale_pct_declared ?? offer.declaredSalePct ?? offer.discount_pct);
 const salePct = rawSalePct !== null
  ? rawSalePct
  : (listPrice !== null ? parsePct(Math.round(((listPrice - priceVnd) / listPrice) * 100)) : null);

 const image = parseHttpsUrl(offer.image ?? offer.image_url ?? offer.imageUrl);
 const reviews = nonNegInt(offer.reviews ?? offer.review_count ?? offer.rating_count);
 const sales7d = nonNegInt(offer.sales_7d ?? offer.sold ?? offer.sales);
 const ratingNum = Number(offer.rating);
 const rating = Number.isFinite(ratingNum) && ratingNum > 0 && ratingNum <= 5 ? Math.round(ratingNum * 100) / 100 : null;
 const brand = cleanText(offer.brand);
 const seller = cleanText(offer.seller);
 const category = cleanText(offer.category);
 const categoryId = offer.category_id !== undefined && offer.category_id !== null && String(offer.category_id).trim() ? String(offer.category_id).trim() : null;
 const priceKind = typeof offer.price_kind === 'string' && offer.price_kind.trim() ? offer.price_kind.trim() : null;
 const priceVerification = typeof offer.price_verification === 'string' && offer.price_verification.trim() ? offer.price_verification.trim() : null;

 const record = {
  id: productId,
  product_id: productId,
  platform: 'lazada',
  title,
  name: title,
  price_vnd: priceVnd,
  ...(listPrice !== null ? {listing_price_vnd: listPrice, original_price_vnd: listPrice} : {}),
  ...(salePct !== null ? {sale_pct_declared: salePct, declaredSalePct: salePct} : {}),
  ...(image ? {image} : {}),
  url: destUrl,
  product_url: destUrl,
  destination_url: destUrl,
  source_url: destUrl,
  goPath,
  link: goPath,
  ...(affLink ? {aff_link: affLink, affiliate_url: affLink} : {}),
  ...(affiliateEvidence ? {affiliateEvidence} : {}),
  ...(rating !== null ? {rating} : {}),
  ...(reviews > 0 ? {reviews} : {}),
  ...(sales7d > 0 ? {sales_7d: sales7d} : {}),
  ...(brand ? {brand} : {}),
  ...(seller ? {seller} : {}),
  ...(category ? {category} : {}),
  ...(categoryId ? {category_id: categoryId} : {}),
  ...(priceKind ? {price_kind: priceKind} : {}),
  ...(priceVerification ? {price_verification: priceVerification} : {}),
  observed_at: observedAtIso,
  expires_at: expiresAtIso,
  availability: 'IN_STOCK',
  fixtureOnly: false,
  source: sourceName
 };

 const link = {
  ...(linkedEntry && typeof linkedEntry === 'object' ? linkedEntry : {}),
  goPath,
  platform: 'lazada',
  channel: 'lazada',
  destination_url: destUrl,
  url: destUrl,
  ...(affLink ? {aff_link: affLink, affiliate_url: affLink} : {}),
  ...(affiliateEvidence ? {affiliateEvidence} : {}),
  status: typeof linkedEntry?.status === 'string' && !HELD_STATUS_RE.test(linkedEntry.status) ? linkedEntry.status : 'ACTIVE',
  verified: true,
  checked_at: observedAtIso,
  observed_at: observedAtIso,
  expires_at: expiresAtIso,
  fixtureOnly: false,
  source: sourceName
 };

 const richness = (affLink ? 4 : 0) + (listPrice !== null ? 2 : 0) + (image ? 1 : 0) + (salePct !== null ? 1 : 0);
 return {
  productId,
  record,
  link,
  obsMs,
  discountPct: salePct ?? 0,
  reviews,
  hasImage: image ? 1 : 0,
  sales7d,
  richness
 };
}

export function normalizeLazadaOffersBundle(docs, {now = Date.now(), limit = DEFAULT_LAZADA_D1_LIMIT} = {}) {
 const list = Array.isArray(docs) ? docs : docs ? [docs] : [];
 const byProductId = new Map();

 for (const doc of list) {
  if (!doc || typeof doc !== 'object') continue;
  if (!Array.isArray(doc) && (isFixtureValue(doc) || isHeldDoc(doc))) continue;
  const sourceObservedAt = Array.isArray(doc) ? undefined : (doc.observed_at ?? doc.observedAt ?? doc.updated_at ?? doc.checked_at);
  const linksByGoPath = new Map();
  if (!Array.isArray(doc) && Array.isArray(doc.links)) {
   for (const link of doc.links) {
    if (!link || typeof link !== 'object' || isFixtureValue(link) || isHeldDoc(link)) continue;
    const gp = parseGoPath(link.goPath ?? link.go_path);
    if (gp && !linksByGoPath.has(gp)) linksByGoPath.set(gp, link);
   }
  }
  const rawItems = Array.isArray(doc) ? doc : (doc.offers ?? doc.records ?? doc.items ?? []);
  if (!Array.isArray(rawItems)) continue;
  for (const offer of rawItems) {
   const normalized = normalizeLazadaOffer(offer, {now, sourceObservedAt, existingLinksByGoPath: linksByGoPath});
   if (!normalized) continue;
   const prev = byProductId.get(normalized.productId);
   if (!prev || normalized.obsMs > prev.obsMs || (normalized.obsMs === prev.obsMs && normalized.richness > prev.richness)) {
    byProductId.set(normalized.productId, normalized);
   }
  }
 }

 const maxItems = Number.isInteger(limit) && limit >= 0 ? limit : DEFAULT_LAZADA_D1_LIMIT;
 const ranked = [...byProductId.values()]
  .sort((a, b) =>
   (b.discountPct - a.discountPct) ||
   (b.reviews - a.reviews) ||
   (b.hasImage - a.hasImage) ||
   (b.sales7d - a.sales7d) ||
   (b.obsMs - a.obsMs) ||
   a.productId.localeCompare(b.productId)
  )
  .slice(0, maxItems);

 return {
  records: ranked.map(item => item.record),
  links: ranked.map(item => item.link)
 };
}

async function readJsonOptional(filePath, {ignoreParseError = false} = {}) {
 let raw;
 try {
  raw = await readFile(filePath, 'utf8');
 } catch (error) {
  if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
  throw error;
 }
 try {
  return JSON.parse(raw);
 } catch (error) {
  if (ignoreParseError) return null;
  throw error;
 }
}

async function listFreshInboxDocs(root, inboxDir, now) {
 if (!inboxDir) return [];
 const dir = resolve(root, inboxDir);
 let entries;
 try {
  entries = await readdir(dir);
 } catch (error) {
  if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
  throw error;
 }
 const candidates = entries
  .filter(name => INBOX_FILE_RE.test(name))
  .filter(name => {
   const match = FILENAME_DATE_RE.exec(name);
   if (!match) return true;
   const endOfUtcDayMs = Date.parse(`${match[1]}T23:59:59.999Z`);
   return !Number.isFinite(endOfUtcDayMs) || now - endOfUtcDayMs <= LAZADA_D1_WINDOW_MS + 24 * 3600000;
  })
  .sort();

 const docs = [];
 for (const name of candidates) {
  const doc = await readJsonOptional(resolve(dir, name), {ignoreParseError: true});
  if (doc) docs.push(doc);
 }
 return docs;
}

export async function loadLazadaD1Offers({
 root = DEFAULT_ROOT,
 now = Date.now(),
 source = undefined,
 mergedFile = DEFAULT_LAZADA_MERGED_FILE,
 inboxDir = DEFAULT_LAZADA_INBOX_DIR,
 readInbox = undefined,
 limit = DEFAULT_LAZADA_D1_LIMIT
} = {}) {
 const docs = [];
 if (source !== undefined && source !== null) {
  docs.push(source);
 } else if (mergedFile) {
  const mergedDoc = await readJsonOptional(resolve(root, mergedFile));
  if (mergedDoc) docs.push(mergedDoc);
 }
 const shouldReadInbox = readInbox ?? (source === undefined);
 if (shouldReadInbox && inboxDir) {
  docs.push(...await listFreshInboxDocs(root, inboxDir, now));
 }
 return normalizeLazadaOffersBundle(docs, {now, limit});
}

export function mergeLazadaD1IntoInput(input, bundle, {
 now = Date.now(),
 normalizeCatalog = undefined,
 limit = DEFAULT_LAZADA_D1_LIMIT
} = {}) {
 if (!input || typeof input !== 'object') return input;
 const incomingRecords = Array.isArray(bundle?.records) ? bundle.records : [];
 const incomingLinks = Array.isArray(bundle?.links) ? bundle.links : [];

 const catalogBase = input.catalog
  ? (typeof normalizeCatalog === 'function'
   ? normalizeCatalog(input.catalog)
   : (Array.isArray(input.catalog)
    ? {records: [...input.catalog], priceObservations: []}
    : {...input.catalog, records: [...(input.catalog.records ?? [])], priceObservations: [...(input.catalog.priceObservations ?? [])]}))
  : {records: [], priceObservations: []};

 const records = (catalogBase.records ?? []).filter(row => {
  if (row?.source !== LAZADA_D1_SOURCE_TAG) return true;
  const obsMs = parseTimeMs(row.observed_at ?? row.observedAt);
  return Number.isFinite(obsMs) && obsMs <= now && now - obsMs < LAZADA_D1_WINDOW_MS;
 });

 for (const row of incomingRecords) {
  const idx = records.findIndex(old => platformOf(old) === 'lazada' && String(old.id) === String(row.id));
  if (idx < 0) records.push(row);
  else {
   const nextMs = parseTimeMs(row.observed_at ?? row.observedAt);
   const prevMs = parseTimeMs(records[idx].observed_at ?? records[idx].observedAt);
   if (nextMs > prevMs || !Number.isFinite(prevMs)) records[idx] = row;
  }
 }

 const maxItems = Number.isInteger(limit) && limit >= 0 ? limit : DEFAULT_LAZADA_D1_LIMIT;
 const ownedLazada = records.filter(row => row?.source === LAZADA_D1_SOURCE_TAG);
 let finalRecords = records;
 if (ownedLazada.length > maxItems) {
  const keepIds = new Set(
   ownedLazada
    .slice()
    .sort((a, b) =>
     ((b.sale_pct_declared ?? 0) - (a.sale_pct_declared ?? 0)) ||
     ((b.reviews ?? 0) - (a.reviews ?? 0)) ||
     (parseTimeMs(b.observed_at) - parseTimeMs(a.observed_at)) ||
     String(a.id).localeCompare(String(b.id))
    )
    .slice(0, maxItems)
    .map(row => String(row.id))
  );
  finalRecords = records.filter(row => row?.source !== LAZADA_D1_SOURCE_TAG || keepIds.has(String(row.id)));
 }

 if (finalRecords.length || input.catalog) input.catalog = {...catalogBase, records: finalRecords};

 const activeOwnedGoPaths = new Set(
  finalRecords.filter(row => row?.source === LAZADA_D1_SOURCE_TAG && row.goPath).map(row => row.goPath)
 );
 const existingLinks = Array.isArray(input.links)
  ? input.links.filter(link => link?.source !== LAZADA_D1_SOURCE_TAG || activeOwnedGoPaths.has(link.goPath))
  : [];

 for (const link of incomingLinks) {
  if (!activeOwnedGoPaths.has(link.goPath)) continue;
  const idx = existingLinks.findIndex(old => old.goPath === link.goPath);
  if (idx < 0) existingLinks.push(link);
  else if (existingLinks[idx]?.source === LAZADA_D1_SOURCE_TAG) {
   const nextMs = parseTimeMs(link.observed_at ?? link.checked_at);
   const prevMs = parseTimeMs(existingLinks[idx].observed_at ?? existingLinks[idx].checked_at);
   if (nextMs >= prevMs || !Number.isFinite(prevMs)) existingLinks[idx] = link;
  }
 }

 if (existingLinks.length || Array.isArray(input.links)) input.links = existingLinks;
 return input;
}
