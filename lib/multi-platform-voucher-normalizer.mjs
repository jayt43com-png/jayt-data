// V2-10821 / CB-01, TL-04: one voucher contract for Shopee, Lazada, TikTok Shop, CellphoneS and Tiki.
// Pure functions, no I/O. Never invents a value: missing/invalid input is rejected with a reason, not guessed.
// Noi day: do chat du lieu noi (build-snapshot goi normalizeVouchers, UI doc report.byPlatform va voucher.is_freeship).
import {sourceTime} from './data-window.mjs';

export const VOUCHER_PLATFORMS = Object.freeze(['shopee', 'lazada', 'tiktokshop', 'cellphones', 'tiki']);
export const BASKET_TIERS = Object.freeze([100000, 300000, 500000]);
const ALIASES = Object.freeze({tikivn: 'tiki', tiktok: 'tiktokshop', 'tiktok shop': 'tiktokshop', 'tiktok-shop': 'tiktokshop', tiktok_cps: 'tiktokshop',
 cps: 'cellphones', cellphones_cps: 'cellphones', 'cellphone s': 'cellphones', lazaffiliate: 'lazada', laz: 'lazada'});
const SHIP = /\bfree\s?ship\b|\bfs\b|mien phi (?:van chuyen|giao hang|ship)|miễn phí (?:vận chuyển|giao hàng|ship)|giảm phí (?:vận chuyển|giao hàng|ship)|giam phi (?:van chuyen|giao hang|ship)|phí vận chuyển/iu;
const NEG_SHIP = /(?:không|chưa|hết|ngoại trừ|trừ|khong|chua|ngoai tru)\s+(?:có\s+|còn\s+|áp dụng\s+)?(?:mã\s+)?(?:free\s?ship|miễn phí (?:vận chuyển|giao hàng|ship)|mien phi (?:van chuyen|giao hang|ship))/iu;

const pick = (row, ...keys) => { for (const k of keys) { const v = row?.[k] ?? row?.coupons?.[0]?.[k]; if (v !== undefined && v !== null && v !== '') return v; } return undefined; };
const num = v => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; if (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/u.test(v.trim())) return Number(v); return null; };
const text = v => typeof v === 'string' ? v.normalize('NFC').replace(/<[^>]*>/g, ' ').replace(/\s+/gu, ' ').trim() : '';

export function platformOf(row) {
 const raw = text(pick(row, 'platform', 'merchant', 'san', 'partner', 'source_platform')).toLowerCase();
 const key = ALIASES[raw] ?? raw;
 return VOUCHER_PLATFORMS.includes(key) ? key : null;
}

function scopeOf(row, freeship) {
 const raw = text(pick(row, 'scope', 'scope_kind', 'apply_scope')).toLowerCase();
 if (['platform', 'category', 'shop'].includes(raw)) return raw;
 const shop = pick(row, 'shop_id', 'seller_id', 'store_id'), cat = pick(row, 'category', 'category_id', 'category_ids');
 if (num(shop) > 0 || (typeof shop === 'string' && shop.trim() && num(shop) === null)) return 'shop';
 if (Array.isArray(cat) ? cat.length > 0 : (cat !== undefined && cat !== '')) return 'category';
 return 'platform';
}

// Returns {ok:true, voucher} or {ok:false, id, platform, reason}. reason is a stable code.
export function normalizeMultiPlatformVoucher(row, {now = Date.now()} = {}) {
 const id = pick(row, 'voucher_id', 'id', 'promotion_id');
 const fail = (reason, platform = null) => ({ok: false, id: id === undefined ? null : String(id), platform, reason});
 if (!row || typeof row !== 'object' || Array.isArray(row)) return fail('not_object');
 const platform = platformOf(row);
 if (!platform) return fail('unknown_platform');
 const code = text(pick(row, 'code', 'coupon_code', 'voucher_code')).replace(/\s+/gu, '').toUpperCase();
 const link = text(pick(row, 'source_url', 'url', 'link', 'aff_link', 'deeplink', 'origin_link'));
 if (!code) return fail('missing_code', platform);
 if (!/^https:\/\//iu.test(link)) return fail('missing_link', platform);
 const end = sourceTime(pick(row, 'end_time', 'expires_at', 'expiresAt', 'valid_to', 'end'));
 if (!Number.isFinite(end)) return fail('missing_expiry', platform);
 if (!(end > now)) return fail('expired', platform);
 const start = sourceTime(pick(row, 'start_time', 'valid_from', 'start'));
 if (Number.isFinite(start) && start > now + 86400000 * 366) return fail('start_in_far_future', platform);
 const observed = sourceTime(pick(row, 'observed_at', 'checked_at'));
 if (!Number.isFinite(observed)) return fail('missing_observed_at', platform);
 const minRaw = pick(row, 'min_spend_vnd', 'min_spend', 'minimum_spend', 'min_order_value');
 const minSpend = minRaw === undefined ? null : num(minRaw);
 if (minRaw !== undefined && (minSpend === null || minSpend < 0)) return fail('bad_min_spend', platform);
 const pct = num(pick(row, 'discount_percentage', 'percent', 'discount_percent')), val = num(pick(row, 'discount_value', 'discount_vnd', 'amount'));
 const cap = num(pick(row, 'max_discount_vnd', 'max_value', 'cap_vnd', 'freeship_cap_vnd'));
 if ((pct !== null && (pct <= 0 || pct > 90)) || (val !== null && (val < 0 || val > 20000000)) || (cap !== null && (cap < 0 || cap > 20000000))) return fail('absurd_discount', platform);
 if (pct === null && val === null && cap === null && !SHIP.test(text(pick(row, 'content', 'title', 'name', 'description')))) return fail('no_benefit', platform);
 const body = text([pick(row, 'content'), pick(row, 'title'), pick(row, 'name'), pick(row, 'description')].filter(Boolean).join(' '));
 const flag = pick(row, 'is_freeship', 'freeship');
 const is_freeship = typeof flag === 'boolean' ? flag : /^(?:FSV|FS|FREESHIP)[-_]/iu.test(code) ? true : NEG_SHIP.test(body) ? false : SHIP.test(body);
 const scope = scopeOf(row, is_freeship);
 return {ok: true, voucher: {voucher_id: id === undefined ? `${platform}:${code}` : String(id), platform, code, scope, is_freeship,
  freeship_cap_vnd: is_freeship ? (cap ?? val ?? null) : null,
  min_spend_vnd: minSpend, discount_percentage: pct, discount_value_vnd: is_freeship ? null : val, max_discount_vnd: is_freeship ? null : cap,
  source_url: link, expires_at: new Date(end).toISOString(), observed_at: new Date(observed).toISOString()}};
}

// Normalizes a feed, de-duplicates on platform+code (keeps the freshest observation) and reports live/freeship counts
// per platform and per basket tier (a voucher is usable at a tier when min_spend_vnd is known and <= tier, or unconditional when min_spend is 0).
export function normalizeVouchers(records, {now = Date.now(), tiers = BASKET_TIERS} = {}) {
 if (!Array.isArray(records)) throw new TypeError('records must be an array');
 const rejected = [], best = new Map();
 for (const row of records) {
  const out = normalizeMultiPlatformVoucher(row, {now});
  if (!out.ok) { rejected.push({id: out.id, platform: out.platform, reason: out.reason}); continue; }
  const v = out.voucher, key = v.platform + '|' + v.code, old = best.get(key);
  if (old) { rejected.push({id: v.voucher_id, platform: v.platform, reason: 'duplicate'}); if (sourceTime(v.observed_at) <= sourceTime(old.observed_at)) continue; }
  best.set(key, v);
 }
 const vouchers = [...best.values()].sort((a, b) => a.platform.localeCompare(b.platform) || a.code.localeCompare(b.code));
 const byPlatform = Object.fromEntries(VOUCHER_PLATFORMS.map(p => [p, {live: 0, freeship: 0, byTier: Object.fromEntries(tiers.map(t => [t, {live: 0, freeship: 0}]))}]));
 for (const v of vouchers) {
  const slot = byPlatform[v.platform]; slot.live++; if (v.is_freeship) slot.freeship++;
  for (const t of tiers) if (v.min_spend_vnd !== null && v.min_spend_vnd <= t) { slot.byTier[t].live++; if (v.is_freeship) slot.byTier[t].freeship++; }
 }
 return {vouchers, rejected, report: {byPlatform, total_live: vouchers.length, total_freeship: vouchers.filter(v => v.is_freeship).length, tiers: [...tiers]}};
}
