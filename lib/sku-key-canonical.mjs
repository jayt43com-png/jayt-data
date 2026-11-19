// Identity only: never use this key as a destination or replace an affiliate URL.
const tracking = /^(?:utm_.+|af_.+|fbclid|gclid|dclid|msclkid|ttclid|spm|scm|affiliate_id|aff_id|publisher_id|click_id|uls_trackid)$/i;
const markets = new Set(['shopee.vn', 'tiktok.com', 'lazada.vn', 'tiki.vn', 'cellphones.com.vn']);

/** Canonical identity of an already expanded HTTPS product URL, without I/O.
 * Unknown query parameters remain significant, including SKU/seller/variant IDs.
 * Short links and affiliate wrappers are not expanded or treated as product URLs.
 */
export function canonicalSkuKey(value) {
 if (typeof value !== 'string' || !value.trim()) return null;
 let url;
 try { url = new URL(value); } catch { return null; }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
 const host = url.hostname.replace(/^(?:www|m)\./, '');
 if (markets.has(host)) url.hostname = host;
 url.hash = '';
 url.pathname = url.pathname.replace(/\/+$/, '') || '/';
 let match;
 if (url.hostname === 'shopee.vn') {
  match = url.pathname.match(/(?:-i\.|^\/product\/)(\d+)[./](\d+)$/);
  if (match) url.pathname = `/product/${match[1]}/${match[2]}`;
 } else if (url.hostname === 'tiktok.com') {
  match = url.pathname.match(/^\/(?:(?:view|shop)\/)?product\/(\d+)$/);
  if (match) url.pathname = `/product/${match[1]}`;
 } else if (url.hostname === 'lazada.vn') {
  match = url.pathname.match(/^\/products\/.*-i(\d+)(-s\d+)?\.html$/);
  if (match) url.pathname = `/products/-i${match[1]}${match[2] ?? ''}.html`;
 } else if (url.hostname === 'tiki.vn') {
  match = url.pathname.match(/^\/.*-p(\d+)\.html$/);
  if (match) url.pathname = `/-p${match[1]}.html`;
 }
 for (const name of [...url.searchParams.keys()]) if (tracking.test(name)) url.searchParams.delete(name);
 url.searchParams.sort();
 // URLSearchParams also normalizes equivalent query encoding (e.g. %20 / +).
 url.search = url.searchParams.toString();
 return url.href;
}
