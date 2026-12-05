// V2-11080: self-hosted Da Nang photos with their credit, from the ledger of scripts/danang-landmark-photo-job.mjs. Pure; a record that is not ACTIVE, AI-made, or has no
// credit / https source page is dropped, and an absent ledger gives nothing (the card then shows its empty frame, never a stand-in).
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };
const clean = text => typeof text === 'string' && text.trim() && text.length <= 160 && !/[<>]/.test(text) ? text.trim() : null;
const cleanReason = text => typeof text === 'string' && text.trim().length >= 3 && text.trim().length <= 160 && !/[<>\r\n]|https?:\/\/|javascript:|data:/i.test(text) ? text.trim() : null;
const AI_MARKER = /ai[ _-]*generated|generated[ _-]*by[ _-]*ai|midjourney|dall[ _-]?e|stable[ _-]?diffusion|ảnh[ _-]*ai/i;
export const isAiPhotoMarker = value => typeof value === 'string' && AI_MARKER.test(value);
export const DANANG_PHOTO_REASONS = Object.freeze({
 UNAVAILABLE_IN_LEDGER: 'PHOTO_UNAVAILABLE_IN_LEDGER',
 AI_REJECTED: 'PHOTO_AI_REJECTED',
 EVENT_NOT_PROVIDED: 'EVENT_PHOTO_NOT_PROVIDED',
 EVENT_UNVERIFIED: 'EVENT_PHOTO_UNVERIFIED',
 CINEMA_NOT_PROVIDED: 'CINEMA_POSTER_NOT_PROVIDED',
 CINEMA_UNVERIFIED: 'CINEMA_POSTER_UNVERIFIED'
});
// V2-11475 (review 1/2): a record whose file name or source/page URL carries an AI marker is never shown, even when aiGenerated is false.
export const hasAiPhotoMarker = record => [record?.file, record?.source_url, record?.page_url].some(isAiPhotoMarker);
export function photoImage(record, prefix) {
 if (!record || hasAiPhotoMarker(record) || record.status !== 'ACTIVE' || record.aiGenerated !== false || !https(record.source_url) || !clean(record.credit) || !clean(record.license) ||
  !Number.isSafeInteger(record.width) || !Number.isSafeInteger(record.height) || !/^state\/cloud\/images\/danang\/[a-f0-9]{10}\.webp$/.test(record.file ?? '')) return null;
 return {src: '/img/' + record.file.split('/').pop(), width: record.width, height: record.height, credit: clean(record.credit), license: clean(record.license), source_url: record.source_url};
}
export function danangLandmarksBlock(ledger) {
 const out = [];
 for (const record of Array.isArray(ledger?.records) ? ledger.records : []) {
  const image = photoImage(record, 'landmark'), name = clean(record?.name);
  if (image && name && /^[a-z0-9-]+$/.test(record.id ?? '')) out.push({id: record.id, name, image});
 }
 return out.slice(0, 16);
}
export const venueImages = ledger => new Map((Array.isArray(ledger?.venues) ? ledger.venues : []).map(record => [record?.menu_id, photoImage(record, 'venue')]).filter(([, image]) => image));

// V2-11081: a place that is a branch of a known chain shows the chain's official image (Chairman 23/11: the brand is enough, the exact branch is not required).
// Matching is on the folded NAME only, whole words; a ledger entry lists its own `match` phrases. No match -> no image (the UI shows its empty frame).
const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function brandMatcher(ledger) {
 const brands = [];
 for (const record of Array.isArray(ledger?.brands) ? ledger.brands : []) {
  const image = photoImage(record, 'brand'), phrases = (Array.isArray(record?.match) ? record.match : []).map(fold).filter(phrase => phrase.length >= 3); // 05/12 TDH: 3 ky tu de "kfc" khop (nguyen tu, ca tu); 2 ky tu van bo
  if (image && phrases.length) brands.push({phrases, image});
 }
 return name => {
  const text = ' ' + fold(name) + ' ';
  return brands.find(brand => brand.phrases.some(phrase => text.includes(' ' + phrase + ' ')))?.image ?? null;
 };
}

// V2-11475: transparent ledger reason when a Da Nang card has no verified real photo (never invents an image or uses AI).
export function danangLedgerReasons(ledger) {
 const reasons = {};
 for (const row of Array.isArray(ledger?.records) ? ledger.records : []) {
  if (!row || typeof row.venue_id !== 'string' || !row.venue_id.trim()) continue;
  if (row.aiGenerated === true || hasAiPhotoMarker(row)) {
   reasons[row.venue_id] = DANANG_PHOTO_REASONS.AI_REJECTED;
   continue;
  }
  const explicit = cleanReason(row.reason);
  if (explicit && row.status !== 'ACTIVE') reasons[row.venue_id] = explicit;
 }
 return reasons;
}

export function danangPhotoReason({shelfId, venueId, ledgerReasons, raw} = {}) {
 if (shelfId === 'danang-places' || shelfId === 'danang-coffee') {
  const mapped = venueId && ledgerReasons ? cleanReason(ledgerReasons[venueId]) : null;
  return mapped ?? DANANG_PHOTO_REASONS.UNAVAILABLE_IN_LEDGER;
 }
 if (shelfId === 'danang-events') {
  const rawImg = raw?.image_url ?? raw?.imageUrl ?? raw?.image;
  if (raw?.aiGenerated === true || isAiPhotoMarker(rawImg)) return DANANG_PHOTO_REASONS.AI_REJECTED;
  if (typeof rawImg === 'string' && rawImg.trim()) return DANANG_PHOTO_REASONS.EVENT_UNVERIFIED;
  return DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED;
 }
 if (shelfId === 'danang-cinemas') {
  const rawImg = raw?.poster ?? raw?.image_url ?? raw?.imageUrl ?? raw?.image;
  if (raw?.aiGenerated === true || isAiPhotoMarker(rawImg)) return DANANG_PHOTO_REASONS.AI_REJECTED;
  if (typeof rawImg === 'string' && rawImg.trim()) return DANANG_PHOTO_REASONS.CINEMA_UNVERIFIED;
  return DANANG_PHOTO_REASONS.CINEMA_NOT_PROVIDED;
 }
 return DANANG_PHOTO_REASONS.UNAVAILABLE_IN_LEDGER;
}

export function danangMenuPhotoReason(row, landmarkLedger) {
 const id = row?.id;
 const venues = Array.isArray(landmarkLedger?.venues) ? landmarkLedger.venues : [];
 const match = venues.find(v => v?.menu_id === id);
 if (match && (match.aiGenerated === true || hasAiPhotoMarker(match))) {
  return DANANG_PHOTO_REASONS.AI_REJECTED;
 }
 const misses = Array.isArray(landmarkLedger?.misses) ? landmarkLedger.misses : [];
 const miss = misses.find(m => m?.id === id);
 return cleanReason(miss?.reason) ?? DANANG_PHOTO_REASONS.UNAVAILABLE_IN_LEDGER;
}

const validRealPhotoUrl = value => typeof value === 'string' && !isAiPhotoMarker(value) &&
 (/^\/(?!\/)[A-Za-z0-9_./-]+\.(?:webp|jpe?g|png|avif)$/i.test(value) ||
  /^https:\/\/[^\s<>"'\\]+\.(?:webp|jpe?g|png|avif)(?:[?#][^\s<>"'\\]*)?$/i.test(value));

export function danangPhotoCoverage(snapshot) {
 const shelfIds = ['danang-places', 'danang-coffee', 'danang-events', 'danang-cinemas'];
 const by_block = {};
 let total = 0, with_photo = 0, with_reason = 0, uncovered = 0;
 const record = (block, hasPhoto, hasReason) => {
  by_block[block] ??= {total: 0, with_photo: 0, with_reason: 0, uncovered: 0};
  by_block[block].total++;
  total++;
  if (hasPhoto) { by_block[block].with_photo++; with_photo++; }
  else if (hasReason) { by_block[block].with_reason++; with_reason++; }
  else { by_block[block].uncovered++; uncovered++; }
 };
 for (const shelfId of shelfIds) {
  const shelf = (Array.isArray(snapshot?.shelves) ? snapshot.shelves : []).find(s => s?.id === shelfId);
  for (const item of Array.isArray(shelf?.items) ? shelf.items : []) {
   const src = item?.media?.src ?? item?.image;
   record(shelfId, validRealPhotoUrl(src), Boolean(cleanReason(item?.photo_reason)));
  }
 }
 for (const row of Array.isArray(snapshot?.danangMenu) ? snapshot.danangMenu : []) {
  record('danangMenu', validRealPhotoUrl(row?.image?.src), Boolean(cleanReason(row?.photo_reason)));
 }
 for (const row of Array.isArray(snapshot?.danangLandmarks) ? snapshot.danangLandmarks : []) {
  record('danangLandmarks', validRealPhotoUrl(row?.image?.src), Boolean(cleanReason(row?.photo_reason)));
 }
 return {
  total,
  with_photo,
  with_reason,
  uncovered,
  coverage_pct: total > 0 ? Number((((with_photo + with_reason) / total) * 100).toFixed(2)) : null,
  by_block
 };
}
