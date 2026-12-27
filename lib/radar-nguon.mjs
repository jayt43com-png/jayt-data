import {canonicalListingKey, evaluateObservation, isValidProductUrl, normPlatform, parseSourceTimeMs, strictNonNegInt, MAX_SOURCE_AGE_MS} from './radar-gia-thuc.mjs';

export const PLATFORMS = ['Shopee','Lazada','TikTok','Tiki','CellphoneS'];
export function identity(url) {
 for (const platform of PLATFORMS) {
  if (!isValidProductUrl(url, platform)) continue;
  const u = new URL(url);
  const key = canonicalListingKey(platform, {}, url);
  // Do not turn a particular seller or variant into a match on the parent listing.
  // canonicalListingKey retains the Lazada SKU suffix.
  const seller = platform === 'Tiki' ? u.searchParams.get('spid') : null;
  if (seller && !/^\d+$/.test(seller)) return null;
  if ([...u.searchParams.keys()].some(k=>/^(sku|variant|model|seller)(_?id)?$/i.test(k))) return null;
  return {platform, key:key + (seller ? ':spid:'+seller : '')};
 }
 return null;
}

// Only the partner row can supply current stock and variant facts. Never recycle old
// inventory, shipping, a matched coupon or a previous model just because the price ties.
const fields = ['productCode','gtin','ean','modelCode','variant','qty','unit','condition','inStock','stock','stock_left','con_hang','het_hang','has_inventory','hasInventory','outOfStock','out_of_stock','priceMin','priceMax','price_min','price_max','currency','status','priceBasis','isListingPrice','unverifiedDiscount','shippingVnd','coupon','rawSourceUpdatedAt','giaTuBai','gioThay','het_han'];
export function currentEvidence(d, row) {
 const x={...d};
 for(const name of ['stock_read_at','stock_source','nguon_phu','coupon_ids','coupons_count','priceFixedAt','priceFixedFrom','priceFixedBasis','verifiedBasis','shippingDestination','shippingConfirmed','best_coupon','price_after_coupon','coupons_applicable','coupon_scope','final_price_view','cross_compare','verifiedAt','verifiedPriceVnd','decision','priceFixedCarried','price_original','discountEvidence','sale_pct_declared','status_discount','expires_at','expiresAt']) delete x[name];
 for (const f of fields) delete x[f];
 for (const f of fields) {
  if (['coupon','shippingVnd','rawSourceUpdatedAt','giaTuBai','gioThay','het_han'].includes(f)) continue;
  if (typeof row?.[f]==='boolean' || typeof row?.[f]==='number' || typeof row?.[f]==='string' && row[f].length<=160) x[f]=row[f];
 }
 for (const name of ['status_discount','expires_at','expiresAt','het_han']) if (row?.[name]!=null) x[name]=row[name];
 if (row?.stock_read_at!=null) x.stock_read_at=row.stock_read_at;
 for(const key of ['stock','stock_left']) if(row?.[key]!=null && strictNonNegInt(row[key])===null) x.inStock=false;
 if (row?.shippingConfirmed === true && row.shippingDestination === 'VN-DN' && strictNonNegInt(row.shippingVnd) !== null) {
  x.shippingVnd=strictNonNegInt(row.shippingVnd);x.shippingConfirmed=true;x.shippingDestination='VN-DN';
 } else if (row?.shippingVnd!=null || row?.shippingConfirmed===false) x.shippingConfirmed=false;
 return x;
}

// Keep alias detection inside the same SQL statement as the insert. A concurrent
// writer may already have inserted either Shopee representation after our read.
export function insertNewDealsSQL(n) {
 if(!Number.isInteger(n)||n<1||n>18) throw Error('INVALID_RADAR_BATCH');
 return 'INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) '+
  'SELECT * FROM (VALUES '+Array(n).fill('(?,?,?,?,?)').join(',')+
  ") AS src WHERE src.column2<>'Shopee' OR NOT EXISTS (SELECT 1 FROM live_deals_multi AS other WHERE other.id = CASE "+
  "WHEN substr(src.column1,1,18)='shopee:shopee:322_' THEN 'shopee:shopee:'||substr(src.column1,19) "+
  "ELSE 'shopee:shopee:322_'||substr(src.column1,15) END) ON CONFLICT (id) DO NOTHING RETURNING id";
}

export function matchesSource(row,m) {
 const link=identity(row?.url);
 return link?.key === 'shopee:'+m.shop+':'+m.item &&
   [m.item,'322_'+m.item].includes(String(row.product_id||'')) &&
   (row.shop_id==null || row.shop_id==='' || String(row.shop_id)===m.shop) &&
   (row.sku==null || row.sku==='' || String(row.sku)===m.item);
}
export function safeShelf(item,now) {
 if (!item || item.hiddenReason || item.hidden===true || item.giaTuBai || item.nguon_phu === 'kenh-san-sale') return false;
 const t=parseSourceTimeMs(item.rawSourceUpdatedAt??item.sourceUpdatedAt);
 const expiry=item.expiresAt??item.expires_at??item.het_han;
 return Number.isFinite(t) && t<=now && now-t<=MAX_SOURCE_AGE_MS &&
  (expiry==null || parseSourceTimeMs(expiry)>now) && strictNonNegInt(item.priceVnd)>0 &&
  identity(item.sourceUrl)?.platform===normPlatform(item.platform);
}

// An internal observation that cannot prove a current price never displaces another seller's offer.
export function conflict(row, d) {
 if (!row) return '';
 const prev=identity(row.sourceUrl), next=identity(d.sourceUrl);
 if (!prev || prev.key!==next?.key || normPlatform(row.platform)!==next.platform) return 'SAI_DINH_DANH_CU';
 if ((row.shop_id!=null && row.shop_id!=='' && prev.platform==='Shopee' && String(row.shop_id)!==prev.key.split(':')[1]) ||
     (row.route?.destination_url && identity(row.route.destination_url)?.key!==next.key)) return 'SAI_DINH_DANH_CU';
 if (row.giaTuBai || row.hiddenReason==='RADAR_FUTURE') return '';
 const a=Math.max(parseSourceTimeMs(row.rawSourceUpdatedAt??row.sourceUpdatedAt),
  row.priceFixedAt==null?-Infinity:parseSourceTimeMs(row.priceFixedAt));
 if(!Number.isFinite(a))return 'GIA_CU_HOAC_XUNG_DOT';
 const b=parseSourceTimeMs(d.rawSourceUpdatedAt??d.sourceUpdatedAt);
 if (!Number.isFinite(b) || (a>b) || (a===b && Number(row.priceVnd)!==d.priceVnd)) return 'GIA_CU_HOAC_XUNG_DOT';
 return '';
}
export function scopedMentions(rows, keys, now) {
 const hits = new Map(), ambiguous = new Set();
 for (const r of rows) {
  const key=identity(r?.sourceUrl)?.key;
  if (!keys.has(key) || !safeShelf(r, now)) continue;
  const old=hits.get(key);
  if (old && (old.priceVnd!==r.priceVnd || old.id!==r.id)) ambiguous.add(key);
  hits.set(key,r);
 }
 return [...hits].filter(([key])=>!ambiguous.has(key)).map(([,item])=>item);
}
export function sourceState(items, now) {
 const byShop=Object.fromEntries(PLATFORMS.map(name=>[name,{total:0,within15:0,verified:0,community:0,minAgeMinutes:null}]));
 const reasons={}; let unknownPlatforms=0;
 for (const item of items) {
  const e=evaluateObservation(item,now);
  for (const k of e.reasons) reasons[k]=(reasons[k]||0)+1;
  const row=byShop[e.normalized?.platform]; if(!row){unknownPlatforms++;continue;}
  row.total++;
  const age=e.normalized.sourceAgeMs;
  if (item.giaTuBai || item.nguon_phu==='kenh-san-sale') {row.community++;continue;}
  if (e.reasons.some(reason=>!['MAU_CU_QUA_15_PHUT','CHUA_XAC_NHAN_CON_HANG','THIEU_HOAC_SAI_BIEN_THE'].includes(reason))) continue;
  if (age!==null && age>=0) {
   row.minAgeMinutes=Math.min(row.minAgeMinutes??Infinity,Math.floor(age/60000));
   if(age<=MAX_SOURCE_AGE_MS)row.within15++;
  }
  if(e.eligible)row.verified++;
 }
 return {byShop,reasons,unknownPlatforms};
}
