const id = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
export const MAX_SOURCE_AGE_MS = 3 * 86400000;
export function freshTime(value, now) {
 const time = typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
 return Number.isFinite(time) && time <= now && now - time <= MAX_SOURCE_AGE_MS ? new Date(time).toISOString() : null;
}
export function https(value) {
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null;
 } catch { return null; }
}
export function shopeeIdentity(value) {
 const url = https(value);
 if (!url || !['shopee.vn', 'www.shopee.vn'].includes(url.hostname)) return null;
 const match = url.pathname.match(/^\/product\/([1-9]\d*)\/([1-9]\d*)\/?$/) || url.pathname.match(/-i\.([1-9]\d*)\.([1-9]\d*)\/?$/);
 return match ? {shop_id: match[1], item_id: match[2], key: match[1] + ':' + match[2]} : null;
}

// RFC 4180, including BOM, CRLF, quoted commas, escaped quotes and newlines.
function csvRows(text) {
 const rows = [];
 let row = [], field = '', state = 'start';
 text = text.replace(/^\uFEFF/, '');
 for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (state === 'quoted') {
   if (c === '"') state = 'closed'; else field += c;
  } else if (state === 'closed' && c === '"') { field += c; state = 'quoted'; }
  else if (c === ',' || c === '\n' || c === '\r') {
   row.push(field); field = ''; state = 'start';
   if (c !== ',') {
    if (row.some(value => value !== '')) rows.push(row);
    row = [];
    if (c === '\r' && text[i + 1] === '\n') i++;
   }
  } else if (c === '"' && state === 'start') state = 'quoted';
  else {
   if (state === 'closed' || c === '"') throw Error('SHOPEE_CSV_INVALID');
   field += c; state = 'plain';
  }
 }
 if (state === 'quoted') throw Error('SHOPEE_CSV_INVALID');
 if (field !== '' || row.length) { row.push(field); rows.push(row); }
 return rows;
}
const aliases = {
 'item id': 'item_id', 'product id': 'item_id', 'mã sản phẩm': 'item_id',
 'shop id': 'shop_id', 'mã shop': 'shop_id', 'product link': 'product_url', 'link sản phẩm': 'product_url',
 'rating': 'rating', 'điểm đánh giá': 'rating', 'sold': 'productSold', 'sold_count': 'productSold',
 'product_sold': 'productSold', 'đã bán': 'productSold', 'review count': 'reviewCount',
 'review_count': 'reviewCount', 'lượt đánh giá': 'reviewCount', 'affiliate link': 'aff_link',
 'link liên kết': 'aff_link', 'exported at': 'observed_at',
 'listing price': 'listing_price', 'giá niêm yết': 'listing_price', 'giá gốc': 'listing_price', 'price': 'listing_price',
 'sale price': 'sale_price', 'giá bán': 'sale_price', 'giá khuyến mãi': 'sale_price'
};
const metric = (value, rating = false) => {
 if (value === undefined || value === '') return null;
 if (!(rating ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(value)) return NaN;
 const n = Number(value);
 return rating ? (n > 0 && n <= 5 ? n : NaN) : (Number.isSafeInteger(n) ? n : NaN);
};

// Export time must come from the CSV or an explicit capture time; never file mtime.
// Unknown portal column layouts fail closed rather than inventing a mapping.
export function importShopeeCsv(text, {observedAt, now = Date.now(), source = 'shopee-affiliate.csv'} = {}) {
 const [rawHeaders, ...body] = csvRows(text);
 if (!rawHeaders) throw Error('SHOPEE_CSV_EMPTY');
 const headers = rawHeaders.map(value => { const key = value.trim().toLowerCase(); return aliases[key] || key; });
 if (new Set(headers).size !== headers.length || !headers.includes('item_id')) throw Error('SHOPEE_CSV_HEADER_INVALID');
 const records = [], held = [];
 for (const [index, cells] of body.entries()) {
  const reject = reason => held.push({source, row: index + 2, reason});
  if (cells.length !== headers.length) { reject('SHOPEE_CSV_ROW_INVALID'); continue; }
  const row = Object.fromEntries(headers.map((key, i) => [key, cells[i].trim()]));
  const identity = row.product_url ? shopeeIdentity(row.product_url) : null;
  if (!id(row.item_id) || row.shop_id && !id(row.shop_id) || row.product_url && !identity ||
      identity && (identity.item_id !== row.item_id || row.shop_id && identity.shop_id !== row.shop_id)) {
   reject('SHOPEE_CSV_IDENTITY_INVALID'); continue;
  }
  const observed_at = freshTime(row.observed_at || observedAt, now);
  if (!observed_at) { reject('SHOPEE_CSV_TIME_INVALID'); continue; }
  const rating = metric(row.rating, true), productSold = metric(row.productSold), reviewCount = metric(row.reviewCount);
  if ([rating, productSold, reviewCount].some(Number.isNaN)) { reject('SHOPEE_CSV_METRIC_INVALID'); continue; }
  // Prices are whole VND (digits, optional .0); a sale price above the listing price is a broken row, never a deal.
  const money = value => value === undefined || value === '' ? null : /^[1-9]\d*(?:\.0+)?$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
  const listing_price = money(row.listing_price), sale_price = money(row.sale_price);
  if ([listing_price, sale_price].some(Number.isNaN) || listing_price && sale_price && sale_price > listing_price) { reject('SHOPEE_CSV_PRICE_INVALID'); continue; }
  records.push({item_id: row.item_id, shop_id: row.shop_id || identity?.shop_id || null,
   ...(['true', 'false'].includes(row.freeship) ? {freeship: row.freeship === 'true'} : {}),
   rating, productSold, reviewCount, listing_price, sale_price, observed_at, aff_link: row.aff_link || null, source, row: index + 2});
 }
 return {records, held};
}
