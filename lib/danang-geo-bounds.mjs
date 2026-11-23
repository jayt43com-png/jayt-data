// Khung tọa độ Đà Nẵng (WGS84), nguồn: OVERPASS_QUERY trong scripts/danang-osm-job.mjs (dòng 37-39).
// Chỉ đọc và gắn cờ out_of_bounds cho bản ghi ngoài ranh; không xóa bản ghi khỏi tệp nguồn, không gọi mạng.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const DANANG_BOUNDS = Object.freeze({
 latMin: 15.95,
 latMax: 16.15,
 lonMin: 108.10,
 lonMax: 108.30,
});

const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);

function validBounds(bounds) {
 return Boolean(
  bounds &&
  isFiniteNumber(bounds.latMin) && isFiniteNumber(bounds.latMax) && bounds.latMin <= bounds.latMax &&
  isFiniteNumber(bounds.lonMin) && isFiniteNumber(bounds.lonMax) && bounds.lonMin <= bounds.lonMax
 );
}

function insideBounds(lat, lon, bounds) {
 return lat >= bounds.latMin && lat <= bounds.latMax && lon >= bounds.lonMin && lon <= bounds.lonMax;
}

function cloneRecord(record, outOfBounds) {
 if (!record || typeof record !== 'object') return record;
 if (outOfBounds) return {...record, out_of_bounds: true};
 if (!Object.hasOwn(record, 'out_of_bounds')) return {...record};
 const {out_of_bounds: _ignored, ...rest} = record;
 return rest;
}

function extractRecords(input) {
 if (Array.isArray(input)) return input;
 if (input && typeof input === 'object' && Array.isArray(input.venues) &&
     (input.cinemas === undefined || Array.isArray(input.cinemas))) {
  return [...input.venues, ...(input.cinemas ?? [])];
 }
 throw Error('DANANG_GEO_INPUT_INVALID');
}

export function classifyDanangCoords(record, bounds = DANANG_BOUNDS) {
 if (!validBounds(bounds)) throw Error('DANANG_GEO_BOUNDS_INVALID');
 const lat = record?.lat;
 const lon = record?.lon;
 if (!isFiniteNumber(lat) || !isFiniteNumber(lon)) return 'thieu_toa_do';
 if (insideBounds(lat, lon, bounds)) return 'hop_le';
 if (insideBounds(lon, lat, bounds)) return 'nghi_dao_lat_lon';
 return 'ngoai_ranh';
}

export function checkDanangGeoBounds(input, {bounds = DANANG_BOUNDS} = {}) {
 if (!validBounds(bounds)) throw Error('DANANG_GEO_BOUNDS_INVALID');
 const sourceRecords = extractRecords(input);
 const hop_le = [];
 const ngoai_ranh = [];
 const thieu_toa_do = [];
 const nghi_dao_lat_lon = [];
 const records = [];

 for (const item of sourceRecords) {
  const bucket = classifyDanangCoords(item, bounds);
  const outOfBounds = bucket === 'ngoai_ranh' || bucket === 'nghi_dao_lat_lon';
  const marked = cloneRecord(item, outOfBounds);
  records.push(marked);
  if (bucket === 'hop_le') hop_le.push(marked);
  else if (bucket === 'ngoai_ranh') ngoai_ranh.push(marked);
  else if (bucket === 'nghi_dao_lat_lon') nghi_dao_lat_lon.push(marked);
  else thieu_toa_do.push(marked);
 }

 return {
  hop_le,
  ngoai_ranh,
  thieu_toa_do,
  nghi_dao_lat_lon,
  records,
  tong: sourceRecords.length,
 };
}

export async function auditDanangGeoBounds({
 input = 'state/out/danang-osm-venues.json',
 bounds = DANANG_BOUNDS,
} = {}) {
 const raw = await readFile(input, 'utf8');
 const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
 return checkDanangGeoBounds(data, {bounds});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  let input = 'state/out/danang-osm-venues.json';
  for (let i = 0; i < args.length; i += 2) {
   if (args[i] !== '--input' || !args[i + 1]) throw Error('Usage: --input <danang-osm-venues.json>');
   input = args[i + 1];
  }
  const result = await auditDanangGeoBounds({input});
  console.log(JSON.stringify({
   input,
   bounds: DANANG_BOUNDS,
   hop_le: result.hop_le.length,
   ngoai_ranh: result.ngoai_ranh.length,
   thieu_toa_do: result.thieu_toa_do.length,
   nghi_dao_lat_lon: result.nghi_dao_lat_lon.length,
   tong: result.tong,
  }, null, 1));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
