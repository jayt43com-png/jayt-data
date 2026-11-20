// /go registry records for the two NON-COMMERCE groups (V2-10805): Da Nang events (kind "info") and Shopee listing rows (kind "listing", never a deal).
// A record is valid only when it has a goPath, non-empty tracking parameters b (block) and p (platform/source), an https destination, and (events) an allowed host / (listings) the LISTING_NOT_DEAL label.
// Pure functions; no network. The /go URL a customer follows is goPath + "?b=<block>&p=<source>" (see deeplink-creator.mjs).
export const EVENT_HOSTS = Object.freeze(['danangfantasticity.com', 'www.danangfantasticity.com']);
export const LISTING_LABEL = 'LISTING_NOT_DEAL';
const GO_PATH = /^\/go\/[A-Za-z0-9_-]{4,}$/;
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const slug = value => { const t = text(value)?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return t || null; };

function httpsUrl(raw) {
 try { const url = new URL(raw); return url.protocol === 'https:' && !url.username && !url.password && url.hostname ? url : null; } catch { return null; }
}

// input: {kind: 'info'|'listing', block, platform, goPath, destination_url, title, label?, hosts?}
export function buildNoncommerceRecord({kind, block, platform, goPath, destination_url, title, label, hosts = EVENT_HOSTS} = {}) {
 const reject = reason => ({ok: false, reason});
 if (!['info', 'listing'].includes(kind)) return reject('KIND_INVALID');
 if (!GO_PATH.test(goPath ?? '')) return reject('GOPATH_INVALID');
 const b = slug(block), p = slug(platform);
 if (!b) return reject('PARAM_B_MISSING');
 if (!p) return reject('PARAM_P_MISSING');
 const url = httpsUrl(destination_url);
 if (!url) return reject('DESTINATION_NOT_HTTPS');
 if (!text(title)) return reject('TITLE_MISSING');
 if (kind === 'info' && !hosts.includes(url.hostname.toLowerCase())) return reject('HOST_NOT_ALLOWED');
 if (kind === 'listing' && label !== LISTING_LABEL) return reject('LISTING_LABEL_REQUIRED');
 if (kind === 'info' && /\b(deal|giảm giá|giá sốc)\b/iu.test(title)) return reject('PRICE_CLAIM_ON_INFO');
 return {ok: true, record: {kind, goPath, b, p, destination_url: url.href, title: title.trim(), ...(kind === 'listing' ? {label: LISTING_LABEL} : {}),
  go_url: `${goPath}?b=${encodeURIComponent(b)}&p=${encodeURIComponent(p)}`}};
}

// Shopee listing rows (state/shopee-listings.json): only rows marked as listing (priceKind LISTING or dealEligible false) become listing records; they never carry a deal price label.
export function listingRecords(rows, {goPathOf, platform = 'shopee', block = 'shopee-listings'} = {}) {
 const records = [], held = {};
 const hold = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 for (const row of Array.isArray(rows) ? rows : rows?.records ?? []) {
  if (!(row?.priceKind === 'LISTING' || row?.dealEligible === false)) { hold('NOT_A_LISTING_ROW'); continue; }
  const built = buildNoncommerceRecord({kind: 'listing', block, platform, goPath: goPathOf?.(row), destination_url: row.product_url ?? row.source_url ?? row.url, title: row.title ?? row.name, label: LISTING_LABEL});
  if (built.ok) records.push(built.record); else hold(built.reason);
 }
 return {records, held};
}

export function eventRecords(items, {hosts = EVENT_HOSTS, block = 'danang-events', platform = 'local'} = {}) {
 const records = [], held = {};
 const hold = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 for (const item of items ?? []) {
  const built = buildNoncommerceRecord({kind: 'info', block, platform, goPath: item.goPath, destination_url: item.destination_url ?? item.source_url, title: item.title, hosts});
  if (built.ok) records.push(built.record); else hold(built.reason);
 }
 return {records, held};
}

// Cross-check of a published snapshot: every item that has a goPath must have a block (shelf id) and a source (platform) so /go?b=&p= can never be built empty.
export function auditGoParams(snapshot) {
 let withGo = 0; const missing = [];
 for (const shelf of snapshot?.shelves ?? []) for (const item of shelf?.items ?? []) {
  if (!item?.goPath) continue;
  withGo++;
  const b = slug(shelf.id), p = slug(item.platform ?? item.source?.label);
  if (!b || !p || !GO_PATH.test(item.goPath)) missing.push({shelf: shelf.id, id: item.id, goPath: item.goPath, b, p});
 }
 return {items_with_go: withGo, missing_b_or_p: missing.length, missing};
}
