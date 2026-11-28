import permissions from '../../config/campaign-permissions.json' with {type: 'json'};
import {parseLazAffiliateCsv} from '../../scripts/lazada-feed-job.mjs';
import {classifyCoupon, couponNumber} from '../coupon-benefits.mjs';
import {sourceTime} from '../data-window.mjs';
import {guardRecord} from '../truth-and-affiliate-guard.mjs';
import {entertainmentAction} from '../entertainment-links.mjs';

const DAY = 86400000;
const providers = new Set(['SHOPEE_AFFILIATE', 'LAZAFFILIATE', 'TIKTOK_SHOP', 'CELLPHONES', 'VOUCHER_HUB']);
const aliases = {tikivn: 'tiki', tiktok: 'tiktokshop', 'tiktok shop': 'tiktokshop', 'tiktok-shop': 'tiktokshop'};
const platformKey = value => aliases[String(value).toLowerCase()] ?? String(value ?? '').toLowerCase();
const text = value => typeof value === 'string' ? value.normalize('NFC').trim() : '';
const id = value => typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : text(value);
const boolean = value => value === true || value === 'true' ? true : value === false || value === 'false' ? false : null;
const fieldAliases = {'voucher id': 'voucher_id', 'coupon id': 'voucher_id', 'voucher code': 'code', 'coupon code': 'code',
 'mã giảm giá': 'code', 'go path': 'go_path', 'source url': 'source_url', 'observed at': 'observed_at',
 'start time': 'start_time', 'end time': 'end_time', 'min spend': 'min_spend', 'discount value': 'discount_value',
 'discount percentage': 'discount_percentage', 'max discount': 'max_discount', 'shop id': 'shop_id',
 'new user only': 'new_user_only', 'remain true': 'remain_true'};

function fields(row) {
 if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
 const result = {};
 for (const [key, value] of Object.entries(row)) {
  const header = key.normalize('NFC').trim().toLowerCase().replace(/_/g, ' ');
  const mapped = fieldAliases[header] ?? header.replace(/\s+/g, '_');
  if (Object.hasOwn(result, mapped)) throw Error('EXTERNAL_VOUCHER_DUPLICATE_COLUMN');
  result[mapped] = value;
 }
 return result;
}

function sourceRows(source) {
 const data = source.csv ?? source.data ?? source.records;
 if (source.format === 'csv' || source.csv !== undefined) {
  if (typeof data !== 'string') throw Error('EXTERNAL_VOUCHER_CSV_INVALID');
  return parseLazAffiliateCsv(data, {requiredHeaders: []});
 }
 const parsed = typeof data === 'string' ? JSON.parse(data.replace(/^\uFEFF/, '')) : data;
 const rows = Array.isArray(parsed) ? parsed : parsed?.records ?? parsed?.data;
 if (!Array.isArray(rows)) throw Error('EXTERNAL_VOUCHER_JSON_INVALID');
 return rows;
}

// Normalized coupon interchange used by build-snapshot/coupon-benefits; no transport or writes.
// Code-less official hubs stay separate from code-bearing records, never become invented codes.
export function importExternalVouchers(input = {}, {now = Date.now(), config = permissions, links = input?.links ?? []} = {}) {
 if (!input || typeof input !== 'object' || Array.isArray(input) || !Number.isFinite(now) ||
     !Array.isArray(input.sources ?? []) || !Array.isArray(links)) throw Error('EXTERNAL_VOUCHER_INPUT_INVALID');
 const records = [], hubs = [], held = [], sourceErrors = [], seen = new Set();
 for (const [sourceIndex, source] of (input.sources ?? []).entries()) {
  let rows;
  try {
   if (!source || !providers.has(source.provider)) throw Error('EXTERNAL_VOUCHER_PROVIDER_INVALID');
   rows = sourceRows(source);
  } catch (error) {
   sourceErrors.push({source: sourceIndex, reason: error.message,
    // Official pages checked 2026-11-28: promotions are discoverable, but Smember
    // codes require login and may be personal; an article is not a public code feed.
    ...(source?.provider === 'CELLPHONES' ? {recovery: {
     method: 'MANUAL_OFFICIAL_CAPTURE',
     source_url: 'https://cellphones.com.vn/danh-sach-khuyen-mai',
     instructions_url: 'https://cellphones.com.vn/sforum/khuyen-mai-combo-san-pham-apple',
     steps: [
      'Follow the official promotion to its current terms; sign in to the CellphoneS website/app and open Smember > Ma giam gia.',
      'Capture only publicly shareable codes with their actual voucher_id, title, scope, eligibility, benefit, start_time and end_time; never pool account-bound vouchers.',
      'Save the original source_url, source and observed_at with the captured fields in state/inbox/external-vouchers.json under provider CELLPHONES.',
      'Bind go_path to an existing verified affiliate link; leave data empty when no shareable code or complete terms are available.'
     ]
    }} : {})});
   continue;
  }
  for (const [rowIndex, raw] of rows.entries()) {
   const reject = reason => held.push({source: sourceIndex, row: rowIndex + 1, reason});
   let row;
   try { row = fields(raw); } catch { reject('DUPLICATE_COLUMN'); continue; }
   if (!row) { reject('ROW_INVALID'); continue; }
   const platform = platformKey(row.platform ?? source.platform), provider = source.provider;
   if (!['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'].includes(platform) ||
       source.platform && platform !== platformKey(source.platform) ||
       provider === 'SHOPEE_AFFILIATE' && platform !== 'shopee' ||
       provider === 'LAZAFFILIATE' && platform !== 'lazada' ||
       provider === 'TIKTOK_SHOP' && platform !== 'tiktokshop' ||
       provider === 'CELLPHONES' && platform !== 'cellphones') { reject('PLATFORM_INVALID'); continue; }
   const matches = links.filter(link => link?.goPath === (row.go_path ?? row.gopath));
   const link = matches.length === 1 ? matches[0] : null;
   const channel = config.channels?.[link?.affiliateEvidence?.provider === 'LAZAFFILIATE' ? 'lazaffiliate' : platform];
   if (!channel || channel.campaign !== 'APPROVED' || channel.publication !== 'ALLOWED_WITH_GUARD' ||
       channel.link !== 'ISSUED_LINK_REQUIRED') { reject('CAMPAIGN_NOT_APPROVED'); continue; }
   if (!link || link.platform !== platform || !id(link.campaign_id) ||
       link.network !== (link.affiliateEvidence?.provider ?? 'ACCESSTRADE') ||
       !Number.isFinite(sourceTime(link.checked_at)) || sourceTime(link.checked_at) > now ||
       channel.campaignId && id(link.campaign_id) !== channel.campaignId ||
       row.campaign_id !== undefined && id(row.campaign_id) !== id(link.campaign_id)) { reject('GO_CAMPAIGN_INVALID'); continue; }
   const voucherId = id(row.voucher_id ?? row.id), title = text(row.title ?? row.name);
   const evidence = Object.hasOwn(row, 'source') || Object.hasOwn(row, 'observed_at') ? row : source;
   const provenance = text(evidence.source), captured = sourceTime(evidence.observed_at);
   const start = sourceTime(row.starts_at ?? row.start_time), end = sourceTime(row.expires_at ?? row.end_time);
   if (!voucherId || !title || /[<>]|https?:\/\//i.test(title)) { reject('IDENTITY_OR_TITLE_MISSING'); continue; }
   if (!provenance || !Number.isFinite(captured) || captured > now || now - captured >= DAY) { reject('SOURCE_MISSING_OR_STALE'); continue; }
   if (!Number.isFinite(start) || !Number.isFinite(end) || start > now || end <= now || end <= start ||
       new Date(end).getUTCFullYear() >= new Date(now).getUTCFullYear() + 5) { reject('TIME_WINDOW_INVALID'); continue; }
   const sourceUrl = text(row.source_url ?? row.url), fixtureOnly = input.fixtureOnly === true || source.fixtureOnly === true || row.fixture_only === true || row.fixture_only === 'true' || provenance === 'fixture';
   const action = entertainmentAction(sourceUrl, {links, now, config, fixtureOnly});
   if (!action.href || action.href !== link.goPath || link.redirect_report.results[0].steps.length > 3) { reject(action.affiliate_status === 'VERIFIED_CAPTURE' ? 'REDIRECT_TOO_LONG' : action.affiliate_status); continue; }
   const scope = row.scope === 'platform_wide' || row.scope === 'toan_san' ? 'toan_san' : row.scope;
   const shop = id(row.shop_id);
   if (!['toan_san', 'shop', 'category'].includes(scope) || scope === 'shop' && (!shop || shop === '0') ||
       scope !== 'shop' && shop && shop !== '0') { reject('SCOPE_INVALID'); continue; }
   const hub = provider === 'VOUCHER_HUB', code = hub ? null : text(row.code ?? row.coupon_code);
   if (!hub && !/^[A-Za-z0-9_-]{2,100}$/.test(code) || hub && text(row.code ?? row.coupon_code)) { reject('CODE_INVALID'); continue; }
   const description = text(row.description ?? row.terms) || title;
   if (/(?:thực phẩm chức năng|\btpcn\b|cá cược|crypto|cho vay|hoa hồng)/iu.test(title + ' ' + description)) { reject('EXCLUDED_OFFER'); continue; }
   const classification = hub ? null : classifyCoupon({name: title, content: description,
    discount_value: row.discount_value, discount_percentage: row.discount_percentage,
    minimum_spend: row.minimum_spend ?? row.min_spend, max_value: row.max_value ?? row.max_discount,
    freeship: boolean(row.freeship), new_customer_only: boolean(row.new_user_only ?? row.new_customer_only),
    categories: row.category_ids ?? row.categories});
   if (classification) {
    const c = classification;
    if (!c.kind || c.kind === 'AMBIGUOUS' || [c.discount_value, c.discount_percentage, c.minimum_spend, c.max_value].some(n => n !== null && (!Number.isSafeInteger(n) || n < 0 || n > 1000000000)) ||
        c.discount_percentage > 100 || c.kind === 'PERCENT' && !(c.max_value > 0)) { reject('BENEFIT_INVALID'); continue; }
   }
   const record = {id: `${platform}:${provider}:${voucherId}`, voucher_id: voucherId, platform, merchant: platform, provider,
    code, title, description, scope, shop_id: scope === 'shop' ? shop : null,
    source: provenance, source_url: sourceUrl, observed_at: new Date(captured).toISOString(), checked_at: new Date(captured).toISOString(),
    not_before: new Date(start).toISOString(), expires_at: new Date(end).toISOString(), expiry_known: true,
    stop_display_at: new Date(Math.min(end, captured + DAY)).toISOString(),
    go_path: action.href, goPath: action.href, affiliate_url: link.aff_link, publicLinks: {source: action.href},
    ...(link.affiliateEvidence ? {affiliateEvidence: link.affiliateEvidence} : {}),
    kind: hub ? 'COLLECTIBLE_HUB' : classification.kind, fixtureOnly,
    publication: fixtureOnly ? 'HELD_FIXTURE' : 'VERIFIED_CAPTURE', validation: 'PUBLISHED',
    ...(classification ? {classification, discount_value: classification.discount_value, discount_percentage: classification.discount_percentage,
     minimum_spend: classification.minimum_spend, max_value: classification.max_value} : {})};
   if (boolean(row.remain_true) === true) {
    const remain = couponNumber(row.remain);
    if (remain === null || !Number.isSafeInteger(remain) || remain < 0) { reject('REMAIN_INVALID'); continue; }
    record.remain = remain; record.remain_true = true;
   }
   if (guardRecord(record, {now, config, goRoutes: {[action.href]: link.aff_link}}).status !== 'AVAILABLE') { reject('AFFILIATE_OR_TRUTH_INVALID'); continue; }
   const key = JSON.stringify([platform, voucherId]);
   if (seen.has(key)) { reject('DUPLICATE_VOUCHER'); continue; }
   seen.add(key); (hub ? hubs : records).push(record);
  }
 }
 return {records, hubs, held, sourceErrors};
}
