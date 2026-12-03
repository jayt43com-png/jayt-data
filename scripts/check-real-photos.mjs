import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {classifyImageSrc, extractImageSource, isFakeOrAiImage, isPlaceholderImage} from './image-block-audit.mjs';

export const PHOTO_BLOCKS = Object.freeze(['deals', 'books', 'danang-places', 'danang-cinemas', 'danang-events', 'danang-coffee']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const observedAt = row => row?.observed_at ?? row?.source?.checkedAt;
const exemptionSource = row => {
 const source = extractImageSource(row);
 if (source) return source;
 if (!text(row?.source_url) || /[\s<>"'\\\u0000-\u001f\u007f]/.test(row.source_url)) return null;
 try {
  const url = new URL(row.source_url);
  return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') ? row.source_url : null;
 } catch { return null; }
};
const recorded = row => exemptionSource(row) && typeof observedAt(row) === 'string' && Number.isFinite(Date.parse(observedAt(row)));
const knownReason = value => text(value) && value.trim().length >= 3 && value.trim().length <= 160 &&
 !/[<>\r\n]|https?:\/\/|javascript:|data:/i.test(value) &&
 !/^(?:unknown|none|null|undefined|n\/a|todo|chưa rõ|chua ro|không rõ|khong ro)$/i.test(value.trim());
const failed = row => object(row) && (Boolean(row.error) ||
 [row.status, row.httpStatus, row.http_status, row.statusCode].some(value =>
  /^(?:ERROR|FAILED|FAIL|HELD|FORBIDDEN|HTTP[ _-]?[45]\d\d)$/i.test(String(value ?? '')) ||
  /^[45]\d\d$/.test(String(value ?? ''))));
const percent = (count, total) => total ? Number((100 * count / total).toFixed(2)) : null;
const blankReport = () => ({schema: 'jayt-real-photos-v1', status: 'PASS', offline: true,
 blocks: PHOTO_BLOCKS.map(block => ({block, total: 0, real: 0, exempt: 0, uncovered: 0, real_pct: null, coverage_pct: null})),
 exemptions: [], findings: []});

function imageUrl(item) {
 // media.src is what the customer sees; a fallback cannot borrow a raw image.
 if (object(item?.media) && Object.hasOwn(item.media, 'src')) return item.media.src;
 if (object(item?.image)) return item.image.src;
 if (item?.image !== null && item?.image !== undefined) return item.image;
 return item?.poster?.src ?? item?.cover ?? null;
}

// Read-only, deterministic gate. "real" means the recorded URL/source passed the
// offline contract, not that remote bytes or rights were verified again here.
// Exemptions use exact (block,id) keys, never a wildcard or a generated reason.
export function checkRealPhotos(snapshot, options = {}) {
 const report = blankReport(), exemptions = new Map();
 const finding = (block, id, reason) => report.findings.push({block, id, reason});
 if (Object.hasOwn(options, 'ledger')) {
  if (!object(options.ledger) || !Array.isArray(options.ledger.records)) finding(null, null, 'LEDGER_INVALID');
  else for (const row of options.ledger.records) {
   if (!object(row) || !PHOTO_BLOCKS.includes(row.block) || !text(row.id) ||
       !knownReason(row.reason) || !recorded(row)) {
    finding(row?.block ?? null, row?.id ?? null, 'EXEMPTION_INVALID'); continue;
   }
   const key = JSON.stringify([row.block, row.id]);
   if (exemptions.has(key)) finding(row.block, row.id, 'EXEMPTION_DUPLICATE');
   else exemptions.set(key, {...row, location: 'ledger.records'});
  }
 }
 if (!object(snapshot) || !Array.isArray(snapshot.shelves)) finding(null, null, 'SNAPSHOT_INVALID');
 if (failed(snapshot)) finding(null, null, 'SOURCE_FAILED');
 const shelves = Array.isArray(snapshot?.shelves) ? snapshot.shelves : [];
 for (const row of report.blocks) {
  const matches = shelves.filter(shelf => shelf?.id === row.block);
  if (matches.length > 1) finding(row.block, null, 'BLOCK_DUPLICATE');
  const collections = matches.map(shelf => ({items: shelf.items, location: `shelves.${row.block}`, source: shelf}));
  // books is also a public v1 output; do not let its cover bypass this gate.
  if (row.block === 'books' && Object.hasOwn(snapshot ?? {}, 'books')) {
   collections.push({items: snapshot.books, location: 'books', source: snapshot});
  }
  if (row.block === 'deals' && Object.hasOwn(snapshot ?? {}, 'listingOffers')) {
   collections.push({items: snapshot.listingOffers, location: 'listingOffers', source: snapshot});
  }
  if (['danang-places', 'danang-coffee'].includes(row.block) && Object.hasOwn(snapshot ?? {}, 'danangMenu')) {
   if (!Array.isArray(snapshot.danangMenu)) finding(row.block, null, 'MENU_ITEMS_INVALID');
   else collections.push({items: snapshot.danangMenu.filter(item => item?.shelf === row.block), location: 'danangMenu', source: snapshot});
  }
  if (row.block === 'danang-cinemas' && Object.hasOwn(snapshot ?? {}, 'movieShowtimes')) {
   if (!Array.isArray(snapshot.movieShowtimes)) finding(row.block, null, 'BLOCK_ITEMS_INVALID');
   else snapshot.movieShowtimes.forEach((cinema, cinemaIndex) => {
    if (!Array.isArray(cinema?.days)) { finding(row.block, null, 'BLOCK_ITEMS_INVALID'); return; }
    cinema.days.forEach((day, dayIndex) => collections.push({
     items: Array.isArray(day?.movies) ? day.movies.map(movie => ({...movie,
      id: text(movie?.id) ?? (text(cinema.cinema_id) && text(movie?.title) ? `${cinema.cinema_id}:${movie.title}` : null)
     })) : day?.movies,
     location: `movieShowtimes[${cinemaIndex}].days[${dayIndex}].movies`, source: cinema
    }));
   });
  }
  if (!collections.length) finding(row.block, null, 'BLOCK_MISSING');
  for (const collection of collections) {
   if (failed(collection.source)) finding(row.block, null, 'SOURCE_FAILED');
   if (!Array.isArray(collection.items)) { finding(row.block, null, 'BLOCK_ITEMS_INVALID'); continue; }
   const seen = new Set();
   for (const item of collection.items) {
    row.total++;
    const id = text(item?.id), src = imageUrl(item), errors = [];
    if (!id) errors.push('ITEM_ID_MISSING');
    else if (seen.has(id)) errors.push('ITEM_ID_DUPLICATE');
    seen.add(id);
    if (failed(item)) errors.push('SOURCE_FAILED');
    const missing = src === null || src === undefined || typeof src === 'string' && !src.trim();
    if (missing) {
     const registered = exemptions.get(JSON.stringify([row.block, id]));
     const inline = knownReason(item?.photo_reason) && recorded(item) ? {
      block: row.block, id, reason: item.photo_reason.trim(), source: exemptionSource(item),
      observed_at: observedAt(item), location: 'snapshot.photo_reason'
     } : null;
     const entry = registered ?? inline;
     if (!entry) errors.push('MISSING_PHOTO_WITHOUT_REASON');
     if (!errors.length) { row.exempt++; report.exemptions.push({...entry, item_location: collection.location}); }
    } else {
     const check = classifyImageSrc(src);
     if (!check.hop_le) errors.push(...check.ly_do);
     if (isPlaceholderImage(src, item)) errors.push('ANH_PLACEHOLDER');
     if (isFakeOrAiImage(item, src)) errors.push('ANH_GIA_AI');
     if (!extractImageSource(item)) errors.push('THIEU_NGUON_ANH');
     if (item?.media?.fallback?.active === true) errors.push('FALLBACK_ACTIVE');
     if (!errors.length) row.real++;
    }
    if (errors.length) {
     row.uncovered++;
     for (const reason of errors) finding(row.block, id, reason);
    }
   }
  }
  if (!row.total) finding(row.block, null, 'BLOCK_EMPTY');
  row.real_pct = percent(row.real, row.total);
  row.coverage_pct = percent(row.real + row.exempt, row.total);
 }
 if (report.findings.length) report.status = 'FAIL';
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let report;
 try {
  const args = process.argv.slice(2), paths = {snapshot: 'src/site-snapshot.json'};
  for (let i = 0; i < args.length; i += 2) {
   if (!['--snapshot', '--ledger'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('Usage: --snapshot <file> [--ledger <file>]');
   paths[args[i].slice(2)] = args[i + 1];
  }
  const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  report = checkRealPhotos(await json(paths.snapshot), paths.ledger ? {ledger: await json(paths.ledger)} : {});
 } catch (error) {
  report = blankReport(); report.status = 'FAIL';
  report.findings.push({block: null, id: null, reason: 'INPUT_FAILED', message: error.message});
 }
 console.log(JSON.stringify(report));
 if (report.status !== 'PASS') { console.error('LEO_THANG CHECK_REAL_PHOTOS_FAILED'); process.exitCode = 1; }
}
