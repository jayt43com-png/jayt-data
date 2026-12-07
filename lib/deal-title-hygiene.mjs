// 06/12 B1 (TĐH 05/12 01:40, 03:05, 03:20):
// 1) Đổi từ đồng nghĩa cho tên sản phẩm chứa cụm cấm (nghĩa bông hoa) trước khi xuất snapshot/bundle.
// 2) Nhận diện món hàng cũ / đã kích hoạt (đặc biệt CellphoneS: -cu-da-kich-hoat, -ch-cu-dkh, -cu.html),
//    gắn trường condition, đưa nhãn tình trạng lên đầu tên, và xóa so sánh giá gạch của máy mới.
// 3) Loại cụm giữ chỗ "cho đơn tối thiểu 0 VNĐ" khi min_known=false trên mã shop Shopee.

const BANNED_ROSE_WATER_RE = /nước\s+hoa\s+hồng/giu;
const BANNED_ROSE_RE = /(h)oa(\s+)(h)ồng/giu;
const USED_ACTIVATED_PATH_RE = /-(?:(?:cu-)?da-kich-hoat|cu-dkh)(?:\.html)?$/i;
const USED_GENERAL_PATH_RE = /-cu(?:-dep|-like-new|-tray-xuoc|-xuoc)?(?:\.html)?$/i;
const USED_ACTIVATED_TITLE_RE = /\s*[-–(]\s*đã\s+kích\s+hoạt\)?\s*$/iu;
const USED_TRAILING_TITLE_RE = /\s*[-–(]\s*(?:máy\s+|hàng\s+)?cũ\)?\s*$/iu;
const ZERO_MIN_PLACEHOLDER_RE = /(?:\s*(?:[-–,.;:]\s*)?(?:cho\s+)?đơn(?:\s+hàng)?\s+(?:từ|tối\s+thiểu)\s*0\s*(?:vnđ|vnd|đồng|đ)(?![\p{L}\d]))/giu;

export function sanitizeProductTitle(text) {
 if (typeof text !== 'string' || !text) return text;
 if (!BANNED_ROSE_RE.test(text)) return text;
 BANNED_ROSE_RE.lastIndex = 0;
 return text
  .replace(BANNED_ROSE_WATER_RE, m => (m.charAt(0) === 'N' ? 'Toner' : 'toner'))
  .replace(BANNED_ROSE_RE, (_, h1, sp, h2) => `${h1 === 'H' ? 'B' : 'b'}ông${sp}${h2}ồng`);
}

export function detectUsedCondition(sourceUrl, title) {
 const srcPath = String(sourceUrl || '').replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
 const t = String(title || '');
 const usedActivated = USED_ACTIVATED_PATH_RE.test(srcPath) || USED_ACTIVATED_TITLE_RE.test(t) || /^hàng\s+cũ\s+đã\s+kích\s+hoạt\b/iu.test(t);
 if (usedActivated) return {condition: 'used_activated', condition_label: 'Hàng cũ đã kích hoạt'};
 const usedGeneral = USED_GENERAL_PATH_RE.test(srcPath) || /^hàng\s+cũ\b/iu.test(t);
 if (usedGeneral) return {condition: 'used', condition_label: 'Hàng cũ'};
 return null;
}

function prefixUsedTitle(text, label) {
 if (typeof text !== 'string' || !text.trim()) return text;
 const trimmed = text.trim();
 if (/^hàng\s+cũ\b/iu.test(trimmed)) return trimmed;
 const stripped = trimmed
  .replace(USED_ACTIVATED_TITLE_RE, '')
  .replace(USED_TRAILING_TITLE_RE, '')
  .trim();
 return `${label} · ${stripped || trimmed}`;
}

export function applyUsedConditionHygiene(item) {
 if (!item || typeof item !== 'object') return false;
 const url = item.sourceUrl ?? item.source?.url ?? item.source_url ?? item.url ?? '';
 const baseTitle = item.title ?? item.name ?? '';
 const detected = detectUsedCondition(url, baseTitle);
 if (!detected) return false;
 item.condition = detected.condition;
 item.condition_label = detected.condition_label;
 if (typeof item.title === 'string' && item.title.trim()) {
  item.title = prefixUsedTitle(item.title, detected.condition_label);
 }
 if (typeof item.name === 'string' && item.name.trim()) {
  item.name = prefixUsedTitle(item.name, detected.condition_label);
 }
 if (typeof item.title_short === 'string' && item.title_short.trim()) {
  item.title_short = prefixUsedTitle(item.title_short, detected.condition_label);
 }
 // Hàng cũ không được so với giá niêm yết máy mới để tạo khoản giảm giả.
 delete item.listing_price_vnd;
 delete item.listingPriceVnd;
 delete item.price_original;
 // 07/12: không còn giá gốc thì cờ 'giá niêm yết cao hơn đỉnh lịch sử' cũng mất căn cứ (snapshot-gate HISTORY_SAVING_INVALID).
 delete item.list_over_history;
 delete item.history_peak_vnd;
 delete item.history_drop_vnd;
 delete item.saving_vnd;
 delete item.saving_label;
 delete item.discountRate;
 delete item.sale_pct_declared;
 delete item.discountEvidence;
 if (item.deal_tier === 'B') delete item.deal_tier;
 if (typeof item.reason === 'string' && /giảm\s+\d+%|tiết\s+kiệm/iu.test(item.reason)) {
  item.reason = detected.condition_label;
 }
 if (typeof item.evidence_label === 'string' && /giảm\s+\d+%/iu.test(item.evidence_label)) {
  delete item.evidence_label;
 }
 return true;
}

export function stripUnknownZeroMinSpendText(text) {
 if (typeof text !== 'string' || !text) return text;
 const cleaned = text
  .replace(ZERO_MIN_PLACEHOLDER_RE, '')
  .replace(/\s{2,}/g, ' ')
  .replace(/\s+([.,;:])/g, '$1')
  .replace(/[-–,;:]\s*$/, '')
  .trim();
 return cleaned || text.trim();
}
