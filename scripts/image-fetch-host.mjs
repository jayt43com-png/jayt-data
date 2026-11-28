import {readFile, writeFile, mkdir, rename, rm, realpath} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {resolve, relative, isAbsolute, dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {analyzeRaster, pickFeedImages, scoreImage, duplicateImages} from '../lib/image-picker.mjs';
import {decodeImage, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';

const hosts = {
 shopee: ['shopee.vn', 'susercontent.com'], tiktokshop: ['ibyteimg.com', 'tiktokcdn.com', 'tiktokcdn-us.com'],
 lazada: ['lazada.vn', 'slatic.net', 'alicdn.com', 'lazcdn.com'], tiki: ['tikicdn.com'], cellphones: ['cellphones.com.vn'],
 concung: ['concung.com'], klookvn: ['klook.com', 'klook.cn']
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
// Feed hints can rank downloads, but only decoded pixels can pass this gate.
export function assessFeedImage(image, measurement, previous = []) {
 const quality = scoreImage(image, measurement), reasons = [...quality.reasons];
 if (quality.measurement !== 'LOCAL_PIXELS') reasons.push('IMAGE_PIXELS_REQUIRED');
 if (quality.width === null || quality.height === null || Math.min(quality.width, quality.height) < 480) reasons.push('LOW_RESOLUTION');
 if (quality.whiteRatio === null || quality.whiteRatio >= .98) reasons.push('WHITE_BACKGROUND');
 if (quality.topBandRatio === null || quality.topBandRatio >= .035) reasons.push('TOP_BAND_SUSPECT');
 if (previous.some(prior => duplicateImages(quality, prior))) reasons.push('DUPLICATE_IMAGE');
 const rejected = [...new Set(reasons.filter(reason => reason !== 'VERY_SMALL_FILE'))];
 return {...quality, eligible: quality.eligible && rejected.length === 0, reasons: rejected};
}
export function allowedImageUrl(value, platform) {
 try {
  const u = new URL(value);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash &&
   (hosts[platform] ?? []).some(host => u.hostname === host || u.hostname.endsWith('.' + host));
 } catch { return false; }
}
async function download(url, platform, transport) {
 let current = url;
 for (let hop = 0; hop < 4; hop++) {
  if (!allowedImageUrl(current, platform)) throw Error('IMAGE_HOST_NOT_ALLOWED');
  const response = await transport(current, {method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000)});
  if ([301, 302, 303, 307, 308].includes(response.status)) {
   const location = response.headers.get('location'); await response.body?.cancel();
   if (!location) throw Error('IMAGE_REDIRECT_INVALID');
   current = new URL(location, current).href; continue;
  }
  if (response.status !== 200 || !/^image\/(png|jpeg|webp)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
   await response.body?.cancel(); throw Error('IMAGE_HTTP_OR_CONTENT_TYPE_INVALID');
  }
  if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) { await response.body?.cancel(); throw Error('IMAGE_BYTES_LIMIT'); }
  if (!response.body) throw Error('IMAGE_BODY_MISSING');
  const chunks = [], reader = response.body.getReader(); let length = 0;
  try {
   while (true) {
    const {value, done} = await reader.read(); if (done) break;
    length += value.length;
    if (length > MAX_IMAGE_BYTES) throw Error('IMAGE_BYTES_LIMIT');
    chunks.push(value);
   }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
 }
 throw Error('IMAGE_REDIRECT_LIMIT');
}
async function atomicJson(file, value) {
 await mkdir(dirname(file), {recursive: true});
 const temporary = file + '.' + randomUUID() + '.tmp';
 try { await writeFile(temporary, JSON.stringify(value, null, 1) + '\n'); await rename(temporary, file); }
 finally { await rm(temporary, {force: true}); }
}
async function fixtureBytes(root, file) {
 if (typeof file !== 'string' || !file) throw Error('IMAGE_FIXTURE_FILE_REQUIRED');
 const path = await realpath(resolve(root, file)), rel = relative(await realpath(root), path);
 if (rel.startsWith('..') || isAbsolute(rel)) throw Error('IMAGE_FIXTURE_PATH_OUTSIDE_ROOT');
 return readFile(path);
}

// No network is reachable in fixture mode, even with an injected transport.
// In host mode only selected candidates are fetched. A bad first image causes
// another selection; it is downloaded and rescored before becoming the winner.
export async function processImageFeed(input, {host = false, fixtureRoot, cacheDir = 'state/image-cache', registry,
 decoder, transport = globalThis.fetch, now = Date.now()} = {}) {
 if (input?.schema !== 'jayt-product-images-v1' || !Array.isArray(input.products) || input.products.length > 200) throw Error('IMAGE_FEED_INPUT_INVALID');
 if (host ? input.fixtureOnly === true : input.fixtureOnly !== true || !fixtureRoot) throw Error('EXPLICIT_HOST_OR_FIXTURE_REQUIRED');
 const products = structuredClone(input.products), measurements = new Map(), failures = [], attempted = new Set();
 const rejected = products.map(() => []);
 const reject = (product, image, reasons) => {
  const index = products.indexOf(product);
  if (!rejected[index].some(entry => entry.url === image.url)) rejected[index].push({url: image.url, reasons});
  product.images = product.images.map(candidate => (typeof candidate === 'string' ? candidate : candidate.url) === image.url
   ? {...(typeof candidate === 'string' ? {url: candidate} : candidate), error: reasons[0]} : candidate);
 };
 const options = {registry, measurements, now, fixtureOnly: !host};
 const measure = async (product, image) => {
  if (!allowedImageUrl(image.url, product.platform)) throw Error('IMAGE_HOST_NOT_ALLOWED');
  let bytes, cacheFile = null, cached = false;
  if (host) {
   cacheFile = join(cacheDir, hash(image.url) + '.image');
   try { bytes = await readFile(cacheFile); cached = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
   if (!bytes) bytes = await download(image.url, product.platform, transport);
  } else bytes = await fixtureBytes(fixtureRoot, image.fixtureFile);
  const raster = await decodeImage(bytes, {decoder});
  const result = analyzeRaster(raster, {byteLength: bytes.length, contentHash: hash(bytes)});
  measurements.set(image.url, result);
  const quality = assessFeedImage(image, result);
  if (!quality.eligible) reject(product, image, quality.reasons);
  if (host && !cached) {
   await mkdir(cacheDir, {recursive: true});
   const temporary = cacheFile + '.' + randomUUID() + '.tmp';
   try { await writeFile(temporary, bytes, {flag: 'wx'}); await rename(temporary, cacheFile); }
   finally { await rm(temporary, {force: true}); }
  }
 };
 let result = pickFeedImages(products, options);
 // At most twenty attempts per product; every iteration consumes a new URL.
 while (true) {
  const pending = [];
  for (const selection of result.selections) {
   const product = products[selection.productIndex];
   if (selection.policy.status !== 'ELIGIBLE') continue;
   // Fixtures inspect all candidates to measure labelled alternatives and pairs.
   const candidates = host ? [selection.selected].filter(Boolean) : selection.candidates;
   for (const candidate of candidates) if (candidate.eligible && !attempted.has(candidate.url)) {
    attempted.add(candidate.url);
    const original = product.images[candidate.index];
    pending.push({product, image: typeof original === 'string' ? {url: original} : original});
   }
  }
  if (!pending.length) break;
  for (const {product, image} of pending) {
   try { await measure(product, image); }
   catch (error) {
    const reason = /^IMAGE_[A-Z_]+$/.test(error.message) ? error.message : 'IMAGE_READ_OR_DECODE_FAILED';
    failures.push({productId: product.id, url: image.url, reason});
    reject(product, image, [reason]);
    for (const p of products) p.images = p.images.map(candidate => (typeof candidate === 'string' ? candidate : candidate.url) === image.url ? {...(typeof candidate === 'string' ? {url: candidate} : candidate), error: reason} : candidate);
   }
  }
  result = pickFeedImages(products, options);
  let changed;
  do {
   changed = false;
   const used = new Map();
   for (const selection of result.selections) {
    const product = products[selection.productIndex], image = selection.selected;
    if (!image || !measurements.has(image.url)) continue;
    const shelf = product.block ?? null, previous = used.get(shelf) ?? [];
    for (const candidate of selection.candidates) {
     if (!candidate.eligible || !measurements.has(candidate.url)) continue;
     const quality = assessFeedImage(candidate, measurements.get(candidate.url), previous);
     if (!quality.eligible) { reject(product, candidate, quality.reasons); changed = true; }
    }
    if (!product.images.some(candidate => (typeof candidate === 'string' ? candidate : candidate.url) === image.url && candidate.error)) {
     previous.push({...measurements.get(image.url), url: image.url}); used.set(shelf, previous);
    }
   }
   result = pickFeedImages(products, options);
  } while (changed);
 }
 for (const selection of result.selections) selection.media = {rejected: rejected[selection.productIndex]};
 return {...result, mode: host ? 'HOST' : 'FIXTURE', failures, measuredImages: measurements.size};
}

export async function runImageFetch({inputFile, fixtureFile, host = false, cacheDir, registryFile = 'IMAGE_REGISTRY.json', outputFile, decoder, now = Date.now()} = {}) {
 if (host ? !inputFile || fixtureFile : !fixtureFile || inputFile) throw Error('EXPLICIT_HOST_OR_FIXTURE_REQUIRED');
 const input = JSON.parse(await readFile(fixtureFile ?? inputFile, 'utf8'));
 if (!host && resolve(registryFile) === resolve('IMAGE_REGISTRY.json') && outputFile && resolve(outputFile) === resolve(registryFile)) throw Error('IMAGE_FIXTURE_CANNOT_OVERWRITE_REGISTRY');
 const registry = JSON.parse(await readFile(registryFile, 'utf8'));
 const result = await processImageFeed(input, {host, cacheDir, registry, fixtureRoot: fixtureFile ? dirname(resolve(fixtureFile)) : undefined, decoder, now});
 // Existing feed declarations and unrelated asset records are preserved.
 if (host) await atomicJson(resolve(registryFile), result.registry);
 if (outputFile) {
  if (!host && (resolve(outputFile) === resolve(registryFile) || resolve(outputFile) === resolve('IMAGE_REGISTRY.json'))) throw Error('IMAGE_FIXTURE_CANNOT_OVERWRITE_REGISTRY');
  await atomicJson(resolve(outputFile), result);
 }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--input': 'inputFile', '--fixture': 'fixtureFile', '--cache-dir': 'cacheDir', '--registry': 'registryFile', '--output': 'outputFile', '--decoder': 'decoder', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--host' && !options.host) { options.host = true; continue; }
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('IMAGE_ARGUMENT_INVALID');
   options[key] = key === 'now' ? Date.parse(value) : value;
  }
  const result = await runImageFetch(options);
  process.stdout.write(JSON.stringify({mode: result.mode, measured: result.measuredImages, selected: result.selections.filter(s => s.selected).length, duplicates: result.duplicates.length, failures: result.failures.length}) + '\n');
  if (result.failures.length || result.selections.some(s => !s.selected)) process.exitCode = 2;
 } catch (error) { process.stderr.write((/^IMAGE_|^EXPLICIT_/.test(error.message) ? error.message : 'IMAGE_FETCH_FAILED') + '\n'); process.exitCode = 1; }
}
