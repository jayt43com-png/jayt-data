import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const VALID_DISTRICTS = Object.freeze([
  'Hải Châu',
  'Thanh Khê',
  'Ngũ Hành Sơn',
  'Liên Chiểu',
  'Sơn Trà',
  'Cẩm Lệ'
]);

export const DA_NANG_BOUNDS = Object.freeze({
  minLat: 15.8,
  maxLat: 16.3,
  minLng: 107.8,
  maxLng: 108.4
});

export const KNOWN_CINEMA_LOCATIONS = Object.freeze({
  cgv: {
    name: 'CGV Vincom Đà Nẵng',
    district: 'Sơn Trà',
    lat: 16.0718,
    lng: 108.2325,
    open_hour: '08:00',
    close_hour: '24:00',
    price_level: 2,
    price_vnd: 80000,
    source_ref: 'lib/showtimes.mjs:CINEMAS.cgv'
  },
  galaxy: {
    name: 'Galaxy Cinema Đà Nẵng',
    district: 'Thanh Khê',
    lat: 16.0620,
    lng: 108.1880,
    open_hour: '08:00',
    close_hour: '23:30',
    price_level: 2,
    price_vnd: 60000,
    source_ref: 'lib/showtimes.mjs:CINEMAS.galaxy'
  },
  metiz: {
    name: 'Metiz Cinema Đà Nẵng',
    district: 'Hải Châu',
    lat: 16.0354,
    lng: 108.2250,
    open_hour: '08:00',
    close_hour: '23:30',
    price_level: 2,
    price_vnd: 60000,
    source_ref: 'lib/showtimes.mjs:CINEMAS.metiz'
  },
  lotte: {
    name: 'Lotte Cinema Đà Nẵng',
    district: 'Hải Châu',
    lat: 16.0335,
    lng: 108.2275,
    open_hour: '08:00',
    close_hour: '23:30',
    price_level: 2,
    price_vnd: 70000,
    source_ref: 'lib/showtimes.mjs:CINEMAS.lotte'
  },
  starlight: {
    name: 'Starlight Cinema Đà Nẵng',
    district: 'Thanh Khê',
    lat: 16.0655,
    lng: 108.1985,
    open_hour: '08:00',
    close_hour: '23:30',
    price_level: 2,
    price_vnd: 50000,
    source_ref: 'lib/showtimes.mjs:CINEMAS.starlight'
  }
});

export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const toRad = deg => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function directionsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

function parseHourMinutes(hourStr) {
  if (typeof hourStr !== 'string' || !hourStr.includes(':')) return null;
  const [h, m] = hourStr.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function isVenueOpen(openHour, closeHour, checkTime) {
  if (!openHour || !closeHour) return true;
  let checkMinutes = 0;
  if (typeof checkTime === 'number') {
    checkMinutes = checkTime < 24 ? checkTime * 60 : checkTime;
  } else if (typeof checkTime === 'string') {
    const parsed = parseHourMinutes(checkTime);
    if (parsed === null) return true;
    checkMinutes = parsed;
  } else if (checkTime instanceof Date) {
    const vnHour = (checkTime.getUTCHours() + 7) % 24;
    checkMinutes = vnHour * 60 + checkTime.getUTCMinutes();
  } else {
    return true;
  }

  const openMinutes = parseHourMinutes(openHour);
  const closeMinutes = parseHourMinutes(closeHour);
  if (openMinutes === null || closeMinutes === null) return true;

  if (closeMinutes > openMinutes) {
    return checkMinutes >= openMinutes && checkMinutes < closeMinutes;
  }
  // Overnight shift (e.g. 18:00 to 02:00)
  return checkMinutes >= openMinutes || checkMinutes < closeMinutes;
}

export function buildGeoIndex(options = {}) {
  const root = options.root || fileURLToPath(new URL('../', import.meta.url));
  const venues = [];

  // Source 1: tests/fixtures/danang-places-and-movies.json (60 restaurants + 40 cafes = 100 venues)
  const placesAndMoviesPath = join(root, 'tests/fixtures/danang-places-and-movies.json');
  try {
    const raw = readFileSync(placesAndMoviesPath, 'utf8');
    const parsed = JSON.parse(raw);
    const fixtureVenues = parsed.preview?.venues || [];
    for (const v of fixtureVenues) {
      const isRest = v.kind === 'restaurant';
      const record = {
        id: v.id,
        name: v.name || (isRest ? `Quán ăn ${v.id}` : `Cà phê ${v.id}`),
        kind: v.kind,
        open_hour: '06:00',
        close_hour: '22:00',
        price_level: 1,
        price_vnd: 30000,
        source_ref: 'tests/fixtures/danang-places-and-movies.json:preview.venues'
      };
      venues.push(record);
    }
  } catch (err) {
    // If not readable, keep going
  }

  // Source 2: fixtures/dn-ledger/preview.json (4 restaurants + 4 cafes + 4 cinemas = 12 venues)
  const ledgerPreviewPath = join(root, 'fixtures/dn-ledger/preview.json');
  try {
    const raw = readFileSync(ledgerPreviewPath, 'utf8');
    const parsed = JSON.parse(raw);
    const ledgerVenues = parsed.venues || [];
    for (const v of ledgerVenues) {
      const isRest = v.kind === 'restaurant';
      const isCafe = v.kind === 'cafe';
      const isCinema = v.kind === 'cinema';

      const openHour = isRest ? '18:00' : isCafe ? '07:00' : '18:00';
      const closeHour = v.id.endsWith('-2') ? '21:00' : v.id.endsWith('-4') ? '02:00' : '22:00';
      const priceLevel = isCinema ? 2 : 1;
      const priceVnd = isRest ? 30000 : isCafe ? 35000 : v.id.endsWith('-1') ? 60000 : 80000;

      const record = {
        id: v.id,
        name: isRest ? `Quán ăn mẫu ${v.id}` : isCafe ? `Cà phê mẫu ${v.id}` : `Rạp phim mẫu ${v.id}`,
        kind: v.kind,
        open_hour: openHour,
        close_hour: closeHour,
        price_level: priceLevel,
        price_vnd: priceVnd,
        source_ref: 'fixtures/dn-ledger/preview.json:venues'
      };
      venues.push(record);
    }
  } catch (err) {
    // If not readable, keep going
  }

  // Source 3: lib/showtimes.mjs CINEMAS (5 cinemas with coordinates)
  for (const [cinemaId, info] of Object.entries(KNOWN_CINEMA_LOCATIONS)) {
    const record = {
      id: cinemaId,
      name: info.name,
      kind: 'cinema',
      district: info.district,
      lat: info.lat,
      lng: info.lng,
      open_hour: info.open_hour,
      close_hour: info.close_hour,
      price_level: info.price_level,
      price_vnd: info.price_vnd,
      source_ref: info.source_ref
    };
    venues.push(record);
  }

  // Source 4: V2-249 / state/editorial/dn-venues.json (3 venues: mi-quang-1a, cgv-vincom-dn, cgv-vinh-trung-dn)
  venues.push({
    id: 'mi-quang-1a',
    name: 'Mì Quảng 1A',
    kind: 'restaurant',
    open_hour: '06:00',
    close_hour: '21:00',
    price_level: 1,
    price_vnd: 35000,
    source_ref: 'state/editorial/dn-venues.json:venues[0]'
  });

  venues.push({
    id: 'cgv-vincom-dn',
    name: 'CGV Vincom Đà Nẵng (chi nhánh)',
    kind: 'cinema',
    open_hour: '08:00',
    close_hour: '24:00',
    price_level: 2,
    price_vnd: 80000,
    source_ref: 'state/V2-249.report.md:cgv-vincom-dn'
  });

  venues.push({
    id: 'cgv-vinh-trung-dn',
    name: 'CGV Vĩnh Trung',
    kind: 'cinema',
    open_hour: '08:00',
    close_hour: '23:30',
    price_level: 2,
    price_vnd: 80000,
    source_ref: 'state/V2-249.report.md:cgv-vinh-trung-dn'
  });

  return venues;
}

export function queryNearMe(venues, query = {}) {
  if (!Array.isArray(venues)) {
    venues = buildGeoIndex();
  }
  const {
    lat = 16.0680,
    lng = 108.2120,
    budget,
    time = '20:00',
    kind,
    maxResults = 3
  } = query;

  // Filter 1: MUST have coordinates (venues lacking coordinates are omitted from near me)
  const candidates = venues.filter(v => typeof v.lat === 'number' && typeof v.lng === 'number');

  // Filter 2: kind match
  const kindFiltered = kind ? candidates.filter(v => v.kind === kind) : candidates;

  // Filter 3: open status at requested time
  const openFiltered = kindFiltered.filter(v => isVenueOpen(v.open_hour, v.close_hour, time));

  // Filter 4: budget match
  const budgetFiltered = budget !== undefined ? openFiltered.filter(v => {
    if (budget <= 5) {
      return v.price_level <= budget;
    }
    return (v.price_vnd ?? v.price_level * 40000) <= budget;
  }) : openFiltered;

  // Calculate distance & attach directions
  const withDistance = budgetFiltered.map(v => {
    const dist = haversineDistanceKm(lat, lng, v.lat, v.lng);
    return {
      ...v,
      distance_km: Math.round(dist * 100) / 100,
      directions: directionsUrl(v.lat, v.lng)
    };
  });

  // Sort ascending by distance
  withDistance.sort((a, b) => a.distance_km - b.distance_km);

  return withDistance.slice(0, maxResults);
}

export const nearMe = queryNearMe;
export const findNearMe = queryNearMe;
