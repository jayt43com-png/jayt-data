// 21/11 Da Nang eating-and-coffee data: normalise the three SOURCED files (research of 21/11 + the Argon-verified coffee list) into one shape and match them to the
// OpenStreetMap venues. Nothing is invented: a row without a name, an address and a https source is refused; NG-04 (source age): a row from an old site keeps only the
// dish names (no price, no hours) and is flagged reference_only; a person price is always labelled per person (unit "nguoi"), a cup price per cup (unit "ly").
export const OLD_SOURCE_HOSTS = Object.freeze(['danangfantasticity.com']);
export const WARNED_CAFE_IDS = Object.freeze(['dn-cf-13', 'dn-cf-16']); // >3 months without interaction: only with OSM confirmation
const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const whole = value => Number.isSafeInteger(value) && value > 0;
const httpsHost = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.hostname.replace(/^www\./, '') : null; } catch { return null; } };
const isoOf = value => {
 const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value ?? '').trim());
 const time = dmy ? Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1]) : Date.parse(value);
 return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const range = (min, max, unit, source_url, observed_at) => whole(min) && (max == null || whole(max) && max >= min) && observed_at ? {min, max: max ?? null, unit, source_url, observed_at} : null;

export function normalizeFood(row) {
 const name = text(row?.name), address = text(row?.address), host = httpsHost(row?.source_url), observed = isoOf(row?.observed_at);
 if (!row || row.verified !== true || !name || !address || !host || !observed) return null;
 const old = OLD_SOURCE_HOSTS.includes(host);
 const dishes = (Array.isArray(row.signature_dishes) ? row.signature_dishes : []).filter(dish => text(dish?.name)).map(dish => ({name: dish.name.trim(), price_vnd: !old && whole(dish.price_vnd) ? dish.price_vnd : null}));
 return {kind: 'food', name, address, district: text(row.district), dishes, tags: Array.isArray(row.tags) ? row.tags.filter(tag => typeof tag === 'string') : [], attributes: [],
  price_range: old ? null : range(row.price_per_person_min_vnd, row.price_per_person_max_vnd, 'nguoi', row.source_url, observed), hours_source: old ? null : text(row.hours),
  source_url: row.source_url, observed_at: observed, verified: true, reference_only: old, needs_osm_confirmation: false};
}

export function normalizeCafeResearch(row) {
 const name = text(row?.name), address = text(row?.address), host = httpsHost(row?.source_url), observed = isoOf(row?.observed_at);
 if (!row || row.verified !== true || row.address_mismatch === true || !name || !address || !host || !observed) return null;
 const old = OLD_SOURCE_HOSTS.includes(host);
 return {kind: 'cafe', id: row.id, name, address, dishes: [], tags: [], attributes: Object.entries(row.attributes ?? {}).filter(([, on]) => on === true).map(([key]) => key),
  price_range: old ? null : range(row.price_per_cup_min_vnd, row.price_per_cup_max_vnd, 'ly', row.source_url, observed), hours_source: old ? null : text(row.hours),
  source_url: row.source_url, observed_at: observed, verified: true, reference_only: old, needs_osm_confirmation: WARNED_CAFE_IDS.includes(row.id)};
}

export function normalizeCafeArgon(row, now = Date.now()) {
 const name = text(row?.name), address = text(row?.address_approx), host = httpsHost(row?.source_url), observed = isoOf(row?.verified_at), expires = Date.parse(row?.expires_at);
 if (!row || row.verification_status !== 'DA_XAC_MINH' || !name || !address || !host || !observed || !(expires > now)) return null;
 const nums = String(row.price_range_per_cup ?? '').match(/\d[\d.]*/g)?.map(part => Number(part.replace(/\./g, ''))) ?? [];
 return {kind: 'cafe', id: row.id, name, address, dishes: [], tags: [], attributes: Array.isArray(row.attributes) ? row.attributes.filter(key => typeof key === 'string') : [],
  price_range: range(nums[0], nums[1] ?? null, 'ly', row.source_url, observed), hours_source: text(row.verified_hours), source_url: row.source_url, observed_at: observed,
  expires_at: new Date(expires).toISOString(), verified: true, reference_only: false, needs_osm_confirmation: false};
}

// Name (without a branch suffix or brackets) + street number. Several same-name branches never collapse: without a number that decides, no match.
export function matchOsm(item, venues) {
 const base = fold(String(item?.name ?? '').replace(/\(.*?\)/g, ' ').split(' - ')[0]);
 if (base.length < 3) return null;
 const wanted = /\d+/.exec(String(item.address ?? ''))?.[0];
 const same = (venues ?? []).filter(venue => { const other = fold(venue.name); return other === base || other.length > 5 && (other.includes(base) || base.includes(other)) && Math.min(other.length, base.length) >= 5; });
 if (!same.length) return null;
 const numbered = same.filter(venue => wanted && /\d+/.exec(String(venue.address ?? ''))?.[0] === wanted);
 if (numbered.length === 1) return numbered[0];
 if (!wanted && same.length === 1) return same[0];
 return null;
}
