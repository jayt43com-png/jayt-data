import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, extname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {aiName} from '../lib/image-auto-gate.mjs';

export const IMAGE_BLOCKS = Object.freeze([
 Object.freeze({khoi: 'quan', ten_khoi: 'Quán', shelves: ['danang-places', 'danang-coffee'], extraKey: 'danangMenu'}),
 Object.freeze({khoi: 'su_kien', ten_khoi: 'Sự kiện', shelves: ['danang-events']}),
 Object.freeze({khoi: 'phim', ten_khoi: 'Phim', shelves: ['danang-cinemas'], extraKey: 'movieShowtimes'}),
 Object.freeze({khoi: 'dia_danh', ten_khoi: 'Địa danh', shelves: ['danang-landmarks'], extraKey: 'danangLandmarks'}),
 Object.freeze({khoi: 'deal', ten_khoi: 'Deal', shelves: ['deals'], extraKey: 'listingOffers'}),
 Object.freeze({khoi: 'sach', ten_khoi: 'Sách', shelves: ['books'], extraKey: 'books'})
]);

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);

export const REASON_CODES = Object.freeze([
 'SRC_THIEU',
 'SRC_RONG',
 'SRC_SAI_DINH_DANG',
 'DUOI_KHONG_PHAI_ANH',
 'TRUNG_ANH'
]);

export const REASON_LABELS = Object.freeze({
 SRC_THIEU: 'Thiếu đường dẫn ảnh (src null hoặc không có)',
 SRC_RONG: 'Đường dẫn ảnh rỗng',
 SRC_SAI_DINH_DANG: 'Đường dẫn ảnh sai định dạng hoặc giao thức không hợp lệ',
 DUOI_KHONG_PHAI_ANH: 'Đuôi đường dẫn không phải tệp ảnh hợp lệ (.jpg/.jpeg/.png/.webp/.avif)',
 TRUNG_ANH: 'Ảnh bị trùng lặp giữa nhiều mục'
});

export const REAL_IMAGE_REASON_CODES = Object.freeze([
 'SRC_RONG',
 'SRC_SAI_DINH_DANG',
 'DUOI_KHONG_PHAI_ANH',
 'ANH_GIA_AI',
 'ANH_PLACEHOLDER',
 'THIEU_NGUON_ANH',
 'KHUYET_ANH_THIEU_LY_DO',
 'TRUNG_ANH'
]);

export const REAL_IMAGE_REASON_LABELS = Object.freeze({
 ...REASON_LABELS,
 ANH_GIA_AI: 'Ảnh bị chặn vì có dấu hiệu ảnh AI hoặc ảnh giả',
 ANH_PLACEHOLDER: 'Ảnh bị chặn vì là ảnh giữ chỗ (placeholder/default/no-image)',
 THIEU_NGUON_ANH: 'Ảnh không rõ nguồn gốc hoặc thiếu thông tin nguồn ảnh thật',
 KHUYET_ANH_THIEU_LY_DO: 'Khuyết ảnh nhưng không ghi lý do rõ ràng'
});

const EXTRA_AI_MARKER = /\b(?:c2pa|jumbf|trainedalgorithmicmedia|compositewithtrainedalgorithmicmedia|firefly|imagen|synthetic[ _-]?image|ai[ _-]?art)\b|(?:tạo|tạo ra|sinh)\s+bởi\s+AI|trí tuệ nhân tạo/iu;
const PLACEHOLDER_HOSTS = new Set([
 'via.placeholder.com',
 'placeholder.com',
 'placehold.co',
 'placehold.it',
 'dummyimage.com',
 'picsum.photos',
 'lorempixel.com',
 'placekitten.com',
 'fakeimg.pl'
]);
const PLACEHOLDER_PATH = /(?:^|[/_.-])(?:placeholder|no[-_]?image|default[-_]?(?:image|img|avatar|thumb|photo|cover|poster)|blank|empty[-_]?state|coming[-_]?soon|sample[-_]?(?:image|img|photo)|dummy[-_]?(?:image|img)|missing[-_]?(?:image|img|photo)|image[-_]?not[-_]?found)(?:$|[/_.-])/i;
const UNKNOWN_SOURCE = /^(?:unknown|none|n\/a|null|undefined|chưa rõ|chua ro|không rõ|khong ro|chưa có nguồn|chua co nguon|chưa có|chua co|auto|generated|ai)$/i;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

function isSafeHttpsUrl(value) {
 if (typeof value !== 'string' || !value.trim() || /[\s<>"'\\\u0000-\u001f\u007f]/.test(value)) return false;
 try {
  const parsed = new URL(value);
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password && Boolean(parsed.hostname) && parsed.hostname.includes('.');
 } catch {
  return false;
 }
}

function decodeSafely(value) {
 try { return decodeURIComponent(value); } catch { return value; }
}

export function isFakeOrAiImage(item, rawSrc) {
 if (item?.aiGenerated === true || item?.image?.aiGenerated === true ||
     item?.media?.aiGenerated === true || item?.poster?.aiGenerated === true) {
  return true;
 }
 const signals = [
  rawSrc,
  isPlainObject(item?.image) ? item.image.credit : null,
  isPlainObject(item?.image) ? item.image.source : null,
  isPlainObject(item?.image) ? item.image.source_url : null,
  isPlainObject(item?.poster) ? item.poster.credit : null,
  isPlainObject(item?.photo_credit) ? item.photo_credit.source_url : null,
  isPlainObject(item?.photo_credit) ? item.photo_credit.page_url : null,
  typeof item?.image_source === 'string' ? item.image_source : item?.image_source?.source ?? item?.image_source?.label ?? null,
  typeof item?.imageSource === 'string' ? item.imageSource : item?.imageSource?.source ?? item?.imageSource?.label ?? null
 ].filter(value => typeof value === 'string' && value.trim());
 for (const signal of signals) {
  const normalized = signal.normalize('NFC');
  const decoded = decodeSafely(normalized).normalize('NFC');
  if (aiName(normalized) || aiName(decoded) || EXTRA_AI_MARKER.test(normalized) || EXTRA_AI_MARKER.test(decoded)) {
   return true;
  }
 }
 return false;
}

export function isPlaceholderImage(rawSrc, item = null) {
 if (item?.image?.placeholder === true || item?.image?.isPlaceholder === true ||
     item?.media?.placeholder === true || item?.media?.isPlaceholder === true) {
  return true;
 }
 if (typeof rawSrc !== 'string' || !rawSrc.trim()) return false;
 const decoded = decodeSafely(rawSrc);
 if (rawSrc.startsWith('/')) {
  const pathname = decoded.split(/[?#]/)[0];
  return PLACEHOLDER_PATH.test(pathname);
 }
 try {
  const parsed = new URL(rawSrc);
  const host = parsed.hostname.toLowerCase();
  if (PLACEHOLDER_HOSTS.has(host)) return true;
  return PLACEHOLDER_PATH.test(decodeSafely(parsed.pathname));
 } catch {
  return PLACEHOLDER_PATH.test(decoded);
 }
}

export function extractImageSource(item) {
 if (!isPlainObject(item)) return null;
 const validLabel = value => {
  const text = nonEmptyString(value);
  return text && !UNKNOWN_SOURCE.test(text) ? text : null;
 };
 if (isPlainObject(item.photo_credit) && isSafeHttpsUrl(item.photo_credit.source_url) && isSafeHttpsUrl(item.photo_credit.page_url)) {
  return item.photo_credit.source_url;
 }
 if (isPlainObject(item.image)) {
  if (isSafeHttpsUrl(item.image.source_url) && (validLabel(item.image.credit) || validLabel(item.image.license))) {
   return item.image.source_url;
  }
  const imgSrc = validLabel(item.image.source);
  if (imgSrc) return imgSrc;
 }
 if (isPlainObject(item.poster)) {
  const credit = validLabel(item.poster.credit);
  if (credit) return credit;
 }
 if (isPlainObject(item.posterSource) && validLabel(item.posterSource.registryId) && validIso(item.posterSource.checkedAt)) {
  return `registry:${item.posterSource.registryId.trim()}`;
 }
 for (const key of ['image_source', 'imageSource']) {
  const candidate = item[key];
  if (typeof candidate === 'string') {
   const label = validLabel(candidate);
   if (label) return label;
  } else if (isPlainObject(candidate)) {
   if (isSafeHttpsUrl(candidate.source_url)) return candidate.source_url;
   const label = validLabel(candidate.source ?? candidate.label);
   if (label) return label;
  }
 }
 if (isPlainObject(item.source)) {
  const label = validLabel(item.source.label);
  if (label && validIso(item.source.checkedAt)) return label;
 } else if (typeof item.source === 'string') {
  const label = validLabel(item.source);
  if (label && validIso(item.observed_at)) return label;
 }
 return null;
}

export function extractMissingImageReason(item) {
 if (!isPlainObject(item)) return null;
 const candidates = [
  item.photo_reason,
  item.image_missing_reason,
  item.missing_image_reason,
  item.ly_do_khuyet_anh,
  item.photo_missing_reason,
  item.media?.fallback?.reason
 ];
 for (const candidate of candidates) {
  const text = nonEmptyString(candidate);
  if (text && !UNKNOWN_SOURCE.test(text)) return text;
 }
 return null;
}

function emptyReasonCounts() {
 return {
  SRC_THIEU: 0,
  SRC_RONG: 0,
  SRC_SAI_DINH_DANG: 0,
  DUOI_KHONG_PHAI_ANH: 0,
  TRUNG_ANH: 0
 };
}

function validIso(value) {
 return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

function extractItemSrc(item, fallbackCover) {
 if (isPlainObject(item?.media) && Object.hasOwn(item.media, 'src') && item.media.src !== null && item.media.src !== undefined) {
  return item.media.src;
 }
 if (isPlainObject(item?.image) && Object.hasOwn(item.image, 'src') && item.image.src !== null && item.image.src !== undefined) {
  return item.image.src;
 }
 if (item?.image !== null && item?.image !== undefined && !isPlainObject(item.image)) {
  return item.image;
 }
 if (isPlainObject(item?.poster) && Object.hasOwn(item.poster, 'src') && item.poster.src !== null && item.poster.src !== undefined) {
  return item.poster.src;
 }
 if (item?.cover !== null && item?.cover !== undefined) {
  return item.cover;
 }
 if (fallbackCover !== null && fallbackCover !== undefined) {
  return fallbackCover;
 }
 return null;
}

export function classifyImageSrc(rawSrc) {
 if (rawSrc === null || rawSrc === undefined) {
  return {hop_le: false, normalized_src: null, ly_do: ['SRC_THIEU']};
 }
 if (typeof rawSrc !== 'string') {
  return {hop_le: false, normalized_src: null, ly_do: ['SRC_SAI_DINH_DANG']};
 }
 if (rawSrc.trim() === '') {
  return {hop_le: false, normalized_src: null, ly_do: ['SRC_RONG']};
 }
 if (/[\s<>"'\\\u0000-\u001f\u007f]/.test(rawSrc)) {
  return {hop_le: false, normalized_src: null, ly_do: ['SRC_SAI_DINH_DANG']};
 }

 let pathname = '';
 let normalized = '';
 if (rawSrc.startsWith('/')) {
  if (rawSrc.startsWith('//') || /(?:^|\/)\.\.(?:\/|$)/.test(rawSrc.split(/[?#]/)[0])) {
   return {hop_le: false, normalized_src: null, ly_do: ['SRC_SAI_DINH_DANG']};
  }
  pathname = rawSrc.split(/[?#]/)[0];
  normalized = rawSrc.split('#')[0];
 } else {
  let parsed;
  try {
   parsed = new URL(rawSrc);
  } catch {
   return {hop_le: false, normalized_src: null, ly_do: ['SRC_SAI_DINH_DANG']};
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname || !parsed.hostname.includes('.')) {
   return {hop_le: false, normalized_src: null, ly_do: ['SRC_SAI_DINH_DANG']};
  }
  pathname = parsed.pathname;
  normalized = `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}${parsed.search}`;
 }

 const ext = extname(pathname).toLowerCase();
 if (!IMAGE_EXTENSIONS.has(ext)) {
  return {hop_le: false, normalized_src: null, ly_do: ['DUOI_KHONG_PHAI_ANH']};
 }
 return {hop_le: true, normalized_src: normalized, ly_do: []};
}

function collectBlockEntries(snapshot) {
 if (!isPlainObject(snapshot) || !Array.isArray(snapshot.shelves)) {
  throw Error('IMAGE_BLOCK_AUDIT_SNAPSHOT_INVALID');
 }
 const shelvesById = new Map();
 for (const shelf of snapshot.shelves) {
  if (!isPlainObject(shelf) || typeof shelf.id !== 'string' || !Array.isArray(shelf.items)) {
   throw Error('IMAGE_BLOCK_AUDIT_ITEMS_INVALID');
  }
  if (!shelvesById.has(shelf.id)) shelvesById.set(shelf.id, []);
  shelvesById.get(shelf.id).push(shelf);
 }

 const topBooksById = new Map();
 if (Array.isArray(snapshot.books)) {
  for (const book of snapshot.books) {
   if (isPlainObject(book) && typeof book.id === 'string' && book.id.trim()) {
    topBooksById.set(book.id, book);
   }
  }
 }

 const entriesByBlock = new Map(IMAGE_BLOCKS.map(block => [block.khoi, []]));
 const seenBookIds = new Set();

 for (const block of IMAGE_BLOCKS) {
  const target = entriesByBlock.get(block.khoi);
  for (const shelfId of block.shelves) {
   for (const shelf of shelvesById.get(shelfId) ?? []) {
    shelf.items.forEach((item, index) => {
     const id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : `${shelfId}#${index + 1}`;
     const title = typeof item?.title === 'string' && item.title.trim() ? item.title.trim() : id;
     let fallbackCover;
     let bookRecord = null;
     if (block.khoi === 'sach' && topBooksById.has(id)) {
      seenBookIds.add(id);
      bookRecord = topBooksById.get(id);
      fallbackCover = bookRecord.cover;
     }
     target.push({
      khoi: block.khoi,
      ten_khoi: block.ten_khoi,
      nguon_khoi: `shelves.${shelfId}`,
      id,
      title,
      src: extractItemSrc(item, fallbackCover),
      da_co_fallback: item?.media?.fallback?.active === true,
      raw: bookRecord ? {...item, cover: item?.cover ?? bookRecord.cover, source: item?.source ?? bookRecord.source, observed_at: item?.observed_at ?? bookRecord.observed_at} : item
     });
    });
   }
  }

  if (block.extraKey === 'danangMenu' && Array.isArray(snapshot.danangMenu)) {
   snapshot.danangMenu.forEach((row, index) => {
    const id = typeof row?.id === 'string' && row.id.trim() ? row.id.trim() : `danangMenu#${index + 1}`;
    const title = typeof row?.name === 'string' && row.name.trim() ? row.name.trim() : id;
    target.push({
     khoi: block.khoi,
     ten_khoi: block.ten_khoi,
     nguon_khoi: 'danangMenu',
     id,
     title,
     src: extractItemSrc(row),
     da_co_fallback: false,
     raw: row
    });
   });
  }

  if (block.extraKey === 'movieShowtimes' && Array.isArray(snapshot.movieShowtimes)) {
   const seenMovies = new Set();
   snapshot.movieShowtimes.forEach((cinema, cIndex) => {
    const cinemaId = typeof cinema?.cinema_id === 'string' && cinema.cinema_id.trim() ? cinema.cinema_id.trim() : `cinema#${cIndex + 1}`;
    for (const day of Array.isArray(cinema?.days) ? cinema.days : []) {
     for (const movie of Array.isArray(day?.movies) ? day.movies : []) {
      const title = typeof movie?.title === 'string' && movie.title.trim() ? movie.title.trim() : 'unknown';
      const dedupeKey = `${cinemaId}:${title.toLowerCase()}`;
      if (seenMovies.has(dedupeKey)) continue;
      seenMovies.add(dedupeKey);
      target.push({
       khoi: block.khoi,
       ten_khoi: block.ten_khoi,
       nguon_khoi: 'movieShowtimes',
       id: `${cinemaId}:${title}`,
       title,
       src: extractItemSrc(movie),
       da_co_fallback: false,
       raw: movie
      });
     }
    }
   });
  }

  if (block.extraKey === 'danangLandmarks' && Array.isArray(snapshot.danangLandmarks)) {
   snapshot.danangLandmarks.forEach((row, index) => {
    const id = typeof row?.id === 'string' && row.id.trim() ? row.id.trim() : `danangLandmarks#${index + 1}`;
    const title = typeof row?.name === 'string' && row.name.trim() ? row.name.trim() : id;
    target.push({
     khoi: block.khoi,
     ten_khoi: block.ten_khoi,
     nguon_khoi: 'danangLandmarks',
     id,
     title,
     src: extractItemSrc(row),
     da_co_fallback: false,
     raw: row
    });
   });
  }

  if (block.extraKey === 'listingOffers' && Array.isArray(snapshot.listingOffers)) {
   snapshot.listingOffers.forEach((row, index) => {
    const id = typeof row?.id === 'string' && row.id.trim() ? row.id.trim() : `listingOffers#${index + 1}`;
    const title = typeof row?.title === 'string' && row.title.trim() ? row.title.trim() : id;
    target.push({
     khoi: block.khoi,
     ten_khoi: block.ten_khoi,
     nguon_khoi: 'listingOffers',
     id,
     title,
     src: extractItemSrc(row),
     da_co_fallback: false,
     raw: row
    });
   });
  }

  if (block.extraKey === 'books' && Array.isArray(snapshot.books)) {
   snapshot.books.forEach((book, index) => {
    const id = typeof book?.id === 'string' && book.id.trim() ? book.id.trim() : `books#${index + 1}`;
    if (seenBookIds.has(id)) return;
    const title = typeof book?.title === 'string' && book.title.trim() ? book.title.trim() : id;
    target.push({
     khoi: block.khoi,
     ten_khoi: block.ten_khoi,
     nguon_khoi: 'books',
     id,
     title,
     src: extractItemSrc(book),
     da_co_fallback: false,
     raw: book
    });
   });
  }
 }

 return entriesByBlock;
}

export function auditImageBlocks(snapshot, {source = 'inline-snapshot', observedAt, now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
  throw Error('IMAGE_BLOCK_AUDIT_CLOCK_INVALID');
 }
 const generatedAt = new Date(now).toISOString();
 const resolvedObservedAt = validIso(observedAt) ?? validIso(snapshot?.generatedAt) ?? generatedAt;
 const entriesByBlock = collectBlockEntries(snapshot);

 const evaluated = [];
 const byNormalizedSrc = new Map();

 for (const block of IMAGE_BLOCKS) {
  for (const entry of entriesByBlock.get(block.khoi)) {
   const check = classifyImageSrc(entry.src);
   const record = {
    ...entry,
    normalized_src: check.normalized_src,
    ly_do: [...check.ly_do],
    trung_voi: []
   };
   evaluated.push(record);
   if (check.normalized_src) {
    if (!byNormalizedSrc.has(check.normalized_src)) byNormalizedSrc.set(check.normalized_src, []);
    byNormalizedSrc.get(check.normalized_src).push(record);
   }
  }
 }

 const anhTrung = [];
 for (const [src, group] of [...byNormalizedSrc.entries()].sort((a, b) => compareText(a[0], b[0]))) {
  if (group.length < 2) continue;
  const members = group.map(item => ({khoi: item.khoi, id: item.id, title: item.title}));
  anhTrung.push({src, so_muc: group.length, cac_muc: members});
  for (const item of group) {
   item.ly_do.push('TRUNG_ANH');
   item.trung_voi = group
    .filter(other => other !== item)
    .map(other => `${other.khoi}:${other.id}`)
    .sort(compareText);
  }
 }

 const totalReasonCounts = emptyReasonCounts();
 let totalItems = 0;
 let totalValid = 0;
 const theoKhoi = [];
 const danhSachCanXuLy = [];

 for (const block of IMAGE_BLOCKS) {
  const items = evaluated.filter(item => item.khoi === block.khoi);
  const demLoi = emptyReasonCounts();
  let validCount = 0;
  for (const item of items) {
   if (item.ly_do.length === 0) {
    validCount++;
    continue;
   }
   for (const code of item.ly_do) {
    demLoi[code]++;
    totalReasonCounts[code]++;
   }
   const onlyMissingWithFallback = item.ly_do.length === 1 && item.ly_do[0] === 'SRC_THIEU' && item.da_co_fallback;
   danhSachCanXuLy.push({
    khoi: item.khoi,
    ten_khoi: item.ten_khoi,
    nguon_khoi: item.nguon_khoi,
    id: item.id,
    title: item.title,
    src: item.src,
    ly_do: item.ly_do,
    mo_ta_ly_do: item.ly_do.map(code => REASON_LABELS[code] ?? code).join('; '),
    hanh_dong: onlyMissingWithFallback ? 'can_ghi_ly_do' : 'can_thay',
    da_co_fallback: item.da_co_fallback,
    trung_voi: item.trung_voi,
    source,
    observed_at: resolvedObservedAt
   });
  }
  const tongMuc = items.length;
  const soMucLoi = tongMuc - validCount;
  totalItems += tongMuc;
  totalValid += validCount;
  theoKhoi.push({
   khoi: block.khoi,
   ten_khoi: block.ten_khoi,
   tong_muc: tongMuc,
   co_anh_hop_le: validCount,
   so_muc_loi: soMucLoi,
   ti_le_co_anh_pct: tongMuc > 0 ? Number(((validCount / tongMuc) * 100).toFixed(2)) : null,
   dem_loi: demLoi
  });
 }

 return {
  schema: 'jayt-image-block-audit-v1',
  source,
  observed_at: resolvedObservedAt,
  generated_at: generatedAt,
  tong_quan: {
   tong_muc: totalItems,
   co_anh_hop_le: totalValid,
   so_muc_loi: totalItems - totalValid,
   ti_le_co_anh_pct: totalItems > 0 ? Number(((totalValid / totalItems) * 100).toFixed(2)) : null,
   so_nhom_trung_anh: anhTrung.length,
   dem_loi: totalReasonCounts
  },
  theo_khoi: theoKhoi,
  anh_trung: anhTrung,
  danh_sach_can_xu_ly: danhSachCanXuLy
 };
}

function emptyRealReasonCounts() {
 return Object.fromEntries(REAL_IMAGE_REASON_CODES.map(code => [code, 0]));
}

export function auditRealImageCoverage(snapshot, {source = 'inline-snapshot', observedAt, now = Date.now(), checkDuplicates = true} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
  throw Error('IMAGE_BLOCK_AUDIT_CLOCK_INVALID');
 }
 const generatedAt = new Date(now).toISOString();
 const resolvedObservedAt = validIso(observedAt) ?? validIso(snapshot?.generatedAt) ?? generatedAt;
 const entriesByBlock = collectBlockEntries(snapshot);

 const evaluated = [];
 const byNormalizedSrc = new Map();

 for (const block of IMAGE_BLOCKS) {
  for (const entry of entriesByBlock.get(block.khoi)) {
   const raw = entry.raw ?? null;
   const missingReason = extractMissingImageReason(raw);
   const imageSource = extractImageSource(raw);
   const violations = [];
   let normalizedSrc = null;
   let status = 'VI_PHAM';

   if (entry.src === null || entry.src === undefined) {
    if (missingReason) {
     status = 'KHUYET_ANH_CO_LY_DO';
    } else {
     violations.push('KHUYET_ANH_THIEU_LY_DO');
    }
   } else {
    const check = classifyImageSrc(entry.src);
    normalizedSrc = check.normalized_src;
    if (!check.hop_le) violations.push(...check.ly_do);
    if (isFakeOrAiImage(raw, entry.src)) violations.push('ANH_GIA_AI');
    if (isPlaceholderImage(entry.src, raw)) violations.push('ANH_PLACEHOLDER');
    if (!imageSource) violations.push('THIEU_NGUON_ANH');
    if (violations.length === 0) status = 'ANH_THAT_HOP_LE';
   }

   const record = {
    khoi: entry.khoi,
    ten_khoi: entry.ten_khoi,
    nguon_khoi: entry.nguon_khoi,
    id: entry.id,
    title: entry.title,
    src: entry.src,
    normalized_src: normalizedSrc,
    nguon_anh: imageSource,
    ly_do_khuyet_anh: missingReason,
    trang_thai: status,
    ly_do: violations,
    trung_voi: []
   };
   evaluated.push(record);
   if (checkDuplicates && normalizedSrc) {
    if (!byNormalizedSrc.has(normalizedSrc)) byNormalizedSrc.set(normalizedSrc, []);
    byNormalizedSrc.get(normalizedSrc).push(record);
   }
  }
 }

 const anhTrung = [];
 if (checkDuplicates) {
  for (const [src, group] of [...byNormalizedSrc.entries()].sort((a, b) => compareText(a[0], b[0]))) {
   if (group.length < 2) continue;
   anhTrung.push({src, so_muc: group.length, cac_muc: group.map(item => ({khoi: item.khoi, id: item.id, title: item.title}))});
   for (const item of group) {
    item.ly_do.push('TRUNG_ANH');
    item.trang_thai = 'VI_PHAM';
    item.trung_voi = group
     .filter(other => other !== item)
     .map(other => `${other.khoi}:${other.id}`)
     .sort(compareText);
   }
  }
 }

 const totalReasonCounts = emptyRealReasonCounts();
 let totalItems = 0;
 let totalReal = 0;
 let totalMissingWithReason = 0;
 let totalViolations = 0;
 const theoKhoi = [];
 const danhSachViPham = [];

 for (const block of IMAGE_BLOCKS) {
  const items = evaluated.filter(item => item.khoi === block.khoi);
  const demLoi = emptyRealReasonCounts();
  let realCount = 0;
  let missingWithReasonCount = 0;
  let violationCount = 0;

  for (const item of items) {
   if (item.trang_thai === 'ANH_THAT_HOP_LE') {
    realCount++;
   } else if (item.trang_thai === 'KHUYET_ANH_CO_LY_DO') {
    missingWithReasonCount++;
   } else {
    violationCount++;
    for (const code of item.ly_do) {
     demLoi[code]++;
     totalReasonCounts[code]++;
    }
    danhSachViPham.push({
     khoi: item.khoi,
     ten_khoi: item.ten_khoi,
     nguon_khoi: item.nguon_khoi,
     id: item.id,
     title: item.title,
     src: item.src,
     nguon_anh: item.nguon_anh,
     ly_do_khuyet_anh: item.ly_do_khuyet_anh,
     ly_do: item.ly_do,
     mo_ta_ly_do: item.ly_do.map(code => REAL_IMAGE_REASON_LABELS[code] ?? code).join('; '),
     trung_voi: item.trung_voi,
     source,
     observed_at: resolvedObservedAt
    });
   }
  }

  const tongMuc = items.length;
  const datHopDong = realCount + missingWithReasonCount;
  totalItems += tongMuc;
  totalReal += realCount;
  totalMissingWithReason += missingWithReasonCount;
  totalViolations += violationCount;

  theoKhoi.push({
   khoi: block.khoi,
   ten_khoi: block.ten_khoi,
   tong_muc: tongMuc,
   co_anh_that: realCount,
   khuyet_anh_co_ly_do: missingWithReasonCount,
   dat_hop_dong: datHopDong,
   vi_pham: violationCount,
   ti_le_anh_that_pct: tongMuc > 0 ? Number(((realCount / tongMuc) * 100).toFixed(2)) : null,
   ti_le_dat_hop_dong_pct: tongMuc > 0 ? Number(((datHopDong / tongMuc) * 100).toFixed(2)) : null,
   dem_loi: demLoi
  });
 }

 const totalCompliant = totalReal + totalMissingWithReason;
 return {
  schema: 'jayt-real-image-coverage-v1',
  source,
  observed_at: resolvedObservedAt,
  generated_at: generatedAt,
  hop_le: totalItems > 0 && totalViolations === 0,
  tong_quan: {
   tong_muc: totalItems,
   co_anh_that: totalReal,
   khuyet_anh_co_ly_do: totalMissingWithReason,
   dat_hop_dong: totalCompliant,
   vi_pham: totalViolations,
   ti_le_anh_that_pct: totalItems > 0 ? Number(((totalReal / totalItems) * 100).toFixed(2)) : null,
   ti_le_dat_hop_dong_pct: totalItems > 0 ? Number(((totalCompliant / totalItems) * 100).toFixed(2)) : null,
   so_nhom_trung_anh: anhTrung.length,
   dem_loi: totalReasonCounts
  },
  theo_khoi: theoKhoi,
  anh_trung: anhTrung,
  danh_sach_vi_pham: danhSachViPham
 };
}

export function formatRealImageCoverageReport(report) {
 const tq = report?.tong_quan ?? {tong_muc: 0, co_anh_that: 0, khuyet_anh_co_ly_do: 0, vi_pham: 0, ti_le_anh_that_pct: null};
 const lines = [
  tq.tong_muc > 0
   ? `Tổng: ảnh thật ${tq.co_anh_that}/${tq.tong_muc} (${tq.ti_le_anh_that_pct}%), khuyết có lý do ${tq.khuyet_anh_co_ly_do}/${tq.tong_muc}, vi phạm ${tq.vi_pham}`
   : 'Tổng: chưa đo được (0 bản ghi)'
 ];
 for (const row of report?.theo_khoi ?? []) {
  lines.push(
   row.tong_muc > 0
    ? `- ${row.ten_khoi} (${row.khoi}): ảnh thật ${row.co_anh_that}/${row.tong_muc} (${row.ti_le_anh_that_pct}%), khuyết có lý do ${row.khuyet_anh_co_ly_do}, vi phạm ${row.vi_pham}`
    : `- ${row.ten_khoi} (${row.khoi}): chưa đo được (0 bản ghi)`
  );
 }
 return lines.join('\n');
}

export async function runImageBlockAudit({
 root = '.',
 snapshotFile,
 outputFile,
 now = Date.now(),
 dryRun = false,
 realCoverage = false
} = {}) {
 const resolvedSnapshot = snapshotFile ? resolve(snapshotFile) : resolve(root, 'state/site-snapshot.json');
 const resolvedOutput = outputFile ? resolve(outputFile) : resolve(root, 'state/image-block-audit.json');
 if (!dryRun && resolvedSnapshot === resolvedOutput) {
  throw Error('IMAGE_BLOCK_AUDIT_OUTPUT_OVERWRITES_SOURCE');
 }
 const raw = await readFile(resolvedSnapshot, 'utf8');
 const snapshot = JSON.parse(raw.replace(/^\uFEFF/, ''));
 const report = (realCoverage ? auditRealImageCoverage : auditImageBlocks)(snapshot, {
  source: snapshotFile ?? 'state/site-snapshot.json',
  now
 });
 if (!dryRun) {
  await mkdir(dirname(resolvedOutput), {recursive: true});
  const tmpFile = `${resolvedOutput}.${process.pid}.tmp`;
  await writeFile(tmpFile, JSON.stringify(report, null, 2) + '\n');
  await rename(tmpFile, resolvedOutput);
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {};
  const seen = new Set();
  const valueFlags = {'--snapshot': 'snapshotFile', '--output': 'outputFile', '--root': 'root', '--now': 'now'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (flag === '--dry-run' || flag === '--real-coverage') {
    if (seen.has(flag)) throw Error('IMAGE_BLOCK_AUDIT_ARGUMENT_INVALID');
    seen.add(flag);
    if (flag === '--dry-run') options.dryRun = true;
    if (flag === '--real-coverage') options.realCoverage = true;
    continue;
   }
   if (!Object.hasOwn(valueFlags, flag) || seen.has(flag)) {
    throw Error('IMAGE_BLOCK_AUDIT_ARGUMENT_INVALID');
   }
   const value = args[++i];
   if (!value || value.startsWith('--')) throw Error('IMAGE_BLOCK_AUDIT_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--now') {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) throw Error('IMAGE_BLOCK_AUDIT_CLOCK_INVALID');
    options.now = parsed;
   } else {
    options[valueFlags[flag]] = value;
   }
  }
  const report = await runImageBlockAudit(options);
  console.log(JSON.stringify({
   schema: report.schema,
   source: report.source,
   observed_at: report.observed_at,
   tong_quan: report.tong_quan,
   theo_khoi: report.theo_khoi
  }, null, 2));
  if (report.tong_quan.tong_muc === 0) {
   console.error('LEO_THANG IMAGE_BLOCK_AUDIT_ZERO_ROWS');
   process.exitCode = 1;
  } else if (options.realCoverage && report.tong_quan.vi_pham > 0) {
   console.error(`LEO_THANG REAL_IMAGE_COVERAGE_VIOLATIONS count=${report.tong_quan.vi_pham}`);
   process.exitCode = 1;
  }
 } catch (error) {
  const code = error?.code === 'EACCES' || error?.code === 'EPERM' ? 'HTTP_OR_FS_403' : (error?.message || 'IMAGE_BLOCK_AUDIT_FAILED');
  console.error(`LEO_THANG ${code}`);
  process.exitCode = 1;
 }
}
