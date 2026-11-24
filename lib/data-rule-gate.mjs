import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {sourceTime} from './data-window.mjs';

const HOUR = 3600000;
const DAY = 24 * HOUR;

export const DEFAULT_DEAL_MAX_AGE_MS = 72 * HOUR;
export const DEFAULT_VENUE_MAX_AGE_MS = 90 * DAY;
export const EVIDENCE_TIERS = Object.freeze(['E1', 'E2', 'E3', 'E4', 'E7']);
export const DEFAULT_MIN_EVIDENCE_TIER = 'E4';

// Nguyên văn QL-02 từ docs-argon/SO_Y_TUONG_CHU_TICH.md. Mục này yêu cầu tự soi;
// điều kiện dữ liệu lấy từ hợp đồng snapshot và các cổng giá, bằng chứng, quán hiện hành.
export const QL_02_TEXT =
 '| QL-02 | CHƯA CÓ | CHỦ ĐỘNG TỰ SOI: Tổng Điều Hành và Argon tự phát hiện và đào sâu điều khiến web tinh tế và hút mắt, không đợi Chủ tịch nhắc/chỉ ra; mọi bản giao qua Argon "tự soi" theo BO_LOC_TINH_TE_JAYT.md; Chủ tịch bắt lỗi mới thì thêm vào bộ lọc (Chủ tịch 07/11: "để tôi tự nhắc miết vậy") | Tổng Điều Hành + Argon | Argon TUSOI_A..C (07/11) + Tổng Điều Hành vận hành quy trình mỗi bản giao | |';

export const DATA_RULE_IDS = Object.freeze({
 REQUIRED_FIELDS: 'QL02_REQUIRED_FIELDS',
 PRICE_AGE: 'QL02_PRICE_AGE',
 EVIDENCE_TIER: 'QL02_EVIDENCE_TIER',
 GO_MISSING_B: 'QL02_GO_MISSING_B',
 GO_MISSING_P: 'QL02_GO_MISSING_P',
 HISTORICAL_CANDIDATE: 'QL02_HISTORICAL_CANDIDATE',
});

const VENUE_SHELVES = new Set(['danang-places', 'danang-coffee']);
const PRICED_SHELVES = new Set(['deals', 'books', 'quick-picks']);

const hasText = value => typeof value === 'string' && value.trim().length > 0;

function isVenueItem(item, shelfId) {
 if (VENUE_SHELVES.has(shelfId ?? item?.shelfId)) return true;
 if (item?.kind === 'venue' || hasText(item?.venueId)) return true;
 return String(item?.platform ?? '').trim().toLowerCase() === 'danang';
}

function normalizePlatform(item, shelfId) {
 const raw = typeof item?.platform === 'string' ? item.platform.trim().toLowerCase() : '';
 if (raw) return raw;
 if (isVenueItem(item, shelfId)) return 'danang';
 return 'unknown';
}

function parseGoUrl(goValue) {
 if (!/^\/go\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*(?=[?#]|$)/.test(goValue)) return null;
 return new URL(goValue, 'https://jayt43.local');
}

function tierRank(tier) {
 const idx = EVIDENCE_TIERS.indexOf(tier);
 return idx === -1 ? Infinity : idx;
}

/**
 * Kiểm tra một item snapshot theo cổng luật dữ liệu QL-02 (chỉ kiểm, không loại item).
 */
export function checkItemRules(item, {
 now = Date.now(),
 shelfId = item?.shelfId,
 maxAgeMs,
 venueMaxAgeMs = DEFAULT_VENUE_MAX_AGE_MS,
 minEvidenceTier = DEFAULT_MIN_EVIDENCE_TIER,
 requireGoParams = true,
} = {}) {
 const violations = [];
 const addViolation = (rule_id, message) => {
  violations.push({rule_id, message});
 };

 const platform = normalizePlatform(item, shelfId);
 const venue = isVenueItem(item, shelfId);
 const effectiveMaxAgeMs = maxAgeMs ?? (venue ? venueMaxAgeMs : DEFAULT_DEAL_MAX_AGE_MS);

 // 1. Trường bắt buộc
 const missing = [];
 if (!item || typeof item !== 'object') {
  addViolation(DATA_RULE_IDS.REQUIRED_FIELDS, 'Thiếu đối tượng item');
  return {
   id: null,
   platform,
   venue,
   passed: false,
   violations,
   rule_ids: violations.map(v => v.rule_id),
  };
 }

 if (!hasText(item.id)) missing.push('id');
 if (!hasText(item.title)) missing.push('title');
 if (!hasText(item.platform)) missing.push('platform');
 const needsPrice = item.kind === 'product' || PRICED_SHELVES.has(shelfId);
 const price = item.priceVnd;
 if (!(Number.isFinite(price) && price > 0) && !(price === null && !needsPrice)) missing.push('priceVnd');
 if (!item.source || typeof item.source !== 'object') {
  missing.push('source');
 } else {
  if (!hasText(item.source.label)) missing.push('source.label');
  if (!hasText(item.source.checkedAt) && !hasText(item.observed_at)) missing.push('source.checkedAt');
  if (!hasText(item.source.goPath)) missing.push('source.goPath');
 }
 if (!hasText(item.expiresAt) && !hasText(item.expires_at)) missing.push('expiresAt');
 if (!hasText(item.goPath)) missing.push('goPath');

 if (missing.length > 0) {
  addViolation(DATA_RULE_IDS.REQUIRED_FIELDS, `Thiếu hoặc sai trường bắt buộc: ${missing.join(', ')}`);
 }

 // 2. Ứng viên lịch sử (không phải giá đang bán hiện tại)
 if (item.historical === true || item.is_historical === true || item.status === 'HISTORICAL' ||
     item.commerceObservation?.referenceOnly === true) {
  addViolation(DATA_RULE_IDS.HISTORICAL_CANDIDATE, 'Ứng viên lịch sử, không đủ điều kiện lên kệ trực tiếp');
 }

 // 3. Hạn tuổi giá / nguồn & hạn hiển thị
 const checkedRaw = item.source?.checkedAt ?? item.observed_at;
 const expiresRaw = item.expiresAt ?? item.expires_at;
 const checkedMs = sourceTime(checkedRaw);
 const expiresMs = sourceTime(expiresRaw);

 if (!Number.isFinite(now)) {
  addViolation(DATA_RULE_IDS.PRICE_AGE, 'Mốc thời gian kiểm tra không hợp lệ');
 } else if (!Number.isFinite(checkedMs)) {
  addViolation(DATA_RULE_IDS.PRICE_AGE, 'Thiếu hoặc sai định dạng thời gian quan sát');
 } else if (checkedMs > now) {
  addViolation(DATA_RULE_IDS.PRICE_AGE, 'Thời gian quan sát nằm ở tương lai');
 } else if (now - checkedMs > effectiveMaxAgeMs) {
  addViolation(DATA_RULE_IDS.PRICE_AGE, 'Giá hoặc nguồn đã quá hạn tuổi cho phép');
 } else if (!Number.isFinite(expiresMs) || expiresMs <= now) {
  addViolation(DATA_RULE_IDS.PRICE_AGE, 'Item đã hết hạn hiển thị (expiresAt)');
 }

 // 4. Bậc bằng chứng tối thiểu (áp dụng cho món thương mại, miễn cho quán Đà Nẵng)
 if (!venue) {
  const minRank = tierRank(minEvidenceTier);
  const itemRank = tierRank(item.evidence_tier);
  if (!hasText(item.evidence_tier) || itemRank === Infinity) {
   addViolation(DATA_RULE_IDS.EVIDENCE_TIER, 'Thiếu hoặc sai bậc bằng chứng evidence_tier');
  } else if (itemRank > minRank) {
   addViolation(
    DATA_RULE_IDS.EVIDENCE_TIER,
    `Bậc bằng chứng ${item.evidence_tier} thấp hơn mức tối thiểu ${minEvidenceTier}`,
   );
  }
 }

 // 5. Kiểm riêng đường mua và đường nguồn, đếm mỗi lỗi một lần cho mỗi item.
 if (requireGoParams) {
  const links = [['goPath', item.goPath], ['source.goPath', item.source?.goPath]]
   .filter(([, path]) => hasText(path))
   .map(([field, path]) => ({field, url: parseGoUrl(path.trim())}));
  for (const [param, ruleId] of [['b', DATA_RULE_IDS.GO_MISSING_B], ['p', DATA_RULE_IDS.GO_MISSING_P]]) {
   const invalid = links.filter(({url}) => !hasText(url?.searchParams.get(param)));
   if (invalid.length > 0) {
    addViolation(ruleId, `Đường dẫn /go không hợp lệ hoặc thiếu ${param}: ${invalid.map(({field}) => field).join(', ')}`);
   }
  }
 }

 return {
  id: hasText(item.id) ? item.id : null,
  platform,
  venue,
  passed: violations.length === 0,
  violations,
  rule_ids: [...new Set(violations.map(v => v.rule_id))],
 };
}

/**
 * Kiểm tra toàn bộ snapshot hoặc danh sách item theo QL-02.
 * Chỉ kiểm tra và thống kê theo rule_id và theo sàn; không sửa hay loại bỏ item.
 */
export function checkSnapshotDataRules(snapshotOrItems, {now = Date.now(), ...options} = {}) {
 const entries = [];
 if (Array.isArray(snapshotOrItems)) {
  for (const item of snapshotOrItems) {
   entries.push({item, shelfId: item?.shelfId});
  }
 } else if (Array.isArray(snapshotOrItems?.shelves)) {
  for (const shelf of snapshotOrItems.shelves) {
   for (const item of Array.isArray(shelf?.items) ? shelf.items : []) {
    entries.push({item, shelfId: shelf?.id});
   }
  }
 } else if (Array.isArray(snapshotOrItems?.items)) {
  for (const item of snapshotOrItems.items) {
   entries.push({item, shelfId: item?.shelfId});
  }
 }

 const byRule = {};
 const platforms = new Map();
 const items = [];
 let passed = 0;

 for (const entry of entries) {
  const result = checkItemRules(entry.item, {...options, now, shelfId: entry.shelfId});
  items.push(result);
  if (result.passed) passed++;

  if (!platforms.has(result.platform)) {
   platforms.set(result.platform, {total: 0, passed: 0, failed: 0, passRate: null, byRule: {}});
  }
  const bucket = platforms.get(result.platform);
  bucket.total++;
  if (result.passed) bucket.passed++;
  else bucket.failed++;

  for (const ruleId of result.rule_ids) {
   byRule[ruleId] = (byRule[ruleId] ?? 0) + 1;
   bucket.byRule[ruleId] = (bucket.byRule[ruleId] ?? 0) + 1;
  }
 }

 const total = entries.length;
 const failed = total - passed;
 for (const bucket of platforms.values()) {
  bucket.passRate = bucket.passed / bucket.total;
 }

 return {
  rule: 'QL-02',
  total,
  passed,
  failed,
  passRate: total > 0 ? passed / total : null,
  byRule,
  byPlatform: Object.fromEntries(platforms),
  items,
 };
}

/**
 * Định dạng tỷ lệ đạt theo sàn phục vụ báo cáo (tránh 0/0 hay NaN%).
 */
export function formatDataRuleReport(summary) {
 const lines = [
  summary.total > 0
   ? `Tổng: ${summary.passed}/${summary.total} (${Math.round(summary.passRate * 100)}%)`
   : 'Tổng: chưa đo được (0 bản ghi)',
 ];
 for (const [platform, stats] of Object.entries(summary.byPlatform ?? {})) {
  lines.push(
   stats.total > 0
    ? `${platform}: ${stats.passed}/${stats.total} (${Math.round(stats.passRate * 100)}%)`
    : `${platform}: chưa đo được (0 bản ghi)`,
  );
 }
 return lines.join('\n');
}

// Kiểm ngoại tuyến tại thời điểm tạo snapshot, chỉ in kết quả.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 3) throw new Error('Cách chạy: node lib/data-rule-gate.mjs <snapshot.json>');
  const snapshot = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const now = sourceTime(snapshot?.generatedAt);
  if (!Number.isFinite(now) || !Array.isArray(snapshot?.shelves)) {
   throw new Error('Snapshot cần có generatedAt hợp lệ và danh sách shelves');
  }
  console.log(`Mốc kiểm: ${new Date(now).toISOString()}\n${formatDataRuleReport(checkSnapshotDataRules(snapshot, {now}))}`);
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
