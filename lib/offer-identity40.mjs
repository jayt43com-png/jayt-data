import {isValidGtin,isValidProductUrl,normPlatform} from '../scripts/gtin-mpn-radar.mjs';

// Evidence is private until export rechecks the same listing, price and observation.
export function readIdentity(row,url,priceVnd,at) {
 const ids=[row.gtin,row.ean,row.upc,row.barcode,row.productCode].filter(x=>x!=null);
 if(!ids.length || !Number.isSafeInteger(priceVnd) || priceVnd<=0 || row.currency!=='VND' ||
    ids.some(x=>typeof x!=='string'||x.trim()!==x||!isValidGtin(x)||/^(\d)\1+$/.test(x)||x.padStart(14,'0')!==ids[0].padStart(14,'0')))return {};
 const {variant,unit,condition,qty}=row;
 if(!Number.isSafeInteger(qty)||qty<=0||[variant,unit,condition].some(x=>typeof x!=='string'||!x.trim()||x.trim()!==x||x.length>90||/[\x00-\x1f<>/:?@#]/.test(x)))return {};
 if(!Number.isFinite(Date.parse(at))||typeof url!=='string'||url.length>512||row.price_min!=null||row.price_max!=null||row.priceMin!=null||row.priceMax!=null)return {};
 const stock=row.stock_read_at;
 const positive=(row.inStock===true||row.in_stock===true)&&row.inStock!==false&&row.in_stock!==false&&
  !row.out_of_stock&&!row.outOfStock&&row.has_inventory!==false&&row.hasInventory!==false&&
  (row.status==null||['available','in_stock','active'].includes(row.status))&&
  Number.isSafeInteger(row.stock_left)&&row.stock_left>0&&typeof stock==='string'&&
  /(?:Z|[+-]\d\d:\d\d)$/.test(stock)&&Date.parse(stock)<=Date.parse(at)&&Date.parse(at)-Date.parse(stock)<=900000;
 return {identityEvidence:{gtin:ids[0].padStart(14,'0'),variant,unit,condition,qty,url,priceVnd,at,currency:'VND',
   ...(positive?{inStock:true,stock_left:row.stock_left,stock_read_at:stock}:{})}};
}

export function offerIdentity(rec,url,key,price,at) {
 const raw=rec?.identityEvidence;
 if(!raw||rec.fixtureOnly||!normPlatform(key)||!isValidProductUrl(url,key)||url!==raw.url||
    raw.priceVnd!==price||Date.parse(at)!==Date.parse(raw.at)||rec.outOfStock||rec.out_of_stock||
    rec.inStock===false||rec.in_stock===false||rec.hidden||rec.has_inventory===false||rec.hasInventory===false||
    (rec.stock_left!=null&&rec.stock_left!==raw.stock_left)||(rec.status!=null&&!["available","active","in_stock"].includes(rec.status)))return {};
 const evidence=readIdentity(raw,url,price,at).identityEvidence;
 if(!evidence)return {};
 const {gtin,variant,unit,condition,qty,currency,stock_read_at,stock_left}=evidence;
 return {gtin,variant,unit,condition,qty,currency,...(stock_read_at?{inStock:true,stock_read_at,stock_left}:{})};
}
