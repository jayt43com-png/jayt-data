const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_GATE_CONFIG = Object.freeze({
  minRealDiscountRatio: 0.5,
  minDiscountVndAfterVoucher: 100000,
  historyMedianDays: 30,
  historyLowDays: 90,
  minHistoryPoints30d: 3,
  minHistoryPoints90d: 3,
  minHistorySpanDays30d: 0,
  minHistorySpanDays90d: 0,
  compare90dLowOn: "giaLive",
  requireJaytWrapper: false,
  allowedOfficialStores: {
    shopee: ["shopee_mall", "shopee mall", "mall", "official"],
    lazada: ["lazmall", "laz mall", "mall", "official"],
    tiktok: ["tiktok_official", "tiktok official", "official", "mall"]
  },
  allowedLiveUrlPatterns: {
    shopee: [
      "^https://live\\.shopee\\.vn/p/share\\?(?:[^#]*&)?session=[^&#]+",
      "^https://live\\.shopee\\.vn/(?:share|room)/[^/?#]+"
    ],
    lazada: [
      "^https://(?:www\\.|pages\\.|live\\.)?lazada\\.vn/(?:[^?#]*)?lazlive",
      "^https://live\\.lazada\\.vn/[^?#]+"
    ],
    tiktok: [
      "^https://(?:www\\.|m\\.)?tiktok\\.com/@[^/?#]+/live(?:[/?#]|$)"
    ]
  },
  allowedJaytWrapperDomains: [
    "jayt.vn",
    "go.jayt.vn",
    "go.isclix.com",
    "fast.accesstrade.com.vn"
  ],
  m4BuyToleranceRatio: 0.02,
  m4DefaultWhenNoPrevLive: "MUA",
  maxDropRatioGuard: 0.5
});

export const COPY_FORBIDDEN_PATTERNS = Object.freeze([
  { id: "exclamation", label: "dấu chấm than", regex: /!/u },
  { id: "commission_vi", label: "cụm hoa hồng", regex: /hoa\s*hồng/iu },
  { id: "commission_ascii", label: "cụm hoa hong", regex: /hoa\s*hong/iu },
  { id: "hype_sieu_hoi", label: "siêu hời", regex: /siêu\s*hời/iu },
  { id: "hype_cuc_soc", label: "cực sốc", regex: /cực\s*sốc/iu },
  { id: "hype_chan_dong", label: "chấn động", regex: /chấn\s*động/iu },
  { id: "push_chot_don", label: "chốt đơn ngay", regex: /chốt\s*đơn\s*ngay/iu },
  { id: "push_nhanh_tay", label: "nhanh tay kẻo lỡ", regex: /nhanh\s*tay\s*kẻo\s*lỡ/iu },
  { id: "promise_cam_ket", label: "cam kết", regex: /cam\s*kết/iu },
  { id: "promise_dam_bao", label: "đảm bảo", regex: /(?:đảm\s*bảo|bảo\s*đảm)/iu },
  { id: "unverified_cheapest", label: "rẻ nhất thị trường/lịch sử", regex: /rẻ\s*nhất\s*(?:thị\s*trường|lịch\s*sử)/iu },
  { id: "fake_list_price", label: "giá gốc/giá gạch", regex: /giá\s*(?:gốc|gạch)/iu },
  { id: "absolute_100", label: "100%", regex: /100\s*%/iu },
  { id: "exclusive_claim", label: "độc quyền/duy nhất hôm nay", regex: /(?:độc\s*quyền|duy\s*nhất\s*hôm\s*nay)/iu }
]);

const ENDED_STATUSES = new Set([
  "ended",
  "finished",
  "closed",
  "cancelled",
  "canceled",
  "expired",
  "da_ket_thuc",
  "da_huy"
]);

const JAYT_TARGET_QUERY_KEYS = ["url", "deep_link", "target", "redirect", "u"];

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function toFiniteNumber(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  return null;
}

function toFinitePositiveNumber(val) {
  const n = toFiniteNumber(val);
  return n !== null && n > 0 ? n : null;
}

function toFiniteNonNegativeNumber(val) {
  const n = toFiniteNumber(val);
  return n !== null && n >= 0 ? n : null;
}

function toNonNegInt(val) {
  const n = toFiniteNumber(val);
  if (n === null || n < 0 || !Number.isInteger(n)) return null;
  return n;
}

function normalizeText(val) {
  if (typeof val !== "string") return "";
  return val.trim().toLowerCase();
}

function normalizeId(val) {
  if (val === null || val === undefined) return "";
  const s = String(val).trim();
  return s;
}

export function mergeGateConfig(override) {
  if (!isPlainObject(override)) {
    return {
      ...DEFAULT_GATE_CONFIG,
      allowedOfficialStores: { ...DEFAULT_GATE_CONFIG.allowedOfficialStores },
      allowedLiveUrlPatterns: { ...DEFAULT_GATE_CONFIG.allowedLiveUrlPatterns },
      allowedJaytWrapperDomains: [...DEFAULT_GATE_CONFIG.allowedJaytWrapperDomains]
    };
  }
  return {
    ...DEFAULT_GATE_CONFIG,
    ...override,
    allowedOfficialStores: {
      ...DEFAULT_GATE_CONFIG.allowedOfficialStores,
      ...(isPlainObject(override.allowedOfficialStores) ? override.allowedOfficialStores : {})
    },
    allowedLiveUrlPatterns: {
      ...DEFAULT_GATE_CONFIG.allowedLiveUrlPatterns,
      ...(isPlainObject(override.allowedLiveUrlPatterns) ? override.allowedLiveUrlPatterns : {})
    },
    allowedJaytWrapperDomains: Array.isArray(override.allowedJaytWrapperDomains)
      ? [...override.allowedJaytWrapperDomains]
      : [...DEFAULT_GATE_CONFIG.allowedJaytWrapperDomains]
  };
}

export function parseTimestampMs(input) {
  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof input === "number" && Number.isFinite(input)) {
    if (input <= 0) return null;
    if (input >= 1e9 && input < 1e11) return Math.round(input * 1000);
    return Math.round(input);
  }
  if (typeof input === "string" && input.trim() !== "") {
    const parsed = Date.parse(input.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function formatVnd(amount) {
  const n = toFiniteNumber(amount);
  if (n === null) return "0đ";
  const rounded = Math.round(n);
  const sign = rounded < 0 ? "-" : "";
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${digits}đ`;
}

export function formatPercentFloor(ratio) {
  const n = toFiniteNumber(ratio);
  if (n === null || n <= 0) return "0%";
  const pct = Math.floor(n * 100 + 1e-9);
  return `${pct}%`;
}

export function tinhTrungVi(values) {
  if (!Array.isArray(values)) return null;
  const valid = values
    .filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return valid[mid];
  return (valid[mid - 1] + valid[mid]) / 2;
}

export function kiemTraCopyJayt(text) {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, viPham: ["chuỗi rỗng"] };
  }
  const viPham = [];
  for (const rule of COPY_FORBIDDEN_PATTERNS) {
    if (rule.regex.test(text)) {
      viPham.push(rule.label);
    }
  }
  return { ok: viPham.length === 0, viPham };
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers) return "";
  const target = name.toLowerCase();
  if (typeof headers.get === "function") {
    return String(headers.get(name) ?? headers.get(target) ?? "");
  }
  if (isPlainObject(headers)) {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target) {
        return Array.isArray(v) ? v.join(", ") : String(v ?? "");
      }
    }
  }
  return "";
}

export function phatHienChanNguon(responseMeta) {
  if (!isPlainObject(responseMeta)) {
    return { biChan: false, loai: null, lyDo: "" };
  }
  const status = toFiniteNumber(responseMeta.status);
  const headers = responseMeta.headers;
  const body = typeof responseMeta.body === "string" ? responseMeta.body : "";
  const contentType = getHeaderCaseInsensitive(headers, "content-type").toLowerCase();
  const cfMitigated = getHeaderCaseInsensitive(headers, "cf-mitigated").toLowerCase();

  if (cfMitigated.includes("challenge")) {
    return {
      biChan: true,
      loai: "captcha",
      lyDo: "Nguồn yêu cầu xác minh chống máy (Cloudflare challenge), dừng sạch không vượt captcha"
    };
  }

  if (status === 403 || status === 429 || status === 503) {
    return {
      biChan: true,
      loai: "http_block",
      lyDo: `Nguồn bị chặn IP hoặc giới hạn truy cập (HTTP ${status}), dừng sạch không vượt chặn`
    };
  }

  const head = body.slice(0, 16384);
  const looksHtml = contentType.includes("text/html") || /^\s*</.test(head);
  const blockPattern =
    /captcha|cf-chl|verify\s+you\s+are\s+human|recaptcha|hcaptcha|turnstile|access\s+denied|are\s+you\s+a\s+robot|anti[-_]?bot|just\s+a\s+moment/i;

  if (looksHtml && blockPattern.test(head)) {
    return {
      biChan: true,
      loai: "captcha",
      lyDo: "Nguồn trả về trang xác minh captcha hoặc chặn máy, dừng sạch không vượt captcha"
    };
  }

  if (head.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(body);
      if (isPlainObject(parsed)) {
        const hasSessionArray =
          Array.isArray(parsed.sessions) ||
          Array.isArray(parsed.liveSchedule) ||
          Array.isArray(parsed.items) ||
          (isPlainObject(parsed.data) && Array.isArray(parsed.data.list));
        if (!hasSessionArray) {
          const msg = [parsed.error, parsed.error_msg, parsed.message, parsed.msg]
            .filter((x) => typeof x === "string")
            .join(" ");
          if (msg && /captcha|blocked|access\s+denied|verify|rate\s*limit|anti[-_]?bot/i.test(msg)) {
            return {
              biChan: true,
              loai: "api_block",
              lyDo: `API nguồn báo chặn truy cập hoặc yêu cầu captcha (${msg.slice(0, 120)})`
            };
          }
        }
      }
    } catch {
      // Để bước đọc JSON xử lý lỗi định dạng riêng.
    }
  }

  return { biChan: false, loai: null, lyDo: "" };
}

export function tinhGiamMaTotNhat(giaLive, maLive) {
  const basePrice = toFinitePositiveNumber(giaLive);
  if (basePrice === null || !Array.isArray(maLive) || maLive.length === 0) {
    return { giamMa: 0, maApDung: null };
  }

  let bestDiscount = 0;
  let bestCode = null;

  for (const raw of maLive) {
    if (!isPlainObject(raw)) continue;
    if (raw.conHieuLuc === false || raw.valid === false || raw.dungTrongLive === false) continue;

    const minSpend = toFiniteNonNegativeNumber(raw.donToiThieu ?? raw.minSpend);
    if (minSpend !== null && basePrice < minSpend) continue;

    let discount = 0;
    const fixed = toFinitePositiveNumber(raw.giamTien ?? raw.discountVnd);
    const pct = toFinitePositiveNumber(raw.giamPhanTram ?? raw.discountPercent);
    const cap = toFinitePositiveNumber(raw.giamToiDa ?? raw.maxDiscountVnd);

    if (fixed !== null) {
      discount = fixed;
    } else if (pct !== null && pct <= 100) {
      discount = Math.floor((basePrice * pct) / 100);
      if (cap !== null && discount > cap) {
        discount = cap;
      }
    }

    if (discount > basePrice) discount = basePrice;
    if (discount > bestDiscount) {
      bestDiscount = discount;
      bestCode = normalizeId(raw.ma ?? raw.code) || null;
    }
  }

  return { giamMa: bestDiscount, maApDung: bestCode };
}

export function kiemTraGianChinhHang(san, laGianChinhHang, loaiGian, configInput) {
  const config = mergeGateConfig(configInput);
  const platform = normalizeText(san);
  const allowedList = config.allowedOfficialStores[platform];

  if (!platform || !Array.isArray(allowedList)) {
    return { ok: false, lyDo: "Sàn chưa thuộc danh sách cổng Săn live" };
  }

  if (laGianChinhHang === false) {
    return {
      ok: false,
      lyDo: "Không phải gian chính hãng (Shopee Mall, LazMall, TikTok Official)"
    };
  }

  const normalizedBadge = normalizeText(loaiGian);
  const badgeValid =
    normalizedBadge !== "" && allowedList.map((s) => normalizeText(s)).includes(normalizedBadge);

  if (normalizedBadge !== "" && !badgeValid) {
    return {
      ok: false,
      lyDo: "Không phải gian chính hãng (Shopee Mall, LazMall, TikTok Official)"
    };
  }

  if (laGianChinhHang === true || badgeValid) {
    return { ok: true, lyDo: "" };
  }

  return {
    ok: false,
    lyDo: "Không phải gian chính hãng (Shopee Mall, LazMall, TikTok Official)"
  };
}

function isAllowedDomain(hostname, allowedDomains) {
  const host = normalizeText(hostname);
  if (!host || !Array.isArray(allowedDomains)) return false;
  return allowedDomains.some((rawDomain) => {
    const d = normalizeText(rawDomain);
    if (!d) return false;
    return host === d || host.endsWith(`.${d}`);
  });
}

function matchesLiveRoomUrl(urlStr, patterns) {
  if (typeof urlStr !== "string" || urlStr.trim() === "") return false;
  let parsed;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const href = parsed.href;
  return patterns.some((pattern) => {
    try {
      return new RegExp(pattern, "i").test(href);
    } catch {
      return false;
    }
  });
}

function extractWrappedTarget(urlObj) {
  for (const key of JAYT_TARGET_QUERY_KEYS) {
    const val = urlObj.searchParams.get(key);
    if (val && val.trim() !== "") {
      return val.trim();
    }
  }
  return null;
}

export function kiemTraLinkPhongLive(san, linkPhongLive, linkJayt, configInput) {
  const config = mergeGateConfig(configInput);
  const platform = normalizeText(san);
  const patterns = config.allowedLiveUrlPatterns[platform];

  if (!platform || !Array.isArray(patterns) || patterns.length === 0) {
    return { ok: false, lyDo: "Sàn chưa thuộc danh sách cổng Săn live", targetUrl: null, jaytUrl: null };
  }

  const rawLiveUrl = typeof linkPhongLive === "string" ? linkPhongLive.trim() : "";
  const rawJaytUrl = typeof linkJayt === "string" ? linkJayt.trim() : "";

  if (config.requireJaytWrapper && !rawJaytUrl) {
    return { ok: false, lyDo: "Thiếu link JayT bọc phòng live", targetUrl: null, jaytUrl: null };
  }

  let extractedTarget = null;
  if (rawJaytUrl) {
    let jaytParsed;
    try {
      jaytParsed = new URL(rawJaytUrl);
    } catch {
      return { ok: false, lyDo: "Link JayT không hợp lệ", targetUrl: null, jaytUrl: null };
    }
    if (
      jaytParsed.protocol !== "https:" ||
      !isAllowedDomain(jaytParsed.hostname, config.allowedJaytWrapperDomains)
    ) {
      return { ok: false, lyDo: "Link JayT không hợp lệ", targetUrl: null, jaytUrl: null };
    }
    extractedTarget = extractWrappedTarget(jaytParsed);
    if (extractedTarget && !matchesLiveRoomUrl(extractedTarget, patterns)) {
      return {
        ok: false,
        lyDo: "Link JayT không trỏ đúng phòng live của sàn",
        targetUrl: extractedTarget,
        jaytUrl: rawJaytUrl
      };
    }
  }

  const targetUrl = rawLiveUrl || extractedTarget || "";
  if (!targetUrl) {
    return { ok: false, lyDo: "Thiếu link phòng live", targetUrl: null, jaytUrl: rawJaytUrl || null };
  }

  if (!matchesLiveRoomUrl(targetUrl, patterns)) {
    return {
      ok: false,
      lyDo: "Link chưa mở đúng phòng live",
      targetUrl,
      jaytUrl: rawJaytUrl || null
    };
  }

  return {
    ok: true,
    lyDo: "",
    targetUrl,
    jaytUrl: rawJaytUrl || null
  };
}

function calcSpanDays(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const p of points) {
    if (p.ts < minTs) minTs = p.ts;
    if (p.ts > maxTs) maxTs = p.ts;
  }
  return (maxTs - minTs) / DAY_MS;
}

function phanTichLichSuGia(item, shopIdPhien, nowMs, config) {
  const rawHistory = item.lichSuGia ?? item.priceHistory;
  const rawStats = item.thongKeGia ?? item.priceStats;

  if (Array.isArray(rawHistory) && rawHistory.length > 0) {
    const mau30d = [];
    const mau90d = [];
    const cutoff30 = nowMs - config.historyMedianDays * DAY_MS;
    const cutoff90 = nowMs - config.historyLowDays * DAY_MS;

    for (const entry of rawHistory) {
      if (!isPlainObject(entry)) continue;
      // Chỉ lấy giá bán thật đã ghi nhận, tuyệt đối không dùng giá gạch / giá gốc.
      const gia = toFinitePositiveNumber(entry.gia ?? entry.price ?? entry.giaBan ?? entry.giaThuc);
      const ts = parseTimestampMs(entry.thoiDiem ?? entry.ts ?? entry.recordedAt ?? entry.recorded_at);
      if (gia === null || ts === null || ts > nowMs) continue;

      const entryShopId = normalizeId(entry.shopId ?? entry.storeId ?? entry.shop_id);
      if (shopIdPhien && entryShopId && entryShopId !== shopIdPhien) continue;

      if (ts >= cutoff90) {
        mau90d.push({ gia, ts });
      }
      if (ts >= cutoff30) {
        mau30d.push({ gia, ts });
      }
    }

    const span30 = calcSpanDays(mau30d);
    const span90 = calcSpanDays(mau90d);
    const du30d =
      mau30d.length >= config.minHistoryPoints30d && span30 >= config.minHistorySpanDays30d;
    const du90d =
      mau90d.length >= config.minHistoryPoints90d && span90 >= config.minHistorySpanDays90d;

    return {
      du30d,
      du90d,
      giaTrungVi30Ngay: du30d ? tinhTrungVi(mau30d.map((p) => p.gia)) : null,
      giaThapNhat90Ngay: du90d ? Math.min(...mau90d.map((p) => p.gia)) : null,
      soDiem30Ngay: mau30d.length,
      soDiem90Ngay: mau90d.length
    };
  }

  if (isPlainObject(rawStats)) {
    const statsShopId = normalizeId(rawStats.shopId ?? rawStats.storeId ?? rawStats.shop_id);
    if (shopIdPhien && statsShopId && statsShopId !== shopIdPhien) {
      return {
        du30d: false,
        du90d: false,
        giaTrungVi30Ngay: null,
        giaThapNhat90Ngay: null,
        soDiem30Ngay: 0,
        soDiem90Ngay: 0
      };
    }

    const median30 = toFinitePositiveNumber(rawStats.giaTrungVi30Ngay ?? rawStats.median30d);
    const low90 = toFinitePositiveNumber(rawStats.giaThapNhat90Ngay ?? rawStats.low90d);
    const pts30 = toNonNegInt(rawStats.soDiem30Ngay ?? rawStats.points30d);
    const pts90 = toNonNegInt(rawStats.soDiem90Ngay ?? rawStats.points90d);
    const span30 = toFiniteNonNegativeNumber(rawStats.khoangNgay30 ?? rawStats.spanDays30d) ?? 0;
    const span90 = toFiniteNonNegativeNumber(rawStats.khoangNgay90 ?? rawStats.spanDays90d) ?? 0;

    const du30d =
      median30 !== null &&
      pts30 !== null &&
      pts30 >= config.minHistoryPoints30d &&
      span30 >= config.minHistorySpanDays30d;
    const du90d =
      low90 !== null &&
      pts90 !== null &&
      pts90 >= config.minHistoryPoints90d &&
      span90 >= config.minHistorySpanDays90d;

    return {
      du30d,
      du90d,
      giaTrungVi30Ngay: du30d ? median30 : null,
      giaThapNhat90Ngay: du90d ? low90 : null,
      soDiem30Ngay: pts30 ?? 0,
      soDiem90Ngay: pts90 ?? 0
    };
  }

  return {
    du30d: false,
    du90d: false,
    giaTrungVi30Ngay: null,
    giaThapNhat90Ngay: null,
    soDiem30Ngay: 0,
    soDiem90Ngay: 0
  };
}

function phanTichPhienLiveTruoc(rawPrev, phienMeta, nowMs) {
  if (!Array.isArray(rawPrev) || rawPrev.length === 0) return [];
  const out = [];
  for (const entry of rawPrev) {
    if (!isPlainObject(entry)) continue;
    const gia = toFinitePositiveNumber(
      entry.giaSauMa ?? entry.finalPrice ?? entry.giaLive ?? entry.livePrice ?? entry.gia ?? entry.price
    );
    if (gia === null) continue;

    const entrySessionId = normalizeId(entry.sessionId ?? entry.session_id);
    if (phienMeta.sessionId && entrySessionId && entrySessionId === phienMeta.sessionId) continue;

    const entryShopId = normalizeId(entry.shopId ?? entry.storeId ?? entry.shop_id);
    if (phienMeta.shopId && entryShopId && entryShopId !== phienMeta.shopId) continue;

    const rawTs = entry.thoiDiem ?? entry.ts ?? entry.recordedAt ?? entry.recorded_at;
    if (rawTs !== undefined && rawTs !== null && rawTs !== "") {
      const ts = parseTimestampMs(rawTs);
      if (ts === null || ts >= nowMs) continue;
    }

    out.push({ gia });
  }
  return out;
}

function chotM4(giu, lyDoList, chiTiet, prevLiveEntries, config) {
  if (!giu) {
    if (!chiTiet.lichSuDu30Ngay && !chiTiet.lichSuDu90Ngay) {
      return {
        nhan: "CHO",
        canCu: "Chưa đủ lịch sử giá 30 đến 90 ngày của gian này để đối chiếu mức giảm thật, nên chờ thêm dữ liệu."
      };
    }
    if (!chiTiet.lichSuDu30Ngay) {
      return {
        nhan: "CHO",
        canCu: "Chưa đủ lịch sử giá 30 ngày của gian này để xác minh mức giảm thật, nên chờ thêm dữ liệu."
      };
    }
    if (!chiTiet.lichSuDu90Ngay) {
      return {
        nhan: "CHO",
        canCu: "Chưa đủ lịch sử giá 90 ngày của món này để đối chiếu đáy, nên chờ thêm dữ liệu."
      };
    }
    const primaryReason = lyDoList[0] || "Chưa đạt đủ 5 điều cổng lọc";
    return {
      nhan: "CHO",
      canCu: `${primaryReason}, chưa đạt chuẩn cổng JayT nên chờ phiên phù hợp hơn.`
    };
  }

  const pctText = formatPercentFloor(chiTiet.phanTramGiamThat);
  const botText = formatVnd(chiTiet.soTienBotSauMa);

  if (prevLiveEntries.length === 0) {
    const nhan = config.m4DefaultWhenNoPrevLive === "CHO" ? "CHO" : "MUA";
    if (nhan === "CHO") {
      return {
        nhan: "CHO",
        canCu: `Đã giảm thật ${pctText} so với mức 30 ngày và bớt ${botText} sau mã, nhưng chưa có lịch sử phiên live trước của hãng để đối chiếu, nên chờ thêm.`
      };
    }
    return {
      nhan: "MUA",
      canCu: `Giảm thật ${pctText} so với mức 30 ngày, bớt ${botText} sau mã và đã chạm đáy 90 ngày; chưa có phiên live trước của hãng để đối chiếu thêm.`
    };
  }

  const giaLiveThapNhatTruoc = Math.min(...prevLiveEntries.map((x) => x.gia));
  const soPhienTruoc = prevLiveEntries.length;
  const giaHienTai = chiTiet.giaSauMa;
  const chenh = giaHienTai - giaLiveThapNhatTruoc;
  const nguongChapNhan = giaLiveThapNhatTruoc * (1 + config.m4BuyToleranceRatio);

  if (chenh < 0) {
    return {
      nhan: "MUA",
      canCu: `Giảm thật ${pctText} so với mức 30 ngày, bớt ${botText} sau mã, thấp hơn đáy ${soPhienTruoc} phiên live trước của hãng ${formatVnd(Math.abs(chenh))}, hợp để mua phiên này.`
    };
  }

  if (chenh === 0) {
    return {
      nhan: "MUA",
      canCu: `Giảm thật ${pctText} so với mức 30 ngày, bớt ${botText} sau mã, chạm đáy thấp nhất trong ${soPhienTruoc} phiên live trước của hãng, hợp để mua.`
    };
  }

  if (giaHienTai <= nguongChapNhan + 1e-9) {
    return {
      nhan: "MUA",
      canCu: `Giảm thật ${pctText} so với mức 30 ngày, bớt ${botText} sau mã, chỉ nhỉnh hơn đáy ${soPhienTruoc} phiên live trước ${formatVnd(chenh)}, mức giá hợp lý để mua.`
    };
  }

  return {
    nhan: "CHO",
    canCu: `Giảm thật ${pctText} và bớt ${botText} sau mã, nhưng vẫn cao hơn đáy ${soPhienTruoc} phiên live trước của hãng ${formatVnd(chenh)}, nên chờ nếu chưa cần gấp.`
  };
}

function chamMotMon(phienMeta, item, nowMs, config) {
  const lyDoList = [];
  const giaLive = toFinitePositiveNumber(item.giaLive ?? item.livePrice);

  let giaSauMa = null;
  let giamMa = 0;
  let maApDung = null;

  if (giaLive === null) {
    lyDoList.push("Thiếu giá trong phiên live");
  } else {
    const rawFinal = item.giaSauMa ?? item.finalPrice;
    const rawVoucher = item.giamMa ?? item.voucherDiscount;

    if (rawFinal !== undefined && rawFinal !== null) {
      const parsedFinal = toFiniteNonNegativeNumber(rawFinal);
      if (parsedFinal === null || parsedFinal > giaLive) {
        lyDoList.push("Giá sau mã không hợp lệ");
      } else {
        giaSauMa = parsedFinal;
        giamMa = giaLive - parsedFinal;
      }
    } else if (rawVoucher !== undefined && rawVoucher !== null) {
      const parsedVoucher = toFiniteNonNegativeNumber(rawVoucher);
      if (parsedVoucher === null) {
        lyDoList.push("Mức giảm mã không hợp lệ");
      } else {
        giamMa = Math.min(giaLive, parsedVoucher);
        giaSauMa = Math.max(0, giaLive - giamMa);
      }
    } else {
      const bestVoucher = tinhGiamMaTotNhat(giaLive, item.maLive ?? item.vouchers);
      giamMa = bestVoucher.giamMa;
      maApDung = bestVoucher.maApDung;
      giaSauMa = Math.max(0, giaLive - giamMa);
    }
  }

  const lichSu = phanTichLichSuGia(item, phienMeta.shopId, nowMs, config);

  let phanTramGiamThat = null;
  let soTienBotSauMa = null;
  let dieu1Dat = false;
  let dieu2Dat = false;
  let dieu3Dat = false;

  if (!lichSu.du30d && !lichSu.du90d) {
    lyDoList.push("Thiếu lịch sử giá 30 ngày và 90 ngày của gian để đối chiếu");
  } else {
    if (!lichSu.du30d) {
      lyDoList.push("Thiếu lịch sử giá 30 ngày của gian để đối chiếu");
    }
    if (!lichSu.du90d) {
      lyDoList.push("Thiếu lịch sử giá 90 ngày của món để đối chiếu");
    }
  }

  if (lichSu.du30d && lichSu.giaTrungVi30Ngay !== null && giaSauMa !== null) {
    soTienBotSauMa = lichSu.giaTrungVi30Ngay - giaSauMa;
    phanTramGiamThat = soTienBotSauMa / lichSu.giaTrungVi30Ngay;
    const minBps = Math.round(config.minRealDiscountRatio * 10000);
    dieu1Dat = soTienBotSauMa > 0 && soTienBotSauMa * 10000 >= lichSu.giaTrungVi30Ngay * minBps;

    if (!dieu1Dat) {
      if (soTienBotSauMa <= 0) {
        lyDoList.push("Giá sau mã không thấp hơn mức phổ biến 30 ngày");
      } else {
        lyDoList.push(
          `Mới giảm ${formatPercentFloor(phanTramGiamThat)} so với mức 30 ngày, chưa đạt ${Math.round(config.minRealDiscountRatio * 100)}%`
        );
      }
    }

    dieu3Dat = soTienBotSauMa >= config.minDiscountVndAfterVoucher;
    if (!dieu3Dat) {
      if (soTienBotSauMa > 0) {
        lyDoList.push(
          `Chỉ bớt ${formatVnd(soTienBotSauMa)} sau mã, chưa đạt mức ${formatVnd(config.minDiscountVndAfterVoucher)}`
        );
      } else if (dieu1Dat) {
        lyDoList.push("Không bớt được tiền so với mức 30 ngày");
      }
    }
  }

  if (lichSu.du90d && lichSu.giaThapNhat90Ngay !== null) {
    const giaSoSanh90 = config.compare90dLowOn === "giaSauMa" ? giaSauMa : giaLive;
    if (giaSoSanh90 !== null) {
      dieu2Dat = giaSoSanh90 <= lichSu.giaThapNhat90Ngay;
      if (!dieu2Dat) {
        lyDoList.push(
          `Giá live ${formatVnd(giaSoSanh90)} cao hơn đáy 90 ngày (${formatVnd(lichSu.giaThapNhat90Ngay)})`
        );
      }
    }
  }

  const dieu4 = kiemTraGianChinhHang(
    phienMeta.san,
    phienMeta.laGianChinhHang,
    phienMeta.loaiGian,
    config
  );
  if (!dieu4.ok) {
    lyDoList.push(dieu4.lyDo);
  }

  let dieu5Dat = true;
  if (phienMeta.trangThaiPhien && ENDED_STATUSES.has(phienMeta.trangThaiPhien)) {
    dieu5Dat = false;
    lyDoList.push("Phiên live đã kết thúc hoặc bị hủy");
  }

  const conHang = item.conHang ?? item.inStock;
  const rawStock = item.soLuongTon ?? item.stock;
  const hasStockNumber = rawStock !== undefined && rawStock !== null;
  const stockNum = hasStockNumber ? toFiniteNumber(rawStock) : null;

  if (conHang === false || (hasStockNumber && (stockNum === null || stockNum <= 0))) {
    dieu5Dat = false;
    lyDoList.push("Sản phẩm đã hết hàng");
  } else if (conHang !== true) {
    dieu5Dat = false;
    lyDoList.push("Thiếu thông tin tình trạng còn hàng");
  }

  const linkVerified = item.linkDaKiemTra ?? item.linkVerified ?? phienMeta.linkDaKiemTra;
  if (linkVerified === false) {
    dieu5Dat = false;
    lyDoList.push("Link phòng live chưa xác minh mở đúng phòng");
  } else {
    const linkCheck = kiemTraLinkPhongLive(
      phienMeta.san,
      item.linkPhongLive ?? item.liveUrl ?? phienMeta.linkPhongLive,
      item.linkJayt ?? item.affiliateUrl ?? phienMeta.linkJayt,
      config
    );
    if (!linkCheck.ok) {
      dieu5Dat = false;
      lyDoList.push(linkCheck.lyDo);
    }
  }

  const giu = giaLive !== null && giaSauMa !== null && dieu1Dat && dieu2Dat && dieu3Dat && dieu4.ok && dieu5Dat;

  const prevLiveEntries = phanTichPhienLiveTruoc(
    item.lichSuLiveTruoc ?? item.previousLivePrices ?? phienMeta.lichSuLiveTruoc,
    phienMeta,
    nowMs
  );

  const chiTiet = {
    sessionId: phienMeta.sessionId || null,
    itemId: normalizeId(item.itemId ?? item.productId ?? item.id) || null,
    tenMon: typeof (item.tenMon ?? item.title) === "string" ? (item.tenMon ?? item.title).trim() : null,
    san: phienMeta.san || null,
    shopId: phienMeta.shopId || null,
    tenGian: phienMeta.tenGian || null,
    giaLive,
    giamMa,
    maApDung,
    giaSauMa,
    giaTrungVi30Ngay: lichSu.giaTrungVi30Ngay,
    giaThapNhat90Ngay: lichSu.giaThapNhat90Ngay,
    phanTramGiamThat,
    soTienBotSauMa,
    lichSuDu30Ngay: lichSu.du30d,
    lichSuDu90Ngay: lichSu.du90d,
    soDiemLichSu30Ngay: lichSu.soDiem30Ngay,
    soDiemLichSu90Ngay: lichSu.soDiem90Ngay,
    soPhienLiveTruoc: prevLiveEntries.length,
    giaLiveThapNhatTruoc:
      prevLiveEntries.length > 0 ? Math.min(...prevLiveEntries.map((x) => x.gia)) : null,
    dieuKien: {
      dieu1GiamThat50: dieu1Dat,
      dieu2KhongCaoHonDay90: dieu2Dat,
      dieu3Bot100kSauMa: dieu3Dat,
      dieu4GianChinhHang: dieu4.ok,
      dieu5ConHangVaLinkDungPhong: dieu5Dat
    }
  };

  const uniqueReasons = [...new Set(lyDoList)];
  const m4 = chotM4(giu, uniqueReasons, chiTiet, prevLiveEntries, config);

  return {
    giu,
    lyDo: giu ? "Đạt đủ 5 điều cổng JayT" : uniqueReasons.join("; "),
    daXem: 1,
    nhan: m4.nhan,
    canCu: m4.canCu,
    chiTiet
  };
}

function soSanhUuTienMonDat(a, b) {
  const pctA = a.chiTiet.phanTramGiamThat ?? -1;
  const pctB = b.chiTiet.phanTramGiamThat ?? -1;
  if (Math.abs(pctB - pctA) > 1e-9) return pctB - pctA;

  const botA = a.chiTiet.soTienBotSauMa ?? -1;
  const botB = b.chiTiet.soTienBotSauMa ?? -1;
  if (botB !== botA) return botB - botA;

  const priceA = a.chiTiet.giaSauMa ?? Infinity;
  const priceB = b.chiTiet.giaSauMa ?? Infinity;
  return priceA - priceB;
}

export function chamPhien(phien, tuyChon = {}) {
  const config = mergeGateConfig(tuyChon?.config);
  const nowMs = parseTimestampMs(tuyChon?.now) ?? Date.now();

  if (!isPlainObject(phien)) {
    return {
      giu: false,
      lyDo: "Thiếu dữ liệu phiên live để chấm",
      daXem: 0,
      nhan: "CHO",
      canCu: "Chưa đủ dữ liệu của phiên live này để đối chiếu, nên chờ cập nhật.",
      chiTiet: {
        sessionId: null,
        itemId: null,
        san: null,
        shopId: null,
        soMonDat: 0
      }
    };
  }

  const phienMeta = {
    sessionId: normalizeId(phien.sessionId ?? phien.session_id ?? phien.id),
    san: normalizeText(phien.san ?? phien.platform),
    shopId: normalizeId(phien.shopId ?? phien.storeId ?? phien.shop_id),
    tenGian: typeof (phien.tenGian ?? phien.shopName) === "string" ? (phien.tenGian ?? phien.shopName).trim() : null,
    laGianChinhHang: phien.laGianChinhHang ?? phien.isOfficial,
    loaiGian: phien.loaiGian ?? phien.storeBadge,
    linkPhongLive: phien.linkPhongLive ?? phien.liveUrl,
    linkJayt: phien.linkJayt ?? phien.affiliateUrl,
    linkDaKiemTra: phien.linkDaKiemTra ?? phien.linkVerified,
    trangThaiPhien: normalizeText(phien.trangThaiPhien ?? phien.status),
    lichSuLiveTruoc: phien.lichSuLiveTruoc ?? phien.previousLivePrices
  };

  const itemsList = phien.sanPham ?? phien.items;
  if (Array.isArray(itemsList)) {
    if (itemsList.length === 0) {
      return {
        giu: false,
        lyDo: "Phiên live chưa có sản phẩm nào để chấm",
        daXem: 0,
        nhan: "CHO",
        canCu: "Phiên live này chưa có danh sách món và giá để đối chiếu, nên chờ cập nhật.",
        chiTiet: {
          sessionId: phienMeta.sessionId || null,
          itemId: null,
          san: phienMeta.san || null,
          shopId: phienMeta.shopId || null,
          soMonDat: 0
        }
      };
    }

    const evaluatedItems = itemsList.map((item) =>
      chamMotMon(phienMeta, isPlainObject(item) ? item : {}, nowMs, config)
    );
    const passedItems = evaluatedItems.filter((r) => r.giu).sort(soSanhUuTienMonDat);

    if (passedItems.length > 0) {
      const best = passedItems[0];
      return {
        ...best,
        daXem: evaluatedItems.length,
        chiTiet: {
          ...best.chiTiet,
          soMonDat: passedItems.length
        }
      };
    }

    const allReasons = [...new Set(evaluatedItems.flatMap((r) => r.lyDo.split("; ").filter(Boolean)))];
    const firstFailed = evaluatedItems[0];
    return {
      giu: false,
      lyDo: allReasons.join("; "),
      daXem: evaluatedItems.length,
      nhan: "CHO",
      canCu: firstFailed.canCu,
      chiTiet: {
        ...firstFailed.chiTiet,
        soMonDat: 0
      }
    };
  }

  const single = chamMotMon(phienMeta, phien, nowMs, config);
  return {
    ...single,
    chiTiet: {
      ...single.chiTiet,
      soMonDat: single.giu ? 1 : 0
    }
  };
}

export function chamNhieuPhien(danhSachPhien, tuyChon = {}) {
  if (!Array.isArray(danhSachPhien) || danhSachPhien.length === 0) {
    return {
      daXem: 0,
      giu: 0,
      bo: 0,
      tomTat: "Đã xem 0 / giữ 0 / bỏ 0",
      danhSachGiu: [],
      danhSachBo: [],
      ketQua: []
    };
  }

  const ketQua = danhSachPhien.map((phien) => chamPhien(phien, tuyChon));
  const danhSachGiu = ketQua.filter((r) => r.giu).sort(soSanhUuTienMonDat);
  const danhSachBo = ketQua.filter((r) => !r.giu);
  const daXem = ketQua.length;
  const giu = danhSachGiu.length;
  const bo = daXem - giu;

  return {
    daXem,
    giu,
    bo,
    tomTat: `Đã xem ${daXem} / giữ ${giu} / bỏ ${bo}`,
    danhSachGiu,
    danhSachBo,
    ketQua
  };
}

export function kiemTraChongRotDuLieu(banMoi, banCu, maxDropRatio = DEFAULT_GATE_CONFIG.maxDropRatioGuard) {
  if (!isPlainObject(banMoi)) {
    return { choPhepGhi: false, lyDo: "Thiếu dữ liệu bản mới" };
  }
  if (!isPlainObject(banCu)) {
    return { choPhepGhi: true, lyDo: "" };
  }

  const prevSeen = toFiniteNonNegativeNumber(banCu.daXem);
  const currSeen = toFiniteNonNegativeNumber(banMoi.daXem);
  if (prevSeen === null || prevSeen === 0 || currSeen === null) {
    return { choPhepGhi: true, lyDo: "" };
  }

  const dropRatio = (prevSeen - currSeen) / prevSeen;
  if (dropRatio > maxDropRatio + 1e-9) {
    return {
      choPhepGhi: false,
      lyDo: `Số phiên đọc được giảm từ ${prevSeen} xuống ${currSeen} (tụt ${formatPercentFloor(dropRatio)}, vượt ngưỡng ${Math.round(maxDropRatio * 100)}%), giữ bản tốt gần nhất`
    };
  }

  return { choPhepGhi: true, lyDo: "" };
}
