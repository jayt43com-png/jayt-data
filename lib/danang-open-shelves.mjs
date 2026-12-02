// lib/danang-open-shelves.mjs
import { annotateVenuesOpenState } from './danang-open-adapter.mjs';

export const DANANG_OPEN_SHELF_IDS = new Set(['danang-places', 'danang-coffee']);
const UNKNOWN_LABEL = 'Chưa rõ giờ mở cửa';

function sanitizeOriginalOpenLabel(label) {
  if (typeof label !== 'string') return null;
  const cleaned = label.replace(/!+/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (cleaned === UNKNOWN_LABEL) return null;
  if (/hoa\s+hồng/i.test(cleaned)) return null;
  return cleaned;
}

export function annotateDanangShelfItems(items, nowMs = Date.now(), options = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const validItems = items.filter((item) => item && typeof item === 'object');
  if (validItems.length === 0) return [];

  const annotated = annotateVenuesOpenState(validItems, nowMs, options);
  return annotated.map((entry, idx) => {
    const orig = validItems[idx];
    const origLabel = sanitizeOriginalOpenLabel(orig?.open_label);
    const openLabel =
      entry.open_label === UNKNOWN_LABEL && origLabel
        ? origLabel
        : entry.open_label;

    const next = {
      ...entry,
      open_label: openLabel,
    };

    if (orig && Object.prototype.hasOwnProperty.call(orig, 'open_now')) {
      next.open_now = typeof entry.is_open === 'boolean' ? entry.is_open : orig.open_now;
    }

    return next;
  });
}

export function applyDanangOpenStateToShelves(shelves, nowMs = Date.now(), options = {}) {
  if (!Array.isArray(shelves)) return shelves;
  for (const shelf of shelves) {
    if (!shelf || typeof shelf !== 'object') continue;
    if (!DANANG_OPEN_SHELF_IDS.has(shelf.id)) continue;
    if (!Array.isArray(shelf.items)) continue;
    shelf.items = annotateDanangShelfItems(shelf.items, nowMs, options);
  }
  return shelves;
}

export function hasVerifiedVenuePrice(venue) {
  return Boolean(
    venue &&
      typeof venue.priceVnd === 'number' &&
      Number.isFinite(venue.priceVnd) &&
      venue.priceVnd > 0,
  );
}

export function normalizeCuratedVenue(
  raw,
  defaultKind,
  { meta = null, inferDistrict = null, genIso = '', ttlIso = '' } = {},
) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.venueId || '');
  const name = String(raw.name || raw.title || raw.name_vi || '').trim();
  if (!id || !name) return null;

  const sourceUrl =
    (typeof raw.source_url === 'string' ? raw.source_url.trim() : '') ||
    (typeof meta?.sourceUrl === 'string' ? meta.sourceUrl.trim() : '');
  if (!sourceUrl) return null;

  const inferredDistrict = typeof inferDistrict === 'function' ? inferDistrict(raw) : null;
  const districtRaw = raw.district || inferredDistrict || meta?.district || '';
  const district = typeof districtRaw === 'string' ? districtRaw.trim() : '';

  const kind =
    raw.place_type === 'Quán cà phê' || raw.shelf === 'danang-coffee' || defaultKind === 'cafe'
      ? 'cafe'
      : 'restaurant';

  const rawPriceMin = raw.price_range?.min_vnd ?? meta?.priceMin ?? null;
  const priceMin =
    typeof rawPriceMin === 'number' && Number.isFinite(rawPriceMin) && rawPriceMin > 0
      ? rawPriceMin
      : null;

  const rawPriceMax = raw.price_range?.max_vnd ?? meta?.priceMax ?? null;
  const priceMax =
    typeof rawPriceMax === 'number' && Number.isFinite(rawPriceMax) && rawPriceMax > 0
      ? rawPriceMax
      : null;

  const rawOpenLabel = typeof raw.open_label === 'string' ? raw.open_label.trim() : '';
  const realOpenLabel = rawOpenLabel && rawOpenLabel !== UNKNOWN_LABEL ? rawOpenLabel : '';
  const fallbackOpenLabel =
    (typeof raw.openingHours === 'string' ? raw.openingHours.trim() : '') ||
    (typeof meta?.hours === 'string' ? meta.hours.trim() : '');
  const resolvedOpenLabel = (realOpenLabel || fallbackOpenLabel || rawOpenLabel)
    .replace(/^Giờ theo nguồn:\s*/i, '')
    .trim();
  const openLabel = resolvedOpenLabel || null;

  const tags = Array.isArray(raw.tags) && raw.tags.length ? raw.tags : (meta?.tags ?? []);
  const imgSrc = typeof raw.image === 'string' ? raw.image : (raw.image?.src || null);
  const address = String(
    raw.address || meta?.address || (district ? `${district}, Đà Nẵng` : ''),
  ).trim();

  return {
    id,
    kind,
    place_type: kind === 'cafe' ? 'Quán cà phê' : 'Quán ăn',
    name,
    address,
    ...(district ? { district } : {}),
    priceVnd: priceMin,
    price_range: {
      min_vnd: priceMin,
      max_vnd: priceMax,
      unit: kind === 'cafe' ? 'cup' : 'person',
    },
    ...(openLabel ? { open_label: openLabel } : {}),
    ...(typeof raw.is_open === 'boolean' || raw.is_open === null ? { is_open: raw.is_open } : {}),
    ...(typeof raw.open_state === 'string' && raw.open_state ? { open_state: raw.open_state } : {}),
    ...(typeof raw.closing_soon === 'boolean' ? { closing_soon: raw.closing_soon } : {}),
    ...(typeof raw.open_now === 'boolean' ? { open_now: raw.open_now } : {}),
    tags,
    image: imgSrc,
    source_url: sourceUrl,
    directions: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      address ? `${name} ${address}` : `${name} Đà Nẵng`,
    )}`,
    checkedAt: genIso,
    expiresAt: ttlIso,
  };
}
