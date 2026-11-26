import {renderCopy, templateBank} from './copy-bank.mjs';
import {copyDeadline, copyGate, honestyGate, toneGate, CHECK_LABEL_MAX_MS} from './copy-gate.mjs';
import {sourceTime} from './data-window.mjs';
import {platformKey} from './fair-ranking.mjs';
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
const PRIMARY_BASKETS = [300000, 100000, 500000];
const GAP_BASKETS = [100000, 300000, 500000, 120000, 150000, 200000, 250000, 400000];

const vndFmt = new Intl.NumberFormat('vi-VN');
const fmtVnd = value => vndFmt.format(Math.round(value)) + 'đ';
const fmtInt = value => vndFmt.format(Math.round(value));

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

// Ordered with Unicode letter/number word boundaries so specific accessories match before parent device names
// (e.g. "Ốp lưng iPhone" -> ốp kính, "Ấm siêu tốc Xiaomi" -> ấm đun, "Đế tản nhiệt laptop" -> giá đỡ).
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
 ['làm đẹp', 'chăm sóc cá nhân', wb('dầu gội|sữa tắm|bàn chải điện|máy sấy tóc|máy cạo râu|tăm nước')],
 ['thể thao', 'phụ kiện thể thao', wb('băng cổ tay|băng trán|thảm tập|dây nhảy|tạ tay|bình lắc')],
 ['văn phòng phẩm', 'dụng cụ học tập', wb('hộp bút|bút bi|bút chì|sổ tay|tập vở|balo|túi chống sốc')],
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
 if (!item || typeof item !== 'object' || item.status !== 'AVAILABLE') return null;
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
  .replace(/[!\p{Extended_Pictographic}|]/gu, ' ')
  .replace(/[[\]()【】《》<>]/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim();
 if (!text) return null;
 const rawTokens = text.split(' ').filter(Boolean);
 const picked = [];
 for (const tok of rawTokens) {
  const cleaned = tok.replace(/^[,;:\-–—/|·]+|[,;:\-–—/|·]+$/gu, '');
  if (!cleaned) continue;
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

function makeVerifiedTip({id, template, values, sourceItems, snapshot, links, now, maxExpiresMs = Infinity, preferredVariants = null}) {
 const bank = templateBank(template);
 if (!Array.isArray(bank) || !bank.length || !Array.isArray(sourceItems) || !sourceItems.length) return null;
 const generatedMs = sourceTime(snapshot?.generatedAt);
 if (!Number.isFinite(generatedMs) || generatedMs > now) return null;

 const sources = [];
 const checkedTimes = [];
 const expiryTimes = [copyDeadline(template, generatedMs), maxExpiresMs];
 for (const {shelfId, item} of sourceItems) {
  if (!item || item.status !== 'AVAILABLE' || !safeGo(item.goPath)) return null;
  if (!item.source || item.source.goPath !== item.goPath || typeof item.source.label !== 'string' || !item.source.label.trim()) return null;
  const ck = sourceTime(item.source.checkedAt);
  const exp = sourceTime(item.expiresAt);
  if (!Number.isFinite(ck) || ck > generatedMs || !Number.isFinite(exp) || exp <= now) return null;
  sources.push({
   shelfId,
   itemId: item.id,
   label: item.source.label,
   checkedAt: item.source.checkedAt,
   goPath: item.goPath
  });
  checkedTimes.push(ck);
  expiryTimes.push(exp);
 }

 const checkedMs = Math.min(...checkedTimes);
 const endMs = Math.min(...expiryTimes);
 if (!Number.isFinite(checkedMs) || !Number.isFinite(endMs) || endMs <= now) return null;

 const checkedAt = new Date(checkedMs).toISOString();
 const expiresAt = new Date(endMs).toISOString();
 const order = deterministicVariantOrder(now, id, bank.length, preferredVariants);

 for (const variant of order) {
  const text = renderCopy(template, variant, values);
  if (!text) continue;
  const entry = {
   id,
   template,
   variant,
   values,
   text,
   sources,
   checkedAt,
   expiresAt
  };
  if (honestyGate(entry, {snapshot, links: links ?? [], now})) {
   return entry;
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
 if (!item || typeof item.title !== 'string' || !copyGate(item.title)) return null;
 const code = typeof item.code === 'string' ? item.code.trim() : '';
 if (!code || !copyGate(code) || !toneGate(code)) return null;
 const combinedText = `${item.title} ${item.reason ?? ''} ${item.terms ?? ''}`;
 if (TOXIC_VOUCHER_RE.test(fold(combinedText))) return null;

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
 } else {
  const isPercent = hub && (hub.kind === 'PERCENT' || hub.discount_type === 'percent');
  if (isPercent) {
   const pct = Number(hub.value ?? hub.discount_percentage);
   const cap = Number.isSafeInteger(hub.max_discount) && hub.max_discount > 0
    ? hub.max_discount
    : (Number.isSafeInteger(hub.max_value) && hub.max_value > 0 ? hub.max_value : null);
   if (Number.isSafeInteger(pct) && pct > 0 && pct < 100 && cap) {
    maxSaving = cap;
    savingAt = basket => {
     if (!Number.isSafeInteger(basket) || basket <= 0) return null;
     if (minSpend !== null && basket < minSpend) return null;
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
   if (fixed && (minSpend === null || minSpend === 0 || fixed < minSpend)) {
    maxSaving = fixed;
    savingAt = basket => {
     if (!Number.isSafeInteger(basket) || basket <= 0) return null;
     if (minSpend !== null && basket < minSpend) return null;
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
 * Generate 6-10 diverse, source-backed actionable tips from snapshot shelves,
 * voucherHub, bestCouponByBasket, marketplaceEvidence and cross-platform prices.
 * Every returned entry passes honestyGate(entry, {snapshot, links, now}).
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
  if (!item || typeof item !== 'object' || item.status !== 'AVAILABLE') return false;
  if (!safeGo(item.goPath)) return false;
  if (checkLinks && !linkSet.has(item.goPath)) return false;
  if (!item.source || item.source.goPath !== item.goPath || typeof item.source.label !== 'string' || !item.source.label.trim()) return false;
  const ck = sourceTime(item.source.checkedAt);
  const exp = sourceTime(item.expiresAt);
  return Number.isFinite(ck) && ck <= generatedMs && Number.isFinite(exp) && exp > now;
 };

 const shelfById = new Map(snapshot.shelves.map(s => [s.id, s]));
 const hubRows = collectHubVouchers(snapshot);

 // Pre-index basket discounts from bestCouponByBasket to enrich voucher facts cleanly.
 const basketDiscountByItem = new Map();
 const basketCells = snapshot.bestCouponByBasket ?? {};
 for (const [basketKey, byPlat] of Object.entries(basketCells)) {
  const basketAmt = Number(basketKey);
  if (!Number.isSafeInteger(basketAmt) || basketAmt <= 0 || !byPlat || typeof byPlat !== 'object') continue;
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

 // Collect verified vouchers across all 5 voucher shelves.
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

 // Helper: find best eligible voucher for (platform, basketAmount).
 const bestForBasket = (plat, basketAmt) => {
  const list = vouchersByPlatform.get(plat) ?? [];
  let best = null;
  const cell = basketCells[String(basketAmt)]?.[plat];
  if (cell && Number.isSafeInteger(cell.discount_vnd) && cell.discount_vnd > 0 && cell.discount_vnd < basketAmt) {
   const match = list.find(v => !v.isFreeship && (
    (cell.couponId && (v.item.id === cell.couponId || v.item.id === `${plat}:${cell.couponId}`)) ||
    (cell.code && v.code === cell.code)
   ) && (v.minSpend === null || v.minSpend <= basketAmt));
   if (match) best = {voucher: match, saving: cell.discount_vnd};
  }
  for (const v of list) {
   if (v.isFreeship || v.minSpend === null || v.minSpend > basketAmt) continue;
   const s = v.savingAt(basketAmt);
   if (s && s > 0 && s < basketAmt && (!best || s > best.saving)) {
    best = {voucher: v, saving: s};
   }
  }
  return best;
 };

 // 1. tip-v2:platformCoupons — count & max saving per platform.
 const poolPlatformCoupons = [];
 for (const plat of PLATFORMS) {
  const monetary = (vouchersByPlatform.get(plat) ?? []).filter(v => !v.isFreeship && Number.isSafeInteger(v.maxSaving) && v.maxSaving > 0);
  if (!monetary.length) continue;
  monetary.sort((a, b) => b.maxSaving - a.maxSaving || (a.minSpend ?? Infinity) - (b.minSpend ?? Infinity) || a.item.id.localeCompare(b.item.id));
  const top = monetary[0];
  const tip = make({
   id: `tip-v2:platformCoupons:${plat}`,
   template: 'tip-v2:platformCoupons',
   values: {platform: PLATFORM_LABELS[plat], n: String(monetary.length), max: fmtVnd(top.maxSaving)},
   sourceItems: [{shelfId: top.shelfId, item: top.item}],
   maxExpiresMs: top.maxExpiresMs
  });
  if (tip) poolPlatformCoupons.push({tip, platform: plat, score: top.maxSaving});
 }
 poolPlatformCoupons.sort((a, b) => b.score - a.score);

 // 2. tip-v2:tip-01 & 3. basket (TIP_BANK.basket) — best coupon per basket size & platform.
 const poolTip01 = [];
 const poolBasket = [];
 for (const basketAmt of PRIMARY_BASKETS) {
  for (const plat of PLATFORMS) {
   const hit = bestForBasket(plat, basketAmt);
   if (!hit) continue;
   const {voucher, saving} = hit;
   const remaining = basketAmt - saving;
   const t01 = make({
    id: `tip-v2:tip-01:${plat}:${basketAmt}`,
    template: 'tip-v2:tip-01',
    values: {basket: fmtVnd(basketAmt), code: voucher.code, saving: fmtVnd(saving), remaining: fmtVnd(remaining)},
    sourceItems: [{shelfId: voucher.shelfId, item: voucher.item}],
    maxExpiresMs: voucher.maxExpiresMs
   });
   if (t01) poolTip01.push({tip: t01, platform: plat, code: voucher.code, basket: basketAmt, score: saving});

   const tb = make({
    id: `basket:${plat}:${basketAmt}`,
    template: 'basket',
    values: {basket: fmtVnd(basketAmt), platform: PLATFORM_LABELS[plat], code: voucher.code, saving: fmtVnd(saving), remaining: fmtVnd(remaining)},
    sourceItems: [{shelfId: voucher.shelfId, item: voucher.item}],
    maxExpiresMs: voucher.maxExpiresMs
   });
   if (tb) poolBasket.push({tip: tb, platform: plat, code: voucher.code, basket: basketAmt, score: saving});
  }
 }
 poolTip01.sort((a, b) => b.score - a.score);
 poolBasket.sort((a, b) => b.score - a.score);

 // 4. tip-v2:tip-02 — add a small gap (<= 25% of basket) to reach min_spend and unlock a better voucher.
 const poolTip02 = [];
 for (const v of allVouchers) {
  if (v.isFreeship || !Number.isSafeInteger(v.minSpend) || v.minSpend <= 0) continue;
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
  const tip = make({
   id: `tip-v2:tip-02:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-02',
   values: {gap: fmtVnd(chosen.gap), min_spend: fmtVnd(v.minSpend), code: v.code, saving: fmtVnd(savingAtMin)},
   sourceItems: [{shelfId: v.shelfId, item: v.item}],
   maxExpiresMs: v.maxExpiresMs
  });
  if (tip) poolTip02.push({tip, platform: v.platform, code: v.code, score: chosen.gain, gap: chosen.gap});
 }
 poolTip02.sort((a, b) => b.score - a.score || a.gap - b.gap);

 // 5. tip-v2:tip-19 & freeship (TIP_BANK.freeship) — verified freeship codes with cap & minimum spend.
 const poolTip19 = [];
 const poolFreeship = [];
 const freeshipList = allVouchers
  .filter(v => v.isFreeship && Number.isSafeInteger(v.freeshipCap) && v.freeshipCap > 0 && Number.isSafeInteger(v.minSpend) && v.minSpend >= 0)
  .sort((a, b) => b.freeshipCap - a.freeshipCap || a.minSpend - b.minSpend || a.item.id.localeCompare(b.item.id));
 for (const v of freeshipList) {
  const t19 = make({
   id: `tip-v2:tip-19:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-19',
   values: {code: v.code, cap: fmtVnd(v.freeshipCap), min: fmtVnd(v.minSpend)},
   sourceItems: [{shelfId: v.shelfId, item: v.item}],
   maxExpiresMs: v.maxExpiresMs
  });
  if (t19) poolTip19.push({tip: t19, platform: v.platform, code: v.code, score: v.freeshipCap});

  const tf = make({
   id: `freeship:${v.platform}:${v.item.id}`,
   template: 'freeship',
   values: {code: v.code, platform: PLATFORM_LABELS[v.platform], cap: fmtVnd(v.freeshipCap), minimum: fmtVnd(v.minSpend)},
   sourceItems: [{shelfId: v.shelfId, item: v.item}],
   maxExpiresMs: v.maxExpiresMs
  });
  if (tf) poolFreeship.push({tip: tf, platform: v.platform, code: v.code, score: v.freeshipCap});
 }

 // 6. tip-v2:tip-21 — real rating & sold backed by marketplaceEvidence.
 const poolTip21 = [];
 for (const shelfId of ['deals', 'books', 'quick-picks']) {
  const shelf = shelfById.get(shelfId);
  for (const item of shelf?.items ?? []) {
   if (!isUsableItem(item)) continue;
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
   const ratingStr = Number.isInteger(rating) ? String(rating) : String(Number(rating.toFixed(1)));
   const tip = make({
    id: `tip-v2:tip-21:${item.id}`,
    template: 'tip-v2:tip-21',
    values: {title: shortTitle, rating: ratingStr, sold: fmtInt(sold), platform: PLATFORM_LABELS[plat]},
    sourceItems: [{shelfId, item}]
   });
   if (tip) poolTip21.push({tip, platform: plat, shelfId, score: sold * rating});
  }
 }
 poolTip21.sort((a, b) => b.score - a.score);

 // 7. deal (TIP_BANK.deal) — items freshly checked (<= 3h) with proven non-listing saving_vnd > 0.
 const poolDeal = [];
 for (const shelfId of ['deals', 'books']) {
  const shelf = shelfById.get(shelfId);
  for (const item of shelf?.items ?? []) {
   if (!isUsableItem(item)) continue;
   if (generatedMs - sourceTime(item.source.checkedAt) > CHECK_LABEL_MAX_MS) continue;
   if (item.price_kind === 'LISTING' || item.listing_tier === 'C' || item.evidence_level === 'none') continue;
   if (!Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0) continue;
   if (!Number.isSafeInteger(item.price_original) || item.price_original <= item.priceVnd) continue;
   if (!Number.isSafeInteger(item.saving_vnd) || item.saving_vnd !== item.price_original - item.priceVnd) continue;
   const pctOff = Math.round((item.saving_vnd * 100) / item.price_original);
   if (pctOff < 10 || pctOff >= 100) continue;
   if (!copyGate(item.title)) continue;
   const allowClock = true;
   const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 6, allowClock}) ??
    cleanShortTitle(item.title, {maxWords: 6, allowClock});
   if (!shortTitle) continue;
   const tip = make({
    id: `deal:${item.id}`,
    template: 'deal',
    values: {title: shortTitle, percent: String(pctOff), price: fmtVnd(item.priceVnd)},
    sourceItems: [{shelfId, item}]
   });
   if (tip) poolDeal.push({tip, platform: platformKey(item), score: item.saving_vnd, pctOff});
  }
 }
 poolDeal.sort((a, b) => b.score - a.score || b.pctOff - a.pctOff);

 // 8. tip-v2:tip-07 — shop-scoped voucher explicitly stating "chỉ áp cho shop này" (variants 1 & 2).
 const poolTip07 = [];
 for (const v of allVouchers) {
  if (v.isFreeship || v.scope !== 'shop' || !v.shopId || !v.shopName) continue;
  if (!Number.isSafeInteger(v.minSpend) || v.minSpend < 0) continue;
  const namedBonus = /^Shop\s+\d+$/i.test(v.shopName) ? 0 : 1000000;
  const tip = make({
   id: `tip-v2:tip-07:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-07',
   values: {code: v.code, shop_name: v.shopName, min_spend: fmtVnd(v.minSpend)},
   sourceItems: [{shelfId: v.shelfId, item: v.item}],
   maxExpiresMs: v.maxExpiresMs,
   preferredVariants: [1, 2]
  });
  if (tip) poolTip07.push({tip, platform: v.platform, code: v.code, score: namedBonus + (v.maxSaving ?? 0)});
 }
 poolTip07.sort((a, b) => b.score - a.score);

 // 9. tip-v2:tip-09 — Shopee 300K basket count & max saving when >= 2 eligible codes exist.
 const poolTip09 = [];
 {
  const eligible300k = (vouchersByPlatform.get('shopee') ?? [])
   .filter(v => !v.isFreeship && v.minSpend !== null && v.minSpend <= 300000)
   .map(v => ({v, saving: v.savingAt(300000)}))
   .filter(row => row.saving && row.saving > 0 && row.saving < 300000)
   .sort((a, b) => b.saving - a.saving);
  if (eligible300k.length >= 2) {
   const top = eligible300k[0];
   const tip = make({
    id: 'tip-v2:tip-09:shopee:300000',
    template: 'tip-v2:tip-09',
    values: {n: String(eligible300k.length), max_saving: fmtVnd(top.saving)},
    sourceItems: [{shelfId: top.v.shelfId, item: top.v.item}],
    maxExpiresMs: top.v.maxExpiresMs
   });
   if (tip) poolTip09.push({tip, platform: 'shopee', score: top.saving});
  }
 }

 // 10. tip-v2:tip-05 — cross-platform comparison from verified price_by_platform (fresh & same item/variant).
 const poolTip05 = [];
 const dealsShelf = shelfById.get('deals');
 for (const item of dealsShelf?.items ?? []) {
  if (!isUsableItem(item) || !Array.isArray(item.price_by_platform) || item.price_by_platform.length < 2) continue;
  const byPlat = new Map();
  for (const row of item.price_by_platform) {
   const p = platformKey(row);
   if (!PLATFORM_LABELS[p] || !Number.isSafeInteger(row.price_vnd) || row.price_vnd <= 0) continue;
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
  const tip = make({
   id: `tip-v2:tip-05:${item.id}`,
   template: 'tip-v2:tip-05',
   values: {
    platform_a: PLATFORM_LABELS[low.platform],
    price_a: fmtVnd(low.price_vnd),
    platform_b: PLATFORM_LABELS[high.platform],
    price_b: fmtVnd(high.price_vnd),
    diff: fmtVnd(high.price_vnd - low.price_vnd)
   },
   sourceItems: [{shelfId: 'deals', item}]
  });
  if (tip) poolTip05.push({tip, platform: low.platform, score: high.price_vnd - low.price_vnd});
 }
 poolTip05.sort((a, b) => b.score - a.score);

 // 11. tip-v2:tip-03 — 30-day lowest observed price backed by window_days >= 30 AND point_count >= 7.
 const poolTip03 = [];
 for (const item of dealsShelf?.items ?? []) {
  if (!isUsableItem(item)) continue;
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
  if (!Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 || item.priceVnd > low30) continue;
  if (!copyGate(item.title)) continue;
  const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
  const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 6, allowClock}) ??
   cleanShortTitle(item.title, {maxWords: 6, allowClock});
  if (!shortTitle) continue;
  const tip = make({
   id: `tip-v2:tip-03:${item.id}`,
   template: 'tip-v2:tip-03',
   values: {title: shortTitle, days: '30'},
   sourceItems: [{shelfId: 'deals', item}]
  });
  if (tip) poolTip03.push({tip, platform: platformKey(item), score: item.saving_vnd ?? item.priceVnd});
 }
 poolTip03.sort((a, b) => b.score - a.score);

 // 12. tip-v2:tip-04 — weekly drop from productDetails price_milestones (>= 7 days observed).
 const poolTip04 = [];
 const dealById = new Map((dealsShelf?.items ?? []).map(it => [it.id, it]));
 for (const detail of Array.isArray(snapshot.productDetails) ? snapshot.productDetails : []) {
  const milestones = detail?.price_milestones;
  const weekPrice = milestones?.price_7d_ago?.price_vnd;
  if (!Number.isSafeInteger(milestones?.days_observed) || milestones.days_observed < 7 || !Number.isSafeInteger(weekPrice)) continue;
  const item = dealById.get(detail.itemId);
  if (!isUsableItem(item) || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 || weekPrice <= item.priceVnd) continue;
  if (!copyGate(item.title)) continue;
  const allowClock = generatedMs - sourceTime(item.source.checkedAt) <= CHECK_LABEL_MAX_MS;
  const shortTitle = cleanShortTitle(item.title_short ?? item.title, {maxWords: 5, allowClock}) ??
   cleanShortTitle(item.title, {maxWords: 5, allowClock});
  if (!shortTitle) continue;
  const tip = make({
   id: `tip-v2:tip-04:${item.id}`,
   template: 'tip-v2:tip-04',
   values: {
    title: shortTitle,
    price_week_ago: fmtVnd(weekPrice),
    price_now: fmtVnd(item.priceVnd),
    diff: fmtVnd(weekPrice - item.priceVnd)
   },
   sourceItems: [{shelfId: 'deals', item}]
  });
  if (tip) poolTip04.push({tip, platform: platformKey(item), score: weekPrice - item.priceVnd});
 }
 poolTip04.sort((a, b) => b.score - a.score);

 // 13. tip-v2:tip-08 — voucher expiring within 6h on the same Vietnam local day (only when freshly checked <= 3h).
 const poolTip08 = [];
 for (const v of allVouchers) {
  const expMs = sourceTime(v.item.expires_at ?? v.item.expiresAt);
  const ckMs = sourceTime(v.item.source.checkedAt);
  if (!Number.isFinite(expMs) || !Number.isFinite(ckMs)) continue;
  if (generatedMs - ckMs > CHECK_LABEL_MAX_MS) continue;
  if (!(expMs > now && expMs - now < 6 * HOUR_MS && vnDate(expMs) === vnDate(now))) continue;
  const tip = make({
   id: `tip-v2:tip-08:${v.platform}:${v.item.id}`,
   template: 'tip-v2:tip-08',
   values: {code: v.code, expires_time: vnClock(expMs)},
   sourceItems: [{shelfId: v.shelfId, item: v.item}],
   maxExpiresMs: Math.min(v.maxExpiresMs, expMs)
  });
  if (tip) poolTip08.push({tip, platform: v.platform, code: v.code, score: expMs});
 }
 poolTip08.sort((a, b) => a.score - b.score);

 // Assemble up to `cap` tips: Pass 1 picks 1 per distinct template type; Pass 2 fills with diverse platforms/items.
 const selected = [];
 const seenIds = new Set();
 const seenTexts = new Set();
 const seenTemplateItem = new Set();
 const seenCodeBasket = new Set();
 const seenFreeshipCode = new Set();
 const platformsPerTemplate = new Map();

 const tryTake = (cand, {preferNewPlatform = false} = {}) => {
  if (!cand?.tip || selected.length >= cap) return false;
  const {tip} = cand;
  if (seenIds.has(tip.id) || seenTexts.has(tip.text)) return false;
  const primaryId = tip.sources[0]?.itemId ?? '';
  const tplItemKey = `${tip.template}|${primaryId}`;
  if (seenTemplateItem.has(tplItemKey)) return false;
  if ((tip.template === 'tip-v2:tip-01' || tip.template === 'basket') && cand.code && cand.basket) {
   if (seenCodeBasket.has(`${cand.code}|${cand.basket}`)) return false;
  }
  if ((tip.template === 'tip-v2:tip-19' || tip.template === 'freeship') && cand.code) {
   if (seenFreeshipCode.has(cand.code)) return false;
  }
  const usedPlats = platformsPerTemplate.get(tip.template) ?? new Set();
  if (preferNewPlatform && cand.platform && usedPlats.has(cand.platform)) return false;

  selected.push(tip);
  seenIds.add(tip.id);
  seenTexts.add(tip.text);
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
  poolPlatformCoupons,
  poolDeal,
  poolTip21,
  poolTip01,
  poolTip02,
  poolTip07,
  poolBasket,
  poolTip05,
  poolTip03,
  poolTip19,
  poolFreeship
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

/** Merge generated tips with any existing valid tips, deduplicating and keeping up to maxTips with max template variety. */
export function mergeActionableTips(generatedTips = [], existingTips = [], {snapshot, links = [], now = Date.now(), maxTips = 10} = {}) {
 const cap = Number.isInteger(maxTips) && maxTips > 0 ? maxTips : 10;
 const valid = [...(Array.isArray(generatedTips) ? generatedTips : []), ...(Array.isArray(existingTips) ? existingTips : [])]
  .filter(entry => entry && honestyGate(entry, {snapshot, links, now}));
 const selected = [];
 const seenIds = new Set();
 const seenTexts = new Set();
 const seenTemplates = new Set();

 const add = entry => {
  if (selected.length >= cap || seenIds.has(entry.id) || seenTexts.has(entry.text)) return false;
  selected.push(entry);
  seenIds.add(entry.id);
  seenTexts.add(entry.text);
  seenTemplates.add(entry.template);
  return true;
 };

 // First keep one entry per distinct template type for maximum variety.
 for (const entry of valid) {
  if (selected.length >= cap) break;
  if (!seenTemplates.has(entry.template)) add(entry);
 }
 // Fill remaining slots in priority order.
 for (const entry of valid) {
  if (selected.length >= cap) break;
  add(entry);
 }
 return selected;
}
