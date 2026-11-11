import {copyGate} from './copy-gate.mjs';
import {CABINET_STATES} from './copy-bank.mjs';

const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const go = value => typeof value === 'string' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value);
const source = item => ({label: item.source.label, checkedAt: item.source.checkedAt});
const priced = item => item && copyGate(item.title) && Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0;

// Public projection only: neither source URLs nor arbitrary snapshot properties escape.
export function liveCabinet(snapshot, current, ids, now) {
 const raw = new Map(snapshot.shelves.flatMap(s => s.items).map(item => [item.id, item]));
 const active = new Map(current.shelves.flatMap(s => s.items).filter(item => priced(item) && item.status === 'AVAILABLE' && go(item.goPath)).map(item => [item.id, item]));
 const view = item => {
  const coupon = item.bestCouponInline;
  const voucher = current.shelves.flatMap(s => s.items).find(row => row.id === coupon?.couponId);
  const validCoupon = coupon && voucher?.status === 'AVAILABLE' && go(voucher.goPath) &&
   voucher.platform === item.platform && voucher.code === coupon.code && voucher.terms === coupon.terms &&
   coupon.source?.goPath === voucher.goPath && coupon.source?.checkedAt === voucher.source.checkedAt &&
   Date.parse(coupon.source.checkedAt) <= now && now - Date.parse(coupon.source.checkedAt) < 86400000 &&
   Date.parse(coupon.expiresAt) > now && Date.parse(coupon.expiresAt) <= Date.parse(voucher.expiresAt) &&
   Number.isSafeInteger(coupon.discountVnd) && coupon.discountVnd > 0 && coupon.discountVnd < item.priceVnd &&
   coupon.remainingVnd === item.priceVnd - coupon.discountVnd;
  return {item_id: item.id, title: item.title, platform: item.platform, price: item.priceVnd,
   goPath: item.goPath, source: source(item), expiresAt: item.expiresAt,
   best_coupon: validCoupon ? {voucher_id: voucher.id, code: voucher.code, terms: voucher.terms,
    discount: coupon.discountVnd, price_after_coupon: coupon.remainingVnd, goPath: voucher.goPath,
    source: source(voucher), expiresAt: coupon.expiresAt} : null};
 };
 const selected = [...new Set(ids)].filter(id => raw.has(id)).slice(0, 12);
 return {generatedAt: snapshot.generatedAt, items: selected.flatMap(id => {
  const item = raw.get(id);
  if (!priced(item) || !item.source?.label || !Number.isFinite(Date.parse(item.source.checkedAt)) ||
   Date.parse(item.source.checkedAt) > now) return [];
  if (active.has(id)) return [{...view(active.get(id)), status: 'AVAILABLE'}];
  if (!(Date.parse(item.expiresAt) <= now)) return [];
  const detail = snapshot.productDetails?.find(row => row.itemId === id);
  const similar = (detail?.similar ?? []).map(row => ({row, candidate: active.get(row.itemId)})).find(({row, candidate}) =>
   candidate && row.category === detail.category && row.canonical_group_key !== detail.canonical_group_key &&
   Date.parse(row.expiresAt) > now && row.price_vnd === candidate.priceVnd && row.goPath === candidate.goPath &&
   candidate.priceVnd >= item.priceVnd * .8 && candidate.priceVnd <= item.priceVnd * 1.2)?.candidate;
  return [{item_id: id, title: item.title, platform: item.platform, status: 'EXPIRED',
   statusLabel: CABINET_STATES.expiredDeal, price: null, best_coupon: null, goPath: null,
   similar: similar ? view(similar) : null}];
 })};
}

export function cabinetResponse(request, {snapshot, current, now}) {
 const url = new URL(request.url);
 const data = liveCabinet(snapshot, current, (url.searchParams.get('i') ?? '').slice(0, 2000).split(',', 40), now);
 const query = '?i=' + encodeURIComponent(data.items.map(item => item.item_id).join(','));
 const lines = data.items.flatMap(item => item.status === 'AVAILABLE' ? [item.title + ' · ' + money(item.price)] :
  [item.title + (item.statusLabel ? ' · ' + item.statusLabel : ''), ...(item.similar ? [item.similar.title + ' · ' + money(item.similar.price)] : [])]);
 const title = lines[0] ?? 'JayT';
 const description = lines.join(' | ') || 'JayT';
 const image = url.origin + '/tu/og.svg' + query;
 const meta = {'og:title': title, 'og:description': description, 'og:image': image,
  'og:image:type': 'image/svg+xml', 'og:image:width': '1200', 'og:image:height': '630',
  'og:url': url.origin + '/tu' + query, 'og:type': 'website'};
 // Revalidate every request: even a short TTL could show a price after its deadline.
 const headers = {'Cache-Control': 'no-store', 'Vary': 'Accept', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'};
 if (url.pathname === '/tu/og.svg') {
  headers['Content-Type'] = 'image/svg+xml; charset=utf-8';
  headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  const text = lines.slice(0, 8).map((line, index) => `<text x="60" y="${140 + index * 58}" font-size="28">${escape(line)}</text>`).join('');
  return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#F5F5F7"/><g fill="#1D1D1F" font-family="sans-serif"><text x="60" y="65" font-size="32">JayT</text>${text}</g></svg>`, {headers});
 }
 if (url.pathname === '/tu/og' || url.pathname === '/tu' && request.headers.get('Accept')?.includes('text/html')) {
  headers['Content-Type'] = 'text/html; charset=utf-8';
  headers['Content-Security-Policy'] = "default-src 'none'; frame-ancestors 'none'";
  return new Response('<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>' + escape(title) + '</title>' +
   Object.entries(meta).map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`).join('') + '</head><body></body></html>', {headers});
 }
 headers['Content-Type'] = 'application/json; charset=utf-8';
 return new Response(JSON.stringify({...data, og: meta}), {headers});
}
