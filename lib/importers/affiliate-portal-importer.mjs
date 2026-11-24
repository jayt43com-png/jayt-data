import {freshTime, shopeeIdentity} from './shopee-csv-importer.mjs';

// Portal exports are data, never proof of campaign approval or redirect ownership.
function csv(text) {
 const rows = []; let row = [], field = '', quoted = false, closed = false;
 text = text.replace(/^\uFEFF/, '');
 for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (quoted) {
   if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
   else if (c === '"') { quoted = false; closed = true; }
   else field += c;
  } else if (c === ',' || c === '\n' || c === '\r') {
   row.push(field); field = ''; closed = false;
   if (c !== ',') { if (row.some(Boolean)) rows.push(row); row = []; if (c === '\r' && text[i + 1] === '\n') i++; }
  } else if (c === '"' && !field && !closed) quoted = true;
  else if (closed || c === '"') throw Error('PORTAL_CSV_INVALID');
  else field += c;
 }
 if (quoted) throw Error('PORTAL_CSV_INVALID');
 if (field || row.length) { row.push(field); rows.push(row); }
 const headers = (rows.shift() || []).map(x => x.trim().toLowerCase());
 if (!headers.length || new Set(headers).size !== headers.length) throw Error('PORTAL_HEADER_INVALID');
 return rows.map(cells => cells.length === headers.length ? Object.fromEntries(headers.map((h, i) => [h, cells[i].trim()])) : null);
}
const money = value => ['string', 'number'].includes(typeof value) && /^(?:[1-9]\d*)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;

// Accept unambiguous whole-VND grouped formats (e.g. 187.000,00 or 187,000.00) when opted in.
function groupedMoney(value) {
 if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
 if (typeof value !== 'string') return null;
 const stripped = value.trim().match(/^(?:(VND|₫|đ)\s*)?([0-9.,]+)(?:\s*(VND|₫|đ))?$/iu);
 if (!stripped || stripped[1] && stripped[3]) return null;
 const s = stripped[2];
 let digits = null;
 if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.0{1,2})?$/.test(s)) digits = s.split('.')[0].replaceAll(',', '');
 else if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,0{1,2})?$/.test(s)) digits = s.split(',')[0].replaceAll('.', '');
 else if (/^[1-9]\d*(?:[.,]0{1,2})?$/.test(s)) digits = s.split(/[.,]/)[0];
 if (!digits) return null;
 const n = Number(digits);
 return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function importAffiliatePortal(input, {platform, source, observedAt, now = Date.now(), format = 'csv', groupedPrice = false, dedupe = false} = {}) {
 if (!['shopee', 'lazada'].includes(platform) || typeof source !== 'string' || !source.trim()) throw Error('PORTAL_SOURCE_REQUIRED');
 let rows;
 if (format === 'csv' && typeof input === 'string') rows = csv(input);
 else if (format === 'json') { const parsed = typeof input === 'string' ? JSON.parse(input) : input; rows = Array.isArray(parsed) ? parsed : parsed?.records; }
 if (!Array.isArray(rows)) throw Error('PORTAL_FORMAT_INVALID');
 const records = [], held = [], seen = new Set();
 const parseMoney = value => groupedPrice ? groupedMoney(value) : money(value);
 for (const [index, row] of rows.entries()) {
  const reject = reason => held.push({source, row: index + (format === 'csv' ? 2 : 1), reason});
  if (!row || typeof row !== 'object' || Array.isArray(row)) { reject('PORTAL_ROW_INVALID'); continue; }
  const itemId = row.product_id ?? row.item_id ?? row['product id'] ?? row['item id'];
  const shopId = row.shop_id ?? row['shop id'];
  if (platform === 'shopee' && typeof row.product_url === 'string' && row.product_url.trim()) {
   const identity = shopeeIdentity(row.product_url.trim());
   if (!identity || itemId != null && String(itemId).trim() && identity.item_id !== String(itemId).trim() ||
       shopId != null && String(shopId).trim() && identity.shop_id !== String(shopId).trim()) {
    reject('PORTAL_IDENTITY_INVALID'); continue;
   }
  }
  const observed_at = freshTime(row.observed_at ?? row['exported at'] ?? observedAt, now);
  // A new export must not refresh an explicitly older price observation.
  const source_updated_at = freshTime(row.source_updated_at ?? row.priceSource?.source_updated_at ?? observed_at, now);
  if (!observed_at || !source_updated_at || source_updated_at > observed_at) { reject('PORTAL_TIME_INVALID'); continue; }
  if (row.currency !== undefined && row.currency !== 'VND') { reject('PORTAL_CURRENCY_INVALID'); continue; }
  const sale = row.price_vnd ?? row.sale_price ?? row['sale price'] ?? row['giá bán'] ?? row['giá khuyến mãi'] ?? row.price;
  const price_vnd = parseMoney(sale);
  const listing = row.listing_price_vnd ?? row.listing_price ?? row['listing price'] ?? row['giá niêm yết'] ?? row['giá gốc'];
  const listing_price_vnd = listing === undefined || listing === null || listing === '' ? null : parseMoney(listing);
  if (!price_vnd || listing != null && listing !== '' && !listing_price_vnd || listing_price_vnd && price_vnd > listing_price_vnd) { reject('PORTAL_PRICE_INVALID'); continue; }
  if (dedupe) {
   const keyId = String(itemId ?? '').trim();
   const keyShop = String(shopId ?? '').trim();
   if (keyId) {
    const key = `${platform}:${keyShop}:${keyId}`;
    if (seen.has(key)) { reject('PORTAL_DUPLICATE'); continue; }
    seen.add(key);
   }
  }
  const stock = row.in_stock;
  const in_stock = stock === true || stock === 'true' ? true : stock === false || stock === 'false' ? false : undefined;
  const normalizedProductId = row.product_id ?? (itemId != null && String(itemId).trim() !== '' ? String(itemId).trim() : undefined);
  const {in_stock: ignoredStock, listing_price_vnd: ignoredListing, ...fields} = row;
  records.push({...fields, ...(row.product_id == null && normalizedProductId !== undefined ? {product_id: normalizedProductId} : {}),
   platform, provider: 'affiliate_portal_export', source, observed_at, source_updated_at, price_vnd,
   ...(listing_price_vnd ? {listing_price_vnd} : {}), ...(in_stock === undefined ? {} : {in_stock}),
   priceSource: {provider: 'affiliate_portal_export', observed_at, source_updated_at}});
 }
 return {records, held};
}
