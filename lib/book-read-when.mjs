// V2-10709 / GS-01: one "Doc khi ban ..." line for at most 5 different books (one per need), set only when a need keyword really
// appears in a source field of THAT book (accent-insensitive). No match -> no field. No book summaries are written.
// Noi day: do chat du lieu noi (build-snapshot gan item.read_when cho item cua ke Sach).
import {readFileSync} from 'node:fs';

export const READ_WHEN_NEEDS = JSON.parse(readFileSync(new URL('../data/copy/read-when-v1.json', import.meta.url), 'utf8')).needs;
export const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
// Source fields in priority order; arrays are joined. Only fields the feed really carries.
const FIELDS = ['category_path', 'category', 'category_tags', 'title', 'title_short', 'description', 'feed_description'];
const valueOf = (book, field) => { const v = book?.[field] ?? book?.source?.[field]; return Array.isArray(v) ? v.join(' > ') : typeof v === 'string' ? v : ''; };
const hasWord = (haystack, kw) => new RegExp('(?:^|[^a-z0-9])' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])').test(haystack);

export function matchNeed(book, need) {
 for (const field of FIELDS) {
  const text = fold(valueOf(book, field));
  if (!text) continue;
  for (const kw of need.keywords) { const k = fold(kw); if (hasWord(text, k)) return {field, matched_keyword: k}; }
 }
 return null;
}

// books: shelf order (top first). Returns Map<book.id, {need_code,text,field,matched_keyword}>; at most one book per need, 5 total.
export function assignReadWhen(books, {needs = READ_WHEN_NEEDS} = {}) {
 const out = new Map(), used = new Set();
 for (const book of Array.isArray(books) ? books : []) {
  if (!book || book.id === undefined || out.has(book.id)) continue;
  for (const need of needs) {
   if (used.has(need.need_code)) continue;
   const m = matchNeed(book, need);
   if (m) { used.add(need.need_code); out.set(book.id, {need_code: need.need_code, text: need.text, field: m.field, matched_keyword: m.matched_keyword}); break; }
  }
  if (out.size >= needs.length) break;
 }
 return out;
}

export function readWhenReport(books, options) {
 const map = assignReadWhen(books, options);
 return {books: Array.isArray(books) ? books.length : 0, with_read_when: map.size, target: (options?.needs ?? READ_WHEN_NEEDS).length,
  pairs: [...map.entries()].map(([id, r]) => ({book: (books.find(b => b.id === id)?.title) ?? id, need_code: r.need_code, field: r.field, matched_keyword: r.matched_keyword}))};
}

// V2-11062: the Books corner (lib/books-inventory.mjs buildBooksCorner) already proved, on the full source row (category breadcrumb, title), which need a book serves.
// This copies that proof onto the shelf item as read_when {need_code,text}; an item without a corner entry carries nothing. Mutates items; returns real counts.
export function attachReadWhen(items, cornerBooks, {needs = READ_WHEN_NEEDS} = {}) {
 const proven = new Map((Array.isArray(cornerBooks) ? cornerBooks : []).map(book => [book?.id, needs.find(need => need.text === book?.read_when)]));
 const by_need = Object.fromEntries(needs.map(need => [need.need_code, 0]));
 for (const item of Array.isArray(items) ? items : []) {
  delete item.read_when;
  const need = proven.get(item.id);
  if (!need) continue;
  item.read_when = {need_code: need.need_code, text: need.text}; by_need[need.need_code]++;
 }
 return {books: Array.isArray(items) ? items.length : 0, with_read_when: Object.values(by_need).reduce((a, b) => a + b, 0), by_need};
}