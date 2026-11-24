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
 if (body.resolver && Array.isArray(body.resolver.links)) out.resolver = {...body.resolver, links: body.resolver.links.map(slimLink)};
 return out;
}
