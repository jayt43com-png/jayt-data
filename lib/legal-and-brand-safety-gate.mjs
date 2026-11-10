import rules from '../config/brand-safety-rules.json' with {type: 'json'};
import {mkdir, writeFile, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {sourceTime} from './data-window.mjs';

const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const normalized = value => fold(value).replace(/\p{Cf}/gu, '').replace(/[^a-z0-9%:/]+/g, ' ');
const pattern = (value, flags = 'i') => new RegExp('(?:^|[^a-z0-9])(?:' + value + ')(?=$|[^a-z0-9])', flags);
const yes = value => [true, 1, 'true', '1', 'yes'].includes(value);
const no = value => [false, 0, 'false', '0'].includes(value);
const displayFields = new Set(['title', 'name', 'movie', 'description', 'desc', 'coupon_desc', 'content', 'terms', 'reason', 'selection_reason', 'source_description', 'sourceDescription', 'label', 'promotion']);
const copyChildren = row => [row.source, ...(Array.isArray(row.coupons) ? row.coupons : [])]
 .filter(value => value && typeof value === 'object');
const safetyCopy = row => [...displayFields].map(key => row[key]).filter(value => typeof value === 'string')
 .concat(copyChildren(row).flatMap(safetyCopy));
const identity = row => JSON.stringify([row.platform ?? row.domain ?? row.merchant, String(row.id ?? row.product_id)]);
const time = row => sourceTime(row.observed_at ?? row.observedAt ?? row.update_time);
const money = value => Number.isSafeInteger(value) && value > 0;
const official = row => yes(row.is_mall) || yes(row.isMall) || yes(row.is_official) || yes(row.isOfficial) || yes(row.is_official_shop) ||
 yes(row.shop?.is_mall) || yes(row.shop?.is_official);
const https = value => {
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
};

// Retain original indices when folding accents, so removal preserves Vietnamese copy.
export function cleanSafetyCopy(value, config = rules) {
 if (typeof value !== 'string') return value;
 let folded = '', positions = [];
 for (let index = 0; index < value.length;) {
  const char = String.fromCodePoint(value.codePointAt(index)), start = index;
  index += char.length;
  const part = fold(char).replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' ');
  folded += part;
  for (let n = 0; n < part.length; n++) positions.push([start, index]);
 }
 const spans = config.exaggerated.flatMap(rule => [...folded.matchAll(pattern(rule, 'gi'))].map(match => {
  const leading = /^[^a-z0-9]/.test(match[0]) ? 1 : 0;
  return [positions[match.index + leading][0], positions[match.index + match[0].length - 1][1]];
 }));
 if (!spans.length) return value;
 return value.split('').map((char, index) => spans.some(([start, end]) => index >= start && index < end) ? '' : char).join('')
  .replace(/\s+/g, ' ').replace(/^[\s,;:|·!–-]+|[\s,;:|·!–-]+$/g, '').trim();
}

function publicationRestricted(row) {
 if (!row || typeof row !== 'object') return false;
 if (yes(row.is_private) || yes(row.isPrivate) || yes(row.no_publication) || yes(row.do_not_publish) || yes(row.publication_prohibited) || yes(row.no_public) ||
     no(row.allow_public) || no(row.allow_publication) || no(row.public_allowed) || no(row.can_publish) || no(row.is_public_allowed) || no(row.allow_public_posting) || no(row.is_public)) return true;
 if (['private', 'internal', 'prohibited', 'no_publication'].includes(fold(row.visibility ?? row.publication_scope))) return true;
 const restriction = normalized([row.publication_restriction, row.restrictions, ...safetyCopy(row)].filter(value => typeof value === 'string').join(' '));
 return /\b(?:cam (?:dang|cong khai)|khong (?:duoc |cho phep )?(?:dang|chia se|cong bo) cong khai|do not publish|not for public|private coupon)\b/.test(restriction) ||
  [row.permissions, row.campaign, row.coupons].some(value => Array.isArray(value) ? value.some(publicationRestricted) : value && typeof value === 'object' && publicationRestricted(value));
}

export function legalAndBrandSafetyGate(row, {now = Date.now(), config = rules, brandPriceReferences = []} = {}) {
 if (!row || typeof row !== 'object' || Array.isArray(row)) return {eligible: false, reason: 'INVALID_SAFETY_RECORD'};
 if (!Number.isFinite(now)) throw Error('BRAND_SAFETY_CLOCK_INVALID');
 const reject = reason => ({eligible: false, reason, record: null, changes: []});
 if (publicationRestricted(row)) return reject('PUBLICATION_PROHIBITED');
 const copy = safetyCopy(row).join(' ');
 const words = normalized(copy);
 if (config.counterfeit.some(rule => pattern(rule).test(words))) return reject('COUNTERFEIT_SIGNAL');
 // Sensitive categories are a JayT publication exclusion, not a legal accusation.
 // A book about using medicine correctly is not a medicine offer (V2-299 review). Only the generic educational phrase is masked, and never when
 // the copy sells, gives or doses anything; every other restricted word, and any companion product, still blocks.
 let restrictedSource = copy + ' ' + [row.category, row.cate, row.product_type].join(' ');
 if (fold(row.category ?? row.cate).trim() === 'sach' && !/(?<![\p{L}\p{N}])(?:bán|tặng|kèm|mua|khuyến\s+mãi|giảm\s+giá)(?![\p{L}\p{N}])|\d+(?:[.,]\d+)?\s*(?:mg|mcg|ml|iu|viên|vỉ|hộp)(?![\p{L}\p{N}])/iu.test(copy.replace(/(?<![\p{L}\p{N}])sách\s+bán\s+chạy(?![\p{L}\p{N}])/giu, ' '))) {
  restrictedSource = restrictedSource.replace(/(?<![\p{L}\p{N}])(?:hướng\s+dẫn|cẩm\s+nang|kiến\s+thức|tìm\s+hiểu|cách)(?:\s+(?:về|sử\s+dụng|dùng)){0,2}\s+thuốc(?:\s+(?:đúng\s+cách|an\s+toàn|hợp\s+lý))?(?![\p{L}\p{N}])/giu, ' ');
 }
 const restrictedWords = normalized(restrictedSource.replace(/\b(?:thuộc|thước)\b/giu, ' '));
 if (config.restricted.some(rule => pattern(rule).test(restrictedWords))) return reject('RESTRICTED_PRODUCT');
 const title = normalized([row.title, row.name, row.brand].join(' '));
 const brands = Object.entries(config.brands).filter(([, aliases]) => aliases.some(alias => pattern(alias.replace(/ /g, '\\s+')).test(title))).map(([brand]) => brand);
 const retailer = config.officialRetailerDomains.includes(row.domain);
 if (brands.length && !official(row) && !retailer) {
  const model = fold(row.model ?? row.model_id).trim();
  const refs = [row.officialPriceEvidence, ...brandPriceReferences, ...config.officialPriceReferences].filter(Boolean);
  for (const brand of brands) {
   const valid = refs.filter(ref => fold(ref.brand) === brand && model && fold(ref.model ?? ref.model_id).trim() === model &&
    yes(ref.verified) && official(ref) && https(ref.source_url ?? ref.sourceUrl) && money(ref.floorPriceVnd ?? ref.price_vnd) &&
    sourceTime(ref.checked_at ?? ref.observed_at) <= now && now - sourceTime(ref.checked_at ?? ref.observed_at) <= config.referenceMaxAgeHours * 3600000 &&
    (row.fixtureOnly === true || ref.fixtureOnly !== true));
   if (!valid.length) return reject('BRAND_PRICE_REFERENCE_REQUIRED');
   const price = row.observedPrice ?? row.price_vnd ?? row.priceVnd ?? row.salePrice ?? row.discount;
   if (!money(price)) return reject('BRAND_PRICE_REFERENCE_REQUIRED');
   const floor = Math.min(...valid.map(ref => ref.floorPriceVnd ?? ref.price_vnd));
   if (price < config.brandPriceRatio * floor) return reject('BRAND_COUNTERFEIT_RISK');
  }
 }
 const record = {...row}, changes = [];
 for (const key of displayFields) if (typeof row[key] === 'string') {
  record[key] = cleanSafetyCopy(row[key], config);
  if (record[key] !== row[key]) changes.push(key);
 }
 const cleanChild = (child, path) => {
  if (!child || typeof child !== 'object') return child;
  const cleaned = {...child};
  for (const key of displayFields) if (typeof child[key] === 'string') {
   cleaned[key] = cleanSafetyCopy(child[key], config);
   if (cleaned[key] !== child[key]) changes.push(path + '.' + key);
  }
  if (child.source) cleaned.source = cleanChild(child.source, path + '.source');
  if (Array.isArray(child.coupons)) cleaned.coupons = child.coupons.map((coupon, i) => cleanChild(coupon, path + '.coupons.' + i));
  return cleaned;
 };
 if (row.source) record.source = cleanChild(row.source, 'source');
 if (Array.isArray(row.coupons)) record.coupons = row.coupons.map((coupon, i) => cleanChild(coupon, 'coupons.' + i));
 return {eligible: true, reason: null, record, changes};
}

export function safetyAudit({now = Date.now()} = {}) {
 return {schema: rules.version, checkedAt: new Date(now).toISOString(), scope: 'LOCAL_RULES_AND_SOURCE_EVIDENCE', checked: 0, blocked: 0, cleaned: 0, events: []};
}
export function auditSafetyRecord(row, audit, options = {}) {
 const result = legalAndBrandSafetyGate(row, options);
 audit.checked++;
 if (!result.eligible) audit.blocked++;
 if (result.changes?.length) audit.cleaned++;
 if (!result.eligible || result.changes.length) audit.events.push({id: row.id ?? row.product_id ?? null,
  platform: row.platform ?? row.domain ?? row.merchant ?? null, reason: result.reason ?? 'COPY_CLEANED', fields: result.changes});
 return result;
}

// Gate all record containers, including legacy feed shapes and nested coupon flags.
// A rejected newer capture also suppresses older captures of that SKU.
export function gateSafetyInput(input, {audit, ...options} = {}) {
 audit ??= safetyAudit(options);
 options = {...options, brandPriceReferences: [...(options.brandPriceReferences ?? []), ...(input?.brandPriceReferences ?? []),
  ...(input?.catalog?.brandPriceReferences ?? [])]};
 const rejectedRecords = [];
 const visit = value => {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
   return value.map(visit).filter(row => row !== null);
  }
  let record = value;
  if (publicationRestricted(value) || (value.id != null || value.product_id != null) && [...displayFields].some(key => typeof value[key] === 'string')) {
   const result = auditSafetyRecord(value, audit, options);
   if (!result.eligible) { rejectedRecords.push(value); return null; }
   record = result.record;
  }
  return Object.fromEntries(Object.entries(record).map(([key, child]) => [key, child && typeof child === 'object' ? visit(child) :
   displayFields.has(key) ? cleanSafetyCopy(child, options.config ?? rules) : child]));
 };
 const visited = visit(input);
 // Batches can hold different observations of the same SKU. Do not revive a
 // removed latest capture merely because its predecessor lives in another batch.
 const prune = value => {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.filter(row => {
   const bad = row && rejectedRecords.find(item => (item.id != null || item.product_id != null) && identity(row) === identity(item) &&
    (!Number.isFinite(time(item)) || !Number.isFinite(time(row)) || time(row) <= time(item)));
   if (bad) {
    audit.blocked++;
    audit.events.push({id: row.id ?? row.product_id, platform: row.platform ?? row.domain ?? row.merchant ?? null,
     reason: 'SUPERSEDED_BY_UNSAFE_OBSERVATION', fields: []});
   }
   return !bad;
  }).map(prune);
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, prune(child)]));
 };
 return {input: prune(visited) ?? {}, audit};
}

// Never put coupon codes, raw copy, private links or credentials into the audit.
const runAudits = new Map();
const writtenAudits = new WeakMap();
export async function writeSafetyAudit(audit, file = 'state/out/brand-safety-audit.json', {append = true} = {}) {
 let data = audit;
 const previous = append && runAudits.get(resolve(file));
 const written = writtenAudits.get(audit)?.get(resolve(file));
 if (previous) data = {...audit, checked: previous.checked + audit.checked - (written?.checked ?? 0),
  blocked: previous.blocked + audit.blocked - (written?.blocked ?? 0), cleaned: previous.cleaned + audit.cleaned - (written?.cleaned ?? 0),
  events: [...previous.events, ...audit.events.slice(written?.events.length ?? 0)]};
 runAudits.set(resolve(file), structuredClone(data));
 if (!writtenAudits.has(audit)) writtenAudits.set(audit, new Map());
 writtenAudits.get(audit).set(resolve(file), structuredClone(audit));
 await mkdir(dirname(file), {recursive: true});
 const temporary = file + '.' + randomUUID() + '.tmp';
 await writeFile(temporary, JSON.stringify(data, null, 1) + '\n');
 await rename(temporary, file);
 return data;
}
