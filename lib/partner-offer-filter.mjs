import {isDeepStrictEqual} from 'node:util';
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {snapshotRegistry} from './site-snapshot.mjs';
import {sourceTime} from './data-window.mjs';

const fold = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
export const OFFER_BRANDS = [
 ['gogi', /\bgogi(?:\s*house)?\b/, 'danang-places'],
 ['kichi', /\bkichi(?:\s*kichi)?\b/, 'danang-places'],
 ['manwah', /\bmanwah\b/, 'danang-places'],
 ['poseidon', /\bposeidon\b/, 'danang-places'],
 ['isushi', /\bi\s*sushi\b/, 'danang-places'],
 ['sumo', /\bsumo(?:\s*yakiniku)?\b/, 'danang-places'],
 ['highlands', /\bhighlands(?:\s*coffee)?\b/, 'danang-coffee'],
 ['thecoffeehouse', /\b(?:the\s*coffee\s*house|tch)\b/, 'danang-coffee'],
 ['phela', /\bphe\s*la\b/, 'danang-coffee'],
 ['starbucks', /\bstarbucks\b/, 'danang-coffee'],
 ['everyhalf', /\bevery\s*half\b/, 'danang-coffee'],
 ['goldengate', /\bgolden\s*gate\b/, 'danang-places'],
 ['kimdong', /\bkim\s*dong\b/, 'books'],
 ['vexere', /\bve\s*xe\s*re\b/, 'quick-picks'],
 ['agoda', /\bagoda\b/, 'quick-picks']
];

// Match the product identity, never a brand mentioned in unrelated terms.
export function partnerOfferIdentity(row) {
 const title = fold(row.title ?? row.name), identity = title + ' ' + fold(row.brand) + ' ' + fold(row.publisher);
 const brand = OFFER_BRANDS.find(([, match]) => match.test(identity));
 if (!brand) return null;
 const [partner, , shelf] = brand;
 const voucher = /\b(?:e[\s-]*)?voucher\b|\bphieu\s+(?:qua\s+tang|an|uong)\b/.test(title);
 if (shelf.startsWith('danang-') && !voucher) return null;
 if (partner === 'kimdong' && (!/\b(?:combo|bo\s+sach|tron\s+bo)\b/.test(title) ||
     !/\b(?:sach|books?)\b/.test(title + ' ' + fold(row.category)))) return null;
 if (partner === 'vexere' && !voucher && !/\bve\s+xe\b/.test(title)) return null;
 if (partner === 'agoda' && !voucher && !/\b(?:khach\s+san|phong|dat\s+phong|hotel)\b/.test(title)) return null;
 return {partner, shelf};
}

// Inputs are existing normalized feeds. No prices, links or applicability are invented.
export function filterPartnerOffers(records, {links = [], now = Date.now(), fixtureOnly = false} = {}) {
 const registry = snapshotRegistry(links), accepted = [], held = [], seen = new Map(), conflicts = new Set();
 const goRoutes = Object.fromEntries(registry.map(link => [link.goPath, link.aff_link]));
 for (const row of records) {
  const identity = partnerOfferIdentity(row);
  if (!identity) continue;
  const reject = reason => held.push({id: row.id, partner: identity.partner, reason});
  const observed = sourceTime(row.observed_at ?? row.observedAt);
  // Every supplied cutoff applies; a capture TTL cannot extend provider validity.
  const cutoffs = [row.expires_at, row.expiresAt, row.conservative_time_window?.stop_display_at,
   row.provider_expires_at, row.provider_end_time, row.end_at, row.ends_at].filter(value => value != null);
  const expiry = cutoffs.length ? Math.min(...cutoffs.map(sourceTime)) : NaN;
  const starts = [row.not_before, row.conservative_time_window?.not_before, row.provider_start_time].filter(value => value != null);
  const started = starts.every(value => sourceTime(value) <= now);
  if ((!fixtureOnly && (row.fixtureOnly || row.publication === 'HELD_FIXTURE')) ||
      !(observed <= now && now - observed < 72 * 3600000 && expiry > now) ||
      !started || row.historical || row.stock === 0 || row.in_stock === false ||
      row.status && !['AVAILABLE', 'PUBLISHED', 'READY_OFFLINE', 'verified'].includes(row.status)) { reject('OFFER_WINDOW_OR_STATUS_INVALID'); continue; }
  const terms = row.terms ?? row.description;
  if (typeof terms !== 'string' || !terms.trim()) { reject('OFFER_TERMS_MISSING'); continue; }
  const travel = ['agoda', 'vexere'].includes(identity.partner);
  const limitedArea = fold(terms).match(/\bchi\s+(?:ap\s+dung|dung)\s+(?:tai|o|cho|khu\s+vuc)\s+(?:(?:thanh\s+pho|tp\.?)\s+)?([^.;\n]+)/);
  const routeExcluded = identity.partner === 'vexere' && limitedArea && !/\b(?:da\s+nang|toan\s+quoc)\b/.test(limitedArea[1]);
  const locality = fold(terms + (identity.partner === 'vexere' && typeof row.route === 'string' ? ' ' + row.route : ''));
  // A city mention is not applicability when the source excludes it or has not confirmed it.
  const denied = /\b(?:khong\s+ap\s+dung|chua\s+(?:xac\s+nhan|ho\s+tro)(?:\s+ap\s+dung)?|ngoai\s+tru|loai\s+tru|tru)\s+(?:(?:tai|o|cho|khu\s+vuc)\s+)?(?:(?:thanh\s+pho|tp\.?)\s+)?da\s+nang\b/.test(locality) ||
   /\bda\s+nang\s*[:–-]?\s*(?:khong\s+ap\s+dung|chua\s+(?:xac\s+nhan|ho\s+tro))\b/.test(locality);
  if ((identity.shelf.startsWith('danang-') || travel) &&
      (!/\b(?:da\s+nang|toan\s+quoc)\b/.test(locality) || denied || routeExcluded)) {
   reject('DANANG_APPLICABILITY_MISSING'); continue;
  }
  if (guardRecord(row, {now, goRoutes}).status !== 'AVAILABLE') { reject('AFFILIATE_INVALID'); continue; }
  const destination = row.product_url ?? row.source_url ?? row.destination_url;
  const action = entertainmentAction(destination, {links: registry, now, fixtureOnly});
  const issued = row.aff_link ?? row.affiliate_url;
  const binding = registry.find(link => link.goPath === action.href);
  if (!action.href || !issued || binding?.aff_link !== issued) { reject('FINAL_TRACKING_NOT_WITNESSED'); continue; }
  const key = JSON.stringify([row.platform ?? row.merchant, row.id]);
  const record = {...row, ...identity, expires_at: new Date(expiry).toISOString(), affiliateUrl: action.href, sourceUrl: action.href,
   publicLinks: Object.fromEntries([...Object.keys(row.publicLinks ?? {}), 'source', 'buy'].map(key => [key, action.href]))};
  // One identity cannot publish two conflicting source claims, in either order.
  if (seen.has(key)) {
   if (!conflicts.has(key) && !isDeepStrictEqual(seen.get(key), record)) {
    conflicts.add(key); reject('OFFER_IDENTITY_CONFLICT');
   }
   continue;
  }
  seen.set(key, record);
  accepted.push(record);
 }
 const publishable = accepted.filter(row => !conflicts.has(JSON.stringify([row.platform ?? row.merchant, row.id])));
 return {records: publishable, held, availability: OFFER_BRANDS.map(([partner]) => ({partner,
  status: publishable.some(row => row.partner === partner) ? 'AVAILABLE' : 'MISSING',
  reason: publishable.some(row => row.partner === partner) ? null : 'NO_VERIFIED_OFFER_IN_FEED'}))};
}
