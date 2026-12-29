import {isValidProductUrl, normPlatform} from './gtin-mpn-radar.mjs';

// One code per identity in scan order. No extra URLs, tracking links, prices or credentials leave the collector.
export function urlCode(platform, productId, raw) {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return 'M';
  const p = normPlatform(platform);
  if (!isValidProductUrl(raw, p)) return 'X';
  const url = new URL(raw.trim());
  const path = url.pathname;
  const id = String(productId ?? '').trim();
  // In these AT campaigns the suffix identifies a seller listing, not the catalog parent.
  // Keep ambiguous forms in shapeOnly. This is audit evidence, never a purchase gate.
  if (p === 'Tiki' || p === 'Lazada') {
    const tiki = p === 'Tiki';
    const seller = (tiki ? /^62_([1-9]\d*)$/ : /^476_([1-9]\d*)$/).exec(id)?.[1];
    if (!seller || url.hash) return 'S';
    let found;
    if (tiki) {
      if (!/^\/(?:[^/]+-p[1-9]\d*\.html|product\/p?[1-9]\d*)$/.test(path)) return 'S';
      found = /^\?spid=([1-9]\d*)$/.exec(url.search)?.[1];
    } else {
      if (url.search) return 'S';
      found = /^\/products\/(?:[^/]+-)?i[1-9]\d*-s([1-9]\d*)(?:\.html)?$/.exec(path)?.[1];
    }
    return !found ? 'S' : found === seller ? 'I' : 'D';
  }
  if (p !== 'Shopee' && p !== 'TikTok') return 'S';
  // AccessTrade Shopee's campaign prefix is not a shop ID. Never construct a link from it.
  const expected = p === 'Shopee' ? /^(?:322_)?(\d{6,})$/.exec(id)?.[1] : /^\d{6,}$/.test(id) ? id : null;
  if (!expected) return 'S';
  const found = /[/.](\d{6,})$/.exec(path)?.[1];
  return found === expected ? 'I' : 'D';
}

const flags = {I:'matchedItemId', S:'shapeOnly', M:'missing', X:'invalid', D:'idMismatch', U:'unknown'};
export function sourceStats() {
  return {matchedItemId:0, shapeOnly:0, missing:0, invalid:0, idMismatch:0, unknown:0};
}
export function countSource(stats, flag) {
  stats[flags[flag] || 'unknown']++;
}
export function readCodes(data) {
  const s = data.identityUrlCodesV1;
  return typeof s === 'string' && s.length === data.identities?.length && /^[ISMXD]*$/.test(s) ? s : '';
}
export function supplementalTikTok(observations, byId) {
  const keep = new Map();
  for (const o of observations) {
    if (byId.has(o.product_id) || !/^[A-Za-z0-9_.:-]{1,80}$/.test(o.product_id) || !o.name || /https?:|@/i.test(o.name)) continue;
    keep.set(o.product_id, [o.name.slice(0,200), urlCode('TikTok', o.product_id, o.url)]);
  }
  return {
    identities: [...keep].map(([id, [name]]) => [id, name]),
    identityUrlCodesV1: [...keep.values()].map(v => v[1]).join('')
  };
}
