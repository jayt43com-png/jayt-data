// V2-11080: landmark photos for the Da Nang blocks from Wikimedia Commons (CC0 / Public Domain / CC BY / CC BY-SA with a named author only).
// Output: state/cloud/images/danang/<10 hex of SHA-256>.webp (480x320, <= 60 KB, served as /img/<file>) + state/cloud/images/danang-landmark-ledger.json (author, licence, source page, date).
import {readFile, writeFile, mkdir, rename, stat, utimes} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {filterCommonsImages} from '../lib/commons-media-license.mjs';
import {isAiPhotoMarker} from '../lib/danang-photo-block.mjs';
import {canonicalEventImageKey, extractEventImagesFromHtml, isAllowedEventImageUrl} from '../lib/venue-events.mjs';

const CONFIG = 'data/danang/landmark-photos.json', LEDGER = 'state/cloud/images/danang-landmark-ledger.json', DIR = 'state/cloud/images/danang', EVENTS_OUT = 'state/out/venue-events.json';
const UA = 'JayTMediaBot/1.0 (https://jayt43.com; data job)', MAX_BYTES = 60 * 1024, W = 480, H = 320, EVENT_MIN_SHORT_EDGE = 720;
const EVENT_LICENSE = 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu';
const EVENT_DEFAULT_CREDIT = 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)';
const sha10 = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 10);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const ai = value => isAiPhotoMarker(value);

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

export async function probeImageDimensions(bytes, run = magick) {
 if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
 const out = await run(['-', '-auto-orient', '-format', '%w %h\n', 'info:'], bytes);
 const text = Buffer.isBuffer(out) ? out.toString('utf8') : String(out ?? '');
 const m = text.trim().match(/^(\d+)\s+(\d+)/);
 if (!m) return null;
 const width = Number.parseInt(m[1], 10), height = Number.parseInt(m[2], 10);
 return Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 ? {width, height} : null;
}
function canonicalPostUrl(value) {
 if (typeof value !== 'string') return null;
 const raw = value.trim();
 if (!/^https:\/\/[^/?#:@\\]+(?:\/|$)/i.test(raw)) return null;
 try {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  if (host !== 'danangfantasticity.com') return null;
  return 'https://' + host + u.pathname.replace(/\/+$/, '');
 } catch { return null; }
}
function postSlug(url) {
 try {
  const segs = new URL(url).pathname.split('/').filter(Boolean);
  return segs.length ? segs[segs.length - 1] : null;
 } catch { return null; }
}
async function fetchEventCandidates(event, postsByUrl, fetchImpl) {
 if (Array.isArray(event?.photo_candidates) && event.photo_candidates.length) {
  return event.photo_candidates.filter(c => c && isAllowedEventImageUrl(c.url));
 }
 const urlKey = canonicalPostUrl(event?.source_url);
 if (urlKey && postsByUrl.has(urlKey)) {
  const post = postsByUrl.get(urlKey);
  return extractEventImagesFromHtml(post?.content?.rendered ?? post?.content ?? '');
 }
 const slug = postSlug(event?.source_url);
 if (!slug) return [];
 const apiUrl = 'https://danangfantasticity.com/wp-json/wp/v2/posts?' + new URLSearchParams({slug, _fields: 'id,link,title,content'});
 const res = await fetchImpl(apiUrl, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(20000)});
 if (res.status !== 200) throw Error('EVENT_SOURCE_HTTP_' + res.status);
 const list = await res.json();
 const posts = Array.isArray(list) ? list : [];
 const matched = posts.find(p => canonicalPostUrl(p?.link) === urlKey) ?? (posts.length === 1 && canonicalPostUrl(posts[0]?.link) && postSlug(posts[0]?.link) === slug ? posts[0] : null);
 return matched ? extractEventImagesFromHtml(matched?.content?.rendered ?? matched?.content ?? '') : [];
}
export async function syncEventPhotos({eventRows = [], prevEvents = [], root = '.', now = Date.now(), fetchImpl = globalThis.fetch, run = magick, eventPosts = null} = {}) {
 const events = [], misses = [];
 const usedKeys = new Set(), usedRawHashes = new Set(), usedFiles = new Set();
 const postsByUrl = new Map();
 for (const post of Array.isArray(eventPosts) ? eventPosts : []) {
  const k = canonicalPostUrl(post?.link);
  if (k) postsByUrl.set(k, post);
 }
 await mkdir(`${root}/${DIR}`, {recursive: true});
 for (const event of Array.isArray(eventRows) ? eventRows : []) {
  const eventId = typeof event?.id === 'string' && event.id.trim() ? event.id.trim() : null;
  const sourceUrl = canonicalPostUrl(event?.source_url) ? event.source_url : null;
  if (!eventId || !sourceUrl || isAiPhotoMarker(sourceUrl)) {
   if (eventId) misses.push({id: 'event:' + eventId, event_id: eventId, source_url: event?.source_url ?? null, reason: isAiPhotoMarker(sourceUrl) ? 'PHOTO_AI_REJECTED' : 'EVENT_SOURCE_NOT_ALLOWED'});
   continue;
  }
  const keepPrevIfTransient = async errMsg => {
   if (/403/.test(errMsg)) return false;
   const prev = (Array.isArray(prevEvents) ? prevEvents : []).find(e => e?.event_id === eventId && e.source_url === sourceUrl && e.status === 'ACTIVE' && e.aiGenerated === false && typeof e.file === 'string');
   if (!prev || isAiPhotoMarker(prev.file) || isAiPhotoMarker(prev.source_url) || isAiPhotoMarker(prev.source_image_url)) return false;
   if (!(Number.isSafeInteger(prev.source_width) && Number.isSafeInteger(prev.source_height) && Math.min(prev.source_width, prev.source_height) >= EVENT_MIN_SHORT_EDGE)) return false;
   const prevKey = prev.source_image_url ? canonicalEventImageKey(prev.source_image_url) : null;
   if (usedFiles.has(prev.file) || (prevKey && usedKeys.has(prevKey))) return false;
   try {
    await readFile(`${root}/${prev.file}`);
    usedFiles.add(prev.file);
    if (prevKey) usedKeys.add(prevKey);
    events.push({...prev, kept_after_error: errMsg.slice(0, 40)});
    return true;
   } catch { return false; }
  };
  try {
   // 13/12 M5: chạy mỗi vòng mây; ảnh đã dựng từ đúng bài, đúng ảnh ứng viên thì dùng lại, không tải lại từ nguồn
   const cu = (Array.isArray(prevEvents) ? prevEvents : []).find(e => e?.event_id === eventId && e.source_url === sourceUrl && e.status === 'ACTIVE' && e.aiGenerated === false && typeof e.file === 'string' && e.source_image_url);
   if (cu && (event.photo_candidates ?? []).some(c => c?.url === cu.source_image_url) && ![cu.file, cu.source_url, cu.source_image_url].some(isAiPhotoMarker)
    && Math.min(cu.source_width, cu.source_height) >= EVENT_MIN_SHORT_EDGE && !usedFiles.has(cu.file) && !usedKeys.has(canonicalEventImageKey(cu.source_image_url))
    && await readFile(`${root}/${cu.file}`).then(() => true, () => false)) {
    usedFiles.add(cu.file); usedKeys.add(canonicalEventImageKey(cu.source_image_url)); events.push(cu);
    continue;
   }
   const candidates = await fetchEventCandidates(event, postsByUrl, fetchImpl);
   if (!candidates.length) {
    misses.push({id: 'event:' + eventId, event_id: eventId, source_url: sourceUrl, reason: 'EVENT_PHOTO_NOT_PROVIDED'});
    continue;
   }
   let picked = null, hadBelowMin = false, hadDuplicate = false, hadAi = false, lastErr = null;
   for (const cand of candidates) {
    if (!cand || !isAllowedEventImageUrl(cand.url)) continue;
    if (isAiPhotoMarker(cand.url) || isAiPhotoMarker(cand.alt) || isAiPhotoMarker(cand.credit)) { hadAi = true; continue; }
    const imgKey = canonicalEventImageKey(cand.url);
    if (!imgKey || usedKeys.has(imgKey)) { hadDuplicate = true; continue; }
    if (Number.isSafeInteger(cand.width) && Number.isSafeInteger(cand.height) && Math.min(cand.width, cand.height) < EVENT_MIN_SHORT_EDGE) {
     hadBelowMin = true;
     continue;
    }
    let response;
    try {
     response = await fetchImpl(cand.url, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
    } catch (err) {
     const msg = String(err?.message ?? err);
     if (/403/.test(msg)) throw err;
     lastErr = msg;
     continue;
    }
    if (response.status === 403) throw Error('PHOTO_HTTP_403');
    if (typeof response.url === 'string' && response.url && !isAllowedEventImageUrl(response.url)) {
     lastErr = 'EVENT_PHOTO_REDIRECT_BLOCKED';
     continue;
    }
    if (response.status !== 200 || !/^image\//i.test(response.headers?.get?.('content-type') ?? '')) {
     lastErr = 'PHOTO_HTTP_' + response.status;
     continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const rawHash = sha256(bytes);
    if (usedRawHashes.has(rawHash)) { hadDuplicate = true; continue; }
    let dims;
    try { dims = await probeImageDimensions(bytes, run); } catch (err) {
     if (err?.code === 'ENOENT') throw err;
     lastErr = String(err?.message ?? 'EVENT_PHOTO_UNREADABLE');
     continue;
    }
    if (!dims) { lastErr = 'EVENT_PHOTO_UNREADABLE'; continue; }
    if (Math.min(dims.width, dims.height) < EVENT_MIN_SHORT_EDGE) { hadBelowMin = true; continue; }
    let webp;
    try { webp = await toLandscape(bytes, run); } catch (err) { lastErr = String(err?.message ?? err); continue; }
    const file = `${DIR}/${sha10(webp)}.webp`;
    if (usedFiles.has(file)) { hadDuplicate = true; continue; }
    await writeFile(`${root}/${file}.tmp`, webp);
    await rename(`${root}/${file}.tmp`, `${root}/${file}`);
    usedKeys.add(imgKey);
    usedRawHashes.add(rawHash);
    usedFiles.add(file);
    const credit = typeof cand.credit === 'string' && cand.credit.trim() && cand.credit.trim().length <= 80 && !/[<>]/.test(cand.credit) ? cand.credit.trim() : EVENT_DEFAULT_CREDIT;
    picked = {
     event_id: eventId,
     title: typeof event.title === 'string' ? event.title.trim().slice(0, 160) : null,
     file,
     width: W,
     height: H,
     source_width: dims.width,
     source_height: dims.height,
     source_image_url: cand.url,
     bytes: webp.length,
     credit,
     license: EVENT_LICENSE,
     source_url: sourceUrl,
     ...(cand.page_url && cand.page_url !== sourceUrl ? {image_page_url: cand.page_url} : {}), // ảnh mượn từ bài khác của CÙNG sự kiện: ghi đúng bài có ảnh
     fetched_at: new Date(now).toISOString(),
     aiGenerated: false,
     status: 'ACTIVE'
    };
    events.push(picked);
    break;
   }
   if (!picked) {
    const reason = hadBelowMin ? 'EVENT_PHOTO_BELOW_MIN_EDGE' : hadDuplicate ? 'EVENT_PHOTO_DUPLICATE' : hadAi ? 'PHOTO_AI_REJECTED' : lastErr ? String(lastErr).slice(0, 60) : 'EVENT_PHOTO_NOT_PROVIDED';
    misses.push({id: 'event:' + eventId, event_id: eventId, source_url: sourceUrl, reason});
    if (lastErr) await keepPrevIfTransient(lastErr);
   }
  } catch (error) {
   const msg = String(error?.message ?? error).slice(0, 60);
   misses.push({id: 'event:' + eventId, event_id: eventId, source_url: sourceUrl, reason: msg});
   await keepPrevIfTransient(msg);
  }
 }
 return {events, misses};
}
export async function runEventPhotoJob({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, run = magick, eventsFile = EVENTS_OUT, eventPosts = null} = {}) {
 const prevLedger = await json(`${root}/${LEDGER}`).catch(() => null);
 const eventsDoc = await json(`${root}/${eventsFile}`).catch(() => null);
 const eventRows = Array.isArray(eventsDoc?.events) ? eventsDoc.events : [];
 const {events, misses: eventMisses} = await syncEventPhotos({eventRows, prevEvents: prevLedger?.events ?? [], root, now, fetchImpl, run, eventPosts});
 const keptMisses = (Array.isArray(prevLedger?.misses) ? prevLedger.misses : []).filter(m => !String(m?.id ?? '').startsWith('event:'));
 const misses = [...keptMisses, ...eventMisses];
 const out = {
  schema: prevLedger?.schema ?? 'jayt-danang-landmark-ledger-v1',
  generated_at: new Date(now).toISOString(),
  records: Array.isArray(prevLedger?.records) ? prevLedger.records : [],
  venues: Array.isArray(prevLedger?.venues) ? prevLedger.venues : [],
  brands: Array.isArray(prevLedger?.brands) ? prevLedger.brands : [],
  events,
  misses
 };
 // giữ giờ sửa cũ của sổ: vòng mây dùng giờ này để biết 7 ngày một lần dựng lại ảnh địa danh, thương hiệu
 const gio = await stat(`${root}/${LEDGER}`).catch(() => null);
 await writeFile(`${root}/${LEDGER}.tmp`, JSON.stringify(out, null, 1) + '\n');
 await rename(`${root}/${LEDGER}.tmp`, `${root}/${LEDGER}`);
 if (gio) await utimes(`${root}/${LEDGER}`, gio.atime, gio.mtime);
 return {landmarks: out.records.length, photos: out.records.length, venue_photos: out.venues.length, brand_photos: out.brands.length, event_photos: events.length, misses};
}

export async function runLandmarkPhotoJob({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, run = magick, pause = ms => new Promise(done => setTimeout(done, ms)), eventsFile = EVENTS_OUT, eventPosts = null} = {}) {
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
 }
 const prevEventLedger = await json(`${root}/${LEDGER}`).catch(() => null);
 const eventsDoc = await json(`${root}/${eventsFile}`).catch(() => null);
 const eventRows = Array.isArray(eventsDoc?.events) ? eventsDoc.events : [];
 const {events, misses: eventMisses} = await syncEventPhotos({eventRows, prevEvents: prevEventLedger?.events ?? [], root, now, fetchImpl, run, eventPosts});
 misses.push(...eventMisses);
 const out = {schema: 'jayt-danang-landmark-ledger-v1', generated_at: new Date(now).toISOString(), records, venues, brands, events, misses};
 await writeFile(`${root}/${LEDGER}.tmp`, JSON.stringify(out, null, 1) + '\n'); await rename(`${root}/${LEDGER}.tmp`, `${root}/${LEDGER}`);
 return {landmarks: config.landmarks.length, photos: records.length, venue_photos: venues.length, brand_photos: brands.length, event_photos: events.length, misses};
}

// V2-11475 (review 1/2): a 403 fails the job on its own (even when other photos succeeded); zero photos also fails.
export function landmarkJobVerdict(result) {
 const total = (result?.photos ?? 0) + (result?.venue_photos ?? 0) + (result?.brand_photos ?? 0) + (result?.event_photos ?? 0);
 const forbidden = (result?.misses ?? []).some(m => /403/.test(String(m?.reason ?? '')));
 return {total, forbidden, tag: forbidden ? 'LANDMARK_PHOTO_HTTP_403' : total === 0 ? 'LANDMARK_PHOTO_ZERO_ROWS' : null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = process.argv.includes('--events-only') ? await runEventPhotoJob() : await runLandmarkPhotoJob();
  console.log('LANDMARK_PHOTOS ' + JSON.stringify(result));
  const verdict = landmarkJobVerdict(result);
  if (verdict.tag) {
   console.error('LEO_THANG ' + verdict.tag);
   process.exitCode = 1;
  }
 } catch (error) { console.error('LEO_THANG LANDMARK_PHOTO_JOB_FAILED', error.message); process.exitCode = 1; }
}
