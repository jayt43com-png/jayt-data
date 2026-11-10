import {createHash} from 'node:crypto';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {sourceTime} from './data-window.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const https = value => {
 try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash ? u : null; } catch { return null; }
};
const bits = values => values.reduce((n, v) => (n << 1n) | BigInt(v), 0n).toString(16).padStart(16, '0');
export function hashDistance(a, b) {
 if (!/^[a-f0-9]{16}$/.test(a ?? '') || !/^[a-f0-9]{16}$/.test(b ?? '')) return Infinity;
 let n = BigInt('0x' + a) ^ BigInt('0x' + b), count = 0;
 while (n) { n &= n - 1n; count++; }
 return count;
}

// DCT pHash on a 32 x 32 luminance grid. No rewritten image is produced.
export function perceptualHash({width, height, data}) {
 const gray = new Float64Array(1024);
 for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
  const i = (Math.min(height - 1, Math.floor((y + .5) * height / 32)) * width + Math.min(width - 1, Math.floor((x + .5) * width / 32))) * 4;
  const alpha = data[i + 3] / 255;
  gray[y * 32 + x] = (.299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2]) * alpha + 255 * (1 - alpha);
 }
 const mean = gray.reduce((a, b) => a + b, 0) / 1024;
 const variance = gray.reduce((a, b) => a + (b - mean) ** 2, 0) / 1024;
 if (variance < 16) return null; // Blank images must not all collide.
 const cos = Array.from({length: 8}, (_, u) => Array.from({length: 32}, (_, x) => Math.cos((2 * x + 1) * u * Math.PI / 64)));
 const values = [];
 for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) {
  let sum = 0;
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) sum += gray[y * 32 + x] * cos[u][x] * cos[v][y];
  values.push(sum);
 }
 const sorted = values.slice(1).sort((a, b) => a - b), median = sorted[31];
 return bits(values.map((v, i) => i > 0 && v > median));
}

export function analyzeRaster(raster, {byteLength = null, contentHash = null} = {}) {
 const {width, height, data} = raster;
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16000000 || data?.length !== width * height * 4) throw Error('IMAGE_RASTER_INVALID');
 const rows = [], sampleWidth = Math.min(width, 128), sampleHeight = Math.min(height, 128);
 let white = 0;
 for (let y = 0; y < sampleHeight; y++) {
  const colors = new Map(); let r = 0, g = 0, b = 0, transitions = 0, previous = null;
  for (let x = 0; x < sampleWidth; x++) {
   const i = (Math.floor(y * height / sampleHeight) * width + Math.floor(x * width / sampleWidth)) * 4, a = data[i + 3] / 255;
   const rgb = [0, 1, 2].map(c => Math.round(data[i + c] * a + 255 * (1 - a)));
   if (rgb.every(c => c >= 240)) white++;
   const dark = rgb.reduce((a, b) => a + b, 0) < 450;
   if (previous !== null && previous !== dark) transitions++;
   previous = dark;
   r += rgb[0]; g += rgb[1]; b += rgb[2];
   const key = rgb.map(c => c >> 5).join(','); colors.set(key, (colors.get(key) ?? 0) + 1);
  }
  const [color, count] = [...colors].sort((a, b) => b[1] - a[1])[0];
  rows.push({color, uniformity: count / sampleWidth, transitions, rgb: [r, g, b].map(c => c / sampleWidth)});
 }
 const first = rows[0], dominant = first.color.split(',').map(Number);
 const colored = Math.max(...dominant) - Math.min(...dominant) >= 2 || Math.max(...dominant) <= 4;
 let end = 0;
 if (colored && first.uniformity >= .55) while (end < sampleHeight * .32 && rows[end]?.color === first.color && rows[end].uniformity >= .5) end++;
 const ratio = end / sampleHeight;
 const textRows = rows.slice(0, Math.ceil(sampleHeight * .2)).filter(row => row.uniformity >= .45 && row.transitions >= 10).length;
 const topBandRatio = ratio >= .035 && ratio <= .30 && rows[end]?.color !== first.color ? ratio : textRows >= 3 ? .2 : 0;
 return {width: raster.originalWidth ?? width, height: raster.originalHeight ?? height, byteLength,
  whiteRatio: white / (sampleWidth * sampleHeight), topBandRatio, contentHash,
  perceptualHash: perceptualHash(raster), measurement: 'LOCAL_PIXELS'};
}

export function scoreImage(image, measurement = null) {
 const entry = typeof image === 'string' ? {url: image} : {...image};
 const metadata = entry.metadata ?? entry;
 // Local measurements always replace feed hints, including zero-valued signals.
 const m = measurement ?? metadata, reasons = [];
 let score = 40;
 const width = finite(m.width, 1, 100000) ? m.width : null, height = finite(m.height, 1, 100000) ? m.height : null;
 if (width && height) {
  const side = Math.min(width, height), ratio = width / height;
  score += side >= 800 ? 25 : side >= 480 ? 20 : side >= 320 ? 10 : -35;
  if (side < 320) reasons.push('LOW_RESOLUTION');
  score += ratio >= .75 && ratio <= 1.34 ? 12 : ratio >= .5 && ratio <= 2 ? 0 : -25;
  if (ratio < .5 || ratio > 2) reasons.push('EXTREME_ASPECT_RATIO');
 } else reasons.push('DIMENSIONS_UNKNOWN');
 if (finite(m.byteLength, 1, 50000000)) {
  score += m.byteLength < 4096 ? -8 : m.byteLength > 3000000 ? -6 : 3;
  if (m.byteLength < 4096) reasons.push('VERY_SMALL_FILE');
 }
 if (finite(m.whiteRatio, 0, 1)) score += m.whiteRatio >= .98 ? -30 : m.whiteRatio >= .25 && m.whiteRatio <= .92 ? 8 : 0;
 if (finite(m.topBandRatio, 0, 1) && m.topBandRatio >= .035) { score -= 75; reasons.push('TOP_BAND_SUSPECT'); }
 if (entry.error) { score = -Infinity; reasons.push(entry.error); }
 if (!https(entry.url)) { score = -Infinity; reasons.push('IMAGE_URL_INVALID'); }
 const measured = measurement?.measurement === 'LOCAL_PIXELS';
 return {url: entry.url, score: Number.isFinite(score) ? score : null, eligible: Number.isFinite(score), reasons,
  measurement: measured ? 'LOCAL_PIXELS' : 'FEED_METADATA',
  width, height, byteLength: finite(m.byteLength, 1, 50000000) ? m.byteLength : null,
  whiteRatio: finite(m.whiteRatio, 0, 1) ? m.whiteRatio : null,
  topBandRatio: finite(m.topBandRatio, 0, 1) ? m.topBandRatio : null,
  contentHash: measured ? m.contentHash : null, perceptualHash: measured ? m.perceptualHash : null};
}

export function rankImages(images, {measurements = new Map()} = {}) {
 if (!Array.isArray(images) || images.length > 20) throw Error('IMAGE_ARRAY_INVALID');
 const candidates = images.map((image, index) => ({...scoreImage(image, measurements.get(typeof image === 'string' ? image : image?.url)), index}));
 candidates.sort((a, b) => Number(b.eligible) - Number(a.eligible) || (b.score ?? -Infinity) - (a.score ?? -Infinity) || a.index - b.index);
 return {selected: candidates.find(c => c.eligible) ?? null, candidates};
}

// Cinema posters require an explicit, current permission for this exact film.
// A feed permission or an unrelated photograph cannot license a film poster.
export function pickCinemaPoster(movieId, registry, {now = Date.now(), fixtureOnly = false} = {}) {
 if (!movieId || registry?.schema !== 'jayt-image-registry-v1' || !Array.isArray(registry.images)) return null;
 const entries = registry.images.filter(image => image.kind === 'movie-poster' && image.subjectId === movieId &&
  image.aiGenerated === false && image.permission === 'WRITTEN_PERMISSION' && image.publication === (fixtureOnly ? 'HELD_FIXTURE' : 'READY') &&
  (fixtureOnly || image.fixtureOnly !== true) && https(image.url) && https(image.sourceUrl) && https(image.rights?.evidenceUrl) &&
  image.rights?.status === 'APPROVED' && image.rights.subjectId === movieId && image.rights.reviewedBy?.trim() &&
  sourceTime(image.rights.reviewedAt) <= now && sourceTime(image.rights.expiresAt) > now &&
  sourceTime(image.observedAt) <= now && now - sourceTime(image.observedAt) < 30 * 86400000 &&
  typeof image.id === 'string' && image.id.trim() && registry.images.filter(other => other.id === image.id).length === 1);
 // Reuse the picker in bounded batches without holding an entire film on overflow.
 const batches = [];
 for (let offset = 0; offset < entries.length; offset += 20) {
  const picked = rankImages(entries.slice(offset, offset + 20)).selected;
  if (picked) batches.push({...picked, index: picked.index + offset});
 }
 const picked = batches.sort((a, b) => b.score - a.score || a.index - b.index)[0];
 if (!picked || picked.reasons.some(reason => ['LOW_RESOLUTION', 'EXTREME_ASPECT_RATIO', 'TOP_BAND_SUSPECT', 'DIMENSIONS_UNKNOWN'].includes(reason))) return null;
 return entries[picked.index];
}

export function duplicateImages(a, b, {threshold = 6} = {}) {
 if (a.url === b.url) return 'SAME_URL';
 if (a.contentHash && a.contentHash === b.contentHash) return 'SAME_BYTES';
 return hashDistance(a.perceptualHash, b.perceptualHash) <= threshold ? 'PERCEPTUAL_HASH' : null;
}

export function feedImagePolicy(product, {config = permissions, now = Date.now()} = {}) {
 const policy = config.channels[product?.platform], feed = product?.feed, reasons = [];
 if (!policy || !['OFFICIAL_FEED_ONLY', 'PERMITTED_FOR_MATCHING_PRODUCT'].includes(policy.image)) reasons.push('IMAGE_PERMISSION_UNVERIFIED');
 const source = https(feed?.source_url), observed = typeof feed?.observed_at === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(feed.observed_at) ? Date.parse(feed.observed_at) : NaN;
 const endpoint = product?.platform === 'tiktokshop' ? '/v1/tiktokshop_product_feeds' : '/v1/datafeeds';
 if (feed?.type !== 'product-feed' || feed.official !== true || feed.provider !== 'ACCESSTRADE_DATAFEED' ||
     source?.origin !== 'https://api.accesstrade.vn' || source.pathname !== endpoint ||
     (source.searchParams.has('domain') && source.searchParams.get('domain') !== policy?.domain) ||
     !Number.isFinite(observed) || observed > now || feed.campaignId !== policy?.campaignId) reasons.push('OFFICIAL_PRODUCT_FEED_REQUIRED');
 if (!product?.id || !https(product.product_url) || https(product.product_url)?.pathname === '/') reasons.push('PRODUCT_IDENTITY_REQUIRED');
 const guard = guardRecord({platform: product?.platform, product_id: product?.product_id, spid: product?.spid,
  product_url: product?.product_url, aff_link: product?.aff_link}, {config, now});
 reasons.push(...guard.reasons);
 return {status: reasons.length ? 'HELD' : 'ELIGIBLE', reasons};
}

// One batch spans every block. Supply the same SKU twice with different block IDs
// to check repeated placements as well as different SKUs using the same picture.
export function pickFeedImages(products, {measurements = new Map(), registry = {schema: 'jayt-image-registry-v1', feeds: []}, config = permissions, now = Date.now(), fixtureOnly = false} = {}) {
 if (!Array.isArray(products) || products.length > 200 || registry.schema !== 'jayt-image-registry-v1') throw Error('IMAGE_INPUT_INVALID');
 const selections = products.map((product, productIndex) => ({productIndex, id: product.id, block: product.block ?? null,
  policy: feedImagePolicy(product, {config, now}), ...rankImages(product.images, {measurements})}));
 const duplicates = [], used = [];
 for (const selection of selections) {
  for (const c of selection.candidates) c.duplicates = [];
  if (selection.policy.status !== 'ELIGIBLE') { selection.selected = null; continue; }
  const eligible = selection.candidates.filter(c => c.eligible);
  for (const c of eligible) for (const prior of used) {
   const method = duplicateImages(c, prior.image);
   if (method) {
    const pair = {left: {productIndex: prior.productIndex, index: prior.image.index}, right: {productIndex: selection.productIndex, index: c.index}, method};
    duplicates.push(pair); c.duplicates.push(pair.left); prior.image.duplicates.push(pair.right);
   }
  }
  selection.selected = eligible.find(c => !c.duplicates.length && c.score >= eligible[0].score - 20 &&
   !c.reasons.some(reason => ['LOW_RESOLUTION', 'TOP_BAND_SUSPECT', 'EXTREME_ASPECT_RATIO'].includes(reason))) ?? eligible[0] ?? null;
  if (selection.selected) used.push({productIndex: selection.productIndex, image: selection.selected});
 }
 // A later comparison can flag an earlier selected image; decide holds afterwards.
 const selectedDuplicates = new Map(selections.map(s => [s.productIndex, []]));
 for (const pair of duplicates) if (selections[pair.left.productIndex].selected?.index === pair.left.index && selections[pair.right.productIndex].selected?.index === pair.right.index) {
  selectedDuplicates.get(pair.left.productIndex).push(pair.right); selectedDuplicates.get(pair.right.productIndex).push(pair.left);
 }
 const images = selections.filter(s => s.selected).map(s => {
  const product = products[s.productIndex], image = s.selected;
  const id = 'feed-' + digest(JSON.stringify([product.platform, String(product.id), s.block, image.url])).slice(0, 24);
  return {id, type: 'feed', provider: product.feed.provider, campaignId: product.feed.campaignId,
   productId: String(product.id), platform: product.platform, block: s.block, url: image.url,
   sourceUrl: product.feed.source_url, productUrl: product.product_url, affiliateUrl: product.aff_link,
   observedAt: product.feed.observed_at, attributionDisplay: 'none', aiGenerated: false,
   permission: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY', basis: 'docs-argon/SO_Y_TUONG_CHU_TICH.md:144 (QD-05)',
   rightsReview: 'PENDING_CAMPAIGN_TERMS_REVIEW', affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED',
   fixtureOnly, publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_RIGHTS_AND_REDIRECT_REVIEW',
   quality: {...image, duplicate: selectedDuplicates.get(s.productIndex).length > 0,
    selectedDuplicates: selectedDuplicates.get(s.productIndex), reviewRequired: image.measurement !== 'LOCAL_PIXELS' || image.reasons.length > 0}};
 });
 const slot = image => JSON.stringify([image.platform, String(image.productId ?? image.id), image.block ?? null]);
 const updatedSlots = new Set(products.map(p => slot({...p, productId: p.id})));
 const merged = new Map((registry.images ?? []).filter(image => image.permission !== 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY' || !updatedSlots.has(slot(image))).map(image => [image.id, image]));
 for (const image of images) merged.set(image.id, image);
 return {schema: 'jayt-image-selection-v1', fixtureOnly, selections, duplicates,
  registry: {...registry, images: [...merged.values()]}};
}
