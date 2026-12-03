import {renderCopy, templateBank} from './copy-bank.mjs';
import {copyDeadline, copyGate, honestyGate, lengthGate, toneGate, viGate, CHECK_LABEL_MAX_MS} from './copy-gate.mjs';
import {sourceTime} from './data-window.mjs';
import {platformKey} from './fair-ranking.mjs';
import {isBulkyAppliance, isChildrenBook, isExcludedJunkSku, isHeroBook} from './hero-pick.mjs';
import {safeGo} from './site-snapshot.mjs';

const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const PLATFORM_LABELS = Object.freeze({
 shopee: 'Shopee',
 tiktokshop: 'TikTok Shop',
 lazada: 'Lazada',
 tiki: 'Tiki',
 cellphones: 'CellphoneS'
});

// Student & Da Nang office-worker budget caps (ND-04 / KH-01..03 / A18e):
// Never surface >500.000đ min_spend vouchers or >1.000.000đ items in copy.tips.
export const MAX_TIP_MIN_SPEND_VND = 500000;
export const MAX_TIP_PRODUCT_PRICE_VND = 1000000;

const PRIMARY_BASKETS = [300000, 100000, 500000];
const GAP_BASKETS = [100000, 300000, 120000, 150000, 200000, 250000, 400000];

const vndFmt = new Intl.NumberFormat('vi-VN');
const fmtVnd = value => vndFmt.format(Math.round(value)) + 'đ';
const fmtInt = value => vndFmt.format(Math.round(value));
const fmtShortK = value => value % 1000 === 0 && value >= 1000 ? `${Math.round(value / 1000)}K` : fmtVnd(value);

const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const wb = body => new RegExp('(?<![\\p{L}\\p{N}_])(?:' + body + ')(?![\\p{L}\\p{N}_])', 'iu');
const CLOCK_OR_DATE_RE = /(?<!\d)\d{1,2}[:h]\d{2}(?!\d)|(?<!\d)\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\d)/u;
const TOXIC_VOUCHER_RE = /(?<![\p{L}\p{N}_])(?:hoa\s*hong|affiliate|commission|tiep\s*thi|dang\s*cap\s*nhat|thieu\s*du\s*lieu|chua\s*tra\s*duoc|gia\s*goc|re\s*nhat|dam\s*bao|chac\s*chan|soc|khung|co\s*hoi\s*cuoi|dung\s*bo\s*lo)(?![\p{L}\p{N}_])|100\s*%/u;
const FREESHIP_RE = wb('freeship|miễn\\s+phí\\s+(?:vận\\s+chuyển|giao\\s+hàng|ship)|giảm\\s+phí\\s+(?:vận\\s+chuyển|giao\\s+hàng|ship)|hỗ\\s+trợ\\s+phí\\s+(?:vận\\s+chuyển|giao\\s+hàng|ship)|bù\\s+phí\\s+ship');
const NEGATED_FREESHIP_RE = /(?:không|chưa|hết|ngoại trừ|trừ|không bao gồm)\s+(?:có\s+|còn\s+|áp dụng\s+)?(?:mã\s+)?(?:freeship|(?:miễn\s+)?phí\s+(?:vận chuyển|giao hàng|ship))/iu;

/** Warm, customer-advocate PDP state copy passing copyGate, viGate, toneGate and lengthGate('state'). */
export const PDP_STATE_COPY = Object.freeze({
 empty: 'Món này vừa qua đợt ưu đãi. Bạn xem thêm món cùng loại hoặc mở sàn đối chiếu giá mới.',
 error: 'Trang chi tiết tải hơi chậm. Bạn bấm Thử lại hoặc mở thẳng sàn để xem giá.'
});

const BOOK_NEED_SUBTYPE = Object.freeze({
 doc_cung_con: ['sách', 'thiếu nhi'],
 tiet_kiem: ['sách', 'tài chính'],
 bat_dau_kinh_doanh: ['sách', 'tài chính'],
 lay_lai_dong_luc: ['sách', 'kỹ năng'],
 hieu_nguoi_khac: ['sách', 'kỹ năng']
});

const BOOK_TITLE_SUBTYPE_RULES = [
 ['sách', 'thiếu nhi', wb('thiếu nhi|cho bé|truyện tranh|tô màu|ehon|kim đồng|nhi đồng')],
 ['sách', 'tài chính', wb('tài chính|đầu tư|tiền bạc|kinh doanh|khởi nghiệp|chứng khoán|quản trị')],
 ['sách', 'văn học', wb('tiểu thuyết|truyện ngắn|tản văn|thơ|văn học|nhà giả kim|hoàng tử bé|cây cam ngọt')],
 ['sách', 'kỹ năng', wb('kỹ năng|tư duy|thói quen|tâm lý|giao tiếp|lãnh đạo|đắc nhân tâm|học tập|tiếng anh|ielts')]
];

const PRODUCT_SUBTYPE_RULES = [
 ['sách', 'thiếu nhi', /(?<![\p{L}\p{N}_])(?:sách|truyện)(?![\p{L}\p{N}_]).*(?<![\p{L}\p{N}_])(?:thiếu nhi|cho bé|truyện tranh|tô màu|ehon|kim đồng|nhi đồng)(?![\p{L}\p{N}_])/iu],
 ['sách', 'tài chính', /(?<![\p{L}\p{N}_])(?:sách|cuốn)(?![\p{L}\p{N}_]).*(?<![\p{L}\p{N}_])(?:tài chính|đầu tư|tiền bạc|kinh doanh|khởi nghiệp|chứng khoán|quản trị)(?![\p{L}\p{N}_])/iu],
 ['sách', 'văn học', wb('tiểu thuyết|truyện ngắn|tản văn|văn học|nhà giả kim|hoàng tử bé|cây cam ngọt')],
 ['sách', 'kỹ năng', /(?<![\p{L}\p{N}_])(?:sách|cuốn)(?![\p{L}\p{N}_]).*(?<![\p{L}\p{N}_])(?:kỹ năng|tư duy|thói quen|tâm lý|giao tiếp|lãnh đạo|đắc nhân tâm|học tập|tiếng anh|ielts)(?![\p{L}\p{N}_])/iu],
 ['phụ kiện', 'sạc dự phòng', wb('sạc dự phòng|pin dự phòng|power\\s*bank')],
 ['phụ kiện', 'cáp sạc', wb('cáp sạc|cáp usb|cáp type[- ]?c|cáp lightning|dây sạc|dây cáp')],
 ['phụ kiện', 'củ sạc', wb('củ sạc|bộ sạc|adapter sạc|cốc sạc|sạc nhanh')],
 ['phụ kiện', 'tai nghe', wb('tai nghe|headphone|earbuds|earphone|airpods')],
 ['phụ kiện', 'loa', wb('loa bluetooth|loa di động|loa mini|loa vi tính|loa không dây')],
 ['phụ kiện', 'chuột', wb('chuột không dây|chuột có dây|chuột bluetooth|chuột gaming|chuột máy tính|chuột quang|chuột công thái học|mouse')],
 ['phụ kiện', 'bàn phím', wb('bàn phím|keyboard')],
 ['phụ kiện', 'ốp kính', wb('kính cường lực|ốp lưng|dán màn hình|bao da')],
 ['phụ kiện', 'giá đỡ', wb('giá đỡ|đế tản nhiệt|bộ chuyển đổi|hub usb|cổng chuyển|đầu đọc thẻ')],
 ['phụ kiện', 'đồng hồ', wb('apple watch|đồng hồ thông minh|smartwatch|vòng đeo tay|mi band')],
 ['phụ kiện', 'lưu trữ', wb('thẻ nhớ|ổ cứng|usb flash|ssd')],
 ['gia dụng', 'bình giữ nhiệt', wb('bình giữ nhiệt|ly giữ nhiệt|cốc giữ nhiệt|bình nước giữ nhiệt')],
 ['gia dụng', 'ấm đun', wb('ấm đun|ấm siêu tốc|bình đun')],
 ['gia dụng', 'nồi chảo', wb('bộ nồi|nồi cơm|nồi chiên|nồi áp suất|nồi lẩu|nồi inox|nồi đất|chảo chống dính|chảo inox|chảo từ|chảo|nồi')],
 ['gia dụng', 'lau nhà', wb('cây lau nhà|chổi lau nhà|lau nhà|máy hút bụi|robot hút bụi')],
 ['gia dụng', 'máy giặt', wb('máy giặt|tháp giặt|giặt sấy')],
 ['gia dụng', 'tủ lạnh', wb('tủ lạnh')],
 ['gia dụng', 'quạt', wb('quạt điều hòa|quạt tích điện|quạt mini|quạt đứng|quạt bàn|quạt cầm tay|quạt trần')],
 ['gia dụng', 'điều hòa', wb('điều hòa|máy lạnh')],
 ['gia dụng', 'đèn', wb('đèn học|đèn bàn|đèn ngủ|đèn led|ổ cắm điện')],
 ['gia dụng', 'chăn gối', wb('gối ngủ|gối ôm|gối công thái học|chăn ga|ga giường|nệm|mền')],
 ['làm đẹp', 'chăm sóc da', wb('kem chống nắng|sữa rửa mặt|nước tẩy trang|tẩy trang|serum|kem dưỡng|son môi|son dưỡng|toner|mặt nạ')],
 ['làm đẹp', 'chăm sóc cá nhân', wb('dầu gội|sữa tắm|bàn chải điện|máy sấy tóc|máy cạo râu|tăm nước|lăn khử mùi')],
 ['thể thao', 'phụ kiện thể thao', wb('băng cổ tay|băng trán|thảm tập|dây nhảy|tạ tay|bình lắc')],
 ['văn phòng phẩm', 'dụng cụ học tập', wb('hộp bút|bút bi|bút chì|sổ tay|tập vở|balo|túi chống sốc|con dấu|thiệp|sticker|postcard')],
 ['công nghệ', 'màn hình', wb('màn hình máy tính|màn hình gaming|màn hình đồ họa')],
 ['công nghệ', 'điện thoại', wb('điện thoại(?:\\s+di\\s+động|\\s+thông\\s+minh)?|smartphone|iphone\\s*\\d{1,2}|samsung\\s+galaxy\\s+[szafm]\\d{1,2}')],
 ['công nghệ', 'laptop', wb('laptop|macbook|máy tính bảng|ipad|tablet')],
 ['công nghệ', 'tivi', wb('tivi|smart tv|google tv|android tv')]
];

const cleanGroupToken = value =>
 typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80 && copyGate(value)
  ? value.normalize('NFC').trim().toLowerCase()
  : null;

/** Derive an evidenced subtype swipeGroup from explicit [category, subType] or clear product keywords. */
export function inferSwipeGroup(item, shelfId = 'deals') {
 if (!item || typeof item !== 'object' || item.status !== 'AVAILABLE' || isExcludedJunkSku(item)) return null;
 if (typeof item.swipeGroup === 'string' && /^(?:subtype|identity):/.test(item.swipeGroup) && copyGate(item.swipeGroup)) {
  return item.swipeGroup;
 }
 const explicitCat = cleanGroupToken(item.category);
 const explicitSub = cleanGroupToken(item.subType ?? item.sub_type);
 if (explicitCat && explicitSub && explicitSub !== explicitCat) {
  return 'subtype:' + JSON.stringify([explicitCat, explicitSub]);
 }
 const title = typeof item.title === 'string' ? item.title.normalize('NFC').trim() : '';
 if (!title || !copyGate(title)) return null;
 if (shelfId === 'books') {
  const byNeed = BOOK_NEED_SUBTYPE[item.read_when?.need_code];
  if (byNeed && copyGate(byNeed[0]) && copyGate(byNeed[1])) {
   return 'subtype:' + JSON.stringify(byNeed);
  }
  for (const [cat, sub, pattern] of BOOK_TITLE_SUBTYPE_RULES) {
   if (pattern.test(title) && copyGate(cat) && copyGate(sub)) {
    return 'subtype:' + JSON.stringify([cat, sub]);
   }
  }
  return null;
 }
 for (const [cat, sub, pattern] of PRODUCT_SUBTYPE_RULES) {
  if (pattern.test(title) && copyGate(cat) && copyGate(sub)) {
   return 'subtype:' + JSON.stringify([cat, sub]);
  }
 }
 return null;
}

/** Assign evidenced swipeGroup values to AVAILABLE items on deals & books shelves missing one. */
export function assignEvidencedSwipeGroups(snapshot) {
 if (!snapshot || !Array.isArray(snapshot.shelves)) return 0;
 let assigned = 0;
 for (const shelf of snapshot.shelves) {
  if (!['deals', 'books'].includes(shelf?.id)) continue;
  for (const item of shelf.items ?? []) {
   if (!item || item.status !== 'AVAILABLE') continue;
   if (typeof item.swipeGroup === 'string' && /^(?:subtype|identity):/.test(item.swipeGroup) && copyGate(item.swipeGroup)) continue;
   const group = inferSwipeGroup(item, shelf.id);
   if (group) {
    item.swipeGroup = group;
    assigned++;
   }
  }
 }
 return assigned;
}

const vnDate = ms => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date(ms));
const vnClock = ms => new Intl.DateTimeFormat('vi-VN', {
 timeZone: 'Asia/Ho_Chi_Minh',
 hour: '2-digit',
 minute: '2-digit',
 hourCycle: 'h23'
}).format(new Date(ms));

function parseMonetaryToken(digits, unit) {
 if (typeof digits !== 'string' || !/^(?:\d+|\d{1,3}(?:[.]\d{3})+|\d{1,3}(?:[,]\d{3})+)$/.test(digits)) return null;
 const base = Number(digits.replace(/[.,]/g, ''));
 if (!Number.isSafeInteger(base) || base < 0) return null;
 const mult = /^(?:k|nghìn)$/iu.test(String(unit || '')) ? 1000 : 1;
 const value = base * mult;
 return Number.isSafeInteger(value) ? value : null;
}

function parseUniqueAmount(text, pattern, {allowZero = false} = {}) {
 if (typeof text !== 'string' || !text.trim()) return null;
 const found = new Set();
 for (const match of text.matchAll(pattern)) {
  const val = parseMonetaryToken(match[1], match[2]);
  if (val !== null && (allowZero ? val >= 0 : val > 0)) found.add(val);
 }
 return found.size === 1 ? [...found][0] : null;
}

function cleanShortTitle(rawTitle, {maxWords = 6, allowClock = true} = {}) {
 if (typeof rawTitle !== 'string' || !rawTitle.trim()) return null;
 if (!copyGate(rawTitle)) return null;
 let text = rawTitle.normalize('NFC').replace(/^\s*(?:\[[^\]]{1,40}\]\s*[-–—:·]*\s*)+/u, '').trim();
 if (!text) text = rawTitle.normalize('NFC').trim();
 text = text
  .replace(/&amp;?/giu, ' và ')
  .replace(/[!\p{Extended_Pictographic}|]/gu, ' ')
  .replace(/[[\]()【】《》<>]/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim();
 if (!text) return null;
 const rawTokens = text.split(' ').filter(Boolean);
 const picked = [];
 for (const tok of rawTokens) {
  const cleaned = tok.replace(/^[,;:\-–—/|·]+|[,;:\-–—/|·]+$/gu, '');
  if (!cleaned || /^a$/iu.test(cleaned)) continue;
  if (!allowClock && CLOCK_OR_DATE_RE.test(cleaned)) break;
  const candidate = [...picked, cleaned].join(' ');
  if (candidate.length > 48 && picked.length >= 2) break;
  picked.push(cleaned);
  if (picked.length >= maxWords) break;
 }
 while (picked.length > 2 && /^(?:và|cho|của|với|từ|tại|ở|có|hoặc|nhưng|là|để|theo|-|–)$/iu.test(picked.at(-1))) {
  picked.pop();
 }
 const result = picked.join(' ').trim();
 if (!result || !copyGate(result) || !toneGate(result) || TOXIC_VOUCHER_RE.test(fold(result))) return null;
 if (!allowClock && CLOCK_OR_DATE_RE.test(result)) return null;
 return result;
}

function cleanShopName(rawName) {
 if (typeof rawName !== 'string' || !rawName.trim()) return null;
 if (!copyGate(rawName)) return null;
 const text = rawName.normalize('NFC')
  .replace(/[!\p{Extended_Pictographic}[\]()<>|]/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim();
 if (!text || text.length > 36) return null;
 const words = text.split(' ').filter(Boolean);
 if (!words.length || words.length > 5) return null;
 return copyGate(text) && toneGate(text) ? text : null;
}

function deterministicVariantOrder(now, id, count, preferred = null) {
 const offset = [...String(id)].reduce((sum, ch) => sum + ch.codePointAt(0), 0);
 const dayBucket = Math.floor((now + 7 * HOUR_MS) / DAY_MS);
 if (Array.isArray(preferred) && preferred.length) {
  const valid = preferred.filter(v => Number.isInteger(v) && v >= 0 && v < count);
  if (valid.length) {
   const start = (dayBucket + offset) % valid.length;
   return [...valid.slice(start), ...valid.slice(0, start)];
  }
 }
 const start = (dayBucket + offset) % count;
 return Array.from({length: count}, (_, i) => (start + i) % count);
}

function validStepLine(st, {allowClock = true} = {}) {
 if (typeof st !== 'string' || !st.trim()) return false;
 if (!allowClock && CLOCK_OR_DATE_RE.test(st)) return false;
 return copyGate(st) && honestyGate(st) && toneGate(st) && viGate(st) && lengthGate(st, 'tip');
}

function validHeadline(hl, {allowClock = true} = {}) {
 if (typeof hl !== 'string' || !hl.trim()) return false;
 if (/^cách\s+áp\s+mã\b/iu.test(hl.trim())) return false;
 if (!allowClock && CLOCK_OR_DATE_RE.test(hl)) return false;
 const words = hl.trim().split(/\s+/u).filter(Boolean);
 return words.length >= 3 && words.length <= 10 && copyGate(hl) && honestyGate(hl) && toneGate(hl) && viGate(hl);
}

function buildSourcePreview(shelfId, item, allowClock = true) {
 const plat = platformKey(item);
 const rawImg = typeof item.image === 'string' && item.image.trim()
  ? item.image.trim()
  : (typeof item.media?.src === 'string' && item.media.src.trim() ? item.media.src.trim() : null);
 const shortFromTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 7, allowClock})
  ?? cleanShortTitle(item.title, {maxWords: 7, allowClock});
 const codeLabel = typeof item.code === 'string' && item.code.trim() && copyGate(`Mã ${item.code.trim()}`)
  ? `Mã ${item.code.trim()}`
  : null;
 const fallbackLabel = PLATFORM_LABELS[plat] ? `Ưu đãi ${PLATFORM_LABELS[plat]}` : 'Món chọn lọc';
 return {
  shelfId,
  itemId: item.id,
  label: item.source.label,
  checkedAt: item.source.checkedAt,
  goPath: item.goPath,
  image: rawImg,
  title_short: shortFromTitle ?? codeLabel ?? fallbackLabel,
  priceVnd: Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0 ? item.priceVnd : null,
  platform: PLATFORM_LABELS[plat] ?? (typeof item.platform === 'string' && copyGate(item.platform) ? item.platform : item.source.label)
 };
}

function makeVerifiedTip({
 id,
 template,
 values,
 cat,
 badge,
 headlines,
 steps,
 sourceItems,
 snapshot,
 links,
 now,
 maxExpiresMs = Infinity,
 preferredVariants = null
}) {
 const bank = templateBank(template);
 if (!Array.isArray(bank) || !bank.length || !Array.isArray(sourceItems) || !sourceItems.length) return null;
 const generatedMs = sourceTime(snapshot?.generatedAt);
 if (!Number.isFinite(generatedMs) || generatedMs > now) return null;

 const checkedTimes = [];
 const expiryTimes = [copyDeadline(template, generatedMs), maxExpiresMs];
 for (const {item} of sourceItems) {
  if (!item || item.status !== 'AVAILABLE' || !safeGo(item.goPath)) return null;
  if (!item.source || item.source.goPath !== item.goPath || typeof item.source.label !== 'string' || !item.source.label.trim()) return null;
  const ck = sourceTime(item.source.checkedAt);
  const exp = sourceTime(item.expiresAt);
  if (!Number.isFinite(ck) || ck > generatedMs || !Number.isFinite(exp) || exp <= now) return null;
  checkedTimes.push(ck);
  expiryTimes.push(exp);
 }

 const checkedMs = Math.min(...checkedTimes);
 const endMs = Math.min(...expiryTimes);
 if (!Number.isFinite(checkedMs) || !Number.isFinite(endMs) || endMs <= now) return null;

 const allowClock = generatedMs - checkedMs <= CHECK_LABEL_MAX_MS;
 const sources = sourceItems.map(({shelfId, item}) => buildSourcePreview(shelfId, item, allowClock));
 const validHeadlines = (Array.isArray(headlines) ? headlines : [headlines]).filter(h => validHeadline(h, {allowClock}));
 if (!validHeadlines.length) return null;
 if (!Array.isArray(steps) || steps.length !== 3 || new Set(steps).size !== 3 || !steps.every(st => validStepLine(st, {allowClock}))) return null;

 const checkedAt = new Date(checkedMs).toISOString();
 const expiresAt = new Date(endMs).toISOString();
 const order = deterministicVariantOrder(now, id, bank.length, preferredVariants);

 for (const variant of order) {
  const text = renderCopy(template, variant, values);
  if (!text) continue;
  for (const headline of validHeadlines) {
   const entry = {
    id,
    template,
    variant,
    values,
    text,
    cat,
    badge,
    headline,
    steps,
    sources,
    checkedAt,
    expiresAt
   };
   if (honestyGate(entry, {snapshot, links: links ?? [], now})) {
    return {...entry, _altHeadlines: validHeadlines};
   }
  }
 }
 return null;
}

function collectHubVouchers(snapshot) {
 const out = [];
 const seen = new Set();
 const add = row => {
  if (!row || typeof row !== 'object') return;
  const key = `${row.platform ?? ''}|${row.voucher_id ?? row.id ?? ''}|${row.code ?? ''}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push(row);
 };
 for (const row of snapshot?.voucherHub?.vouchers ?? []) add(row);
 for (const list of Object.values(snapshot?.voucherHub?.segments ?? {})) {
  if (Array.isArray(list)) for (const row of list) add(row);
 }
 return out;
}

function extractVoucherFacts({item, shelfId, platform, hubRows, basketDiscountByItem, now}) {
 if (!item || typeof item.title !== 'string' || !copyGate(item.title) || isExcludedJunkSku(item)) return null;
 const code = typeof item.code === 'string' ? item.code.trim() : '';
 if (!code || !copyGate(code) || !toneGate(code)) return null;
 const combinedText = `${item.title} ${item.reason ?? ''} ${item.terms ?? ''}`;
 if (TOXIC_VOUCHER_RE.test(fold(combinedText)) || isExcludedJunkSku(combinedText)) return null;

 const hub = hubRows.find(row => {
  if (platformKey(row) !== platform) return false;
  const vid = row.voucher_id ?? row.id;
  if (vid != null && (item.id === String(vid) || item.id === `${platform}:${vid}`)) return true;
  if (typeof row.code === 'string' && row.code.trim() === code) {
   const hGo = row.goPath ?? row.go_path ?? row.source?.goPath;
   return !hGo || hGo === item.goPath;
  }
  return false;
 }) ?? null;

 if (hub) {
  if (hub.new_user_only === true) return null;
  const hExp = sourceTime(hub.expires_at ?? hub.expiresAt);
  if (Number.isFinite(hExp) && hExp <= now) return null;
 }

 const isFreeship = !NEGATED_FREESHIP_RE.test(combinedText) && (
  item.freeshipHighlight === true ||
  hub?.kind === 'FREESHIP' ||
  hub?.freeshipHighlight === true ||
  /^FSV-/iu.test(code) ||
  FREESHIP_RE.test(combinedText)
 );

 const minPattern = /(?:đơn(?:\s+hàng)?\s*(?:từ|tối thiểu)|tối thiểu)\s*(?:từ\s*)?₫?\s*([\d.,]+)\s*(k|nghìn|đ|₫|vnđ|vnd)(?![\p{L}\d])/giu;
 let minSpend = null;
 if (hub && hub.min_known !== false && Number.isSafeInteger(hub.min_spend) && (hub.min_spend > 0 || hub.min_known === true)) {
  minSpend = hub.min_spend;
 } else if (Number.isSafeInteger(item.min_spend) && item.min_spend >= 0) {
  minSpend = item.min_spend;
 } else if (Number.isSafeInteger(item.minimum_spend) && item.minimum_spend >= 0) {
  minSpend = item.minimum_spend;
 } else {
  const parsedMin = parseUniqueAmount(combinedText, minPattern, {allowZero: true});
  if (parsedMin !== null) minSpend = parsedMin;
 }

 // Strictly enforce student/office-worker voucher cap: minSpend must be known and <= 500.000đ.
 if (minSpend === null || !Number.isSafeInteger(minSpend) || minSpend < 0 || minSpend > MAX_TIP_MIN_SPEND_VND) return null;

 let freeshipCap = null;
 let maxSaving = null;
 let savingAt = () => null;

 if (isFreeship) {
  const capPattern = /(?:tối đa|bù(?:\s+phí\s+ship)?\s+tối đa|hỗ trợ(?:\s+phí\s+(?:vận chuyển|ship))?\s+tối đa|giảm\s+phí\s+(?:vận chuyển|giao hàng|ship)(?:\s+tối đa)?|giảm\s+tối đa)\s*₫?\s*([\d.,]+)\s*(k|nghìn|đ|₫|vnđ|vnd)(?![\p{L}\d])/giu;
  if (hub && Number.isSafeInteger(hub.max_discount) && hub.max_discount > 0) freeshipCap = hub.max_discount;
  else if (hub && hub.kind === 'FREESHIP' && Number.isSafeInteger(hub.value) && hub.value > 0) freeshipCap = hub.value;
  else if (Number.isSafeInteger(item.freeship_cap) && item.freeship_cap > 0) freeshipCap = item.freeship_cap;
  else if (Number.isSafeInteger(item.max_value) && item.max_value > 0) freeshipCap = item.max_value;
  else freeshipCap = parseUniqueAmount(combinedText, capPattern);
  if (freeshipCap !== null && freeshipCap > MAX_TIP_MIN_SPEND_VND) return null;
 } else {
  const isPercent = hub && (hub.kind === 'PERCENT' || hub.discount_type === 'percent');
  if (isPercent) {
   const pct = Number(hub.value ?? hub.discount_percentage);
   const cap = Number.isSafeInteger(hub.max_discount) && hub.max_discount > 0
    ? hub.max_discount
    : (Number.isSafeInteger(hub.max_value) && hub.max_value > 0 ? hub.max_value : null);
   if (Number.isSafeInteger(pct) && pct > 0 && pct < 100 && cap && cap <= MAX_TIP_MIN_SPEND_VND) {
    maxSaving = cap;
    savingAt = basket => {
     if (!Number.isSafeInteger(basket) || basket <= 0 || basket > MAX_TIP_MIN_SPEND_VND) return null;
     if (basket < minSpend) return null;
     const off = Math.min(basket, Math.floor((basket * pct) / 100), cap);
     return off > 0 && off < basket ? off : null;
    };
   }
  } else {
   let fixed = null;
   const hubCandidates = [
    hub?.savingVnd,
    hub?.discount_value,
    hub?.kind === 'AMOUNT' || hub?.discount_type === 'amount' ? hub?.value : null
   ];
   const fromHub = hubCandidates.find(val => Number.isSafeInteger(val) && val > 0) ?? null;
   if (fromHub !== null) {
    fixed = Number.isSafeInteger(hub?.max_discount) && hub.max_discount > 0 ? Math.min(fromHub, hub.max_discount) : fromHub;
   } else if (Number.isSafeInteger(item.discount_vnd) && item.discount_vnd > 0) {
    fixed = item.discount_vnd;
   } else if (Number.isSafeInteger(item.discount_value) && item.discount_value > 0) {
    fixed = item.discount_value;
   } else if (Number.isSafeInteger(item.savingVnd) && item.savingVnd > 0) {
    fixed = item.savingVnd;
   } else if (basketDiscountByItem.has(item.id)) {
    fixed = basketDiscountByItem.get(item.id);
   } else {
    fixed = parseUniqueAmount(`${item.title} ${item.reason ?? ''}`, /giảm\s*₫?\s*([\d.,]+)\s*(k|nghìn|đ|₫|vnđ|vnd)(?![\p{L}\d])/giu);
   }
   if (fixed && fixed < MAX_TIP_MIN_SPEND_VND && (minSpend === 0 || fixed < minSpend)) {
    maxSaving = fixed;
    savingAt = basket => {
     if (!Number.isSafeInteger(basket) || basket <= 0 || basket > MAX_TIP_MIN_SPEND_VND) return null;
     if (basket < minSpend) return null;
     return fixed > 0 && fixed < basket ? fixed : null;
    };
   }
  }
 }

 const scope = hub?.scope ?? item.scope ?? null;
 const shopId = hub?.shop_id ?? item.shop_id ?? null;
 const bracketShop = /^\s*\[([^\]]{2,40})\]/u.exec(item.title)?.[1]?.trim() ?? null;
 const shopName = cleanShopName(hub?.shop_name ?? bracketShop);
 const maxExpiresMs = Math.min(
  sourceTime(item.expiresAt),
  Number.isFinite(sourceTime(hub?.expires_at ?? hub?.expiresAt)) ? sourceTime(hub?.expires_at ?? hub?.expiresAt) : Infinity
 );

 return {
  item,
  shelfId,
  platform,
  code,
  isFreeship,
  freeshipCap,
  minSpend,
  maxSaving,
  savingAt,
  scope,
  shopId,
  shopName,
  maxExpiresMs
 };
}

/**
 * Generate up to 10 diverse, source-backed editorial & lifestyle tips for Da Nang students and office workers.
 * Every returned entry passes honestyGate(entry, {snapshot, links, now}), carries rich cat/badge/headline/steps/sources,
 * and strictly obeys min_spend <= 500.000đ and product priceVnd <= 1.000.000đ.
 */
export function buildActionableTips(snapshot, {links, now = Date.now(), maxTips = 10} = {}) {
 if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.shelves) || !Number.isFinite(now)) return [];
 const generatedMs = sourceTime(snapshot.generatedAt);
 if (!Number.isFinite(generatedMs) || generatedMs > now) return [];
 const cap = Number.isInteger(maxTips) && maxTips > 0 ? maxTips : 10;

 const checkLinks = links !== undefined;
 const linkSet = checkLinks
  ? new Set((Array.isArray(links) ? links : [])
     .filter(l => l && typeof l.goPath === 'string' && safeGo(l.goPath) && (l.status === undefined || l.status === 'verified'))
     .map(l => l.goPath))
  : null;

 const isUsableItem = item => {
  if (!item || typeof item !== 'object' || item.status !== 'AVAILABLE' || isExcludedJunkSku(item)) return false;
  if (!safeGo(item.goPath)) return false;
  if (checkLinks && !linkSet.has(item.goPath)) return false;
  if (!item.source || item.source.goPath !== item.goPath || typeof item.source.label !== 'string' || !item.source.label.trim()) return false;
  const ck = sourceTime(item.source.checkedAt);
  const exp = sourceTime(item.expiresAt);
  return Number.isFinite(ck) && ck <= generatedMs && Number.isFinite(exp) && exp > now;
 };

 const isBudgetFriendlyProduct = item =>
  isUsableItem(item) &&
  Number.isSafeInteger(item.priceVnd) &&
  item.priceVnd > 0 &&
  item.priceVnd <= MAX_TIP_PRODUCT_PRICE_VND &&
  !isBulkyAppliance(item);

 const shelfById = new Map(snapshot.shelves.map(s => [s.id, s]));
 const hubRows = collectHubVouchers(snapshot);

 // Visual product pool per platform (with real image and >6h expiry buffer) to illustrate voucher tips cleanly.
 // Non-book deals are strictly preferred so non-book shop/platform voucher tips never get children's or language book covers.
 const visualProductsByPlatform = new Map();
 const bookVisualsByPlatform = new Map();
 for (const plat of PLATFORMS) {
  visualProductsByPlatform.set(plat, []);
  bookVisualsByPlatform.set(plat, []);
 }
 for (const shelfId of ['deals', 'books']) {
  const sh = shelfById.get(shelfId);
  for (const it of sh?.items ?? []) {
   if (!isBudgetFriendlyProduct(it)) continue;
   const plat = platformKey(it);
   if (!visualProductsByPlatform.has(plat)) continue;
   const img = it.image ?? it.media?.src;
   if (typeof img !== 'string' || !img.trim() || /\.svg(?:$|\?)/i.test(img)) continue;
   if (sourceTime(it.expiresAt) <= now + 6 * HOUR_MS) continue;
   const isBookItem = shelfId === 'books' || isHeroBook(it) || isChildrenBook(it) || String(it.category || '').trim() === 'Sách';
   if (isBookItem) {
    if (!isChildrenBook(it)) bookVisualsByPlatform.get(plat).push({shelfId, item: it});
   } else {
    visualProductsByPlatform.get(plat).push({shelfId, item: it});
   }
  }
 }
 const inferHintDomain = text => {
  const s = String(text || '');
  if (/\b(nhà\s*sách|sách|fahasa|kim\s*đồng|nhã\s*nam|alpha\s*books)\b/iu.test(s)) return 'book';
  if (/\b(chăn|ga|gối|nệm|khăn|gia\s*dụng|nhà\s*cửa|lock|bếp|nồi|chảo|lau|bình\s*giữ\s*nhiệt|laceva)\b/iu.test(s)) return 'home';
  if (/\b(cáp|sạc|tai\s*nghe|loa|chuột|bàn\s*phím|anker|baseus|ugreen|logitech|ulanzi|xiaomi|điện\s*tử|công\s*nghệ)\b/iu.test(s)) return 'tech';
  if (/\b(mỹ\s*phẩm|cosmetics|da|serum|kem|son|dầu\s*gội|sữa\s*rửa\s*mặt|cocoon|guardian|watsons)\b/iu.test(s)) return 'care';
  return null;
 };
 const matchesHintDomain = (it, domain) => {
  if (!domain) return false;
  const blob = `${it.category || ''} ${it.title || ''}`;
  if (domain === 'home') return /\b(gia\s*dụng|nhà\s*cửa|chăn|ga|gối|khăn|bình|ly|nồi|chảo|lau|đèn|ổ\s*cắm|hộp)\b/iu.test(blob);
  if (domain === 'tech') return /\b(phụ\s*kiện|công\s*nghệ|cáp|sạc|tai\s*nghe|loa|chuột|bàn\s*phím|giá\s*đỡ|đèn\s*led)\b/iu.test(blob);
  if (domain === 'care') return /\b(chăm\s*sóc|làm\s*đẹp|kem|sữa\s*rửa|dầu\s*gội|sữa\s*tắm|mặt\s*nạ|son|toner|khử\s*mùi)\b/iu.test(blob);
  return false;
 };
 let visualCursor = 0;
 const pickPairedVisualProduct = (plat, {shopId = null, minPrice = 0, requireFreshClock = false, hintText = ''} = {}) => {
  const hintDomain = inferHintDomain(hintText);
  const nonBookList = visualProductsByPlatform.get(plat) ?? [];
  const bookList = bookVisualsByPlatform.get(plat) ?? [];
  const list = hintDomain === 'book' ? [...bookList, ...nonBookList] : nonBookList;
  if (!list.length) return null;
  if (shopId) {
   const exactShop = list.find(({item}) => item.shop_id && String(item.shop_id) === String(shopId) &&
    (!requireFreshClock || generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS));
   if (exactShop) return exactShop;
  }
  const eligible = list.filter(({item}) => {
   if (requireFreshClock && generatedMs - sourceTime(item.source.checkedAt) > CHECK_LABEL_MAX_MS) return false;
   return item.priceVnd >= minPrice || minPrice === 0;
  });
  const basePool = eligible.length ? eligible : (requireFreshClock ? [] : list);
  if (!basePool.length) return null;
  const domainPool = hintDomain && hintDomain !== 'book' ? basePool.filter(({item}) => matchesHintDomain(item, hintDomain)) : [];
  const pool = domainPool.length ? domainPool : basePool;
  return pool[(visualCursor++) % pool.length];
 };

 // Pre-index basket discounts from bestCouponByBasket (only baskets <= 500.000đ).
 const basketDiscountByItem = new Map();
 const basketCells = snapshot.bestCouponByBasket ?? {};
 for (const [basketKey, byPlat] of Object.entries(basketCells)) {
  const basketAmt = Number(basketKey);
  if (!Number.isSafeInteger(basketAmt) || basketAmt <= 0 || basketAmt > MAX_TIP_MIN_SPEND_VND || !byPlat || typeof byPlat !== 'object') continue;
  for (const plat of PLATFORMS) {
   const cell = byPlat[plat];
   if (!cell || !Number.isSafeInteger(cell.discount_vnd) || cell.discount_vnd <= 0 || cell.discount_vnd >= basketAmt) continue;
   const vShelf = shelfById.get('vouchers-' + plat);
   if (!vShelf) continue;
   const match = (vShelf.items ?? []).find(it =>
    isUsableItem(it) && (
     (cell.couponId && (it.id === cell.couponId || it.id === `${plat}:${cell.couponId}`)) ||
     (cell.code && it.code === cell.code)
    )
   );
   if (match) {
    const prev = basketDiscountByItem.get(match.id) ?? 0;
    if (cell.discount_vnd > prev) basketDiscountByItem.set(match.id, cell.discount_vnd);
   }
  }
 }

 // Collect verified budget-appropriate vouchers across all 5 voucher shelves.
 const vouchersByPlatform = new Map();
 const allVouchers = [];
 for (const plat of PLATFORMS) {
  const shelfId = 'vouchers-' + plat;
  const shelf = shelfById.get(shelfId);
  const list = [];
  for (const item of shelf?.items ?? []) {
   if (!isUsableItem(item)) continue;
   const facts = extractVoucherFacts({item, shelfId, platform: plat, hubRows, basketDiscountByItem, now});
   if (!facts) continue;
   list.push(facts);
   allVouchers.push(facts);
  }
  vouchersByPlatform.set(plat, list);
 }

 const make = args => makeVerifiedTip({...args, snapshot, links, now});

 const bestForBasket = (plat, basketAmt) => {
  if (basketAmt > MAX_TIP_MIN_SPEND_VND) return null;
  const allPlat = (vouchersByPlatform.get(plat) ?? []).filter(v => v.scope === 'platform_wide' || (v.scope === 'shop' && v.shopName && !/^Shop\s+\d+$/i.test(v.shopName)));
  const wideList = allPlat.filter(v => v.scope === 'platform_wide');
  const list = wideList.length ? wideList : allPlat;
  let best = null;
  const cell = basketCells[String(basketAmt)]?.[plat];
  if (cell && Number.isSafeInteger(cell.discount_vnd) && cell.discount_vnd > 0 && cell.discount_vnd < basketAmt) {
   const match = list.find(v => !v.isFreeship && (
    (cell.couponId && (v.item.id === cell.couponId || v.item.id === `${plat}:${cell.couponId}`)) ||
    (cell.code && v.code === cell.code)
   ) && v.minSpend <= basketAmt);
   if (match) best = {voucher: match, saving: cell.discount_vnd};
  }
  for (const v of list) {
   if (v.isFreeship || v.minSpend > basketAmt) continue;
   const s = v.savingAt(basketAmt);
   if (s && s > 0 && s < basketAmt && (!best || s > best.saving)) {
    best = {voucher: v, saving: s};
   }
  }
  return best;
 };

 // 1. tip-v2:platformCoupons — count & max saving per platform (prefer platform_wide; when shop-scoped, explicitly say "các gian hàng <Sàn>" and name top shop in steps).
 const poolPlatformCoupons = [];
 for (const plat of PLATFORMS) {
  const wideMonetary = (vouchersByPlatform.get(plat) ?? []).filter(v => v.scope === 'platform_wide' && !v.isFreeship && Number.isSafeInteger(v.maxSaving) && v.maxSaving > 0);
  const namedShopMonetary = (vouchersByPlatform.get(plat) ?? []).filter(v => v.scope === 'shop' && v.shopName && !/^Shop\s+\d+$/i.test(v.shopName) && !v.isFreeship && Number.isSafeInteger(v.maxSaving) && v.maxSaving > 0);
  const monetary = wideMonetary.length ? wideMonetary : namedShopMonetary;
  if (!monetary.length) continue;
  monetary.sort((a, b) => b.maxSaving - a.maxSaving || a.minSpend - b.minSpend || a.item.id.localeCompare(b.item.id));
  const top = monetary[0];
  const platName = PLATFORM_LABELS[plat];
  const isShopTop = top.scope === 'shop' && Boolean(top.shopName);
  const paired = pickPairedVisualProduct(plat, {shopId: isShopTop ? top.shopId : null, hintText: `${top.shopName ?? ''} ${top.item.title ?? ''} ${top.item.terms ?? ''}`});
  const values = {
   platform: isShopTop ? `gian hàng ${platName}` : platName,
   n: String(monetary.length),
   max: fmtVnd(top.maxSaving)
  };
  const scopeNote = isShopTop ? `của gian hàng ${top.shopName}` : `trên ${platName}`;
  const tip = make({
   id: `tip-v2:platformCoupons:${plat}`,
   template: 'tip-v2:platformCoupons',
   values,
   cat: 'voucher',
   badge: 'Mẹo áp mã',
   headlines: isShopTop ? [
    `Điểm ${values.n} mã gian hàng ${platName} bớt tới ${values.max}`,
    `Gian hàng ${top.shopName} giảm tới ${values.max}`,
    `Kho mã gian hàng ${platName} sẵn mức bớt ${values.max}`
   ] : [
    `Điểm nhanh ${values.n} mã ${platName} bớt tới ${values.max}`,
    `Kho mã ${platName} hôm nay giảm tới ${values.max}`,
    `Trạm mã ${platName} sẵn mức bớt ${values.max}`
   ],
   steps: [
    `Mở danh sách ${values.n} mã hôm nay và chép mã ${top.code} ${scopeNote} bớt tới ${values.max}.`,
    isShopTop
     ? `Gom món thuộc đúng gian hàng ${top.shopName} đạt từ ${fmtVnd(top.minSpend)}.`
     : `Gom món cần mua tại ${platName} sao cho tạm tính giỏ đạt từ ${fmtVnd(top.minSpend)}.`,
    `Dán mã ${top.code} ở bước thanh toán để kiểm số tiền giảm trước khi đặt.`
   ],
   sourceItems: [{shelfId: top.shelfId, item: top.item}, ...(paired ? [paired] : [])],
   maxExpiresMs: top.maxExpiresMs
  });
  if (tip) poolPlatformCoupons.push({tip, platform: plat, score: top.maxSaving});
 }
 poolPlatformCoupons.sort((a, b) => b.score - a.score);

 // 2. tip-v2:tip-01 & 3. basket (TIP_BANK.basket) — best coupon per basket size (100K, 300K, 500K) & platform, ALWAYS naming shop when scope === 'shop'.
 const poolTip01 = [];
 const poolBasket = [];
 for (const basketAmt of PRIMARY_BASKETS) {
  const shortB = fmtShortK(basketAmt);
  for (const plat of PLATFORMS) {
   const hit = bestForBasket(plat, basketAmt);
   if (!hit) continue;
   const {voucher, saving} = hit;
   const remaining = basketAmt - saving;
   const platName = PLATFORM_LABELS[plat];
   const isShopVoucher = voucher.scope === 'shop' && Boolean(voucher.shopName);
   const codeWithScope = isShopVoucher ? `${voucher.code} của shop ${voucher.shopName}` : voucher.code;
   const platWithScope = isShopVoucher ? `shop ${voucher.shopName} ở ${platName}` : platName;
   const paired = pickPairedVisualProduct(plat, {shopId: isShopVoucher ? voucher.shopId : null, hintText: `${voucher.shopName ?? ''} ${voucher.item.title ?? ''} ${voucher.item.terms ?? ''}`});
   const srcItems = [{shelfId: voucher.shelfId, item: voucher.item}, ...(paired ? [paired] : [])];

   const v01 = {basket: fmtVnd(basketAmt), code: codeWithScope, saving: fmtVnd(saving), remaining: fmtVnd(remaining)};
   const t01 = make({
    id: `tip-v2:tip-01:${plat}:${basketAmt}`,
    template: 'tip-v2:tip-01',
    values: v01,
    cat: 'voucher',
    badge: 'Mẹo áp mã',
    headlines: isShopVoucher ? [
     `Giỏ ${shortB} shop ${voucher.shopName} bớt ${v01.saving}`,
     `Đơn ${shortB} tại ${voucher.shopName} còn ${v01.remaining}`,
     `Áp mã shop ${voucher.shopName} trừ ngay ${v01.saving}`
    ] : [
     `Gom giỏ ${shortB} bớt ngay ${v01.saving}`,
     `Giỏ ${shortB} ${platName} trừ mã còn ${v01.remaining}`,
     `Đừng chốt giỏ ${shortB} khi chưa trừ ${v01.saving}`
    ],
    steps: [
     isShopVoucher
      ? `Chép mã riêng ${voucher.code} của gian hàng ${voucher.shopName} trên ${platName}.`
      : `Chép sẵn mã ${voucher.code} trước khi gom các món vào giỏ tại ${platName}.`,
     isShopVoucher
      ? `Chỉ gom các món thuộc đúng ${voucher.shopName} đạt mốc ${v01.basket} để trừ ${v01.saving}.`
      : `Canh tạm tính giỏ đạt mốc ${v01.basket} để mở khóa khoản bớt ${v01.saving}.`,
     `Áp mã ở ô ưu đãi thanh toán, kiểm mức còn ${v01.remaining} rồi cộng phí giao hàng.`
    ],
    sourceItems: srcItems,
    maxExpiresMs: voucher.maxExpiresMs
   });
   if (t01) poolTip01.push({tip: t01, platform: plat, code: voucher.code, basket: basketAmt, score: saving});

   const vb = {basket: fmtVnd(basketAmt), platform: platWithScope, code: voucher.code, saving: fmtVnd(saving), remaining: fmtVnd(remaining)};
   const tb = make({
    id: `basket:${plat}:${basketAmt}`,
    template: 'basket',
    values: vb,
    cat: 'combo',
    badge: 'Combo vừa túi',
    headlines: isShopVoucher ? [
     `Giỏ ${shortB} tại ${voucher.shopName} còn ${vb.remaining}`,
     `Gộp đơn ${shortB} shop ${voucher.shopName} bớt ${vb.saving}`,
     `Mua cùng shop ${voucher.shopName} giữ lại ${vb.saving}`
    ] : [
     `Tính nhẩm giỏ ${shortB} ${platName} còn ${vb.remaining}`,
     `Gộp đơn ${shortB} ${platName} giữ lại ${vb.saving}`,
     `Mua chung giỏ ${shortB} ${platName} bớt ${vb.saving}`
    ],
    steps: [
     isShopVoucher
      ? `Gom các món thuộc gian hàng ${voucher.shopName} tại ${platName} đạt mốc ${vb.basket}.`
      : `Gom các món đang cần tại ${platName} vào chung một giỏ đạt mốc ${vb.basket}.`,
     `Nhập mã ${voucher.code} tại mục ưu đãi để trừ ${vb.saving} xuống còn ${vb.remaining}.`,
     `Ghép thêm ưu đãi phí vận chuyển tại ${platName} để giảm tổng thanh toán cuối.`
    ],
    sourceItems: srcItems,
    maxExpiresMs: voucher.maxExpiresMs
   });
   if (tb) poolBasket.push({tip: tb, platform: plat, code: voucher.code, basket: basketAmt, score: saving});
  }
 }
 poolTip01.sort((a, b) => b.score - a.score);
 poolBasket.sort((a, b) => b.score - a.score);

 // 4. tip-v2:tip-02 — add a small gap (<= 25% of basket) to reach min_spend <= 500K and unlock a better voucher (naming shop if shop-scoped).
 const poolTip02 = [];
 for (const v of allVouchers) {
  if ((v.scope !== 'platform_wide' && !(v.scope === 'shop' && v.shopName && !/^Shop\s+\d+$/i.test(v.shopName))) || v.isFreeship || !Number.isSafeInteger(v.minSpend) || v.minSpend <= 0 || v.minSpend > MAX_TIP_MIN_SPEND_VND) continue;
  const savingAtMin = v.savingAt(v.minSpend);
  if (!savingAtMin || savingAtMin <= 0 || savingAtMin >= v.minSpend) continue;
  let chosen = null;
  for (const basketAmt of GAP_BASKETS) {
   if (v.minSpend <= basketAmt) continue;
   const gap = v.minSpend - basketAmt;
   if (gap <= 0 || gap > basketAmt * 0.25) continue;
   const currentSaving = bestForBasket(v.platform, basketAmt)?.saving ?? 0;
   if (savingAtMin <= currentSaving) continue;
   if (!chosen || (savingAtMin - currentSaving) > chosen.gain || ((savingAtMin - currentSaving) === chosen.gain && gap < chosen.gap)) {
    chosen = {basketAmt, gap, gain: savingAtMin - currentSaving};
   }
  }
  if (!chosen) continue;
  const platName = PLATFORM_LABELS[v.platform];
  const isShopV = v.scope === 'shop' && Boolean(v.shopName);
  const paired = pickPairedVisualProduct(v.platform, {shopId: isShopV ? v.shopId : null, hintText: `${v.shopName ?? ''} ${v.item.title ?? ''} ${v.item.terms ?? ''}`});
  const values = {
   gap: fmtVnd(chosen.gap),
   min_spend: fmtVnd(v.minSpend),
   code: isShopV ? `${v.code} của shop ${v.shopName}` : v.code,
   saving: fmtVnd(savingAtMin)
  };
  const tip = make({
   id: `tip-v2:tip-02:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-02',
   values,
   cat: 'combo',
   badge: 'Combo vừa túi',
   headlines: isShopV ? [
    `Thêm ${values.gap} tại ${v.shopName} bớt ${values.saving}`,
    `Đủ mốc ${fmtShortK(v.minSpend)} tại ${v.shopName} trừ ${values.saving}`,
    `Gom thêm ${values.gap} cùng shop nhận bớt ${values.saving}`
   ] : [
    `Ghép thêm ${values.gap} mở khóa mức bớt ${values.saving}`,
    `Đừng mua lẻ thiếu ${values.gap} trước mốc ${fmtShortK(v.minSpend)}`,
    `Thêm món ${values.gap} chạm mốc nhận bớt ${values.saving}`
   ],
   steps: [
    isShopV
     ? `Khi giỏ tại gian hàng ${v.shopName} còn thiếu ${values.gap}, khoan thanh toán vội.`
     : `Khi giỏ tại ${platName} còn thiếu ${values.gap}, khoan bấm thanh toán lẻ ngay.`,
    isShopV
     ? `Chọn thêm một món nhỏ cùng shop ${v.shopName} chạm mốc ${values.min_spend}.`
     : `Chọn thêm một món nhỏ vừa đủ chạm mốc đơn tối thiểu ${values.min_spend}.`,
    `Áp mã ${v.code} để được trừ ${values.saving}, lợi hơn hẳn đặt lẻ chưa đủ mốc.`
   ],
   sourceItems: [{shelfId: v.shelfId, item: v.item}, ...(paired ? [paired] : [])],
   maxExpiresMs: v.maxExpiresMs
  });
  if (tip) poolTip02.push({tip, platform: v.platform, code: v.code, score: (isShopV ? 0 : 100000) + chosen.gain, gap: chosen.gap});
 }
 poolTip02.sort((a, b) => b.score - a.score || a.gap - b.gap);

 // 5. tip-v2:tip-19 & freeship (TIP_BANK.freeship) — verified freeship codes with cap & minimum spend <= 500K.
 const poolTip19 = [];
 const poolFreeship = [];
 const freeshipList = allVouchers
  .filter(v => v.isFreeship && Number.isSafeInteger(v.freeshipCap) && v.freeshipCap > 0 && Number.isSafeInteger(v.minSpend) && v.minSpend >= 0 && v.minSpend <= MAX_TIP_MIN_SPEND_VND)
  .sort((a, b) => b.freeshipCap - a.freeshipCap || a.minSpend - b.minSpend || a.item.id.localeCompare(b.item.id));
 for (const v of freeshipList) {
  const platName = PLATFORM_LABELS[v.platform];
  const paired = pickPairedVisualProduct(v.platform);
  const srcItems = [{shelfId: v.shelfId, item: v.item}, ...(paired ? [paired] : [])];
  const v19 = {code: v.code, cap: fmtVnd(v.freeshipCap), min: fmtVnd(v.minSpend)};
  const t19 = make({
   id: `tip-v2:tip-19:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-19',
   values: v19,
   cat: 'voucher',
   badge: 'Mẹo freeship',
   headlines: [
    `Đơn từ ${v19.min} nhẹ gánh ${v19.cap} phí giao`,
    `Giữ lại ${v19.cap} tiền ship cho đơn ${fmtShortK(v.minSpend)}`,
    `Bù tới ${v19.cap} phí vận chuyển tại ${platName}`
   ],
   steps: [
    `Chép mã vận chuyển ${v.code} dành cho đơn từ ${v19.min} tại ${platName}.`,
    `Chọn phương thức giao hàng tiêu chuẩn có hỗ trợ áp mã vận chuyển.`,
    `Kiểm dòng phí giao hàng đã được trừ tối đa ${v19.cap} trước khi đặt đơn.`
   ],
   sourceItems: srcItems,
   maxExpiresMs: v.maxExpiresMs
  });
  if (t19) poolTip19.push({tip: t19, platform: v.platform, code: v.code, score: v.freeshipCap});

  const vf = {code: v.code, platform: platName, cap: fmtVnd(v.freeshipCap), minimum: fmtVnd(v.minSpend)};
  const tf = make({
   id: `freeship:${v.platform}:${v.item.id}`,
   template: 'freeship',
   values: vf,
   cat: 'voucher',
   badge: 'Mẹo freeship',
   headlines: [
    `Đỡ tốn ${vf.cap} phí giao hàng tại ${platName}`,
    `Nhớ gắn mã ship ${platName} đơn từ ${fmtShortK(v.minSpend)}`,
    `Trừ tới ${vf.cap} phí vận chuyển đơn ${fmtShortK(v.minSpend)}`
   ],
   steps: [
    `Lưu mã ${v.code} trước khi vào giỏ hàng tại ${platName} cho đơn từ ${vf.minimum}.`,
    `Áp mã vận chuyển ở mục phí giao hàng, tách riêng với ô mã giảm giá đơn.`,
    `Đối chiếu mức bù tối đa ${vf.cap} với phí giao về địa chỉ Đà Nẵng của bạn.`
   ],
   sourceItems: srcItems,
   maxExpiresMs: v.maxExpiresMs
  });
  if (tf) poolFreeship.push({tip: tf, platform: v.platform, code: v.code, score: v.freeshipCap});
 }

 // 6. tip-v2:tip-21 — real rating & sold backed by marketplaceEvidence (non-book product price <= 1.000.000đ).
 const poolTip21 = [];
 for (const shelfId of ['deals', 'quick-picks']) {
  const shelf = shelfById.get(shelfId);
  for (const item of shelf?.items ?? []) {
   if (!isBudgetFriendlyProduct(item) || isHeroBook(item) || isChildrenBook(item)) continue;
   const ev = item.marketplaceEvidence;
   const evObs = sourceTime(ev?.observedAt);
   if (!ev || typeof ev.sourceUrl !== 'string' || !/^https:\/\//.test(ev.sourceUrl) || !Number.isFinite(evObs) || evObs > generatedMs || generatedMs - evObs > 72 * HOUR_MS) continue;
   const rating = ev.rating?.value;
   const sold = ev.sold;
   if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0 || rating > 5) continue;
   if (!Number.isSafeInteger(sold) || sold <= 0) continue;
   const plat = platformKey(item);
   if (!PLATFORM_LABELS[plat]) continue;
   if (!copyGate(item.title)) continue;
   const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
   const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 6, allowClock}) ??
    cleanShortTitle(item.title, {maxWords: 6, allowClock});
   if (!shortTitle) continue;
   const compactName = cleanShortTitle(shortTitle, {maxWords: 3, allowClock}) ?? 'Món này';
   const ratingStr = Number.isInteger(rating) ? String(rating) : String(Number(rating.toFixed(1))).replace('.', ','); // 04/12: số thập phân kiểu Việt 4,7
   const platName = PLATFORM_LABELS[plat];
   const priceStr = fmtVnd(item.priceVnd);
   const values = {title: shortTitle, rating: ratingStr, sold: fmtInt(sold), platform: platName};
   const tip = make({
    id: `tip-v2:tip-21:${item.id}`,
    template: 'tip-v2:tip-21',
    values,
    cat: 'mon',
    badge: 'Mẹo chọn món',
    headlines: [
     `${compactName} đạt ${ratingStr} điểm từ ${values.sold} lượt mua`,
     `Món ${ratingStr} điểm được ${values.sold} người mua chọn`,
     `Chọn theo ${values.sold} lượt mua thật tại ${platName}`
    ],
    steps: [
     `Mở trang ${shortTitle} tại ${platName} để xem ${values.sold} lượt mua và điểm ${ratingStr}.`,
     `Đọc các nhận xét có ảnh chụp thực tế gần đây trước khi chốt mức ${priceStr}.`,
     `Chọn đúng mẫu hoặc màu đang cần rồi ghép thêm mã vận chuyển khi thanh toán.`
    ],
    sourceItems: [{shelfId, item}]
   });
   if (tip) poolTip21.push({tip, platform: plat, shelfId, score: sold * rating});
  }
 }
 poolTip21.sort((a, b) => b.score - a.score);

 // 7. deal (TIP_BANK.deal) — budget-friendly non-book items (<= 1.000.000đ) with proven non-listing saving_vnd > 0.
 const poolDeal = [];
 for (const shelfId of ['deals']) {
  const shelf = shelfById.get(shelfId);
  for (const item of shelf?.items ?? []) {
   if (!isBudgetFriendlyProduct(item) || isHeroBook(item) || isChildrenBook(item)) continue;
   if (item.price_kind === 'LISTING' || item.listing_tier === 'C' || item.evidence_level === 'none' || item.deal_tier === 'B') continue;
   if (!Number.isSafeInteger(item.price_original) || item.price_original <= item.priceVnd) continue;
   if (!Number.isSafeInteger(item.saving_vnd) || item.saving_vnd !== item.price_original - item.priceVnd) continue;
   const pctOff = Math.round((item.saving_vnd * 100) / item.price_original);
   if (pctOff < 10 || pctOff >= 100) continue;
   if (!copyGate(item.title)) continue;
   const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
   const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 6, allowClock}) ??
    cleanShortTitle(item.title, {maxWords: 6, allowClock});
   if (!shortTitle) continue;
   const compactName = cleanShortTitle(shortTitle, {maxWords: 3, allowClock}) ?? 'Món chọn lọc';
   const plat = platformKey(item);
   const platName = PLATFORM_LABELS[plat] ?? 'sàn';
   const priceStr = fmtVnd(item.priceVnd);
   const savingStr = fmtVnd(item.saving_vnd);
   const values = {title: shortTitle, percent: String(pctOff), price: priceStr};
   const tip = make({
    id: `deal:${item.id}`,
    template: 'deal',
    values,
    cat: 'mon',
    badge: 'Mẹo chọn món',
    headlines: [
     `${compactName} bớt ${pctOff}% còn ${priceStr}`,
     `Giữ lại ${savingStr} khi chốt mức ${priceStr}`,
     `Đang mềm hơn ${pctOff}%, còn ${priceStr}`
    ],
    steps: [
     `Bấm mở ${shortTitle} tại ${platName} để kiểm đúng mức giá ${priceStr} đang treo.`,
     `Chọn đúng mẫu khớp khoản bớt ${savingStr} (${pctOff}%) trước khi thêm vào giỏ.`,
     `Kiểm thêm mã giảm cùng sàn và phí vận chuyển về Đà Nẵng ở bước thanh toán.`
    ],
    sourceItems: [{shelfId, item}]
   });
   if (tip) poolDeal.push({tip, platform: plat, score: item.saving_vnd, pctOff});
  }
 }
 poolDeal.sort((a, b) => b.score - a.score || b.pctOff - a.pctOff);

 // 8. tip-v2:tip-07 — shop-scoped voucher (min_spend <= 500K) explicitly stating "chỉ áp cho shop này".
 const poolTip07 = [];
 for (const v of allVouchers) {
  if (v.isFreeship || v.scope !== 'shop' || !v.shopId || !v.shopName) continue;
  if (!Number.isSafeInteger(v.minSpend) || v.minSpend < 0 || v.minSpend > MAX_TIP_MIN_SPEND_VND) continue;
  const namedBonus = /^Shop\s+\d+$/i.test(v.shopName) ? 0 : 1000000;
  const platName = PLATFORM_LABELS[v.platform];
  const exactShopDeal = pickPairedVisualProduct(v.platform, {shopId: v.shopId, hintText: `${v.shopName ?? ''} ${v.item.title ?? ''} ${v.item.terms ?? ''}`});
  const values = {code: v.code, shop_name: v.shopName, min_spend: fmtVnd(v.minSpend)};
  const tip = make({
   id: `tip-v2:tip-07:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-07',
   values,
   cat: 'voucher',
   badge: 'Mẹo áp mã',
   headlines: [
    `Gom món cùng gian hàng từ ${fmtShortK(v.minSpend)}`,
    `Ưu đãi riêng ${v.shopName} cho đơn ${fmtShortK(v.minSpend)}`,
    `Ghép chung một gian hàng nhận ưu đãi ${v.code}`
   ],
   steps: [
    `Chép mã riêng ${v.code} dành cho gian hàng ${v.shopName} tại ${platName}.`,
    `Chỉ gom các món thuộc đúng ${v.shopName} để tạm tính đạt từ ${values.min_spend}.`,
    `Áp mã gian hàng trước, sau đó chọn thêm mã toàn sàn và mã phí giao hàng.`
   ],
   sourceItems: [{shelfId: v.shelfId, item: v.item}, ...(exactShopDeal ? [exactShopDeal] : [])],
   maxExpiresMs: v.maxExpiresMs,
   preferredVariants: [1, 2]
  });
  if (tip) poolTip07.push({tip, platform: v.platform, code: v.code, score: namedBonus + (v.maxSaving ?? 0)});
 }
 poolTip07.sort((a, b) => b.score - a.score);

 // 9. tip-v2:tip-09 — Shopee 300K basket count & max saving when >= 2 eligible platform_wide codes exist.
 const poolTip09 = [];
 {
  const eligible300k = (vouchersByPlatform.get('shopee') ?? [])
   .filter(v => v.scope === 'platform_wide' && !v.isFreeship && v.minSpend <= 300000)
   .map(v => ({v, saving: v.savingAt(300000)}))
   .filter(row => row.saving && row.saving > 0 && row.saving < 300000)
   .sort((a, b) => b.saving - a.saving);
  if (eligible300k.length >= 2) {
   const top = eligible300k[0];
   const paired = pickPairedVisualProduct('shopee');
   const values = {n: String(eligible300k.length), max_saving: fmtVnd(top.saving)};
   const tip = make({
    id: 'tip-v2:tip-09:shopee:300000',
    template: 'tip-v2:tip-09',
    values,
    cat: 'combo',
    badge: 'Combo vừa túi',
    headlines: [
     `Giỏ 300K Shopee sẵn ${values.n} mã bớt ${values.max_saving}`,
     `Gộp giỏ 300K Shopee mở ${values.n} lựa chọn mã`,
     `Tối ưu giỏ 300K Shopee giảm tới ${values.max_saving}`
    ],
    steps: [
     `Gom các món lẻ đang cần trên Shopee vào chung một giỏ đạt mốc 300.000đ.`,
     `So trong ${values.n} mã hợp lệ hôm nay để chọn mã ${top.v.code} bớt ${values.max_saving}.`,
     `Ghép thêm mã hỗ trợ phí vận chuyển Shopee trước khi xác nhận đặt đơn.`
    ],
    sourceItems: [{shelfId: top.v.shelfId, item: top.v.item}, ...(paired ? [paired] : [])],
    maxExpiresMs: top.v.maxExpiresMs
   });
   if (tip) poolTip09.push({tip, platform: 'shopee', score: top.saving});
  }
 }

 // 10. tip-v2:tip-05 — cross-platform comparison from verified price_by_platform (<= 1.000.000đ).
 const poolTip05 = [];
 const dealsShelf = shelfById.get('deals');
 for (const item of dealsShelf?.items ?? []) {
  if (!isBudgetFriendlyProduct(item) || !Array.isArray(item.price_by_platform) || item.price_by_platform.length < 2) continue;
  const byPlat = new Map();
  for (const row of item.price_by_platform) {
   const p = platformKey(row);
   if (!PLATFORM_LABELS[p] || !Number.isSafeInteger(row.price_vnd) || row.price_vnd <= 0 || row.price_vnd > MAX_TIP_PRODUCT_PRICE_VND) continue;
   const rowGo = row.goPath ?? row.source?.goPath;
   if (!safeGo(rowGo) || (checkLinks && !linkSet.has(rowGo))) continue;
   const sameGroup = typeof item.canonical_group_key === 'string' && item.canonical_group_key.trim().length > 0 && row.canonical_group_key === item.canonical_group_key;
   const sameId = (row.item_id ?? row.itemId) === item.id;
   if (!sameGroup && !sameId) continue;
   if ((item.variant ?? null) !== (row.variant ?? null)) continue;
   const rowObs = sourceTime(row.observed_at ?? row.source?.checkedAt);
   if (!Number.isFinite(rowObs) || rowObs > generatedMs || generatedMs - rowObs > 72 * HOUR_MS) continue;
   const rowExp = sourceTime(row.expiresAt);
   if (Number.isFinite(rowExp) && rowExp <= now) continue;
   if (!byPlat.has(p) || row.price_vnd < byPlat.get(p).price_vnd) byPlat.set(p, {...row, platform: p});
  }
  const rows = [...byPlat.values()].sort((a, b) => a.price_vnd - b.price_vnd);
  if (rows.length < 2) continue;
  const low = rows[0], high = rows.at(-1);
  if (low.platform === high.platform || high.price_vnd <= low.price_vnd) continue;
  if (platformKey(item) !== low.platform || item.priceVnd !== low.price_vnd) continue;
  const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
  const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 4, allowClock}) ?? 'món này';
  const values = {
   platform_a: PLATFORM_LABELS[low.platform],
   price_a: fmtVnd(low.price_vnd),
   platform_b: PLATFORM_LABELS[high.platform],
   price_b: fmtVnd(high.price_vnd),
   diff: fmtVnd(high.price_vnd - low.price_vnd)
  };
  const tip = make({
   id: `tip-v2:tip-05:${item.id}`,
   template: 'tip-v2:tip-05',
   values,
   cat: 'mon',
   badge: 'So giá thông minh',
   headlines: [
    `Cùng mẫu lệch ${values.diff} giữa hai sàn`,
    `Chọn bên ${values.platform_a} giữ lại ngay ${values.diff}`,
    `Đối chiếu hai sàn đỡ hớ ${values.diff}`
   ],
   steps: [
    `Đối chiếu cùng mẫu ${shortTitle}: ${values.platform_a} treo ${values.price_a}, thấp hơn ${values.platform_b} ${values.diff}.`,
    `Kiểm tra phí vận chuyển và mã giảm ở cả ${values.platform_a} lẫn ${values.platform_b}.`,
    `Chọn bên có tổng thanh toán sau phí giao hàng thấp hơn thay vì nhìn mỗi giá treo.`
   ],
   sourceItems: [{shelfId: 'deals', item}]
  });
  if (tip) poolTip05.push({tip, platform: low.platform, score: high.price_vnd - low.price_vnd});
 }
 poolTip05.sort((a, b) => b.score - a.score);

 // 11. tip-v2:tip-03 — 30-day lowest observed price (product <= 1.000.000đ).
 const poolTip03 = [];
 for (const item of dealsShelf?.items ?? []) {
  if (!isBudgetFriendlyProduct(item)) continue;
  if (item.decision?.canClaimLowest === false) continue;
  const minimum = item.price_min_30d;
  const structured = minimum != null && typeof minimum === 'object';
  const low30 = structured ? minimum.value : minimum;
  const windowDays = structured ? minimum.window_days : item.price_history_days;
  const pointCount = structured
   ? minimum.point_count
   : (Array.isArray(item.sparkline) ? item.sparkline.length : (item.decision?.pointCount ?? 0));
  if (!Number.isSafeInteger(windowDays) || windowDays < 30) continue;
  if (!Number.isSafeInteger(pointCount) || pointCount < 7) continue;
  if (!Number.isSafeInteger(low30) || low30 <= 0) continue;
  if (item.priceVnd > low30) continue;
  if (!copyGate(item.title)) continue;
  const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
  const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 6, allowClock}) ??
   cleanShortTitle(item.title, {maxWords: 6, allowClock});
  if (!shortTitle) continue;
  const compactName = cleanShortTitle(shortTitle, {maxWords: 3, allowClock}) ?? 'Món này';
  const platName = PLATFORM_LABELS[platformKey(item)] ?? 'sàn';
  const priceStr = fmtVnd(item.priceVnd);
  const values = {title: shortTitle, days: '30'};
  const tip = make({
   id: `tip-v2:tip-03:${item.id}`,
   template: 'tip-v2:tip-03',
   values,
   cat: 'mon',
   badge: 'So giá thông minh',
   headlines: [
    `Canh đúng đáy 30 ngày không lo mua hớ`,
    `${compactName} đang chạm đáy 30 ngày`,
    `Mức thấp 30 ngày đáng chốt tại ${platName}`
   ],
   steps: [
    `Mở lịch giá 30 ngày của ${shortTitle} để kiểm mức đáy ${priceStr} tại ${platName}.`,
    `Xác nhận đúng mẫu bạn cần đang giữ mức ${priceStr} trước khi thêm vào giỏ.`,
    `Chép thêm mã giảm cùng sàn nếu đủ mốc đơn để tiết kiệm thêm trên giá đáy.`
   ],
   sourceItems: [{shelfId: 'deals', item}]
  });
  if (tip) poolTip03.push({tip, platform: platformKey(item), score: item.saving_vnd ?? item.priceVnd});
 }
 poolTip03.sort((a, b) => b.score - a.score);

 // 12. tip-v2:tip-04 — weekly drop from productDetails price_milestones (>= 7 days observed, <= 1.000.000đ).
 const poolTip04 = [];
 const dealById = new Map((dealsShelf?.items ?? []).map(it => [it.id, it]));
 for (const detail of Array.isArray(snapshot.productDetails) ? snapshot.productDetails : []) {
  const milestones = detail?.price_milestones;
  const weekPrice = milestones?.price_7d_ago?.price_vnd;
  if (!Number.isSafeInteger(milestones?.days_observed) || milestones.days_observed < 7 || !Number.isSafeInteger(weekPrice) || weekPrice > MAX_TIP_PRODUCT_PRICE_VND) continue;
  const item = dealById.get(detail.itemId);
  if (!isBudgetFriendlyProduct(item) || weekPrice <= item.priceVnd) continue;
  if (!copyGate(item.title)) continue;
  const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
  const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 5, allowClock}) ??
   cleanShortTitle(item.title, {maxWords: 5, allowClock});
  if (!shortTitle) continue;
  const platName = PLATFORM_LABELS[platformKey(item)] ?? 'sàn';
  const values = {
   title: shortTitle,
   price_week_ago: fmtVnd(weekPrice),
   price_now: fmtVnd(item.priceVnd),
   diff: fmtVnd(weekPrice - item.priceVnd)
  };
  const tip = make({
   id: `tip-v2:tip-04:${item.id}`,
   template: 'tip-v2:tip-04',
   values,
   cat: 'mon',
   badge: 'So giá thông minh',
   headlines: [
    `Mềm hơn tuần trước ${values.diff}, nay còn ${values.price_now}`,
    `Giảm ${values.diff} so với tuần trước tại ${platName}`,
    `Theo dõi 7 ngày thấy bớt rõ ${values.diff}`
   ],
   steps: [
    `So mức giá ${shortTitle} tại ${platName}: tuần trước ${values.price_week_ago}, nay còn ${values.price_now}.`,
    `Kiểm tra đúng mẫu đang bớt ${values.diff} và đọc nhận xét người mua gần đây.`,
    `Kết hợp mã vận chuyển ở bước đặt hàng để giữ trọn khoản chênh ${values.diff}.`
   ],
   sourceItems: [{shelfId: 'deals', item}]
  });
  if (tip) poolTip04.push({tip, platform: platformKey(item), score: weekPrice - item.priceVnd});
 }
 poolTip04.sort((a, b) => b.score - a.score);

 // 13. tip-v2:tip-08 — voucher expiring within 6h on the same Vietnam local day (freshly checked <= 3h, min_spend <= 500K).
 const poolTip08 = [];
 for (const v of allVouchers) {
  const expMs = sourceTime(v.item.expires_at ?? v.item.expiresAt);
  const ckMs = sourceTime(v.item.source.checkedAt);
  if (!Number.isFinite(expMs) || !Number.isFinite(ckMs)) continue;
  if (generatedMs - ckMs > CHECK_LABEL_MAX_MS) continue;
  if (!(expMs > now && expMs - now < 6 * HOUR_MS && vnDate(expMs) === vnDate(now))) continue;
  const platName = PLATFORM_LABELS[v.platform];
  const paired = pickPairedVisualProduct(v.platform, {requireFreshClock: true});
  const values = {code: v.code, expires_time: vnClock(expMs)};
  const tip = make({
   id: `tip-v2:tip-08:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-08',
   values,
   cat: 'voucher',
   badge: 'Mẹo áp mã',
   headlines: [
    `Mã ${v.code} khép lại lúc ${values.expires_time} hôm nay`,
    `Tranh thủ mã ${platName} trước mốc ${values.expires_time}`,
    `Hạn dùng mã ${v.code} đến ${values.expires_time} tối nay`
   ],
   steps: [
    `Chép mã ${v.code} tại ${platName} trước khi hạn dùng khép lại lúc ${values.expires_time} hôm nay.`,
    `Kiểm giỏ hàng đã đạt mức đơn tối thiểu ${fmtVnd(v.minSpend)} của mã ${v.code}.`,
    `Dán mã ở bước thanh toán và kiểm số tiền giảm hiển thị rõ trước khi đặt.`
   ],
   sourceItems: [{shelfId: v.shelfId, item: v.item}, ...(paired ? [paired] : [])],
   maxExpiresMs: Math.min(v.maxExpiresMs, expMs)
  });
  if (tip) poolTip08.push({tip, platform: v.platform, code: v.code, score: expMs});
 }
 poolTip08.sort((a, b) => a.score - b.score);

 // Assemble up to `cap` tips with unique headlines, diverse templates & categories ('voucher', 'mon', 'combo').
 const selected = [];
 const seenIds = new Set();
 const seenTexts = new Set();
 const seenHeadlines = new Set();
 const seenHeadlinePrefixes = new Set();
 const seenTemplateItem = new Set();
 const seenCodeBasket = new Set();
 const seenFreeshipCode = new Set();
 const platformsPerTemplate = new Map();
 const prefixOf = h => String(h || '').trim().toLowerCase().split(/\s+/).slice(0, 2).join(' ');

 const finalizeTip = rawTip => {
  const {_altHeadlines, ...cleanTip} = rawTip;
  const candidates = Array.isArray(_altHeadlines) && _altHeadlines.length ? _altHeadlines : [cleanTip.headline];
  const chosenHeadline = candidates.find(h => !seenHeadlines.has(h) && !seenHeadlinePrefixes.has(prefixOf(h)))
   ?? candidates.find(h => !seenHeadlines.has(h));
  if (!chosenHeadline) return null;
  const candidateEntry = {...cleanTip, headline: chosenHeadline};
  return honestyGate(candidateEntry, {snapshot, links: links ?? [], now}) ? candidateEntry : null;
 };

 const tryTake = (cand, {preferNewPlatform = false} = {}) => {
  if (!cand?.tip || selected.length >= cap) return false;
  const rawTip = cand.tip;
  if (seenIds.has(rawTip.id) || seenTexts.has(rawTip.text)) return false;
  const primaryId = rawTip.sources[0]?.itemId ?? '';
  const tplItemKey = `${rawTip.template}|${primaryId}`;
  if (seenTemplateItem.has(tplItemKey)) return false;
  if ((rawTip.template === 'tip-v2:tip-01' || rawTip.template === 'basket') && cand.code && cand.basket) {
   if (seenCodeBasket.has(`${cand.code}|${cand.basket}`)) return false;
  }
  if ((rawTip.template === 'tip-v2:tip-19' || rawTip.template === 'freeship') && cand.code) {
   if (seenFreeshipCode.has(cand.code)) return false;
  }
  const usedPlats = platformsPerTemplate.get(rawTip.template) ?? new Set();
  if (preferNewPlatform && cand.platform && usedPlats.has(cand.platform)) return false;

  const tip = finalizeTip(rawTip);
  if (!tip) return false;

  selected.push(tip);
  seenIds.add(tip.id);
  seenTexts.add(tip.text);
  seenHeadlines.add(tip.headline);
  seenHeadlinePrefixes.add(prefixOf(tip.headline));
  seenTemplateItem.add(tplItemKey);
  if ((tip.template === 'tip-v2:tip-01' || tip.template === 'basket') && cand.code && cand.basket) {
   seenCodeBasket.add(`${cand.code}|${cand.basket}`);
  }
  if ((tip.template === 'tip-v2:tip-19' || tip.template === 'freeship') && cand.code) {
   seenFreeshipCode.add(cand.code);
  }
  if (cand.platform) {
   usedPlats.add(cand.platform);
   platformsPerTemplate.set(tip.template, usedPlats);
  }
  return true;
 };

 const primaryOrder = [
  poolPlatformCoupons,
  poolTip01,
  poolTip02,
  poolTip19,
  poolTip21,
  poolDeal,
  poolTip05,
  poolTip03,
  poolTip07,
  poolBasket,
  poolTip09,
  poolFreeship,
  poolTip04,
  poolTip08
 ];

 // Pass 1: maximize template diversity (1 best candidate from each distinct template).
 for (const pool of primaryOrder) {
  if (selected.length >= cap) break;
  for (const cand of pool) {
   if (tryTake(cand)) break;
  }
 }

 // Pass 2: fill remaining slots up to `cap`, preferring new platforms inside each template first.
 const refillOrder = [
  poolDeal,
  poolTip21,
  poolTip05,
  poolTip03,
  poolPlatformCoupons,
  poolTip01,
  poolTip02,
  poolBasket,
  poolTip19,
  poolFreeship,
  poolTip07
 ];
 for (const preferNewPlatform of [true, false]) {
  let progressed = true;
  while (selected.length < cap && progressed) {
   progressed = false;
   for (const pool of refillOrder) {
    if (selected.length >= cap) break;
    for (const cand of pool) {
     if (tryTake(cand, {preferNewPlatform})) {
      progressed = true;
      break;
     }
    }
   }
  }
 }

 return selected;
}

function tipRespectsBudgetCaps(entry, snapshot) {
 if (!entry || typeof entry !== 'object') return false;
 if (isExcludedJunkSku(entry.text) || isExcludedJunkSku(entry.headline)) return false;
 // Require rich editorial fields when merging into v2 copy.tips unless caller explicitly passed bare legacy tips only.
 for (const val of Object.values(entry.values ?? {})) {
  if (isExcludedJunkSku(String(val || ''))) return false;
  const m = /^([\d.]+)đ$/u.exec(String(val || '').trim());
  if (!m) continue;
  const n = Number(m[1].replace(/\./g, ''));
  if (Number.isSafeInteger(n) && n > MAX_TIP_PRODUCT_PRICE_VND) return false;
 }
 if (entry.values?.min_spend || entry.values?.minimum || entry.values?.basket) {
  for (const k of ['min_spend', 'minimum', 'basket']) {
   const m = /^([\d.]+)đ$/u.exec(String(entry.values[k] || '').trim());
   if (m && Number(m[1].replace(/\./g, '')) > MAX_TIP_MIN_SPEND_VND) return false;
  }
 }
 for (const src of entry.sources ?? []) {
  if (isExcludedJunkSku(src?.title_short)) return false;
  if (Number.isSafeInteger(src?.priceVnd) && src.priceVnd > MAX_TIP_PRODUCT_PRICE_VND) return false;
  const sh = snapshot?.shelves?.find(s => s.id === src?.shelfId);
  const it = sh?.items?.find(x => x.id === src?.itemId);
  if (it && Number.isSafeInteger(it.priceVnd) && it.priceVnd > MAX_TIP_PRODUCT_PRICE_VND) return false;
  if (it && (isBulkyAppliance(it) || isExcludedJunkSku(it))) return false;
 }
 return true;
}

/** Merge generated tips with any existing valid tips, deduplicating headlines/texts and enforcing budget caps. */
export function mergeActionableTips(generatedTips = [], existingTips = [], {snapshot, links = [], now = Date.now(), maxTips = 10} = {}) {
 const cap = Number.isInteger(maxTips) && maxTips > 0 ? maxTips : 10;
 const hasRichGenerated = Array.isArray(generatedTips) && generatedTips.some(e => e?.headline && Array.isArray(e?.steps));
 const candidates = [...(Array.isArray(generatedTips) ? generatedTips : []), ...(Array.isArray(existingTips) ? existingTips : [])]
  .filter(entry => {
   if (!entry || !honestyGate(entry, {snapshot, links, now})) return false;
   if (!tipRespectsBudgetCaps(entry, snapshot)) return false;
   if (hasRichGenerated && (!entry.cat || !entry.badge || !entry.headline || !Array.isArray(entry.steps) || entry.steps.length !== 3)) return false;
   return true;
  });

 const selected = [];
 const seenIds = new Set();
 const seenTexts = new Set();
 const seenHeadlines = new Set();
 const seenTemplates = new Set();

 const add = entry => {
  if (selected.length >= cap || seenIds.has(entry.id) || seenTexts.has(entry.text)) return false;
  if (entry.headline && seenHeadlines.has(entry.headline)) return false;
  selected.push(entry);
  seenIds.add(entry.id);
  seenTexts.add(entry.text);
  if (entry.headline) seenHeadlines.add(entry.headline);
  seenTemplates.add(entry.template);
  return true;
 };

 for (const entry of candidates) {
  if (selected.length >= cap) break;
  if (!seenTemplates.has(entry.template)) add(entry);
 }
 for (const entry of candidates) {
  if (selected.length >= cap) break;
  add(entry);
 }
 return selected;
}
