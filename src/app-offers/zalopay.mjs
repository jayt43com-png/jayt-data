import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const USER_AGENT = "JayTDataBot/1.0 (+https://jayt43.com)";
export const BOT_NAME = "jaytdatabot";
export const ROBOTS_URL = "https://zalopay.vn/robots.txt";
export const SOURCE_PAGE_URL = "https://zalopay.vn/khuyen-mai";
export const PRIMARY_API_URL =
  "https://zalopay.vn/api/get-new-by-category-for-promotion?category_id=6&type_status=1&limit=30&offset=0";
export const SUB_CATEGORY_API_URL =
  "https://zalopay.vn/api/get-news-by-sub-category-for-promotion?sub_category_id=12&type_status=1&limit=20&offset=0";

export const DEFAULT_OUTPUT_PATH = "data/wallet-promos-zalopay.json";
export const DEFAULT_METRICS_PATH = "CHI_SO.json";
export const DEFAULT_DELAY_MS = 2000;
export const DEFAULT_TIMEOUT_MS = 15000;
export const MAX_HORIZON_DAYS = 540;
export const MAX_CONDITION_LENGTH = 160;
export const MIN_VALID_OFFERS = 5;

export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const URL_NGUON_REGEX = /^https:\/\/zalopay\.vn\/[a-z0-9-]+-\d+$/;
export const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const ALLOWED_NGU_CANH = new Set([
  "san_tmdt",
  "hoa_don",
  "giai_tri",
  "du_lich",
  "tai_chinh",
]);

const BANNED_PATTERNS = [
  /hoa\s+hồng/iu,
  /hoa\s+hong/iu,
  /tuyển\s+cộng\s+tác\s+viên/iu,
  /cộng\s+tác\s+viên/iu,
  /tiếp\s+thị\s+liên\s+kết/iu,
  /affiliate/iu,
  /cá\s+độ/iu,
  /cờ\s+bạc/iu,
  /tín\s+dụng\s+đen/iu,
  /vay\s+nóng/iu,
  /cam\s+kết\s+100%/iu,
  /chắc\s+chắn\s+100%/iu,
  /kiếm\s+tiền\s+online/iu,
];

const AMOUNT_PATTERN =
  "(\\d{1,3}(?:[.,]\\d{3})+|\\d+(?:[.,]\\d+)?)\\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|vnđ|vnd|đồng|dong|đ|d|k|xu)(?![\\p{L}\\p{N}])";

const MIN_ORDER_REGEX = new RegExp(
  `(?:đơn(?:\\s+hàng)?|giao\\s+dịch|hóa\\s+đơn|thanh\\s+toán)\\s+(?:có\\s+giá\\s+trị\\s+)?(?:từ|tối\\s+thiểu(?:\\s+từ)?)\\s+${AMOUNT_PATTERN}|tối\\s+thiểu\\s+(?:từ\\s+)?${AMOUNT_PATTERN}`,
  "giu"
);

const PERCENT_REGEX =
  /(?:giảm|hoàn(?:\s+tiền)?|ưu\s+đãi|chiết\s+khấu|tặng)(?:\s+(?:ngay|đến|lên\s+đến|tới|lên\s+tới|tối\s+đa|thêm|trực\s+tiếp))?\s+(\d{1,3}(?:[.,]\d+)?)\s*%/giu;

const CAP_AMOUNT_REGEX = new RegExp(
  `(?:tối\\s+đa|lên\\s+đến|lên\\s+tới|(?:giảm|hoàn(?:\\s+tiền)?|ưu\\s+đãi|tặng|thưởng)\\s+(?:ngay\\s+)?(?:đến|tới|tối\\s+đa|lên\\s+đến|lên\\s+tới))\\s+${AMOUNT_PATTERN}`,
  "giu"
);

const DIRECT_AMOUNT_REGEX = new RegExp(
  `(?:giảm|hoàn(?:\\s+tiền)?|tặng|nhận(?:\\s+(?:ngay|thêm|ưu\\s+đãi|voucher|gói\\s+quà|thưởng))?|ưu\\s+đãi|thưởng)(?:\\s+(?:ngay|thêm|trực\\s+tiếp|voucher|gói\\s+quà|mã))?\\s+${AMOUNT_PATTERN}`,
  "giu"
);

const KNOWN_PARTNERS = [
  { pattern: /fpt\s*play/i, san: "FPT Play", ngu_canh: "giai_tri", pham_vi: "FPT Play (giải trí)" },
  { pattern: /home\s*credit/i, san: "Home Credit", ngu_canh: "tai_chinh", pham_vi: "Home Credit (tài chính)" },
  { pattern: /hd\s*saison/i, san: "HD SAISON", ngu_canh: "tai_chinh", pham_vi: "HD SAISON (tài chính)" },
  { pattern: /shinhan\s*finance/i, san: "Shinhan Finance", ngu_canh: "tai_chinh", pham_vi: "Shinhan Finance (tài chính)" },
  { pattern: /fe\s*credit/i, san: "FE Credit", ngu_canh: "tai_chinh", pham_vi: "FE Credit (tài chính)" },
  { pattern: /mirae\s*asset/i, san: "Mirae Asset", ngu_canh: "tai_chinh", pham_vi: "Mirae Asset (tài chính)" },
  { pattern: /messenger/i, san: "Messenger", ngu_canh: "san_tmdt", pham_vi: "Messenger (chuyển tiền mua hàng)" },
  { pattern: /hifpt/i, san: "HiFPT", ngu_canh: "hoa_don", pham_vi: "HiFPT (hóa đơn)" },
  { pattern: /fpt\s*telecom/i, san: "FPT Telecom", ngu_canh: "hoa_don", pham_vi: "FPT Telecom (hóa đơn)" },
  { pattern: /vinpearl.*vinwonders|vinwonders.*vinpearl/i, san: "Vinpearl & VinWonders", ngu_canh: "du_lich", pham_vi: "Vinpearl & VinWonders (du lịch)" },
  { pattern: /vinpearl/i, san: "Vinpearl", ngu_canh: "du_lich", pham_vi: "Vinpearl (du lịch)" },
  { pattern: /vinwonders/i, san: "VinWonders", ngu_canh: "du_lich", pham_vi: "VinWonders (du lịch)" },
  { pattern: /shopee/i, san: "Shopee", ngu_canh: "san_tmdt", pham_vi: "Shopee (mua sắm TMĐT)" },
  { pattern: /lazada/i, san: "Lazada", ngu_canh: "san_tmdt", pham_vi: "Lazada (mua sắm TMĐT)" },
  { pattern: /tiktok\s*shop/i, san: "TikTok Shop", ngu_canh: "san_tmdt", pham_vi: "TikTok Shop (mua sắm TMĐT)" },
  { pattern: /\btiki\b/i, san: "Tiki", ngu_canh: "san_tmdt", pham_vi: "Tiki (mua sắm TMĐT)" },
  { pattern: /sendo/i, san: "Sendo", ngu_canh: "san_tmdt", pham_vi: "Sendo (mua sắm TMĐT)" },
  { pattern: /google\s*play/i, san: "Google Play", ngu_canh: "giai_tri", pham_vi: "Google Play (giải trí)" },
  { pattern: /app\s*store/i, san: "App Store", ngu_canh: "giai_tri", pham_vi: "App Store (giải trí)" },
  { pattern: /\bcgv\b/i, san: "CGV", ngu_canh: "giai_tri", pham_vi: "CGV (giải trí)" },
  { pattern: /lotte\s*cinema/i, san: "Lotte Cinema", ngu_canh: "giai_tri", pham_vi: "Lotte Cinema (giải trí)" },
  { pattern: /galaxy\s*cinema/i, san: "Galaxy Cinema", ngu_canh: "giai_tri", pham_vi: "Galaxy Cinema (giải trí)" },
  { pattern: /vieon/i, san: "VieON", ngu_canh: "giai_tri", pham_vi: "VieON (giải trí)" },
  { pattern: /traveloka/i, san: "Traveloka", ngu_canh: "du_lich", pham_vi: "Traveloka (du lịch)" },
  { pattern: /agoda/i, san: "Agoda", ngu_canh: "du_lich", pham_vi: "Agoda (du lịch)" },
  { pattern: /booking\.com|\bbooking\b/i, san: "Booking", ngu_canh: "du_lich", pham_vi: "Booking (du lịch)" },
  { pattern: /vietjet/i, san: "Vietjet Air", ngu_canh: "du_lich", pham_vi: "Vietjet Air (du lịch)" },
  { pattern: /vietnam\s*airlines/i, san: "Vietnam Airlines", ngu_canh: "du_lich", pham_vi: "Vietnam Airlines (du lịch)" },
  { pattern: /bamboo\s*airways/i, san: "Bamboo Airways", ngu_canh: "du_lich", pham_vi: "Bamboo Airways (du lịch)" },
];

const NGU_CANH_LABELS = {
  san_tmdt: "mua sắm",
  hoa_don: "hóa đơn",
  giai_tri: "giải trí",
  du_lich: "du lịch",
  tai_chinh: "tài chính",
};

export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function stripHtml(input) {
  if (typeof input !== "string") return "";
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 0x10ffff
        ? String.fromCharCode(n)
        : " ";
    });
}

export function sanitizeText(input, { stripTrailingDot = false } = {}) {
  let out = stripHtml(input)
    .replace(/[!！]+(?=\s*$)/g, "")
    .replace(/[!！]+/g, ". ")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim();
  if (stripTrailingDot) {
    out = out.replace(/\.+$/, "").trim();
  }
  return out;
}

export function truncateText(input, maxLen = MAX_CONDITION_LENGTH) {
  const clean = sanitizeText(input);
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const base =
    lastSpace >= Math.floor(maxLen * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${base.replace(/[.,;:\-\s]+$/, "")}…`;
}

export function hasBannedContent(input) {
  const text = stripHtml(typeof input === "string" ? input : "");
  if (!text) return false;
  return BANNED_PATTERNS.some((pattern) => pattern.test(text));
}

export function toVnDate(input) {
  if (input == null || input === "") return null;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (DATE_YMD_REGEX.test(trimmed)) {
      const [y, m, d] = trimmed.split("-").map(Number);
      const probe = new Date(Date.UTC(y, m - 1, d));
      if (
        probe.getUTCFullYear() === y &&
        probe.getUTCMonth() === m - 1 &&
        probe.getUTCDate() === d
      ) {
        return trimmed;
      }
      return null;
    }
  }
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatVnIso(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  const ss = String(shifted.getUTCSeconds()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`;
}

export function diffDaysVn(fromYmd, toYmd) {
  if (!DATE_YMD_REGEX.test(String(fromYmd)) || !DATE_YMD_REGEX.test(String(toYmd))) {
    return null;
  }
  const [y1, m1, d1] = fromYmd.split("-").map(Number);
  const [y2, m2, d2] = toYmd.split("-").map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / 86_400_000);
}

function escapeRegex(str) {
  return str.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function matchesRobotsRule(targetPath, rulePath) {
  if (!rulePath) return false;
  let pattern = escapeRegex(rulePath).replace(/\\\*/g, ".*");
  if (pattern.endsWith("\\$")) {
    pattern = `${pattern.slice(0, -2)}$`;
  }
  const regex = new RegExp(`^${pattern}`);
  return regex.test(targetPath);
}

export function isRobotsAllowed(robotsTxt, targetPaths, botName = BOT_NAME) {
  if (typeof robotsTxt !== "string") return false;
  const groups = [];
  let currentGroup = null;
  let seenRuleInGroup = false;

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === "user-agent") {
      if (!currentGroup || seenRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenRuleInGroup = false;
      }
      currentGroup.agents.push(value.toLowerCase());
    } else if (
      (directive === "allow" || directive === "disallow") &&
      currentGroup
    ) {
      seenRuleInGroup = true;
      if (value !== "") {
        currentGroup.rules.push({ type: directive, path: value });
      }
    }
  }

  const normalizedBot = String(botName).toLowerCase();
  const specificRules = [];
  const wildcardRules = [];
  for (const group of groups) {
    const matchesSpecific = group.agents.some(
      (agent) => agent !== "*" && normalizedBot.includes(agent)
    );
    const matchesWildcard = group.agents.includes("*");
    if (matchesSpecific) specificRules.push(...group.rules);
    if (matchesWildcard) wildcardRules.push(...group.rules);
  }

  const applicableRules =
    specificRules.length > 0 ? specificRules : wildcardRules;

  const paths = Array.isArray(targetPaths) ? targetPaths : [targetPaths];
  for (const targetPath of paths) {
    let bestRule = null;
    for (const rule of applicableRules) {
      if (!matchesRobotsRule(targetPath, rule.path)) continue;
      if (
        !bestRule ||
        rule.path.length > bestRule.path.length ||
        (rule.path.length === bestRule.path.length && rule.type === "allow")
      ) {
        bestRule = rule;
      }
    }
    if (bestRule && bestRule.type === "disallow") {
      return false;
    }
  }
  return true;
}

export function extractItems(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === "object") {
    if (Array.isArray(payload.data.data)) return payload.data.data;
    if (Array.isArray(payload.data.items)) return payload.data.items;
    if (Array.isArray(payload.data.list)) return payload.data.list;
    if (Array.isArray(payload.data.news)) return payload.data.news;
  }
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.result)) return payload.result;
  if (Array.isArray(payload.news)) return payload.news;
  return [];
}

export function parseVietnameseAmount(numRaw, unitRaw) {
  if (!numRaw || !unitRaw) return null;
  const unit = String(unitRaw).trim().toLowerCase();
  const raw = String(numRaw).trim();
  let value = Number.NaN;

  if (unit === "triệu" || unit === "trieu" || unit === "tr") {
    const normalized = /^\d{1,3}(?:[.,]\d{3})+$/.test(raw)
      ? raw.replace(/[.,]/g, "")
      : raw.replace(",", ".");
    value = Math.round(Number(normalized) * 1_000_000);
  } else if (
    unit === "k" ||
    unit === "nghìn" ||
    unit === "nghin" ||
    unit === "ngàn" ||
    unit === "ngan"
  ) {
    const normalized = /^\d{1,3}(?:[.,]\d{3})+$/.test(raw)
      ? raw.replace(/[.,]/g, "")
      : raw.replace(",", ".");
    value = Math.round(Number(normalized) * 1_000);
  } else if (
    unit === "đ" ||
    unit === "d" ||
    unit === "đồng" ||
    unit === "dong" ||
    unit === "vnd" ||
    unit === "vnđ" ||
    unit === "xu"
  ) {
    const digitsOnly = raw.replace(/[.,\s]/g, "");
    value = Number.parseInt(digitsOnly, 10);
  }

  if (!Number.isFinite(value) || value <= 0 || value > 500_000_000) {
    return null;
  }
  return value;
}

export function extractDiscountInfo(title, description) {
  const combined = `${sanitizeText(title)} . ${sanitizeText(description)}`;

  let don_toi_thieu = null;
  const textWithoutMinOrder = combined.replace(MIN_ORDER_REGEX, (match, n1, u1, n2, u2) => {
    const parsed = parseVietnameseAmount(n1 || n2, u1 || u2);
    if (parsed !== null && don_toi_thieu === null) {
      don_toi_thieu = parsed;
    }
    return " ";
  });

  let giam_pct = null;
  PERCENT_REGEX.lastIndex = 0;
  let pctMatch;
  while ((pctMatch = PERCENT_REGEX.exec(textWithoutMinOrder)) !== null) {
    const pct = Number(pctMatch[1].replace(",", "."));
    if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
      giam_pct = pct;
      break;
    }
  }

  let toi_da = null;
  const textWithoutCaps = textWithoutMinOrder.replace(CAP_AMOUNT_REGEX, (match, num, unit) => {
    const parsed = parseVietnameseAmount(num, unit);
    if (parsed !== null && (toi_da === null || parsed > toi_da)) {
      toi_da = parsed;
    }
    return " ";
  });

  let giam_vnd = null;
  DIRECT_AMOUNT_REGEX.lastIndex = 0;
  let directMatch;
  while ((directMatch = DIRECT_AMOUNT_REGEX.exec(textWithoutCaps)) !== null) {
    const parsed = parseVietnameseAmount(directMatch[1], directMatch[2]);
    if (parsed !== null) {
      giam_vnd = parsed;
      break;
    }
  }

  if (giam_pct !== null && giam_vnd !== null && giam_vnd === toi_da) {
    giam_vnd = null;
  }
  if (giam_pct === null && giam_vnd === null && toi_da !== null) {
    giam_vnd = toi_da;
  }

  return {
    giam_vnd,
    giam_pct,
    toi_da,
    don_toi_thieu,
  };
}

function readSubCategoryMeta(rawSubCategory) {
  if (!rawSubCategory) return { id: null, slug: "", name: "" };
  const item = Array.isArray(rawSubCategory)
    ? rawSubCategory[0]
    : rawSubCategory;
  if (typeof item === "string") {
    return { id: null, slug: item.toLowerCase(), name: item };
  }
  if (typeof item === "object" && item !== null) {
    return {
      id: item.id ?? null,
      slug: String(item.slug ?? "").toLowerCase(),
      name: sanitizeText(String(item.name ?? item.title ?? ""), {
        stripTrailingDot: true,
      }),
    };
  }
  return { id: null, slug: "", name: "" };
}

export function classifyContext(raw, cleanTitle, cleanDesc) {
  const combined = `${cleanTitle} ${cleanDesc}`;
  const sub = readSubCategoryMeta(raw?.news_sub_category);
  const subText = `${sub.slug} ${sub.name}`.toLowerCase();

  for (const partner of KNOWN_PARTNERS) {
    if (partner.pattern.test(combined)) {
      return {
        san: partner.san,
        pham_vi: partner.pham_vi,
        ngu_canh: partner.ngu_canh,
      };
    }
  }

  let ngu_canh = "hoa_don";
  if (
    sub.id === 12 ||
    /mua-sam|mua\s*sắm|tmđt|thương\s*mại\s*điện\s*tử|chủ\s*shop|sàn\s*thương\s*mại/i.test(
      `${subText} ${combined}`
    )
  ) {
    ngu_canh = "san_tmdt";
  } else if (
    /tai-chinh|tài\s*chính|bảo\s*hiểm|trả\s*góp|khoản\s*vay|thẻ\s*tín\s*dụng|ngân\s*hàng/i.test(
      `${subText} ${combined}`
    )
  ) {
    ngu_canh = "tai_chinh";
  } else if (
    /du-lich|du\s*lịch|vé\s*máy\s*bay|khách\s*sạn|vé\s*xe|vé\s*tàu|di\s*chuyển|đặt\s*phòng/i.test(
      `${subText} ${combined}`
    )
  ) {
    ngu_canh = "du_lich";
  } else if (
    /giai-tri|giải\s*trí|xem\s*phim|vé\s*phim|nạp\s*game|nhạc|trò\s*chơi|cinema/i.test(
      `${subText} ${combined}`
    )
  ) {
    ngu_canh = "giai_tri";
  } else if (
    /hoa-don|hóa\s*đơn|tiền\s*điện|tiền\s*nước|internet|truyền\s*hình|viễn\s*thông|điện\s*thoại/i.test(
      `${subText} ${combined}`
    )
  ) {
    ngu_canh = "hoa_don";
  }

  const san = sub.name || "ZaloPay";
  const label = NGU_CANH_LABELS[ngu_canh] || "ưu đãi";
  const pham_vi =
    san.toLowerCase() === label.toLowerCase() ? san : `${san} (${label})`;

  return { san, pham_vi, ngu_canh };
}

export function buildSourceUrl(slugRaw, idRaw) {
  if (slugRaw == null || idRaw == null) return null;
  const idStr = String(idRaw).trim();
  if (!/^\d+$/.test(idStr)) return null;
  const slug = String(slugRaw).trim().replace(/^\/+|\/+$/g, "");
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  const suffix = `-${idStr}`;
  const finalSlug = slug.endsWith(suffix) ? slug : `${slug}${suffix}`;
  const url = `https://zalopay.vn/${finalSlug}`;
  return URL_NGUON_REGEX.test(url) ? url : null;
}

export function normalizeOffer(raw, { todayVn, checkedAt, maxHorizonDays = MAX_HORIZON_DAYS } = {}) {
  if (!raw || typeof raw !== "object") {
    return { ok: false, reason: "invalid_item" };
  }

  const url_nguon = buildSourceUrl(raw.slug, raw.id);
  if (!url_nguon) {
    return { ok: false, reason: "invalid_url" };
  }

  const han = toVnDate(raw.end);
  if (!han) {
    return { ok: false, reason: "missing_han" };
  }

  const effectiveToday = todayVn || toVnDate(new Date());
  if (han < effectiveToday) {
    return { ok: false, reason: "expired" };
  }

  const horizonDays = diffDaysVn(effectiveToday, han);
  if (horizonDays === null || horizonDays > maxHorizonDays) {
    return { ok: false, reason: "too_long_horizon" };
  }

  const rawTitle = typeof raw.title === "string" ? raw.title : "";
  const rawDescription = typeof raw.description === "string" ? raw.description : "";

  if (hasBannedContent(rawTitle) || hasBannedContent(rawDescription)) {
    return { ok: false, reason: "banned_content" };
  }

  const ten = sanitizeText(rawTitle, { stripTrailingDot: true });
  if (!ten) {
    return { ok: false, reason: "missing_title" };
  }

  const cleanDescription = sanitizeText(rawDescription);
  const discount = extractDiscountInfo(rawTitle, rawDescription);
  if (discount.giam_vnd === null && discount.giam_pct === null) {
    return { ok: false, reason: "missing_discount" };
  }

  const { san, pham_vi, ngu_canh } = classifyContext(raw, ten, cleanDescription);
  const dieu_kien = truncateText(cleanDescription || ten, MAX_CONDITION_LENGTH);

  return {
    ok: true,
    id: String(raw.id),
    offer: {
      ten,
      vi: "zalopay",
      san,
      pham_vi,
      ngu_canh,
      giam_vnd: discount.giam_vnd,
      giam_pct: discount.giam_pct,
      toi_da: discount.toi_da,
      don_toi_thieu: discount.don_toi_thieu,
      han,
      dieu_kien,
      url_nguon,
      checked_at: checkedAt || formatVnIso(new Date()),
    },
  };
}

export function buildDedupKey(offer) {
  return [
    offer.vi,
    String(offer.pham_vi ?? "").trim().toLowerCase(),
    offer.giam_vnd ?? "",
    offer.giam_pct ?? "",
    offer.han,
  ].join("|");
}

export function processZaloPayItems(rawItems, { now = new Date(), maxHorizonDays = MAX_HORIZON_DAYS } = {}) {
  const todayVn = toVnDate(now);
  const checkedAt = formatVnIso(now);
  const items = Array.isArray(rawItems) ? rawItems : [];

  const offers = [];
  const seenIds = new Set();
  const seenKeys = new Set();
  const rejected = {
    invalid_item: 0,
    invalid_url: 0,
    missing_han: 0,
    expired: 0,
    too_long_horizon: 0,
    banned_content: 0,
    missing_title: 0,
    missing_discount: 0,
    duplicate_id: 0,
    duplicate_key: 0,
  };

  for (const raw of items) {
    if (!raw || typeof raw !== "object") {
      rejected.invalid_item += 1;
      continue;
    }

    const rawId = raw.id != null ? String(raw.id).trim() : "";
    if (rawId && seenIds.has(rawId)) {
      rejected.duplicate_id += 1;
      continue;
    }

    const result = normalizeOffer(raw, { todayVn, checkedAt, maxHorizonDays });
    if (!result.ok) {
      if (Object.hasOwn(rejected, result.reason)) {
        rejected[result.reason] += 1;
      }
      continue;
    }

    const key = buildDedupKey(result.offer);
    if (seenKeys.has(key)) {
      rejected.duplicate_key += 1;
      continue;
    }

    seenIds.add(result.id);
    seenKeys.add(key);
    offers.push(result.offer);
  }

  return {
    todayVn,
    checkedAt,
    offers,
    rejected,
  };
}

export function validateGate(
  offers,
  { todayVn = toVnDate(new Date()), minOffers = MIN_VALID_OFFERS, maxHorizonDays = MAX_HORIZON_DAYS } = {}
) {
  const list = Array.isArray(offers) ? offers : [];
  const errors = [];
  const seenKeys = new Set();

  if (list.length < minOffers) {
    errors.push(`Số ưu đãi còn hạn (${list.length}) thấp hơn ngưỡng tối thiểu (${minOffers})`);
  }

  for (let idx = 0; idx < list.length; idx += 1) {
    const item = list[idx];
    if (!item || typeof item !== "object") {
      errors.push(`Bản ghi #${idx} không hợp lệ`);
      continue;
    }
    if (item.vi !== "zalopay") {
      errors.push(`Bản ghi #${idx} sai trường vi`);
    }
    if (!item.ten || typeof item.ten !== "string") {
      errors.push(`Bản ghi #${idx} thiếu ten`);
    } else if (/[!！]/.test(item.ten) || hasBannedContent(item.ten)) {
      errors.push(`Bản ghi #${idx} có ký tự hoặc cụm từ cấm trong ten`);
    }
    if (!ALLOWED_NGU_CANH.has(item.ngu_canh)) {
      errors.push(`Bản ghi #${idx} sai ngu_canh`);
    }
    if (!item.han || !DATE_YMD_REGEX.test(item.han)) {
      errors.push(`Bản ghi #${idx} thiếu hoặc sai định dạng han`);
    } else {
      if (item.han < todayVn) {
        errors.push(`Bản ghi #${idx} đã hết hạn (${item.han} < ${todayVn})`);
      }
      const days = diffDaysVn(todayVn, item.han);
      if (days === null || days > maxHorizonDays) {
        errors.push(`Bản ghi #${idx} có thời hạn vượt quá ${maxHorizonDays} ngày`);
      }
    }
    if (item.giam_vnd == null && item.giam_pct == null) {
      errors.push(`Bản ghi #${idx} thiếu cả giam_vnd và giam_pct`);
    }
    if (
      !item.dieu_kien ||
      typeof item.dieu_kien !== "string" ||
      item.dieu_kien.length > MAX_CONDITION_LENGTH
    ) {
      errors.push(`Bản ghi #${idx} có dieu_kien rỗng hoặc vượt ${MAX_CONDITION_LENGTH} ký tự`);
    } else if (/[!！]/.test(item.dieu_kien) || hasBannedContent(item.dieu_kien)) {
      errors.push(`Bản ghi #${idx} có ký tự hoặc cụm từ cấm trong dieu_kien`);
    }
    if (!item.url_nguon || !URL_NGUON_REGEX.test(item.url_nguon)) {
      errors.push(`Bản ghi #${idx} sai định dạng url_nguon`);
    }
    const key = buildDedupKey(item);
    if (seenKeys.has(key)) {
      errors.push(`Bản ghi #${idx} bị trùng khóa khử trùng`);
    }
    seenKeys.add(key);
  }

  return {
    ok: errors.length === 0,
    count: list.length,
    errors,
  };
}

async function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await fs.rename(tmpPath, filePath);
}

async function recordMetrics(metricsPath, entry) {
  if (!metricsPath) return;
  let existing = {};
  try {
    const raw = await fs.readFile(metricsPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      existing = parsed;
    }
  } catch {
    existing = {};
  }

  const prevHistory = Array.isArray(existing.zalopay_promos_history)
    ? existing.zalopay_promos_history
    : [];
  const nextData = {
    ...existing,
    zalopay_promos: entry,
    zalopay_promos_history: [...prevHistory.slice(-19), entry],
  };

  await writeJsonAtomic(metricsPath, nextData);
}

async function fetchWithHeaders(fetchImpl, url, timeoutMs, acceptHeader) {
  const init = {
    method: "GET",
    headers: {
      "User-Agent": USER_AGENT,
      Accept: acceptHeader,
    },
  };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    init.signal = AbortSignal.timeout(timeoutMs);
  }
  return fetchImpl(url, init);
}

export async function runZaloPayPromos(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    sleep = defaultSleep,
    now = new Date(),
    outputPath = DEFAULT_OUTPUT_PATH,
    metricsPath = DEFAULT_METRICS_PATH,
    robotsUrl = ROBOTS_URL,
    primaryApiUrl = PRIMARY_API_URL,
    subCategoryApiUrl = SUB_CATEGORY_API_URL,
    includeSubCategory = true,
    delayMs = DEFAULT_DELAY_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    minOffers = MIN_VALID_OFFERS,
    maxHorizonDays = MAX_HORIZON_DAYS,
  } = options;

  const checkedAt = formatVnIso(now);
  const todayVn = toVnDate(now);

  const fail = async (errorMessage, extra = {}) => {
    const metricsEntry = {
      source: "zalopay",
      status: "error",
      checked_at: checkedAt,
      today_vn: todayVn,
      error: errorMessage,
      ...extra,
    };
    try {
      await recordMetrics(metricsPath, metricsEntry);
    } catch {
      // Không để lỗi ghi log che mất kết quả thất bại chính
    }
    return {
      ok: false,
      error: errorMessage,
      checkedAt,
      todayVn,
      outputPath,
      ...extra,
    };
  };

  if (typeof fetchImpl !== "function") {
    return fail("Môi trường hiện tại không hỗ trợ fetch");
  }

  // Bước 1: Kiểm tra robots.txt
  let robotsText;
  try {
    const robotsRes = await fetchWithHeaders(
      fetchImpl,
      robotsUrl,
      timeoutMs,
      "text/plain,*/*;q=0.8"
    );
    if (!robotsRes || robotsRes.status !== 200) {
      return fail(
        `Không đọc được robots.txt (HTTP ${robotsRes ? robotsRes.status : "unknown"})`
      );
    }
    robotsText = await robotsRes.text();
  } catch (err) {
    return fail(`Lỗi kết nối robots.txt: ${err?.message || String(err)}`);
  }

  const requiredPaths = [
    "/khuyen-mai",
    new URL(primaryApiUrl).pathname,
    ...(includeSubCategory ? [new URL(subCategoryApiUrl).pathname] : []),
  ];
  if (!isRobotsAllowed(robotsText, requiredPaths, BOT_NAME)) {
    return fail("robots.txt không cho phép truy cập nguồn ZaloPay");
  }

  // Bước 2: Gọi API chính category_id=6
  let primaryItems = [];
  try {
    const res = await fetchWithHeaders(
      fetchImpl,
      primaryApiUrl,
      timeoutMs,
      "application/json"
    );
    if (!res || res.status !== 200) {
      return fail(`API chính trả về HTTP ${res ? res.status : "unknown"}`);
    }
    const payload = await res.json();
    primaryItems = extractItems(payload);
  } catch (err) {
    return fail(`Lỗi gọi API chính ZaloPay: ${err?.message || String(err)}`);
  }

  // Bước 3: Giãn cách 2 giây rồi gọi thêm sub_category_id=12 (mua-sam)
  let subCategoryItems = [];
  if (includeSubCategory) {
    await sleep(delayMs);
    try {
      const subRes = await fetchWithHeaders(
        fetchImpl,
        subCategoryApiUrl,
        timeoutMs,
        "application/json"
      );
      if (!subRes || subRes.status !== 200) {
        return fail(
          `API mua sắm trả về HTTP ${subRes ? subRes.status : "unknown"}`
        );
      }
      const subPayload = await subRes.json();
      subCategoryItems = extractItems(subPayload);
    } catch (err) {
      return fail(`Lỗi gọi API mua sắm ZaloPay: ${err?.message || String(err)}`);
    }
  }

  // Bước 4: Chuẩn hóa, lọc và kiểm cổng
  const combinedRaw = [...primaryItems, ...subCategoryItems];
  const processed = processZaloPayItems(combinedRaw, { now, maxHorizonDays });
  const gate = validateGate(processed.offers, {
    todayVn: processed.todayVn,
    minOffers,
    maxHorizonDays,
  });

  if (!gate.ok) {
    return fail(`Không đạt ngưỡng cổng kiểm duyệt: ${gate.errors.join("; ")}`, {
      count: processed.offers.length,
      rejected: processed.rejected,
      gate,
    });
  }

  // Bước 5: Chỉ ghi đè nguyên tử sau khi đạt toàn bộ cổng
  const outputPayload = {
    source: "zalopay",
    source_url: SOURCE_PAGE_URL,
    api_url: primaryApiUrl,
    checked_at: processed.checkedAt,
    today_vn: processed.todayVn,
    count: processed.offers.length,
    offers: processed.offers,
  };

  try {
    await writeJsonAtomic(outputPath, outputPayload);
  } catch (err) {
    return fail(`Lỗi ghi tệp đầu ra: ${err?.message || String(err)}`);
  }

  await recordMetrics(metricsPath, {
    source: "zalopay",
    status: "ok",
    checked_at: processed.checkedAt,
    today_vn: processed.todayVn,
    count: processed.offers.length,
    rejected: processed.rejected,
    output_path: outputPath,
  });

  return {
    ok: true,
    count: processed.offers.length,
    checkedAt: processed.checkedAt,
    todayVn: processed.todayVn,
    outputPath,
    rejected: processed.rejected,
    gate,
    offers: processed.offers,
  };
}

const isMain =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  runZaloPayPromos().then((result) => {
    if (!result.ok) {
      console.error(`[B2-ZALOPAY-PROMOS] Thất bại: ${result.error}`);
      process.exitCode = 1;
    } else {
      console.log(
        `[B2-ZALOPAY-PROMOS] Hoàn tất: ${result.count} ưu đãi còn hạn -> ${result.outputPath}`
      );
    }
  });
}
