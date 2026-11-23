// V2-11080: self-hosted Da Nang photos with their credit, from the ledger of scripts/danang-landmark-photo-job.mjs. Pure; a record that is not ACTIVE, AI-made, or has no
// credit / https source page is dropped, and an absent ledger gives nothing (the card then shows its empty frame, never a stand-in).
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };
const clean = text => typeof text === 'string' && text.trim() && text.length <= 160 && !/[<>]/.test(text) ? text.trim() : null;
export function photoImage(record, prefix) {
 if (!record || record.status !== 'ACTIVE' || record.aiGenerated !== false || !https(record.source_url) || !clean(record.credit) || !clean(record.license) ||
  !Number.isSafeInteger(record.width) || !Number.isSafeInteger(record.height) || !new RegExp('^state/cloud/images/danang/' + prefix + '-[a-z0-9-]+\\.webp$').test(record.file ?? '')) return null;
 return {src: '/img/danang/' + record.file.split('/').pop(), width: record.width, height: record.height, credit: clean(record.credit), license: clean(record.license), source_url: record.source_url};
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
  const image = photoImage(record, 'brand'), phrases = (Array.isArray(record?.match) ? record.match : []).map(fold).filter(phrase => phrase.length >= 4);
  if (image && phrases.length) brands.push({phrases, image});
 }
 return name => {
  const text = ' ' + fold(name) + ' ';
  return brands.find(brand => brand.phrases.some(phrase => text.includes(' ' + phrase + ' ')))?.image ?? null;
 };
}