import {freshTime} from './shopee-csv-importer.mjs';

// Accept only unambiguous whole-VND values; grouping and decimal zeros are allowed.
function money(value) {
 if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
 if (typeof value !== 'string') return null;
 let s = value.trim().replace(/\s*(?:VND|₫|đ)$/iu, '').trim();
 if (!/^\d[\d.,]*$/.test(s)) return null;
 if (/[.,]/.test(s)) {
  const match = s.match(/^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](0{1,2}))?$/);
  if (!match) return null;
  s = match[1].replace(/[.,]/g, '');
 }
 const n = Number(s);
 return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function csv(text) {
 const rows = []; let row = [], field = '', state = 'start';
 for (const c of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')) {
  if (state === 'quoted') { if (c === '"') state = 'closed'; else field += c; }
  else if (state === 'closed' && c === '"') { field += c; state = 'quoted'; }
  else if (c === ',' || c === '\n') {
   row.push(field); field = ''; state = 'start';
   if (c === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
  } else if (c === '"' && state === 'start') state = 'quoted';
  else { if (c === '"' || state === 'closed') throw Error('CSV_INVALID'); field += c; state = 'plain'; }
 }
 if (state === 'quoted') throw Error('CSV_INVALID');
 if (field || row.length) { row.push(field); rows.push(row); }
 const headers = rows.shift()?.map(x => x.trim().toLowerCase());
 if (!headers?.length || new Set(headers).size !== headers.length) throw Error('CSV_HEADER_INVALID');
 return rows.map(cells => cells.length === headers.length ? Object.fromEntries(headers.map((h, i) => [h, cells[i].trim()])) : null);
}

// Input is a portal export and its capture metadata, never a marketplace feed.
export function importAffiliatePortal(input, {platform, format = 'json', source, observedAt, now = Date.now()} = {}) {
 if (!['shopee', 'lazada'].includes(platform) || typeof source !== 'string' || !source.trim()) throw Error('PORTAL_SOURCE_INVALID');
 const rows = format === 'csv' && typeof input === 'string' ? csv(input) : format === 'json' ? (typeof input === 'string' ? JSON.parse(input) : input) : null;
 if (!Array.isArray(rows)) throw Error('PORTAL_FORMAT_INVALID');
 const records = [], held = [], seen = new Set();
 for (const [index, row] of rows.entries()) {
  const reject = reason => held.push({row: index + (format === 'csv' ? 2 : 1), source, reason});
  if (!row || typeof row !== 'object' || Array.isArray(row)) { reject('ROW_INVALID'); continue; }
  const item = String(row.item_id ?? row.product_id ?? row['item id'] ?? row['product id'] ?? '').trim();
  const shop = String(row.shop_id ?? row['shop id'] ?? '').trim();
  if (!/^[1-9]\d*$/.test(item) || shop && !/^[1-9]\d*$/.test(shop)) { reject('IDENTITY_INVALID'); continue; }
  const time = freshTime(row.observed_at || row['exported at'] || observedAt, now);
  if (!time) { reject('TIME_INVALID'); continue; }
  const price = money(row.sale_price ?? row['sale price'] ?? row['giá bán'] ?? row.price ?? row.price_vnd);
  const rawListing = row.listing_price ?? row.listing_price_vnd ?? row['listing price'] ?? row['giá niêm yết'];
  const listing = rawListing == null || rawListing === '' ? null : money(rawListing);
  if (!price || rawListing != null && rawListing !== '' && !listing || listing && price > listing) { reject('PRICE_INVALID'); continue; }
  const key = `${platform}:${shop}:${item}`;
  if (seen.has(key)) { reject('DUPLICATE'); continue; }
  seen.add(key);
  const stock = row.in_stock;
  records.push({platform, item_id: item, ...(shop ? {shop_id: shop} : {}), price_vnd: price,
   ...(listing ? {listing_price_vnd: listing} : {}),
   ...([true, false, 'true', 'false'].includes(stock) ? {in_stock: stock === true || stock === 'true'} : {}),
   provider: 'affiliate_portal_export', source, observed_at: time});
 }
 return {records, held};
}
