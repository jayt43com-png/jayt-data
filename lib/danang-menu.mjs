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
 if (!row || row.verification_status !== 'DA_XAC_MINH' || !name || !address || !host || !observed || !Number.isFinite(expires)) return null;
 const stale = expires <= now; // 09/12: qua han doc lai thi con 30 ngay, chi giu ten/dia chi/gio, khong in gia cu
 if (stale && expires + 30 * 86400000 <= now) return null;
 const nums = String(row.price_range_per_cup ?? '').match(/\d[\d.]*/g)?.map(part => Number(part.replace(/\./g, ''))) ?? [];
 // 12/12 M5: mon goi y cua quan ca phe co nguon rieng (signature_dishes_source_url), chi ten mon, khong gia.
 const dishes = httpsHost(row.signature_dishes_source_url) ? (Array.isArray(row.signature_dishes) ? row.signature_dishes : []).filter(dish => text(dish?.name)).map(dish => ({name: dish.name.trim(), price_vnd: null})) : [];
 return {kind: 'cafe', id: row.id, name, address, dishes, tags: [], attributes: Array.isArray(row.attributes) ? row.attributes.filter(key => typeof key === 'string') : [],
  price_range: stale ? null : range(nums[0], nums[1] ?? null, 'ly', row.source_url, observed), hours_source: text(row.verified_hours), source_url: row.source_url, observed_at: observed,
  expires_at: new Date(stale ? expires + 30 * 86400000 : expires).toISOString(), verified: true, reference_only: false, needs_osm_confirmation: false};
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

// ---- shelf rows for build-snapshot ----
export const MENU_VALID_DAYS = 14; // research rows: shown for two weeks after the read date, then they must be re-read; Argon rows use their own expires_at
const ATTRIBUTES = {wifi: ['wifi', 'Có wifi'], wifi_manh: ['wifi', 'Có wifi'], may_lanh: ['aircon', 'Máy lạnh'], air_conditioning: ['aircon', 'Máy lạnh'], o_cam: ['outlet', 'Có ổ cắm'], outlets: ['outlet', 'Có ổ cắm'],
 yen_tinh: ['quiet', 'Yên tĩnh'], quiet: ['quiet', 'Yên tĩnh'], outdoor: ['outdoor', 'Chỗ ngồi ngoài trời'], ngoai_troi: ['outdoor', 'Chỗ ngồi ngoài trời']};
const slug = value => fold(value).replace(/ /g, '-');
export const menuId = (name, address) => 'menu:' + slug(name + ' ' + address).slice(0, 80);
// 18/12 M5 (P0): id quan -> gio may con THAY gia tren trang nguon (price_checked_at, scripts/danang-quan-doc-lai.mjs). De rieng, khong them truong vao goi
// vi luoc do goi khong cho truong la trong danangMenu.
export const giaDaSoat = rows => new Map((Array.isArray(rows) ? rows : []).filter(row => row?.price_checked_at && text(row.name) && text(row.address)).map(row => [menuId(text(row.name), text(row.address)), isoOf(row.price_checked_at)]).filter(([, at]) => at));
export function menuShelfRows({food = [], cafeResearch = [], cafeArgon = []} = {}, osmVenues = [], now = Date.now()) {
 const items = [...food.map(normalizeFood), ...cafeResearch.map(normalizeCafeResearch), ...cafeArgon.map(row => normalizeCafeArgon(row, now))].filter(Boolean);
 const rows = [], seen = new Set();
 for (const item of items) {
  const kind = item.kind === 'cafe' ? 'cafe' : 'food', match = matchOsm(item, osmVenues.filter(venue => venue.category === kind));
  if (item.needs_osm_confirmation && !match) continue;
  const id = menuId(item.name, item.address);
  if (seen.has(id)) continue; seen.add(id);
  const host = httpsHost(item.source_url), seenKeys = new Set();
  const attributes = item.attributes.map(key => ATTRIBUTES[key]).filter(pair => pair && !seenKeys.has(pair[0]) && seenKeys.add(pair[0])).slice(0, 6).map(([key, label]) => ({key, label, source_url: item.source_url, observedAt: item.observed_at}));
  const expires = item.expires_at ?? new Date(Date.parse(item.observed_at) + MENU_VALID_DAYS * 86400000).toISOString();
  const row = {id, name: item.name, address: item.address.slice(0, 140), place_type: kind === 'cafe' ? 'Quán cà phê' : 'Quán ăn', source_url: item.source_url, verified: true,
   ...(match ? {venueId: match.id} : {}), ...(item.dishes.length ? {dishes: item.dishes.slice(0, 6)} : {}), ...(item.tags.length ? {tags: item.tags.slice(0, 8)} : {}),
   ...(item.price_range ? {price_range: {min_vnd: item.price_range.min, max_vnd: item.price_range.max, unit: item.price_range.unit === 'ly' ? 'cup' : 'person', source_url: item.price_range.source_url, observedAt: item.price_range.observed_at}} : {}),
   ...(attributes.length ? {attributes} : {}), ...(item.hours_source && `Giờ theo nguồn: ${item.hours_source}`.length <= 60 ? {open_label: `Giờ theo nguồn: ${item.hours_source}`} : {}), ...(item.reference_only ? {reference_only: true} : {})};
  rows.push({target: kind === 'cafe' ? 'danang-coffee' : 'danang-places', row, options: {trusted: true, reason: `Thông tin quán theo nguồn công khai (${host}), nên hỏi lại quán trước khi đi`, checkedAt: item.observed_at, expiresAt: expires}});
 }
 return rows;
}