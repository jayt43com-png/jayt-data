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
