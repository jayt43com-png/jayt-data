// Chỉ đọc. Hộp WGS84 gần đúng cho 7 quận/huyện theo phạm vi của mục V2-10775,
// không phải ranh hành chính. Khi hộp chồng lấn, hộp đứng trước được ưu tiên.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// no-source-ok: cấu hình hộp gần đúng, không phải tọa độ quan sát của bản ghi.
export const DISTRICTS = [
 {name: 'Hải Châu', bounds: [16.015, 16.10, 108.215, 108.235]},
 {name: 'Thanh Khê', bounds: [16.035, 16.085, 108.15, 108.215]},
 {name: 'Sơn Trà', bounds: [16.055, 16.17, 108.225, 108.34]},
 {name: 'Ngũ Hành Sơn', bounds: [15.95, 16.055, 108.235, 108.31]},
 {name: 'Liên Chiểu', bounds: [16.055, 16.22, 108.10, 108.17]},
 {name: 'Cẩm Lệ', bounds: [15.98, 16.055, 108.17, 108.235]},
 {name: 'Hòa Vang', bounds: [15.85, 16.22, 107.75, 108.20]},
];
const TYPES = ['food', 'cafe', 'cinema', 'event'];
const normalize = value => typeof value === 'string' ? value.normalize('NFD').replace(/\p{M}/gu, '')
 .replace(/[đĐ]/g, 'd').toLowerCase().trim().replace(/^(?:quan|huyen|q\.?|h\.?)\s+/, '').replace(/\s+/g, ' ') : '';
const number = value => typeof value === 'number' && Number.isFinite(value);

export function assignDistrict(row) {
 const declared = [row?.district, row?.district_name, row?.quan, row?.location?.district,
  row?.address?.district, row?.tags?.['addr:district']].find(value => value !== undefined && value !== null && value !== '');
 if (declared !== undefined) {
  const district = DISTRICTS.find(item => normalize(item.name) === normalize(declared));
  return district ? {district: district.name, method: 'field', reason: null} :
   {district: null, method: null, reason: 'UNKNOWN_DISTRICT'};
 }
 const lat = row?.lat, lon = row?.lon ?? row?.lng;
 if (lat === undefined || lat === null || lon === undefined || lon === null)
  return {district: null, method: null, reason: 'MISSING_DISTRICT_AND_COORDINATES'};
 if (!number(lat) || !number(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
  return {district: null, method: null, reason: 'INVALID_COORDINATES'};
 const district = DISTRICTS.find(({bounds: [south, north, west, east]}) => lat >= south && lat <= north && lon >= west && lon <= east);
 return district ? {district: district.name, method: 'approximate_bounds', reason: null} :
  {district: null, method: null, reason: 'OUTSIDE_APPROXIMATE_BOUNDS'};
}

export function buildDistrictCoverage(venues, events, cinemas = []) {
 if (![venues, events, cinemas].every(Array.isArray)) throw Error('COVERAGE_INPUT_INVALID');
 const counts = Object.fromEntries(DISTRICTS.map(({name}) => [name, {food: 0, cafe: 0, cinema: 0, event: 0, total: 0}]));
 const unassigned = [], methods = {field: 0, approximate_bounds: 0};
 let total = 0;
 for (const [rows, forcedType, input] of [[venues, null, 'venues'], [cinemas, 'cinema', 'cinemas'], [events, 'event', 'events']]) {
  for (const [index, row] of rows.entries()) {
   total++;
   const type = forcedType ?? row?.category, assignment = assignDistrict(row);
   const reason = !TYPES.includes(type) ? 'UNKNOWN_TYPE' : assignment.reason;
   if (reason) { unassigned.push({input, index, id: row?.id ?? null, type: type ?? null, reason}); continue; }
   counts[assignment.district][type]++;
   counts[assignment.district].total++;
   methods[assignment.method]++;
  }
 }
 const zero_cells = DISTRICTS.flatMap(({name}) => TYPES.filter(type => counts[name][type] === 0).map(type => ({district: name, type})));
 return {total, assigned: total - unassigned.length, counts, methods, zero_cells,
  zero_districts: DISTRICTS.filter(({name}) => counts[name].total === 0).map(({name}) => name),
  unassigned_count: unassigned.length, unassigned};
}

const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));

export async function auditDistrictCoverage({input = 'state/out/danang-osm-venues.json', snapshot = 'state/site-snapshot.json'} = {}) {
 const venues = await readJson(input), data = await readJson(snapshot);
 const events = Array.isArray(data) ? data : data?.events ?? data?.shelves?.find(shelf => shelf.id === 'danang-events')?.items;
 return buildDistrictCoverage(venues?.venues, events, venues?.cinemas);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
   if (!['--input', '--snapshot'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--'))
    throw Error('Usage: node scripts/danang-district-coverage.mjs [--input venues.json] [--snapshot snapshot.json]');
   options[args[i].slice(2)] = args[i + 1];
  }
  const report = await auditDistrictCoverage(options);
  console.log('Phủ theo quận/huyện: ưu tiên trường quận; tọa độ dùng hộp gần đúng, không phải ranh hành chính.');
  console.table(Object.entries(report.counts).map(([district, count]) => ({'Quận/huyện': district,
   'Quán ăn': count.food, 'Cà phê': count.cafe, 'Rạp': count.cinema, 'Sự kiện': count.event, 'Tổng': count.total})));
  console.log(`Tổng: ${report.total}; đã gán: ${report.assigned} (trường quận: ${report.methods.field}, hộp gần đúng: ${report.methods.approximate_bounds}); không gán được: ${report.unassigned_count}`);
  console.log(`Quận/huyện = 0: ${report.zero_districts.join(', ') || 'không có'}`);
  console.log(`Ô = 0: ${report.zero_cells.map(cell => `${cell.district}/${cell.type}`).join(', ') || 'không có'}`);
  console.log('Không gán được (vị trí, mã, loại, lý do):');
  console.table(report.unassigned);
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
