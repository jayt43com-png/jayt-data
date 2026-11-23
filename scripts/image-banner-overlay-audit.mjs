import {lstat, readFile, realpath} from 'node:fs/promises';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {decodeImage, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';

export const BANNER_RULE = Object.freeze({edgeFraction: .1, saturation: .65, brightness: .65,
 density: .55, lineDensity: .75, denseLines: .35, contrast: .2});
const LEDGER = 'state/cloud/images/danang-photo-ledger.json';
const IMAGE_KEYS = new Set(['image', 'imageUrl', 'image_url', 'photo_url', 'thumbnail', 'thumbnailUrl']);
const MARKER = /(?:^|[^a-z0-9])(?:frame|overlay|watermark|sale[-_]?banner|promo[-_]?(?:frame|banner)|decal)(?=$|[^a-z0-9])/i;

// A URL marker is evidence for review, not an instruction to fabricate a stripped URL.
export function hasOverlayMarker(value) {
 if (typeof value !== 'string') return false;
 let text = value;
 for (let i = 0; i < 2; i++) { try { text = decodeURIComponent(text); } catch { break; } }
 return MARKER.test(text);
}

// HA-01/I9 heuristic: saturated red/yellow, dense across an edge band, unlike the centre.
// This detects suspicious layout; it does not perform OCR or certify image provenance.
export function analyzeBannerRaster({width, height, data}) {
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
     width * height > 16000000 || data?.length !== width * height * 4) throw Error('IMAGE_RASTER_INVALID');
 const w = Math.min(width, 256), h = Math.min(height, 256), pixels = new Uint8Array(w * h);
 for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = (Math.floor(y * height / h) * width + Math.floor(x * width / w)) * 4, a = data[i + 3] / 255;
  const [r, g, b] = [0, 1, 2].map(c => data[i + c] * a + 255 * (1 - a));
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  if (!delta || max < BANNER_RULE.brightness * 255 || delta < max * BANNER_RULE.saturation) continue;
  const hue = ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
  pixels[y * w + x] = hue <= 18 || hue >= 342 || hue >= 35 && hue <= 65 ? 1 : 0;
 }
 let centre = 0, centrePixels = 0;
 for (let y = Math.floor(h * .2); y < Math.ceil(h * .8); y++)
  for (let x = Math.floor(w * .2); x < Math.ceil(w * .8); x++) { centre += pixels[y * w + x]; centrePixels++; }
 const centreDensity = centre / centrePixels;
 const bands = {};
 for (const side of ['top', 'bottom', 'left', 'right']) {
  const horizontal = side === 'top' || side === 'bottom', length = horizontal ? w : h;
  const depth = Math.max(1, Math.ceil((horizontal ? h : w) * BANNER_RULE.edgeFraction));
  let hot = 0, dense = 0;
  for (let d = 0; d < depth; d++) {
   let count = 0;
   for (let p = 0; p < length; p++) {
    const x = horizontal ? p : side === 'left' ? d : w - 1 - d;
    const y = horizontal ? side === 'top' ? d : h - 1 - d : p;
    count += pixels[y * w + x];
   }
   hot += count;
   if (count / length >= BANNER_RULE.lineDensity) dense++;
  }
  bands[side] = {density: hot / (depth * length), denseLineRatio: dense / depth};
 }
 const suspiciousEdges = Object.keys(bands).filter(side => bands[side].density >= BANNER_RULE.density &&
  bands[side].denseLineRatio >= BANNER_RULE.denseLines && bands[side].density - centreDensity >= BANNER_RULE.contrast);
 return {bannerOverlay: suspiciousEdges.length > 0, suspiciousEdges, centreDensity, bands};
}

function collectSnapshot(snapshot) {
 const entries = [];
 function walk(value, path, block, item_id = null, imageContext = false) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { value.forEach((row, i) => walk(row, `${path}[${i}]`, block, item_id, imageContext)); return; }
  item_id = value.item_id ?? value.itemId ?? value.venue_id ?? value.id ?? item_id;
  const add = (image, field) => { if (typeof image === 'string' && image.trim()) entries.push({item_id, block, imageField: field, image}); };
  for (const [key, child] of Object.entries(value)) {
   const field = path ? `${path}.${key}` : key;
   if (IMAGE_KEYS.has(key) && typeof child === 'string') add(child, field);
   else if (imageContext && ['src', 'url', 'file', 'local_path', '1x', '2x'].includes(key)) add(child, field);
   else if (key === 'srcset' && imageContext && typeof child === 'string') {
    child.split(',').forEach((part, i) => add(part.trim().split(/\s+/)[0], `${field}[${i}]`));
   } else if (key === 'images' && Array.isArray(child)) {
    child.forEach((image, i) => typeof image === 'string' ? add(image, `${field}[${i}]`) : walk(image, `${field}[${i}]`, block, item_id, true));
   } else if (child && typeof child === 'object') walk(child, field, block, item_id, imageContext || ['media', 'image', 'photo', 'derivatives'].includes(key));
  }
 }
 for (const [key, value] of Object.entries(snapshot)) {
  if (key === 'shelves' && Array.isArray(value)) value.forEach((shelf, i) => walk(shelf?.items, `shelves[${i}].items`, `snapshot:${shelf?.id ?? i}`));
  else walk(value, key, `snapshot:${key}`);
 }
 return entries;
}

function counts() { return {totalChecked: 0, bannerOverlayCount: 0, cleanCount: 0, unverifiedCount: 0, errorCount: 0, cleanRatePct: 0}; }

// Only read local images inside root, including when a path traverses a symlink.
async function localRaster(root, image, decoder) {
 const path = resolve(root, image.replace(/^\/(?!\/)/, '').split(/[?#]/)[0]);
 const inside = file => { const rel = relative(root, file); return rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
 if (!inside(path)) throw Error('IMAGE_PATH_OUTSIDE_ROOT');
 const canonical = await realpath(path);
 if (!inside(canonical)) throw Error('IMAGE_PATH_OUTSIDE_ROOT');
 const info = await lstat(canonical);
 if (!info.isFile()) throw Error('IMAGE_FILE_INVALID');
 if (info.size <= 0 || info.size > MAX_IMAGE_BYTES) throw Error('IMAGE_BYTES_LIMIT');
 return decodeImage(await readFile(canonical), {decoder});
}

export async function auditImageBannerOverlays({root = '.', snapshot, ledger,
 snapshotFile = 'src/site-snapshot.json', ledgerFile = LEDGER, decoder = 'magick'} = {}) {
 root = await realpath(resolve(root));
 const report = {...counts(), status: 'PASS', blocks: {}, violations: [], unresolved: [], inputErrors: []};
 async function load(value, file, kind) {
  if (value !== undefined) return value;
  try { return JSON.parse((await readFile(resolve(root, file), 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { report.inputErrors.push({input: kind, file, reason: error.code === 'ENOENT' ? 'INPUT_MISSING' : 'INPUT_UNREADABLE'}); return null; }
 }
 snapshot = await load(snapshot, snapshotFile, 'snapshot');
 ledger = await load(ledger, ledgerFile, 'ledger');
 const entries = [];
 if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && Array.isArray(snapshot.shelves)) entries.push(...collectSnapshot(snapshot));
 else if (!report.inputErrors.some(row => row.input === 'snapshot')) report.inputErrors.push({input: 'snapshot', reason: 'SNAPSHOT_SHELVES_INVALID'});
 if (ledger && Array.isArray(ledger.records)) {
  ledger.records.forEach((row, i) => {
   if (!row || row.status === 'REMOVED') return;
   const context = {item_id: row.item_id ?? row.venue_id ?? row.id ?? null, block: 'ledger:danang'};
   for (const key of ['file', 'source_url']) if (typeof row[key] === 'string' && row[key].trim())
    entries.push({...context, imageField: `records[${i}].${key}`, image: row[key]});
   if (row.status === 'ACTIVE' && (typeof row.file !== 'string' || !row.file.trim())) entries.push({...context, imageField: `records[${i}].file`, image: null});
  });
 } else if (!report.inputErrors.some(row => row.input === 'ledger')) report.inputErrors.push({input: 'ledger', reason: 'LEDGER_RECORDS_INVALID'});
 const cache = new Map(), results = [];
 async function inspect(image) {
  if (!image) return {status: 'error', reason: 'IMAGE_FILE_MISSING'};
  if (hasOverlayMarker(image)) return {status: 'bannerOverlay', reason: 'URL_OVERLAY_MARKER'};
  if (/^(?:https?:)?\/\//i.test(image)) return {status: 'unverified', reason: 'REMOTE_PIXELS_NOT_CHECKED'};
  if (/^[a-z][a-z0-9+.-]*:/i.test(image) && !/^[a-z]:[\\/]/i.test(image)) return {status: 'error', reason: 'IMAGE_SCHEME_UNSUPPORTED'};
  try {
   const analysis = analyzeBannerRaster(await localRaster(root, image, decoder));
   return {status: analysis.bannerOverlay ? 'bannerOverlay' : 'clean', reason: analysis.bannerOverlay ? 'SATURATED_EDGE_BAND' : null, analysis};
  } catch (error) { return {status: 'error', reason: error.code === 'ENOENT' ? 'IMAGE_FILE_MISSING' : error.message}; }
 }
 for (const entry of entries) {
  if (!cache.has(entry.image)) cache.set(entry.image, await inspect(entry.image));
  const result = {...entry, ...cache.get(entry.image)};
  results.push(result);
  const block = report.blocks[entry.block] ??= counts();
  for (const target of [report, block]) { target.totalChecked++; target[`${result.status}Count`]++; }
 }
 for (const result of results) {
  if (result.status === 'clean') continue;
  const replacement = result.item_id == null ? null : results.find(row => row.status === 'clean' && row.item_id === result.item_id && row.block === result.block);
  const finding = {...result, suggestedCleanImage: replacement?.image ?? null,
   suggestion: replacement ? 'Dùng ảnh cùng mục đã qua kiểm tra viền.' : 'Lấy ảnh gốc cùng sản phẩm hoặc quán, không khung quảng cáo; kiểm lại trước khi dùng.'};
  (result.status === 'bannerOverlay' ? report.violations : report.unresolved).push(finding);
 }
 for (const target of [report, ...Object.values(report.blocks)]) target.cleanRatePct = target.totalChecked ? Math.round(target.cleanCount * 10000 / target.totalChecked) / 100 : 0;
 report.status = report.bannerOverlayCount ? 'FAIL' : report.inputErrors.length || report.errorCount || report.unverifiedCount ? 'INCOMPLETE' : 'PASS';
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2), flags = {'--root': 'root', '--snapshot': 'snapshotFile', '--ledger': 'ledgerFile'};
  for (let i = 0; i < args.length; i += 2) {
   if (!flags[args[i]] || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('Usage: [--root directory] [--snapshot file.json] [--ledger file.json]');
   options[flags[args[i]]] = args[i + 1];
  }
  const report = await auditImageBannerOverlays(options);
  console.log(JSON.stringify(report));
  process.exitCode = report.status === 'FAIL' ? 2 : report.status === 'INCOMPLETE' ? 1 : 0;
 } catch (error) { console.error('IMAGE_BANNER_OVERLAY_AUDIT_FAILED', error.message); process.exitCode = 1; }
}
