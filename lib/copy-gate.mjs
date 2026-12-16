import {renderCopy, templateBank} from './copy-bank.mjs';
import {sourceTime} from './data-window.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {retentionHonestyGate} from './post-click-retention.mjs';
import {validDanangContext} from './danang-context-trigger.mjs';

const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const entryKeys = ['id', 'template', 'variant', 'values', 'text', 'sources', 'checkedAt', 'expiresAt', 'cat', 'badge', 'headline', 'steps'];
const sourceKeys = ['shelfId', 'itemId', 'label', 'checkedAt', 'goPath', 'event', 'startsAt', 'expiresAt', 'image', 'title_short', 'priceVnd', 'platform'];
// Date/time-specific copy stops at its context boundary (UTC+7). Neutral leads
// bridge a delayed refresh for at most three hours, subject to source expiry.
export function copyDeadline(template, generated) {
 if (template === 'lead:neutral') return generated + 3 * 3600000;
 const hour = 3600000, local = new Date(generated + 7 * hour);
 const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 7 * hour;
 const boundary = template.startsWith('lead:') && ['morning', 'noon', 'afternoon', 'evening', 'lateNight'].includes(template.slice(5))
  ? [5, 11, 14, 18, 22, 24].find(end => midnight + end * hour > generated) : 24;
 return Math.min(generated + 3 * hour, midnight + boundary * hour);
}
// Only equivalent wording outside factual slots may change. These groups never
// introduce a price, promise, time, negation or different purchase condition.
export const rewriteGroups = [['bớt', 'giảm'], ['ghé', 'xem'], ['cân nhắc', 'tham khảo'], ['tại', 'ở']];
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wording = new RegExp(rewriteGroups.flat().map(escape).join('|'), 'gu');
const copyLinkOptions = (entry, snapshot) => {
 const source = entry?.sources?.length === 1 ? entry.sources[0] : null;
 const item = source && snapshot?.shelves?.find(shelf => shelf.id === source.shelfId)?.items.find(item => item.id === source.itemId);
 return {price_by_platform: item?.price_by_platform,
  goPaths: entry?.template === 'groupBuy2x' ? (entry.sources ?? []).map(source => source?.goPath) : []};
};
function literalPattern(value) {
 let result = '', start = 0;
 for (const match of value.matchAll(wording)) {
  result += escape(value.slice(start, match.index)) + '(?:' + rewriteGroups.find(group => group.includes(match[0])).map(escape).join('|') + ')';
  start = match.index + match[0].length;
 }
 return result + escape(value.slice(start));
}
export function rewriteGate(entry, snapshot) {
 if (!copyGate(entry.text, copyLinkOptions(entry, snapshot)) || !renderCopy(entry.template, entry.variant, entry.values)) return false;
 const pattern = templateBank(entry.template)[entry.variant];
 let expression = '', start = 0;
 for (const match of pattern.matchAll(/\{(\w+)\}/g)) {
  expression += literalPattern(pattern.slice(start, match.index)) + escape(entry.values[match[1]]);
  start = match.index + match[0].length;
 }
 return new RegExp('^' + expression + literalPattern(pattern.slice(start)) + '$', 'u').test(entry.text);
}
const whole = pattern => new RegExp('(?<![\\p{L}\\p{N}_])(?:' + pattern + ')(?![\\p{L}\\p{N}_])', 'u');
const forbidden = whole('hoa\\s*hong|affiliate|commission|tiep thi|chua co|thieu (?:du lieu|nguon)|khong the|han che|dang cho|gia goc|chi con|sap het|dem nguoc|khan hiem|dam bao|chac chan|crypto|ca cuoc|tpcn|vay tien|thuc pham chuc nang|doi tac|nha tai tro|niem yet nguon|tien hang|phan loai|cap nhat|du lieu|he thong|snapshot|kiem toan|chua xac dinh|chua the|soc|hot|sieu|khung|dung bo lo|co hoi cuoi|gia o ke nay da cu');
// Keep particles accented: folding them would also reject factual words like “nhà” and “nhẹ”.
const forbiddenParticles = whole('nhé|nhe|ạ|a|nha');
// 16/12 TĐH duyệt: tên riêng của quán thật có chữ "A" đứng riêng. Chỉ miễn đúng chuỗi tên này, luật chữ "a" giữ nguyên cho mọi câu khác.
const PROPER_NAMES = Object.freeze(['Cơm gà A Hải']);
const withoutProperNames = text => PROPER_NAMES.reduce((t, name) => t.split(name.normalize('NFC')).join(' '), text.normalize('NFC'));
// 10/12 M3: so luong ("con 12 cai", "ma da dung 87%") chi duoc qua cong khi khop so that co gio doc <= 2 gio
// (stock_left/stock_read_at, voucher_used_pct/voucher_read_at). Thieu bang chung thi chan, ke ca khi khong co chu "chi con".
const STOCK_RE = whole('(?:chi )?con (\\d+) (?:cai|chiec|san pham)');
const USED_RE = whole('(?:ma )?da dung (\\d+) ?%');
function stockFresh(at, now) { const t = Date.parse(at ?? ''); return Number.isFinite(t) && t <= now + 300000 && now - t <= 2 * 3600000; }
export function copyGate(value, {price_by_platform, goPaths = [], stock, now = Date.now()} = {}) {
 if (typeof value !== 'string' || !value.trim() || value.length > 650) return false;
 // Only complete JayT links bound to this copy's evidence may travel in Zalo text.
 const text = value.replace(/https:\/\/jayt43\.com(\/go\/[A-Za-z0-9_-]+)(?= |$)/g, (url, path) => goPaths.includes(path) ? '' : url);
 if (/[<>\p{Cc}\p{Cf}]|https?:|www\.|javascript:|\/\/|\/go\//iu.test(text)) return false;
 let plain = fold(text).replace(/\s+/gu, ' ');
 // Only a counted comparison backed by that many positive platform prices is allowed.
 const prices = price_by_platform && !Array.isArray(price_by_platform) && typeof price_by_platform === 'object'
  ? Object.values(price_by_platform) : [];
 plain = plain.replace(whole('re nhat trong ([1-9]\\d*) san'), (match, count) =>
  Number(count) >= 2 && prices.length === Number(count) && prices.every(price => Number.isSafeInteger(price) && price > 0) ? '' : match);
 const stockOk = n => Number.isSafeInteger(stock?.stock_left) && stock.stock_left === n && stockFresh(stock.stock_read_at, now);
 const usedOk = n => Number.isFinite(stock?.voucher_used_pct) && Math.floor(stock.voucher_used_pct) === n && stockFresh(stock.voucher_read_at, now);
 plain = plain.replace(new RegExp(STOCK_RE.source, 'gu'), (match, n) => stockOk(Number(n)) ? '' : match)
  .replace(new RegExp(USED_RE.source, 'gu'), (match, n) => usedOk(Number(n)) ? '' : match);
 if (STOCK_RE.test(plain) || USED_RE.test(plain)) return false;
 return !forbidden.test(plain) && !whole('re nhat').test(plain) && !/100\s*%/u.test(plain) &&
  !forbiddenParticles.test(withoutProperNames(text).toLowerCase());
}
export function lengthGate(value, kind) {
 if (typeof value !== 'string' || !value.trim()) return false;
 // Only tokens holding a letter or digit are words: punctuation alone ("...", "-") neither counts nor makes a sentence.
 const words = value.trim().split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word));
 if (!words.length) return false;
 if (kind === 'state') {
  // Decimal prices and campaign dates do not end a sentence.
  const sentences = value.replace(/(?<=\d)\.(?=\d)/gu, '').split(/[.!?…]+/u).filter(part => /[\p{L}\p{N}]/u.test(part)).length;
  return sentences >= 1 && sentences <= 2;
 }
 const limits = {'hero.line': 22, hero: 22, lead: 14, tip: 22, share: 60, button: /(?:^|\s)\d+(?:[.,]\d+)*(?:đ|₫|\s+VND)(?=$|[\s.,!?;:])/iu.test(value) ? 4 : 3, 'card.evidence': 6};
 return Object.hasOwn(limits, kind) && words.length <= limits[kind];
}
export function viGate(value) {
 return typeof value === 'string' && /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu.test(value.normalize('NFC'));
}
// FABLE_K 2: five voices chosen only from signals really observed in the session. Each voice has a name, a maximum length in words,
// words it favours (documentation for writers, not enforced) and words it never uses (enforced). The base voice rules of copyGate apply to all.
export const TONES = Object.freeze({
 first: Object.freeze({name: 'Rõ, ấm, một lời hứa', maxWords: 12, use: ['bạn', 'hôm nay', 'bớt'], banned: ['mua ngay', 'nhanh tay', 'chốt đơn']}),
 return: Object.freeze({name: 'Thân, tiếp nối', maxWords: 18, use: ['thêm', 'từ hôm qua', 'Tủ'], banned: ['bạn đã mua chưa', 'mua ngay', 'nhanh tay']}),
 rush: Object.freeze({name: 'Ngắn nhất, số trước', maxWords: 8, use: ['rẻ nhất', 'mua rẻ nhất'], banned: ['xem thêm', 'so sánh', 'nhiều lựa chọn', 'tham khảo']}),
 compare: Object.freeze({name: 'Bình tĩnh, kỹ', maxWords: 22, use: ['điều kiện', 'ship', 'tổng chi phí'], banned: ['rẻ nhất', 'mua ngay', 'nhanh tay', 'chốt']}),
 browse: Object.freeze({name: 'Thong thả, dí dỏm nhẹ', maxWords: 22, use: ['tối', 'cuối tuần', 'rạp'], banned: ['mua ngay', 'nhanh tay', 'chốt đơn', 'săn']})
});
const phraseIn = (text, phrase) => new RegExp('(?<![\\p{L}\\p{N}_])' + fold(phrase).replace(/\s+/g, '\\s+') + '(?![\\p{L}\\p{N}_])', 'u').test(text);
export function toneGate(value, context) {
 if (!(copyGate(value, context) && !/[!]|\p{Extended_Pictographic}/u.test(value))) return false;
 const tone = context?.tone;
 if (tone === undefined) return true;
 const rule = Object.hasOwn(TONES, tone) ? TONES[tone] : null;
 if (!rule || value.trim().split(/\s+/u).length > rule.maxWords) return false;
 const plain = fold(value);
 return !rule.banned.some(phrase => phraseIn(plain, phrase));
}
export function honestyGate(entry, {snapshot, links = [], now = Date.now(), localState, savingsUnits = []} = {}) {
 if (typeof entry === 'string') return copyGate(entry) && viGate(entry) && toneGate(entry);
 if (entry?.kind === 'post-click' || entry?.kind === 'monthly-recap')
  return retentionHonestyGate(entry, {snapshot, localState, now, savingsUnits});
 const copyOptions = copyLinkOptions(entry, snapshot);
 if (!entry || !snapshot || !Array.isArray(entry.sources) || !entry.sources.length ||
     Object.keys(entry).some(key => !entryKeys.includes(key)) ||
     entry.sources.some(source => !source || typeof source !== 'object' || Object.keys(source).some(key => !sourceKeys.includes(key))) ||
     !copyGate(entry.text, copyOptions) || Object.entries(entry.values ?? {}).some(([key, value]) =>
      !copyGate(value, entry.template === 'groupBuy2x' && ['productUrl', 'couponUrl'].includes(key) ? copyOptions : {price_by_platform: copyOptions.price_by_platform})) ||
     !rewriteGate(entry, snapshot)) return false;
 if (!entry.template.startsWith('swipe:') && (!viGate(entry.text) || !toneGate(entry.text, copyOptions) ||
     !lengthGate(entry.text, entry.template.startsWith('lead:') ? 'lead' : entry.template === 'groupBuy2x' ? 'share' : 'tip'))) return false;
 const generated = sourceTime(snapshot.generatedAt), checked = sourceTime(entry.checkedAt), end = sourceTime(entry.expiresAt);
 // V2-343: a sentence checked more than 3 hours before the snapshot carries no clock or date.
 if (generated - checked > CHECK_LABEL_MAX_MS && CLOCK_OR_DATE.test(entry.text)) return false;
 if (entry.cat !== undefined && !['voucher', 'mon', 'combo'].includes(entry.cat)) return false;
 if (entry.badge !== undefined && (typeof entry.badge !== 'string' || !copyGate(entry.badge) || !viGate(entry.badge) || !toneGate(entry.badge) ||
     entry.badge.trim().split(/\s+/u).length > 6)) return false;
 if (entry.headline !== undefined && (typeof entry.headline !== 'string' || !copyGate(entry.headline) || !viGate(entry.headline) || !toneGate(entry.headline) ||
     entry.headline.trim().split(/\s+/u).length > 10 || (generated - checked > CHECK_LABEL_MAX_MS && CLOCK_OR_DATE.test(entry.headline)))) return false;
 if (entry.steps !== undefined && (!Array.isArray(entry.steps) || entry.steps.length !== 3 || new Set(entry.steps).size !== 3 ||
     entry.steps.some(st => typeof st !== 'string' || !copyGate(st) || !viGate(st) || !toneGate(st) || !lengthGate(st, 'tip') ||
      (generated - checked > CHECK_LABEL_MAX_MS && CLOCK_OR_DATE.test(st))))) return false;
 if (!(generated <= now && checked <= generated && end > now && end <= copyDeadline(entry.template, generated))) return false;
 const tag = entry.template.slice(5), context = snapshot.danangLiveContext;
 if (['rain', 'hot', 'payday', 'friday'].includes(tag) &&
  (!validDanangContext(context, {now, allowFixtures: snapshot.fixtureOnly}) || !context.tags.includes(tag) ||
   end > sourceTime(context.expiresAt) || !entry.sources.some(source => snapshot.shelves.find(shelf => shelf.id === source.shelfId)
    ?.items.some(item => item.id === source.itemId && item.contextTag === tag)))) return false;
 const items = entry.sources.map(source => {
  if (source.shelfId !== 'sale-calendar') return snapshot.shelves.find(shelf => shelf.id === source.shelfId)?.items.find(item => item.id === source.itemId);
  const link = links.find(link => link.goPath === source.goPath);
  let host;
  try { host = new URL(link?.destination_url).hostname; } catch { return null; }
  if (!link || !(sourceTime(source.startsAt) <= generated) || !(sourceTime(source.expiresAt) > generated) ||
      !copyGate(source.event) || host !== source.label ||
      !entertainmentAction(link.destination_url, {links, now, fixtureOnly: snapshot.fixtureOnly}).href) return null;
  return {status: 'AVAILABLE', goPath: source.goPath, source, expiresAt: source.expiresAt};
 });
 if (items.some((item, i) => {
  if (!item || item.status !== 'AVAILABLE' || !item.goPath ||
      item.goPath !== entry.sources[i].goPath || item.source.label !== entry.sources[i].label ||
      item.source.checkedAt !== entry.sources[i].checkedAt || sourceTime(item.expiresAt) < end || sourceTime(item.source.checkedAt) > generated) return true;
  const src = entry.sources[i];
  const expectedImg = typeof item.image === 'string' && item.image.trim() ? item.image.trim() : (typeof item.media?.src === 'string' && item.media.src.trim() ? item.media.src.trim() : null);
  const expectedPrice = Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0 ? item.priceVnd : null;
  if (src.image !== undefined && src.image !== expectedImg) return true;
  if (src.priceVnd !== undefined && src.priceVnd !== expectedPrice) return true;
  if (src.title_short !== undefined && (src.title_short !== null && (typeof src.title_short !== 'string' || !copyGate(src.title_short)))) return true;
  if (src.platform !== undefined && (typeof src.platform !== 'string' || !copyGate(src.platform))) return true;
  return false;
 })) return false;
 if (entry.template.startsWith('swipe:')) {
  const item = items[0], expected = {
   'swipe:title': {title: item.title},
   'swipe:price': {price: new Intl.NumberFormat('vi-VN').format(item.priceVnd) + 'đ'},
   'swipe:venuePrice': {price: new Intl.NumberFormat('vi-VN').format(item.priceVnd) + 'đ'},
   'swipe:source': {label: item.source.label.replace(/^www\./, '')}
  }[entry.template];
  if (items.length !== 1 || !expected || JSON.stringify(entry.values) !== JSON.stringify(expected)) return false;
 }
 return checked === Math.min(...items.map(item => sourceTime(item.source.checkedAt)));
}
// A queue or slow scan must not leave a valid shelf without a lead at a clock
// boundary. Re-render neutral wording only while the original evidence is valid.
export function currentLead(entry, options) {
 if (honestyGate(entry, options)) return entry;
 const generated = sourceTime(options.snapshot.generatedAt);
 if (!entry?.template?.startsWith('lead:') || sourceTime(entry.expiresAt) !== copyDeadline(entry.template, generated) ||
     !honestyGate(entry, {...options, now: generated})) return null;
 const fallback = {...entry, template: 'lead:neutral', values: {block: entry.values.block},
  text: renderCopy('lead:neutral', entry.variant, {block: entry.values.block}),
  expiresAt: new Date(Math.min(copyDeadline('lead:neutral', generated), ...entry.sources.map(source => source.shelfId === 'sale-calendar'
   ? sourceTime(source.expiresAt) : sourceTime(options.snapshot.shelves.find(shelf => shelf.id === source.shelfId)?.items.find(item => item.id === source.itemId)?.expiresAt)))).toISOString()};
 return honestyGate(fallback, options) ? fallback : null;
}
// V2-343: a check time reaches the customer only when it is at most 3 hours older than the snapshot it ships in.
export function newestCheck(snapshot) {
 const times = (snapshot?.shelves ?? []).flatMap(shelf => shelf.items ?? []).map(item => sourceTime(item?.source?.checkedAt)).filter(Number.isFinite);
 return times.length ? new Date(Math.max(...times)).toISOString() : null;
}
export const CHECK_LABEL_MAX_MS = 3 * 3600000;
export function currentHero(snapshot, {now = Date.now()} = {}) {
 const local = new Date(now + 7 * 3600000), hour = local.getUTCHours();
 const hasMorningDeal = hour >= 6 && hour < 11 && snapshot.shelves.some(shelf => shelf.id === 'deals' && shelf.items.some(item => {
  const checked = sourceTime(item.source?.checkedAt);
  return item.status === 'AVAILABLE' && Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0 &&
   typeof item.source?.label === 'string' && item.source.label.trim() &&
   /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(item.goPath) && item.source.goPath === item.goPath &&
   checked <= now && now - checked <= CHECK_LABEL_MAX_MS && sourceTime(item.expiresAt) > now &&
   new Date(checked + 7 * 3600000).toISOString().slice(0, 10) === local.toISOString().slice(0, 10);
 }));
 return renderCopy(hasMorningDeal ? 'hero:morning' : 'hero:neutral', 0, {});
}
export function checkedLabel(generatedAt, checkedAt) {
 const generated = sourceTime(generatedAt), checked = sourceTime(checkedAt);
 if (!Number.isFinite(generated) || !Number.isFinite(checked) || checked > generated || generated - checked > CHECK_LABEL_MAX_MS) return null;
 return 'Kiểm lúc ' + new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(checked));
}
const CLOCK_OR_DATE = /(?<!\d)\d{1,2}[:h]\d{2}(?!\d)|(?<!\d)\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\d)/u;
export function validateCopy(copy, options) {
 if (copy?.meta !== undefined && (typeof copy.meta !== 'object' || Array.isArray(copy.meta) || Object.keys(copy.meta).some(key => key !== 'checked_label') ||
     copy.meta.checked_label !== undefined && !/^Kiểm lúc \d{2}:\d{2}$/u.test(copy.meta.checked_label))) return false;
 if (!copy || !Array.isArray(copy.tips) || !copy.blockLeads || typeof copy.blockLeads !== 'object' || Array.isArray(copy.blockLeads) ||
     copy.generatedAt !== options.snapshot.generatedAt) return false;
 if (Object.entries(copy.blockLeads).some(([id, entry]) => !options.snapshot.shelves.some(shelf => shelf.id === id) ||
     entry?.id !== 'lead:' + id || !entry?.template?.startsWith('lead:') || !entry?.sources?.some(source => source?.shelfId === id))) return false;
 return [...copy.tips, ...Object.values(copy.blockLeads)].every(entry => honestyGate(entry, options));
}
