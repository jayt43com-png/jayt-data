import {normalizeIsbn, bookMoney, tikiImage} from './importers/tiki-csv-stream.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {plain} from './fixture-http.mjs';
import {sourceTime} from './data-window.mjs';
import {discoveryReason, redirectVerified} from '../src/discovery.js';
import {parseTikiDetails} from '../scripts/enrich-tiki-pdp.mjs';
import {bookNeedFromBreadcrumb} from './book-need-from-breadcrumb.mjs';
import {READ_WHEN_NEEDS, matchNeed} from './book-read-when.mjs';
import {copyGate} from './copy-gate.mjs';

export const BOOK_TTL = 72 * 3600000;
export const BOOK_NEEDS = ['Tài chính cá nhân', 'Kỹ năng', 'Sống chậm', 'Kinh doanh nhỏ', 'Sách cho bé'];
const rules = [/tài chính cá nhân|quản lý (?:tiền|tài chính)|tiết kiệm/iu, /kỹ năng|kĩ năng|phát triển bản thân/iu,
 /sống chậm|chữa lành|thiền|tâm hồn/iu, /kinh doanh|khởi nghiệp|quản trị|bán hàng/iu, /thiếu nhi|trẻ em|cho bé|nhi đồng/iu];
const excluded = /thực phẩm chức năng|tpcn|cá cược|crypto|cho vay|vay tiền/iu;
// Keep the approved sentence about the book's selected need, even when its title mentions another need.
const readingCodes = new Map([
 [BOOK_NEEDS[0], ['tiet_kiem']], [BOOK_NEEDS[1], ['lay_lai_dong_luc', 'hieu_nguoi_khac']],
 [BOOK_NEEDS[2], ['lay_lai_dong_luc', 'hieu_nguoi_khac']],
 [BOOK_NEEDS[3], ['bat_dau_kinh_doanh']], [BOOK_NEEDS[4], ['doc_cung_con']]
]);

// 15/12 M1 (TĐH S53, Chủ tịch 03:56: sách hot, bán chạy đứng đầu): thứ tự góc sách và kệ sách là lượt bán Tiki, không giữ chỗ theo nhu cầu.
// Giá đọc trong 24 giờ lên trước giá cũ hơn; sách không có lượt bán đứng sau, giữ luật nhu cầu cũ.
export const NEED_BAN_CHAY = 'Bán chạy', CAU_BAN_CHAY = 'Đọc khi bạn muốn một cuốn nhiều người đã mua.', BAN_CHAY_TU = 100;
const luotBan = row => Number.isSafeInteger(row?.popularity?.sold) && row.popularity.sold > 0 ? row.popularity.sold : 0;
export function soLuotBan(a, b, now = Date.now()) {
 const bac = row => luotBan(row) ? (now - sourceTime(row.observed_at) <= 24 * 3600000 ? 2 : 1) : 0;
 return bac(b) - bac(a) || luotBan(b) - luotBan(a);
}

// A separate curated block preserves the existing general shelf and its empty states.
// action must bind the exact captured affiliate URL to a witnessed snapshot route.
export function buildBooksCorner(books, {now = Date.now(), action = () => null, limit = 48} = {}) {
 const groups = new Map(BOOK_NEEDS.map(need => [need, []])), seen = new Set(), titles = new Set(), hot = [];
 // Duyệt theo lượt bán để hai bản trùng tên thì giữ bản bán nhiều hơn (sắp ổn định: không có lượt bán thì giữ thứ tự nguồn).
 for (const row of (Array.isArray(books) ? [...books] : []).sort((a, b) => soLuotBan(a, b, now))) {
  if (!row || discoveryReason(row, now) || excluded.test(row.title + ' ' + row.category)) continue;
  let need = row.editorial?.need ?? bookEditorial(row)?.need;
  const author = plain(row.book?.author), cover = tikiImage(row.image_url), observed = sourceTime(row.observed_at);
  let read = READ_WHEN_NEEDS.find(candidate => readingCodes.get(need)?.includes(candidate.need_code) && matchNeed(row, candidate) && copyGate(candidate.text));
  // Không có câu theo nhu cầu nhưng bán từ 100 cuốn: câu nói đúng số liệu đó, không mượn câu của nhu cầu khác.
  if (!read && luotBan(row) >= BAN_CHAY_TU) { need = NEED_BAN_CHAY; read = {text: CAU_BAN_CHAY}; }
  const titleKey = plain(row.title).normalize('NFC').toLocaleLowerCase('vi');
  if (!groups.has(need) && need !== NEED_BAN_CHAY || !author || !cover || !read || row.aiGenerated === true ||
   !Number.isSafeInteger(row.price_vnd) || row.price_vnd <= 0 ||
   !(observed <= now && now - observed < BOOK_TTL) || sourceTime(row.confirmed_at) !== observed ||
   sourceTime(row.price_source?.observed_at) !== observed || seen.has(row.id) || titles.has(titleKey)) continue;
  const goPath = action(row);
  if (typeof goPath !== 'string' || !/^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(goPath)) continue;
  seen.add(row.id); titles.add(titleKey);
  const book = {id: String(row.merchant ?? row.platform ?? 'tiki') + ':' + row.id,
   title: row.title, author, cover, price: row.price_vnd, need, read_when: read.text, goPath,
   source: {label: new URL(row.source_url).hostname, checkedAt: row.observed_at, goPath}, observed_at: row.observed_at,
   ...(luotBan(row) ? {popularity: {sold: luotBan(row), rating: row.popularity.rating > 0 && row.popularity.rating <= 5 ? row.popularity.rating : null}} : {})};
  (luotBan(row) ? hot : groups.get(need)).push(book);
 }
 const selected = [], cap = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 48) : 0;
 selected.push(...hot.slice(0, cap));
 // Books without a sold count: reserve up to four real books per need before filling remaining slots in feed order.
 for (let i = 0; i < 4; i++) for (const group of groups.values()) if (group.length && selected.length < cap) selected.push(group.shift());
 const remaining = new Map([...groups.values()].flat().map(book => [book.id, book]));
 for (const row of Array.isArray(books) ? books : []) {
  const book = remaining.get(String(row?.merchant ?? row?.platform ?? 'tiki') + ':' + row?.id);
  if (book && selected.length < cap) { selected.push(book); remaining.delete(book.id); }
 }
 return selected;
}

// Editorial files are keyed by normalized ISBN-13 (preferred) or seller SKU.
export function bookEditorial(record, curated = {}, blurbs = {}) {
 const pick = file => file[record.book?.isbn] ?? file[record.spid];
 const manual = pick(curated), approved = pick(blurbs);
 const need = BOOK_NEEDS.includes(manual?.need) ? manual.need : BOOK_NEEDS.find((_, i) => rules[i].test(record.category)) ?? bookNeedFromBreadcrumb(record.category);
 if (!need) return null;
 const result = {need};
 const blurb = plain(approved?.text);
 if (approved?.approved === true && /^Đọc khi bạn[\s….]/u.test(blurb) && blurb.length <= 240) result.blurb = blurb;
 return result;
}

export function confirmBook(record, product, {observed_at, api, affiliate_url, now, allowNoIsbn = false}) {
 if (excluded.test(record.title + ' ' + record.category)) throw Error('BOOK_CATEGORY_EXCLUDED');
 if (plain(product?.name) !== record.title || product.inventory_status !== 'available') throw Error('PRICE_OR_STOCK_INVALID');
 const price_vnd = bookMoney(product.price), listing_price_vnd = bookMoney(product.original_price);
 if (!price_vnd || !listing_price_vnd || product.current_seller?.price !== product.price ||
  BigInt(price_vnd) * 100n > BigInt(listing_price_vnd) * 80n) throw Error('DISCOUNT_BELOW_20');
 const details = parseTikiDetails(product, {id: record.product_id, spid: record.spid, isBook: true, api}, observed_at);
 const values = details.specifications.filter(item => /^isbn(?:[-_]?(?:10|13))?$/i.test(item.code) || /^isbn(?:[- ]?(?:10|13))?$/i.test(item.label)).map(item => item.value);
 if (!values.length && record.book?.isbn) values.push(record.book.isbn);
 const isbns = values.map(normalizeIsbn);
 // 15/11: the Tiki product API publishes no ISBN for most books. With allowNoIsbn the book is identified by the verified seller SKU (identity TIKI_SPID); a present but invalid or conflicting ISBN still fails.
 const noIsbn = allowNoIsbn && !isbns.length && !record.book?.isbn;
 if (!noIsbn && (!isbns.length || isbns.some(value => !value) || new Set(isbns).size !== 1 || record.book?.isbn && record.book.isbn !== isbns[0])) throw Error('ISBN_INVALID');
 const book = noIsbn ? {...details.book, isbn: null, identity: 'TIKI_SPID'} : {...details.book, isbn: isbns[0]};
 if (!book.author || !book.publisher || !book.pageCount || !book.coverType) throw Error('BOOK_METADATA_REQUIRED');
 const image_url = details.images.map(tikiImage).find(Boolean);
 if (!image_url) throw Error('TIKI_IMAGE_REQUIRED');
 const checked = sourceTime(observed_at);
 if (!(checked <= now && now - checked < BOOK_TTL)) throw Error('PRICE_STALE');
 const confirmed = {...record, status: 'AVAILABLE', hold_reason: null, affiliate_url, price_vnd, listing_price_vnd,
  book, image_url, in_stock: true, observed_at, confirmed_at: observed_at, expires_at: new Date(checked + BOOK_TTL).toISOString(),
  go_path: '/go/discovery?id=' + encodeURIComponent(record.id),
  price_source: {provider: 'TIKI_API_V2', api, observed_at}};
 if (discoveryReason(confirmed, now)) throw Error('BOOK_GUARD_FAILED');
 return confirmed;
}

export function inventoryRecords(inventory, {now = Date.now(), curated = {}, blurbs = {}} = {}) {
 return (inventory?.candidates ?? []).flatMap(candidate => {
  // 03/12: sách bán chạy ngoài 5 nhu cầu (văn học, manga) vẫn lên kệ chung; không vào góc nhu cầu (không có câu "Đọc khi bạn").
  const editorial = bookEditorial(candidate, curated, blurbs) ?? (candidate.popularity?.sold > 0 ? {need: 'Bán chạy'} : null);
  if (!editorial || !(candidate.book?.isbn && normalizeIsbn(candidate.book.isbn) || candidate.book?.identity === 'TIKI_SPID' && !candidate.book.isbn && candidate.spid) ||
   !candidate.book.author || !candidate.book.publisher || !candidate.book.pageCount || !candidate.book.coverType ||
   !tikiImage(candidate.image_url) || discoveryReason(candidate, now) || sourceTime(candidate.confirmed_at) !== sourceTime(candidate.observed_at)) return [];
  const record = {...candidate, editorial};
  // Never re-export an old editorial sentence after its approval has been removed.
  delete record.blurb;
  return [record];
 });
}

export function inventoryStatus(inventory, {now = Date.now(), curated = {}, blurbs = {}, witnesses = {}} = {}) {
 const records = inventoryRecords(inventory, {now, curated, blurbs});
 const fixtureOnly = inventory.fixtureOnly === true || inventory.candidates.some(row => row.fixtureOnly === true);
 const verified = records.length > 0 && records.every(row => redirectVerified(row, witnesses[row.id], now));
 const structural = records.every(row => guardRecord({merchant: 'tiki', product_id: row.product_id, spid: row.spid,
  source_url: row.source_url, aff_link: row.affiliate_url, publicLinks: {source: row.affiliate_url}}, {now}).status === 'AVAILABLE');
 return {schema: 'jayt-books-v1', item: 'V2-254', prepared_at: new Date(now).toISOString(), fixtureOnly, writes: 0,
  publication: fixtureOnly ? 'HELD_FIXTURE' : verified && structural ? 'READY_TO_PUBLISH' : 'HELD_REDIRECT_NOT_CHECKED',
  stats: inventory.stats, candidate_count: inventory.candidates.length, fresh_count: records.length,
  homepage_count: !fixtureOnly && verified && structural ? records.length : 0,
  by_need: Object.fromEntries(BOOK_NEEDS.map(need => [need, records.filter(row => row.editorial.need === need).length])),
  truthGuard: {status: records.length ? 'PASS' : 'NO_DATA'},
  affiliateGate: {status: structural && records.length ? 'PASS' : records.length ? 'FAIL' : 'NO_DATA', redirectVerification: verified ? 'WITNESSED' : 'NOT_CHECKED_OFFLINE'}};
}
