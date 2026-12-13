import {brotliCompressSync, brotliDecompressSync, constants, gunzipSync} from 'node:zlib';
// 21/11 payload diet (cap 5.5 MiB, not raised): what the published row does not need is left out of it. Pure: returns a new body.
//  - snapshot.copyFields: server-side only (the worker lists it in SNAPSHOT_INTERNAL_TOP and never serves it); it is rebuilt every run.
//  - snapshot.basketFiller / groupBuyOffer: id -> offer maps where almost every value is null; an absent id reads the same as null.
//  - shelf item.sparkline: no screen reads it (the detail carries the same series as price_series); about 175 KB.
//  - resolver.links: slimmed like routes (slimLink keeps exactly the redirect parameters the checks read).
const pruneNulls = map => map && typeof map === 'object' && !Array.isArray(map) ? Object.fromEntries(Object.entries(map).filter(([, value]) => value !== null && value !== undefined)) : map;
export function compactPayloadBody(body, {slimLink = link => link} = {}) {
 const out = {...body};
 if (body.snapshot && typeof body.snapshot === 'object') {
  const {copyFields, ...snapshot} = body.snapshot;
  for (const key of ['basketFiller', 'groupBuyOffer']) if (key in snapshot) snapshot[key] = pruneNulls(snapshot[key]);
  if (Array.isArray(snapshot.shelves)) snapshot.shelves = snapshot.shelves.map(shelf => Array.isArray(shelf?.items) ? {...shelf, items: shelf.items.map(({sparkline, ...item}) => item)} : shelf);
  out.snapshot = snapshot;
 }
 if (body.resolver && Array.isArray(body.resolver.links)) out.resolver = {...body.resolver, links: dedupeResolverEvidence(body.resolver.links.map(slimLink), body.routes)};
 return out;
}
// 29/11 V2-11420: every link on the shelves sits in the row twice, in routes and in resolver.links, each with its ~3.6 KB redirect evidence (payload 6.1 MB with 197 deals, cap 5.5 MiB).
// A resolver link whose evidence is identical to its route's keeps a marker instead; readers call hydrateResolverLinks, so what they see is byte-for-byte what they saw before.
export const REPORT_FROM_ROUTES = 'routes';
export function dedupeResolverEvidence(links, routes) {
 const byPath = new Map((Array.isArray(routes) ? routes : []).map(route => [route?.goPath, route]));
 return links.map(link => {
  const route = byPath.get(link?.goPath);
  if (!link?.redirect_report || !route?.redirect_report || JSON.stringify(route.redirect_report) !== JSON.stringify(link.redirect_report)) return link;
  const {redirect_report, ...rest} = link;
  return {...rest, redirect_report_from: REPORT_FROM_ROUTES};
 });
}
export function hydrateResolverLinks(links, routes) {
 if (!Array.isArray(links) || !links.some(link => link?.redirect_report_from)) return links;
 const byPath = new Map((Array.isArray(routes) ? routes : []).map(route => [route?.goPath, route]));
 return links.map(link => {
  if (link?.redirect_report_from !== REPORT_FROM_ROUTES) return link;
  const {redirect_report_from, ...rest} = link, route = byPath.get(link.goPath);
  return route?.redirect_report ? {...rest, redirect_report: route.redirect_report} : rest;
 });
}
// 08/12 TĐH: dòng D1 sát trần ~8,9 MB nên d1-enrich không ghi được mã ghép. `input` và bằng chứng chuyển hướng của routes chỉ vòng dữ liệu đọc lại
// (retainedInput), Worker không đọc: nén gzip vào `packed`. Không mất dữ liệu; unpackPayload dựng lại y nguyên.
// 12/12 M2: gói chạm trần 3,3 MiB -> nén brotli (tiền tố 'br:') thay gzip, bớt ~66 KB, không mất dữ liệu. Gói cũ nén gzip vẫn đọc được và được nén lại ở lượt ghi kế.
const BR = 'br:';
const nen = raw => BR + brotliCompressSync(raw, {params: {[constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length}}).toString('base64');
const giai = packed => packed.startsWith(BR) ? brotliDecompressSync(Buffer.from(packed.slice(BR.length), 'base64')) : gunzipSync(Buffer.from(packed, 'base64'));
export function packPayload(body) {
 if (typeof body?.packed === 'string' && !body.packed.startsWith(BR)) return {...body, packed: nen(giai(body.packed))};
 if (!body || body.packed || !body.input || !Array.isArray(body.routes)) return body;
 const reports = {};
 const routes = body.routes.map(route => {
  if (!route?.goPath || !route.redirect_report || reports[route.goPath]) return route;
  const {redirect_report, ...rest} = route;
  reports[route.goPath] = redirect_report;
  return rest;
 });
 const {input, ...rest} = body;
 return {...rest, routes, packed: nen(Buffer.from(JSON.stringify({input, reports})))};
}
export function unpackPayload(body) {
 if (!body || typeof body.packed !== 'string') return body;
 const {packed, ...rest} = body, {input, reports} = JSON.parse(giai(packed).toString('utf8'));
 const left = {...reports};
 const routes = (rest.routes ?? []).map(route => {
  const report = route?.goPath && !route.redirect_report ? left[route.goPath] : null;
  if (!report) return route;
  delete left[route.goPath];
  return {...route, redirect_report: report};
 });
 return {...rest, routes, input};
}
// 13/12 M2 (vòng 49055765567: gói 3.630.312 > trần 3.460.301, bước gắn deal bị bỏ, khách xem gói 11 giờ): bỏ phần KHÔNG trang nào đọc.
// Đã đối chiếu Worker + giao diện ở jayt-go-live-1 và go-live-3. Không bỏ món, mã, đường mua, ảnh, giá hay điều kiện nào.
//  - coupon_ids: không trang nào đọc; chi tiết mã nằm ở kệ vouchers-* và khóa ma:<sàn>. Món không có added_by giữ mảng rỗng vì vong-cloud-gate nhận ra món chèn bằng trường này.
//  - sold_read_at: không trang nào đọc. refresh_by, statusReason: Worker tự xóa trước khi trả cho khách (SNAPSHOT_INTERNAL_ITEM), không đọc chỗ nào khác.
//  - media của món CÓ ảnh: nền chờ, màu chờ, tiêu điểm giữa, srcset rỗng (kèm sizes). fallback giữ active, text, background, color vì giao diện có đọc.
//  - contextScore, contextTag, evidence_level, category_price_band, price_position: cùng danh sách Worker tự xóa, không chỗ nào khác đọc; decision_label: trùng decision.label, không trang nào đọc.
const KHONG_DOC = ['refresh_by', 'statusReason', 'sold_read_at', 'contextScore', 'contextTag', 'evidence_level', 'category_price_band', 'price_position', 'decision_label'];
export function boPhanKhongDoc(body) {
 for (const shelf of (body?.snapshot ?? body)?.shelves ?? []) for (const x of Array.isArray(shelf?.items) ? shelf.items : []) {
  if (!x || typeof x !== 'object') continue;
  if (Array.isArray(x.coupon_ids)) { if (x.added_by === 'd1-enrich') delete x.coupon_ids; else x.coupon_ids = []; }
  for (const k of KHONG_DOC) delete x[k];
  const m = x.media;
  if (!m || typeof m !== 'object' || !m.src || m.fallback?.active !== false) continue;
  const {background, placeholderColor, ...g} = m;
  if (g.srcset === '') { delete g.srcset; delete g.sizes; }
  if (g.focal?.x === 0.5 && g.focal?.y === 0.5) delete g.focal;
  const {type, platform, excludeFromImageRow, ...fb} = m.fallback;
  x.media = {...g, fallback: fb};
 }
 return body;
}
