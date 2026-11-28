// Synthetic offline records and redirects; never production evidence.
import {publisherId, observedAt} from '../local-delta-sync.mjs';

const campaigns = {tiki: '4348614231480407268', lazada: '5087153089503673507', tiktokshop: '6648523843406889655'};
export function marketRows(platform, count) {
 return Array.from({length: count}, (_, i) => {
  const id = String(1735314245388370000n + BigInt(i));
  const product_url = platform === 'tiki' ? `https://tiki.vn/fixture-p${id}.html` : platform === 'lazada'
   ? `https://www.lazada.vn/products/fixture-i${id}.html` : `https://shop.tiktok.com/view/product/${id}?region=VN&local=en`;
  return {id: `${platform}:${id}`, platform, product_url, source: 'fixture', observed_at: observedAt, fixtureOnly: false,
   aff_link: `https://go.isclix.com/deep_link/${publisherId}/${campaigns[platform]}?url=${encodeURIComponent(product_url)}`};
 });
}

export function marketTransport(records, {tracking = true, wrongProduct = false} = {}) {
 const byProduct = new Map(records.map(row => [row.product_url, row]));
 return {async get(url) {
  const parsed = new URL(url);
  if (parsed.hostname === 'go.isclix.com') {
   const product = parsed.searchParams.get('url'), row = byProduct.get(product);
   if (!row) throw Error('UNEXPECTED_FIXTURE_PRODUCT');
   if (row.platform === 'tiktokshop') return {status: 302, headers: {location: parsed.pathname.startsWith('/deep_link/v2/')
    ? `https://click.accesstrade.vn/adv.php?product=${encodeURIComponent(product)}`
    : `https://go.isclix.com/deep_link/v2/1/${publisherId}?url=${encodeURIComponent(product)}`}};
   const target = new URL(product);
   if (tracking) target.searchParams.set('af_siteid', publisherId);
   if (wrongProduct) target.pathname = '/other-product';
   return {status: 302, headers: {location: target.href}};
  }
  if (parsed.hostname === 'click.accesstrade.vn') {
   const target = new URL(parsed.searchParams.get('product'));
   if (tracking) { target.searchParams.set('utm_source', 'accesstrade'); target.searchParams.set('aff_sid', 'AbCdEfGhIjKlMnOpQrSt12345'); }
   if (wrongProduct) target.pathname = '/view/product/9999999999999999999';
   return {status: 200, page_check: 'URL_REACHED', destination_url: target.href};
  }
  return {status: 200, page_check: 'URL_REACHED'};
 }};
}
