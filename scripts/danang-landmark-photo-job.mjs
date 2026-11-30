// V2-11080: landmark photos for the Da Nang blocks from Wikimedia Commons (CC0 / Public Domain / CC BY / CC BY-SA with a named author only).
// Output: state/cloud/images/danang/<10 hex of SHA-256>.webp (480x320, <= 60 KB, served as /img/<file>) + state/cloud/images/danang-landmark-ledger.json (author, licence, source page, date).
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {filterCommonsImages} from '../lib/commons-media-license.mjs';

const CONFIG = 'data/danang/landmark-photos.json', LEDGER = 'state/cloud/images/danang-landmark-ledger.json', DIR = 'state/cloud/images/danang';
const UA = 'JayTMediaBot/1.0 (https://jayt43.com; data job)', MAX_BYTES = 60 * 1024, W = 480, H = 320;
const sha10 = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 10);
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const ai = value => /ai[ _-]*generated|midjourney|dall[ _-]?e|stable[ _-]?diffusion/i.test(value);

function magick(args, input) {
 return new Promise((resolve, reject) => {
  const child = spawn(process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'win32' ? 'magick' : 'convert'), args, {windowsHide: true}), chunks = [];
  child.stdout.on('data', chunk => chunks.push(chunk)); child.on('error', reject);
  child.on('close', code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(Error('MAGICK_EXIT_' + code)));
  child.stdin.on('error', () => {}); child.stdin.end(input);
 });
}
export async function toLandscape(bytes, run = magick, {contain = false} = {}) {
 for (const quality of [80, 70, 62, 54, 46, 38, 30]) {
  // contain: a brand tile or logo keeps its whole frame on a neutral ground instead of being cropped.
  const fit = contain ? ['-resize', `${W}x${H}`, '-background', '#f4f1ec', '-gravity', 'center', '-extent', `${W}x${H}`] : ['-resize', `${W}x${H}^`, '-gravity', 'center', '-extent', `${W}x${H}`];
  const out = await run(['-', '-auto-orient', '-strip', '-background', '#f4f1ec', '-flatten', ...fit, '-quality', String(quality), '-define', 'webp:method=6', 'webp:-'], bytes);
  if (out.length <= MAX_BYTES && out.subarray(0, 4).toString() === 'RIFF') return out;
 }
 throw Error('PHOTO_TOO_LARGE');
}

// Pick the first licensed, named-author, landscape file of the search result (thumbnail URL on upload.wikimedia.org).
const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
export function pickCommons(pages, keywords = []) {
 for (const page of pages) {
  if (ai(JSON.stringify(page))) continue;
  if (!keywords.length || !keywords.some(word => fold(page.title).includes(word))) continue;
  const info = page.imageinfo?.[0];
  if (!info || !(info.width >= 960 && info.height > 0 && info.width / info.height >= 1.25) || !/^https:\/\/(?:upload|thumb)\.wikimedia\.org\//.test(info.thumburl ?? '')) continue;
  const [ok] = filterCommonsImages([info]);
  if (ok && /^https:\/\/commons\.wikimedia\.org\//.test(ok.source_url)) return {thumb: info.thumburl, license: ok.license, author: ok.artist_clean, page_url: ok.source_url};
 }
 return null;
}

export async function runLandmarkPhotoJob({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, run = magick, pause = ms => new Promise(done => setTimeout(done, ms))} = {}) {
 const config = await json(`${root}/${CONFIG}`), records = [], misses = [];
 await mkdir(`${root}/${DIR}`, {recursive: true});
 for (const landmark of config.landmarks) {
  try {
   const query = new URLSearchParams({action: 'query', format: 'json', generator: 'search', gsrsearch: landmark.query + ' filetype:bitmap', gsrnamespace: '6', gsrlimit: '12', prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '960'});
   const api = await fetchImpl('https://commons.wikimedia.org/w/api.php?' + query, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(20000)});
   if (api.status !== 200) throw Error('COMMONS_HTTP_' + api.status);
   const pages = Object.values((await api.json()).query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
   const pick = pickCommons(pages, landmark.title_keywords ?? []);
   if (!pick) { misses.push({id: landmark.id, reason: 'NO_LICENSED_LANDSCAPE_FILE'}); continue; }
   const response = await fetchImpl(pick.thumb, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
   if (response.status !== 200) throw Error('PHOTO_HTTP_' + response.status);
   const webp = await toLandscape(Buffer.from(await response.arrayBuffer()), run), file = `${DIR}/${sha10(webp)}.webp`;
   await writeFile(`${root}/${file}.tmp`, webp); await rename(`${root}/${file}.tmp`, `${root}/${file}`);
   records.push({id: landmark.id, name: landmark.name, file, width: W, height: H, bytes: webp.length, credit: pick.author, license: pick.license, source_url: pick.page_url, fetched_at: new Date(now).toISOString(), aiGenerated: false, status: 'ACTIVE'});
  } catch (error) { misses.push({id: landmark.id, reason: String(error.message).slice(0, 60)}); }
  await pause(1100);
 }
 // Venue photos taken from the venue's OWN official page (one named page + image per entry, listed in the config); the image must come from the same host as the page.
 const venues = [];
 for (const venue of config.official_venues ?? []) {
  try {
   const image = new URL(venue.image_url), page = new URL(venue.page_url);
   if (image.protocol !== 'https:' || page.protocol !== 'https:' || image.hostname !== page.hostname || image.username || image.port) throw Error('VENUE_PHOTO_HOST_MISMATCH');
   const response = await fetchImpl(image.href, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
   if (response.status !== 200 || !/^image\//.test(response.headers.get('content-type') ?? '')) throw Error('PHOTO_HTTP_' + response.status);
   const webp = await toLandscape(Buffer.from(await response.arrayBuffer()), run), file = `${DIR}/${sha10(webp)}.webp`;
   await writeFile(`${root}/${file}.tmp`, webp); await rename(`${root}/${file}.tmp`, `${root}/${file}`);
   venues.push({menu_id: venue.menu_id, file, width: W, height: H, bytes: webp.length, credit: venue.credit, license: venue.license, source_url: page.href, fetched_at: new Date(now).toISOString(), aiGenerated: false, status: 'ACTIVE'});
  } catch (error) { misses.push({id: venue.menu_id, reason: String(error.message).slice(0, 60)}); }
 } // Brand photos (V2-11081): one image per chain from its official page; shown for any Da Nang place whose NAME matches the brand (see lib/danang-photo-block.mjs).
 const prevLedger = await json(`${root}/${LEDGER}`).catch(() => null);
 const brands = [], sameSite = (a, b) => { const x = a.replace(/^www\./, ''), y = b.replace(/^www\./, ''); return x === y || x.endsWith('.' + y) || y.endsWith('.' + x); };
 for (const brand of config.brands ?? []) {
  try {
   if (brand.commons_file) {
    // A freely licensed Commons photo of the chain's Da Nang branch (author + licence from Commons itself).
    const q = new URLSearchParams({action: 'query', format: 'json', titles: brand.commons_file, prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '960'});
    const api = await fetchImpl('https://commons.wikimedia.org/w/api.php?' + q, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(20000)});
    const page = Object.values((await api.json()).query?.pages ?? {})[0], pick = page && pickCommons([{...page, title: brand.commons_file}], [fold(brand.commons_file).split(' ').slice(1, 3).join(' ')]);
    if (!pick) throw Error('COMMONS_FILE_NOT_USABLE');
    const photo = await fetchImpl(pick.thumb, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
    if (photo.status !== 200) throw Error('PHOTO_HTTP_' + photo.status);
    const webp = await toLandscape(Buffer.from(await photo.arrayBuffer()), run), file = `${DIR}/${sha10(webp)}.webp`;
    await writeFile(`${root}/${file}.tmp`, webp); await rename(`${root}/${file}.tmp`, `${root}/${file}`);
    brands.push({slug: brand.slug, name: brand.name, match: brand.match, file, width: W, height: H, bytes: webp.length, credit: pick.author, license: pick.license, source_url: pick.page_url, fetched_at: new Date(now).toISOString(), aiGenerated: false, status: 'ACTIVE'});
    continue;
   }
   const image = new URL(brand.image_url), page = new URL(brand.page_url);
   if (image.protocol !== 'https:' || page.protocol !== 'https:' || image.username || image.port || !(sameSite(image.hostname, page.hostname) || (brand.image_cdn && brand.image_cdn === image.hostname))) throw Error('BRAND_PHOTO_HOST_MISMATCH'); // 30/11 TDH: image_cdn = kho anh chinh thuc cua chuoi (ghi ro trong so)
   const response = await fetchImpl(image.href, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
   if (response.status !== 200 || !(/^image\//.test(response.headers.get('content-type') ?? '') || (brand.image_cdn && /octet-stream/.test(response.headers.get('content-type') ?? '')))) throw Error('PHOTO_HTTP_' + response.status);
   const webp = await toLandscape(Buffer.from(await response.arrayBuffer()), run, {contain: brand.fit !== 'cover'}), file = `${DIR}/${sha10(webp)}.webp`;
   await writeFile(`${root}/${file}.tmp`, webp); await rename(`${root}/${file}.tmp`, `${root}/${file}`);
   brands.push({slug: brand.slug, name: brand.name, match: brand.match, file, width: W, height: H, bytes: webp.length, credit: brand.credit, license: brand.license, source_url: page.href, fetched_at: new Date(now).toISOString(), aiGenerated: false, status: 'ACTIVE'});
  } catch (error) {
   misses.push({id: 'brand:' + brand.slug, reason: String(error.message).slice(0, 60)});
   // 30/11 TDH (du lieu khong bao gio te hon): loi tam thoi -> giu anh cu da tai neu cung nguon va tep con
   const prev = (prevLedger?.brands ?? []).find(b => b?.slug === brand.slug && b.file);
   if (prev) { try { await readFile(`${root}/${prev.file}`); brands.push({...prev, kept_after_error: String(error.message).slice(0, 40)}); } catch {} }
  }
 } const out = {schema: 'jayt-danang-landmark-ledger-v1', generated_at: new Date(now).toISOString(), records, venues, brands, misses};
 await writeFile(`${root}/${LEDGER}.tmp`, JSON.stringify(out, null, 1) + '\n'); await rename(`${root}/${LEDGER}.tmp`, `${root}/${LEDGER}`);
 return {landmarks: config.landmarks.length, photos: records.length, venue_photos: venues.length, brand_photos: brands.length, misses};
}

// V2-11475 (review 1/2): a 403 fails the job on its own (even when other photos succeeded); zero photos also fails.
export function landmarkJobVerdict(result) {
 const total = (result?.photos ?? 0) + (result?.venue_photos ?? 0) + (result?.brand_photos ?? 0);
 const forbidden = (result?.misses ?? []).some(m => /403/.test(String(m?.reason ?? '')));
 return {total, forbidden, tag: forbidden ? 'LANDMARK_PHOTO_HTTP_403' : total === 0 ? 'LANDMARK_PHOTO_ZERO_ROWS' : null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runLandmarkPhotoJob();
  console.log('LANDMARK_PHOTOS ' + JSON.stringify(result));
  const verdict = landmarkJobVerdict(result);
  if (verdict.tag) {
   console.error('LEO_THANG ' + verdict.tag);
   process.exitCode = 1;
  }
 } catch (error) { console.error('LEO_THANG LANDMARK_PHOTO_JOB_FAILED', error.message); process.exitCode = 1; }
}
