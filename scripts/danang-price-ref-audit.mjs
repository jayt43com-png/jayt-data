// Chỉ đọc state/out/danang-osm-venues.json để kiểm đếm chất lượng price_ref; không sửa hay đoán giá.
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sourceTime} from '../lib/data-window.mjs';

export const SCHEMA = 'jayt-danang-price-ref-audit-v1';
export const GROUPS = ['HOP_LE', 'THIEU_NGUON', 'QUA_CU', 'VO_LY', 'KHONG_CO_GIA'];
export const MAX_PRICE_VND = 2000000;
export const MAX_AGE_DAYS = 90;
export const MAX_AGE_MS = MAX_AGE_DAYS * 86400000;
export const MAX_SAMPLE_IDS = 10;

const DEFAULT_INPUT = 'state/out/danang-osm-venues.json';
const DEFAULT_OUTPUT = 'state/out/danang-price-ref-audit.json';
const PRICE_KEYS = ['price_vnd', 'price', 'amount', 'value'];
const OBJECT_DATE_KEYS = ['observed_at', 'checked_at', 'updated_at', 'recorded_at', 'date'];
const SCALAR_DATE_KEYS = ['price_ref_observed_at', 'observed_at', 'checked_at', 'updated_at', 'recorded_at'];

function parseClock(value) {
 if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : NaN;
 if (typeof value === 'number') return Number.isFinite(value) && Number.isFinite(new Date(value).getTime()) ? value : NaN;
 if (typeof value === 'string') return sourceTime(value);
 return NaN;
}

function hasNonEmptyText(value) {
 return typeof value === 'string' && value.trim().length > 0;
}

function validSourceUrl(value) {
 if (typeof value !== 'string') return false;
 const trimmed = value.trim();
 if (!trimmed || /[\s<>"'\\]/.test(trimmed)) return false;
 try {
  const url = new URL(trimmed);
  return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname);
 } catch {
  return false;
 }
}

function extractRawPrice(ref, isObjectRef) {
 if (!isObjectRef) return {hasField: true, value: ref};
 for (const key of PRICE_KEYS) {
  if (Object.hasOwn(ref, key)) return {hasField: true, value: ref[key]};
 }
 return {hasField: false, value: undefined};
}

function hasValidSource(container, isObjectRef) {
 const sourceUrl = isObjectRef ? container.source_url : (container.price_ref_source_url ?? container.source_url);
 const source = isObjectRef ? container.source : (container.price_ref_source ?? container.source);
 if (validSourceUrl(sourceUrl)) return true;
 if (hasNonEmptyText(source)) return true;
 if (source && typeof source === 'object' && !Array.isArray(source)) {
  if ([source.url, source.source_url].some(validSourceUrl)) return true;
  if ([source.label, source.name].some(hasNonEmptyText)) return true;
 }
 return false;
}

function pickTimestamp(container, keys) {
 for (const key of keys) {
  if (Object.hasOwn(container, key) && container[key] !== undefined && container[key] !== null) return container[key];
 }
 return undefined;
}

function venueIdOf(venue, index) {
 if (hasNonEmptyText(venue?.id)) return venue.id.trim();
 if (hasNonEmptyText(venue?.venue_id)) return venue.venue_id.trim();
 return `index-${index}`;
}

// Thứ tự ưu tiên: KHONG_CO_GIA -> VO_LY -> THIEU_NGUON -> QUA_CU -> HOP_LE.
// Không mượn source/observed_at từ hours hay object ngoài cấp của price_ref.
export function classifyVenuePriceRef(venue, {now = Date.now()} = {}) {
 const nowMs = parseClock(now);
 if (!Number.isFinite(nowMs)) throw Error('PRICE_REF_CLOCK_INVALID');
 if (!venue || typeof venue !== 'object') return 'KHONG_CO_GIA';
 const ref = venue.price_ref;
 if (ref === undefined || ref === null) return 'KHONG_CO_GIA';
 if (typeof ref === 'string' && !ref.trim()) return 'KHONG_CO_GIA';

 const isObjectRef = typeof ref === 'object' && !Array.isArray(ref);
 const extracted = extractRawPrice(ref, isObjectRef);
 if (!extracted.hasField || extracted.value === undefined || extracted.value === null) return 'KHONG_CO_GIA';

 const amount = extracted.value;
 if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > MAX_PRICE_VND) return 'VO_LY';

 const container = isObjectRef ? ref : venue;
 if (!hasValidSource(container, isObjectRef)) return 'THIEU_NGUON';

 const rawDate = pickTimestamp(container, isObjectRef ? OBJECT_DATE_KEYS : SCALAR_DATE_KEYS);
 const observedMs = sourceTime(rawDate);
 if (!Number.isFinite(observedMs)) return 'QUA_CU';
 const ageMs = nowMs - observedMs;
 if (ageMs < 0 || ageMs > MAX_AGE_MS) return 'QUA_CU';

 return 'HOP_LE';
}

export function buildPriceRefAudit(input, {now = Date.now(), source = `${DEFAULT_INPUT}#venues`} = {}) {
 const nowMs = parseClock(now);
 if (!Number.isFinite(nowMs)) throw Error('PRICE_REF_CLOCK_INVALID');
 const venues = Array.isArray(input) ? input : Array.isArray(input?.venues) ? input.venues : null;
 if (!venues) throw Error('PRICE_REF_INPUT_INVALID');
 if (!hasNonEmptyText(source)) throw Error('PRICE_REF_SOURCE_INVALID');

 const buckets = new Map(GROUPS.map(name => [name, {nhom: name, so_luong: 0, id_mau: []}]));
 for (const [index, venue] of venues.entries()) {
  const group = classifyVenuePriceRef(venue, {now: nowMs});
  const bucket = buckets.get(group);
  bucket.so_luong++;
  if (bucket.id_mau.length < MAX_SAMPLE_IDS) bucket.id_mau.push(venueIdOf(venue, index));
 }
 const nhom = GROUPS.map(name => buckets.get(name));
 return {
  schema: SCHEMA,
  status: 'READY',
  source: source.trim(),
  observed_at: new Date(nowMs).toISOString(),
  tong: venues.length,
  hop_le: buckets.get('HOP_LE').so_luong,
  nhom
 };
}

export function summarizePriceRefAudit(report) {
 const counts = report.nhom.map(item => `${item.nhom}=${item.so_luong}`).join(' ');
 return `DANANG_PRICE_REF_AUDIT ${report.observed_at} HOP_LE=${report.hop_le}/${report.tong} ${counts}`;
}

export async function runPriceRefAudit({
 input = DEFAULT_INPUT,
 output = DEFAULT_OUTPUT,
 now = Date.now(),
 dryRun = false
} = {}) {
 if (resolve(input) === resolve(output)) throw Error('PRICE_REF_OUTPUT_OVERWRITES_SOURCE');
 const nowMs = parseClock(now);
 if (!Number.isFinite(nowMs)) throw Error('PRICE_REF_CLOCK_INVALID');
 const data = JSON.parse((await readFile(input, 'utf8')).replace(/^\uFEFF/, ''));
 const report = buildPriceRefAudit(data, {now: nowMs, source: `${input}#venues`});
 if (!dryRun) {
  let previous;
  try { previous = await readFile(output, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous !== undefined) {
   let schema;
   try { schema = JSON.parse(previous)?.schema; } catch { /* Giữ nguyên tệp không thuộc báo cáo này. */ }
   if (schema !== SCHEMA) throw Error('PRICE_REF_OUTPUT_CONFLICT');
  }
  await mkdir(dirname(output), {recursive: true});
  const tmp = `${output}.tmp`;
  await writeFile(tmp, JSON.stringify(report, null, 1) + '\n', 'utf8');
  await rename(tmp, output);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const options = {}, seen = new Set(), args = process.argv.slice(2);
  const keys = {'--input': 'input', '--output': 'output', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (seen.has(flag)) throw Error('PRICE_REF_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--dry-run') { options.dryRun = true; continue; }
   const value = args[++i];
   if (!keys[flag] || !value || value.startsWith('--')) throw Error('PRICE_REF_ARGUMENT_INVALID');
   options[keys[flag]] = flag === '--now' ? parseClock(value) : value;
  }
  const report = await runPriceRefAudit(options);
  console.log(summarizePriceRefAudit(report));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
