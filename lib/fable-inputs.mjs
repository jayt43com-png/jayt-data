import {isDeepStrictEqual} from 'node:util';
import {classifyCoupon} from './coupon-benefits.mjs';
import {voucherPrecheck} from './voucher-precheck.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {sourceTime} from './data-window.mjs';

const DAY = 86400000;
const text = value => typeof value === 'string' && value.trim().length > 0;

// Server-only adapters. A code is never an identity, and missing conditions stay unknown.
export function fableCoupons(input = {}, {now = Date.now(), allowFixtures = false} = {}) {
 const candidates = [], held = [], seen = new Map(), conflicts = new Set();
 const batches = [['tiki', input.tikiCoupons, 'codes'], ['wallet', input.walletOffers, 'records']];
 for (const [kind, batch, field] of batches) {
  if (!batch) { held.push({kind, reason: 'INPUT_MISSING'}); continue; }
  if (!Array.isArray(batch[field]) || batch[field].length > 500) { held.push({kind, reason: 'INPUT_INVALID_OR_TOO_LARGE'}); continue; }
  for (const row of batch[field]) {
   const reject = reason => held.push({kind, id: row?.voucher_id ?? row?.id ?? null, reason});
   const voucherId = row?.voucher_id ?? row?.id;
   if (!row || !text(row.source) || !(text(voucherId) || Number.isSafeInteger(voucherId) && voucherId >= 0) ||
       (batch.fixtureOnly || row.fixtureOnly) && !allowFixtures ||
       ['HELD', 'ERROR'].includes(batch.status) || row.status === 'HELD') { reject('SOURCE_OR_ID_INVALID'); continue; }
   const observed = sourceTime(row.observed_at), end = sourceTime(row.expires_at ?? row.end);
   if (!(observed <= now && now - observed < DAY && end > now)) { reject('STALE_OR_EXPIRED'); continue; }
   if (kind === 'tiki' && (row.source_kind ?? row.source) !== 'AT_COUPON_BY_URL') { reject('SOURCE_KIND_INVALID'); continue; }
   const platforms = kind === 'tiki' ? ['tiki'] : row.platforms;
   let source;
   try { source = new URL(row.source_url ?? row.product_url); } catch {}
   if (!Array.isArray(platforms) || !platforms.length || source?.protocol !== 'https:' || source.username || source.password) { reject('SOURCE_OR_PLATFORM_MISSING'); continue; }
   for (const platform of new Set(platforms)) {
    if (!['shopee', 'tiktokshop', 'lazada', 'tiki'].includes(platform)) { reject('PLATFORM_INVALID'); continue; }
    const product_url = row.platform_urls?.[platform] ?? row.product_url;
    const action = entertainmentAction(product_url, {links: input.links ?? [], now, fixtureOnly: allowFixtures});
    const link = (input.links ?? []).find(entry => entry.goPath === action.href);
    if (!action.href || link?.platform !== platform || row.affiliate_url && row.affiliate_url !== link.aff_link) { reject('AFFILIATE_UNVERIFIED'); continue; }
    const terms = row.terms ?? row.conditions;
    const title = row.title ?? row.name;
    if (!text(title) || !text(terms)) { reject('COPY_OR_CONDITIONS_MISSING'); continue; }
    const record = {...row, id: `${kind}:${row.provider ?? row.source_kind ?? row.source}:${row.voucher_id ?? row.id}`, platform,
     scope: row.scope === 'platform' || row.scope === 'platform_wide' ? 'toan_san' : row.scope,
     title, terms, product_url, source_url: row.source_url ?? row.product_url,
     observed_at: new Date(observed).toISOString(), checked_at: new Date(observed).toISOString(),
     expires_at: new Date(end).toISOString(), stop_display_at: new Date(Math.min(end, observed + DAY)).toISOString(),
     affiliate_url: link.aff_link, aff_link: link.aff_link, publicLinks: {source: action.href},
     ...(link.affiliateEvidence ? {affiliateEvidence: link.affiliateEvidence} : {}),
     fixtureOnly: Boolean(batch.fixtureOnly || row.fixtureOnly),
     classification: row.classification ?? classifyCoupon({...row, platform, merchant: platform, name: title, content: terms,
      minimum_spend: row.minimum_spend ?? row.min_spend, max_value: row.max_value ?? row.cap})};
    if (!voucherPrecheck([record]).records.length) { reject('CONDITIONS_UNKNOWN'); continue; }
    const key = JSON.stringify([platform, record.id]), old = seen.get(key);
    if (old && !isDeepStrictEqual(old, record)) { conflicts.add(key); reject('IDENTITY_CONFLICT'); }
    else if (!old) { seen.set(key, record); candidates.push(record); }
   }
  }
 }
 return {records: candidates.filter(row => !conflicts.has(JSON.stringify([row.platform, row.id]))), held};
}
