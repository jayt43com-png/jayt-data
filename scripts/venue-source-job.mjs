import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {guardVenueFact} from '../lib/truth-and-affiliate-guard.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';

const TTL = 7 * 86400000;
const cinemaHosts = new Set(['cgv.vn', 'galaxycine.vn', 'metiz.vn', 'starlight.vn']);
function allowed(source) {
 try {
  const url = new URL(source.source_url), host = url.hostname.replace(/^www\./, '');
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
   (source.kind === 'cinema' ? cinemaHosts.has(host) : source.kind === 'official-menu' &&
    host === source.official_host && Boolean(source.reviewed_by) && !/(?:google|foody|shopee|tiktok|lazada|tiki)\./i.test(host));
 } catch { return false; }
}

function extract(snapshot) {
 if (typeof snapshot.body !== 'string') return snapshot.body?.items ?? [];
 const raw = snapshot.body.trim();
 if (raw.startsWith('{')) return JSON.parse(raw).items ?? [];
 // Only visible text with an explicit price applicability range is automatic.
 // A page update date or a year alone cannot establish current ticket pricing.
 const text = raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  .replace(/<\/?(?:p|div|li|tr|td|th|section|article|h[1-6]|br)\b[^>]*>/gi, '\n')
  .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ');
 const price = text.match(/(?:giá vé|giá)\s*:?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:đồng|VND|₫)/iu);
 if (!price) return [];
 // The range must immediately qualify this price, inside the same text block.
 // Historical context or another offer between them requires manual review.
 const range = text.slice(price.index + price[0].length).match(/^[^\S\r\n]*[;,]?[^\S\r\n]*áp dụng từ[^\S\r\n]+(\d{4}-\d{2}-\d{2})[^\S\r\n]+đến[^\S\r\n]+(\d{4}-\d{2}-\d{2})/iu);
 return [{name: snapshot.name, price: Number(price[1].replace(/[.,]/g, '')), currency: 'VND', unit: 'vé',
  valid_from: range ? range[1] + 'T00:00:00+07:00' : null,
  valid_until: range ? range[2] + 'T23:59:59+07:00' : null}];
}

// Structured branch evidence only. Never infer coordinates from an address or a brand.
export function venueDetailRows(source, {now = Date.now()} = {}) {
 const snapshot = source?.snapshot;
 if (!allowed(source) || snapshot?.status !== 200 || source.fixtureOnly === true || snapshot.fixtureOnly === true ||
  typeof source.id !== 'string' || !source.id.trim() || typeof source.name !== 'string' || !source.name.trim()) return [];
 let body;
 try { body = typeof snapshot.body === 'string' ? JSON.parse(snapshot.body) : snapshot.body; } catch { return []; }
 if (!Array.isArray(body?.venues) || body.fixtureOnly === true) return [];
 const observed = sourceTime(snapshot.observed_at);
 if (!(observed <= now && now - observed < 72 * 3600000)) return [];
 return body.venues.filter(row => row?.id === source.id && row.fixtureOnly !== true &&
  (row.source ?? row.source_url) === source.source_url && sourceTime(row.observed_at) <= observed &&
  now - sourceTime(row.observed_at) < 72 * 3600000);
}

export function collectVenueDetails(input = {}, {now = Date.now()} = {}) {
 const venues = [], missing = [], seen = new Set();
 for (const source of input.sources ?? []) {
  const rows = venueDetailRows(source, {now});
  const row = rows.find(row => !seen.has(row.id));
  if (!row) { missing.push({id: source.id ?? null, name: source.name ?? null, fields: ['coordinates', 'district', 'hours', 'price']}); continue; }
  seen.add(row.id);
  const projected = projectDanangVenues({venues: [{...row, name: source.name}]}, {now}).venues[0];
  const fields = [];
  const geo = Number.isFinite(row.lat) && Number.isFinite(row.lng) && row.lat >= 15.8 && row.lat <= 16.3 && row.lng >= 107.8 && row.lng <= 108.4;
  const district = typeof row.district === 'string' && row.district.trim();
  if (!geo) fields.push('coordinates');
  if (!district) fields.push('district');
  if (!projected?.hours) fields.push('hours');
  if (!projected?.dishes.some(dish => dish.price_per_person)) fields.push('price');
  venues.push({id: row.id, name: source.name, source: source.source_url, observed_at: row.observed_at,
   ...(geo && district ? {lat: row.lat, lng: row.lng, district: row.district.trim()} : {}),
   hours: projected?.hours ?? null, dishes: projected?.dishes ?? []});
  if (fields.length) missing.push({id: row.id, name: source.name, fields});
 }
 return {venues, missing, located: venues.filter(row => Number.isFinite(row.lat)).length};
}

export function collectVenueSources(input = {}, {now = Date.now()} = {}) {
 if (!Number.isFinite(now)) throw Error('VENUE_CLOCK_INVALID');
 const venues = [], records = [], fixtureOnly = input.fixtureOnly === true;
 for (const source of input.sources ?? []) {
  const base = {id: source.id, name: source.name, source_url: source.source_url ?? null};
  const held = reason => venues.push({...base, status: 'NEEDS_MANUAL', price: null, facts: [], reason});
  if (!allowed(source)) { held('OFFICIAL_SOURCE_NOT_VERIFIED'); continue; }
  const snapshot = source.snapshot;
  if (!snapshot || snapshot.status !== 200) { held('SOURCE_SNAPSHOT_MISSING'); continue; }
  let items;
  try { items = extract({...snapshot, name: source.name}); } catch { held('SOURCE_FORMAT_INVALID'); continue; }
  if (!Array.isArray(items) || !items.length) { held('IMAGE_PRICE_OR_TEXT_MISSING'); continue; }
  const observed = sourceTime(snapshot.observed_at), facts = [];
  for (const item of items) {
   const fact = {name: typeof item?.name === 'string' ? item.name.trim() : '', price: item?.price ?? null,
    currency: item?.currency, unit: item?.unit, source_url: source.source_url,
    observed_at: snapshot.observed_at ?? null, expires_at: Number.isFinite(observed) ? new Date(observed + TTL).toISOString() : null,
    valid_from: item?.valid_from ?? null, valid_until: item?.valid_until ?? null};
   const gate = guardVenueFact(fact, {now});
   const result = {...fact, ...gate, price: gate.status === 'PUBLISHED' ? fact.price : null};
   facts.push(result);
   if (gate.status === 'PUBLISHED') records.push({...base, ...result, fixtureOnly});
  }
  venues.push({...base, status: facts.some(f => f.status === 'PUBLISHED') ? 'PUBLISHED' :
   facts.every(f => f.status === 'STALE') ? 'STALE' : 'NEEDS_MANUAL', facts});
 }
 return {item: 'V2-249', mode: 'DRY_RUN', writes: 0, fixtureOnly, checked_at: new Date(now).toISOString(),
  venues, records, details: collectVenueDetails(input, {now}), truthGuard: {status: records.every(record => guardVenueFact(record, {now}).status === 'PUBLISHED') ? 'PASS' : 'FAIL'},
  honestyGate: {status: records.length ? 'PASS' : 'NO_DATA', scope: 'VENUE_SOURCE_FACTS_ONLY'},
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_NO_CUSTOMER_LINKS'};
}

export function renderVenueReport(result) {
 const manual = result.venues.flatMap(venue => {
  const facts = venue.facts?.filter(fact => fact.status === 'NEEDS_MANUAL') ?? [];
  return facts.length ? facts.map(fact => ({...venue, name: `${venue.name}: ${fact.name || 'Cần kiểm tay'}`,
   missing: fact.reason, source_url: fact.source_url ?? venue.source_url})) :
   venue.status === 'NEEDS_MANUAL' ? [venue] : [];
 });
 return ['# V2-249 · Kiểm nguồn rạp và quán Đà Nẵng', '',
  'GIẢ ĐỊNH: fixture chỉ kiểm hợp đồng dữ liệu, không chứng minh giá thật. Cần nạp nguồn thật trên HOST; không gọi mạng hoặc ghi D1 trong sandbox.', '',
  'Các mục NEEDS_MANUAL:', '',
  ...manual.map(venue => `- ${venue.name} (${venue.id}): ${venue.missing ?? venue.reason ?? venue.facts?.filter(fact => fact.status === 'NEEDS_MANUAL').map(fact => fact.reason).join(', ') ?? 'Cần kiểm tay'}. Nguồn: ${venue.source_url ?? 'NEEDS_DATA: thiếu URL chính thức'}.`),
  ...(!manual.length ? ['- Không có mục NEEDS_MANUAL trong đầu vào này.'] : []), '',
  ...(result.needs_data ?? []).map(need => `- NEEDS_DATA: ${need}`), '',
  'Chỉ nhận giá text khi khoảng áp dụng nằm ngay sau giá trong cùng khối nội dung; không ghép thời hạn của ưu đãi khác. Thiếu liên hệ rõ ràng: NEEDS_MANUAL, giá null. Quá 7 ngày: STALE, ẩn giá.',
  'URL nguồn chỉ dùng kiểm chứng nội bộ; chưa tạo hành động sang đối tác cho khách.', ''].join('\n');
}

// HOST opt-in only. Redirects are refused so the allowlist applies to every request.
export async function fetchVenueSources(input, {http = globalThis.fetch, now = Date.now()} = {}) {
 const sources = [];
 for (const source of input.sources ?? []) {
  if (!allowed(source)) { sources.push(source); continue; }
  try {
   const response = await http(source.source_url, {redirect: 'error', signal: AbortSignal.timeout(15000)});
   sources.push({...source, snapshot: {status: response.status, body: await response.text(), observed_at: new Date(now).toISOString()}});
  } catch { sources.push({...source, snapshot: null}); }
 }
 return collectVenueSources({...input, sources}, {now});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), fetchLive = args.includes('--fetch');
  const file = args[args.indexOf('--input') + 1];
  if (!args.includes('--input') || !file || args.some(arg => arg === '--execute')) throw Error('VENUE_INPUT_REQUIRED');
  const input = JSON.parse(await readFile(file, 'utf8'));
  const result = fetchLive ? await fetchVenueSources(input) : collectVenueSources(input);
  await writeFile('state/V2-249.status.json', JSON.stringify(result, null, 1) + '\n');
  await writeFile('state/V2-249.report.md', renderVenueReport(result));
  process.stdout.write(JSON.stringify({venues: result.venues.length, records: result.records.length, publication: result.publication}) + '\n');
 } catch { process.stderr.write('VENUE_SOURCE_JOB_FAILED\n'); process.exitCode = 1; }
}
