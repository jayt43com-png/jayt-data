import {createHash} from 'node:crypto';
import {decodePng, MAX_IMAGE_BYTES} from './image-raster.mjs';
import {perceptualHash, hashDistance} from './image-picker.mjs';

const sides = {product: 480, venue: 720, restaurant: 720, cafe: 720, poster: 360, cover: 360};
const finite = (value, min, max = Infinity) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const hash = (value, length) => typeof value === 'string' && new RegExp(`^[0-9a-f]{${length}}$`).test(value);
export {hashDistance};

function measure({width, height, data}) {
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16000000 ||
     !(data instanceof Uint8Array) || data.length !== width * height * 4) throw Error('RASTER_INVALID');
 const gray = new Float64Array(width * height);
 let white = 0, topRows = 0, inBand = true, sum = 0, squares = 0, count = 0;
 for (let y = 0; y < height; y++) {
  let rowWhite = 0;
  for (let x = 0; x < width; x++) {
   const p = y * width + x, i = p * 4, alpha = data[i + 3] / 255;
   const r = data[i] * alpha + 255 * (1 - alpha), g = data[i + 1] * alpha + 255 * (1 - alpha), b = data[i + 2] * alpha + 255 * (1 - alpha);
   if (r >= 240 && g >= 240 && b >= 240) { white++; rowWhite++; }
   gray[p] = .299 * r + .587 * g + .114 * b;
  }
  // A band is consecutive almost-white rows starting at the top edge.
  if (inBand && rowWhite / width >= .98) topRows++;
  else inBand = false;
 }
 for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
  const p = y * width + x, laplacian = gray[p - 1] + gray[p + 1] + gray[p - width] + gray[p + width] - 4 * gray[p];
  sum += laplacian; squares += laplacian * laplacian; count++;
 }
 return {width, height, whiteRatio: white / (width * height), topBandRatio: topRows / height,
  sharpness: count ? Math.max(0, squares / count - (sum / count) ** 2) : 0,
  contentHash: createHash('sha256').update(`${width}x${height}:`).update(data).digest('hex'),
  perceptualHash: perceptualHash({width, height, data})};
}

/**
 * Pure, synchronous quality gate. Input: PNG bytes, RGBA {width,height,data},
 * or measured metadata containing the seven returned measurement fields.
 * JPEG/WebP must be decoded to RGBA by the caller; no host process is started.
 * sharpness is variance of the luminance Laplacian; 100 is a configurable
 * engineering default pending calibration against real feed images.
 * peers: [{shelfId, perceptualHash}]; only the current nonempty shelf is compared.
 * Metadata is a measurement contract, not a substitute for measuring feed hints.
 */
export function scoreImage(input, options = {}) {
 const reasons = [];
 let m = {};
 try {
  if (Buffer.isBuffer(input)) {
   if (!input.length || input.length > MAX_IMAGE_BYTES) throw Error('IMAGE_BYTES_LIMIT');
   m = measure(decodePng(input));
   m.contentHash = sha256(input);
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
   m = input.data !== undefined ? measure(input) : input;
  } else throw Error('IMAGE_INPUT_INVALID');
 } catch (error) { reasons.push(error.message); }
 const kind = options.kind ?? input?.kind ?? 'product';
 const minSharpness = options.minSharpness ?? 100;
 const shelfId = options.shelfId ?? input?.shelfId;
 const peers = options.peers ?? [];
 if (!Object.hasOwn(sides, kind)) reasons.push('KIND_INVALID');
 if (!finite(minSharpness, 0)) reasons.push('SHARPNESS_THRESHOLD_INVALID');
 const width = Number.isInteger(m.width) && finite(m.width, 1, 16000000) ? m.width : null;
 const height = Number.isInteger(m.height) && finite(m.height, 1, 16000000) ? m.height : null;
 if (width === null || height === null || width * height > 16000000) reasons.push('DIMENSIONS_INVALID');
 else if (Math.min(width, height) < sides[kind]) reasons.push('LOW_RESOLUTION');
 const whiteRatio = finite(m.whiteRatio, 0, 1) ? m.whiteRatio : null;
 const topBandRatio = finite(m.topBandRatio, 0, 1) ? m.topBandRatio : null;
 const sharpness = finite(m.sharpness, 0) ? m.sharpness : null;
 if (whiteRatio === null) reasons.push('WHITE_RATIO_INVALID');
 else if (whiteRatio >= .98) reasons.push('WHITE_IMAGE');
 if (topBandRatio === null) reasons.push('TOP_BAND_RATIO_INVALID');
 else if (topBandRatio >= .035) reasons.push('TOP_WHITE_BAND');
 if (sharpness === null) reasons.push('SHARPNESS_INVALID');
 else if (finite(minSharpness, 0) && sharpness < minSharpness) reasons.push('LOW_SHARPNESS');
 const contentHash = hash(m.contentHash, 64) ? m.contentHash : null;
 const phash = hash(m.perceptualHash, 16) ? m.perceptualHash : null;
 if (contentHash === null) reasons.push('CONTENT_HASH_INVALID');
 if (phash === null) reasons.push('PERCEPTUAL_HASH_INVALID');
 if (!Array.isArray(peers) || peers.length > 2000) reasons.push('PEERS_INVALID');
 else if (peers.length && (typeof shelfId !== 'string' || !shelfId.trim())) reasons.push('SHELF_ID_REQUIRED');
 else {
  const sameShelf = peers.filter(peer => peer?.shelfId === shelfId);
  if (sameShelf.some(peer => !hash(peer.perceptualHash, 16))) reasons.push('PEER_HASH_INVALID');
  if (phash && sameShelf.some(peer => hashDistance(phash, peer.perceptualHash) <= 6)) reasons.push('DUPLICATE_IN_SHELF');
 }
 return {width, height, whiteRatio, topBandRatio, sharpness, contentHash, perceptualHash: phash, pass: reasons.length === 0, reasons};
}
