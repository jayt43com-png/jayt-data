const hosts = new Set(['salt.tikicdn.com', 'cdn2.cellphones.com.vn']);
const valid = value => {
 if (typeof value !== 'string') return false;
 try { const url = new URL(value); return url.protocol === 'https:' && hosts.has(url.hostname) && !url.username && !url.password && !url.port; } catch { return false; }
};
const id = row => row?.item_id ?? row?.itemId ?? row?.id;
const url = row => row?.url ?? row?.product_url ?? row?.productUrl;
const platform = row => String(row?.platform ?? row?.merchant ?? row?.partner ?? '').toLowerCase();
const image = row => [row?.image, row?.image_url, row?.imageUrl, row?.media?.src].find(valid);
export function enrichDealImages(deals, feedRecords) {
 const accepted = [], excluded = [];
 for (const deal of deals) {
  const matches = feedRecords.filter(feed => {
   if (platform(deal) && platform(feed) && platform(deal) !== platform(feed)) return false;
   const a = id(deal), b = id(feed), x = url(deal), y = url(feed);
   return a != null && b != null && String(a) === String(b) || typeof x === 'string' && x !== '' && x === y;
  });
  const candidates = [...new Set(matches.map(image).filter(Boolean))];
  const src = image(deal) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!src) { excluded.push({deal, reason: candidates.length > 1 ? 'AMBIGUOUS_FEED_IMAGE' : 'NO_VALID_IMAGE'}); continue; }
  accepted.push({...deal, image: src, media: {...deal.media, src}});
 }
 return {deals: accepted, excluded};
}
