// Lõi nghiệp vụ nhắc M6 (Săn live) + F6 (Săn ăn uống).
// Thuần túy không I/O: kiểm tra ẩn danh, kiểm cổng, giới hạn 3 tin/ngày/khách, chống gửi lặp, cầu dao kênh lỗi > 5%, ước tính D1.

import {
  getVnDateKey,
  buildNotificationCopy,
  validateJayTCopy,
} from './san-notify-copy.mjs';

export const MAX_DAILY_NOTIFICATIONS = 3;
export const DEFAULT_LEAD_MINUTES = 10;
export const MIN_LEAD_MINUTES = 1;
export const MAX_LEAD_MINUTES = 60;
export const CHANNEL_ERROR_THRESHOLD = 0.05;
export const CHANNEL_HEALTH_MIN_SAMPLES = 20;

export const FORBIDDEN_PII_FIELDS = Object.freeze([
  'email',
  'mail',
  'phone',
  'phone_number',
  'sdt',
  'so_dien_thoai',
  'mobile',
  'full_name',
  'ho_ten',
  'username',
]);

const ITEM_ID_RE = /^[a-zA-Z0-9._:-]{2,120}$/;
const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{12,64}$/;
const PHONE_LIKE_RE = /^\+?\d{9,15}$/;

export function parseTimestampMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function generateRandomHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function generateAnonymousId(prefix = 'jt') {
  return `${prefix}_${generateRandomHex(16)}`;
}

export function generateUnsubToken() {
  return generateRandomHex(24);
}

function isValidHttpsEndpoint(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function approxB64UrlByteLength(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) return -1;
  return Math.floor((str.length * 3) / 4);
}

export function validateWatchInput(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, data: null, errors: ['Dữ liệu đăng ký không hợp lệ.'] };
  }

  // Chặn thu thập PII ngay từ đầu vào.
  for (const field of FORBIDDEN_PII_FIELDS) {
    const val = input[field];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      errors.push(`JayT không thu thập thông tin cá nhân (${field}).`);
    }
  }

  let deviceId = typeof input.device_id === 'string' ? input.device_id.trim() : '';
  if (!deviceId) {
    deviceId = generateAnonymousId('jt');
  } else if (deviceId.includes('@') || PHONE_LIKE_RE.test(deviceId) || !DEVICE_ID_RE.test(deviceId)) {
    errors.push('Mã thiết bị phải là chuỗi ẩn danh ngẫu nhiên, không dùng email hay số điện thoại.');
  }

  const muc = input.muc;
  if (muc !== 'live' && muc !== 'an') {
    errors.push('Mục săn phải là live hoặc an.');
  }

  const watchType = input.watch_type;
  if (watchType !== 'pre_start' && watchType !== 'price_target') {
    errors.push('Loại nhắc phải là pre_start hoặc price_target.');
  }
  if (muc === 'an' && watchType === 'price_target') {
    errors.push('Mục Săn ăn uống chỉ hỗ trợ nhắc trước giờ mở kèo.');
  }

  const itemId = typeof input.item_id === 'string' ? input.item_id.trim() : '';
  if (!ITEM_ID_RE.test(itemId)) {
    errors.push('Mã kèo không hợp lệ.');
  }

  const channel = input.channel;
  if (channel !== 'webpush' && channel !== 'telegram') {
    errors.push('Kênh nhắc phải là webpush hoặc telegram.');
  }

  let targetPrice = null;
  if (watchType === 'price_target') {
    const num = Number(input.target_price);
    if (!Number.isInteger(num) || num < 1000 || num > 500_000_000) {
      errors.push('Mức giá đặt phải là số nguyên từ 1.000đ đến 500.000.000đ.');
    } else {
      targetPrice = num;
    }
  }

  let leadMinutes = DEFAULT_LEAD_MINUTES;
  if (input.lead_minutes !== undefined && input.lead_minutes !== null) {
    const lm = Number(input.lead_minutes);
    if (!Number.isInteger(lm) || lm < MIN_LEAD_MINUTES || lm > MAX_LEAD_MINUTES) {
      errors.push(`Thời gian nhắc trước phải từ ${MIN_LEAD_MINUTES} đến ${MAX_LEAD_MINUTES} phút.`);
    } else {
      leadMinutes = lm;
    }
  }

  let subscription = null;
  if (channel === 'webpush' && input.subscription) {
    const sub = input.subscription;
    const ep = sub?.endpoint;
    const p256dh = sub?.keys?.p256dh;
    const auth = sub?.keys?.auth;
    if (!isValidHttpsEndpoint(ep)) {
      errors.push('Địa chỉ Web Push phải dùng HTTPS.');
    }
    if (approxB64UrlByteLength(p256dh) !== 65) {
      errors.push('Khóa p256dh của Web Push không đúng 65 byte.');
    }
    if (approxB64UrlByteLength(auth) !== 16) {
      errors.push('Khóa auth của Web Push không đúng 16 byte.');
    }
    if (errors.length === 0) {
      subscription = { endpoint: ep, p256dh, auth };
    }
  }

  if (errors.length > 0) {
    return { ok: false, data: null, errors };
  }

  return {
    ok: true,
    data: {
      device_id: deviceId,
      muc,
      watch_type: watchType,
      item_id: itemId,
      target_price: targetPrice,
      lead_minutes: leadMinutes,
      channel,
      subscription,
    },
    errors: [],
  };
}

export function isItemGateEligible(item, nowMs) {
  if (!item || typeof item !== 'object') {
    return { eligible: false, reason: 'missing_item' };
  }
  if (!item.item_id || typeof item.item_id !== 'string') {
    return { eligible: false, reason: 'missing_item_id' };
  }
  const passed = item.gate_passed === true || item.gate_passed === 1 || item.verdict_pass === true;
  if (!passed) {
    return { eligible: false, reason: 'gate_not_passed' };
  }
  if (item.in_stock === false || item.in_stock === 0) {
    return { eligible: false, reason: 'out_of_stock' };
  }
  const expiresMs = parseTimestampMs(item.expires_at);
  if (expiresMs !== null && expiresMs <= nowMs) {
    return { eligible: false, reason: 'expired' };
  }
  return { eligible: true, reason: 'ok' };
}

export function evaluateWatches({
  items = [],
  watches = [],
  sentLogKeys = new Set(),
  dailyCounts = new Map(),
  channelState = {},
  nowMs = Date.now(),
  siteOrigin = 'https://jayt43.com',
} = {}) {
  const safeItems = Array.isArray(items) ? items : [];
  const safeWatches = Array.isArray(watches) ? watches : [];
  const sentSet = sentLogKeys instanceof Set ? sentLogKeys : new Set(Array.isArray(sentLogKeys) ? sentLogKeys : []);
  const runningCounts = new Map(
    dailyCounts instanceof Map
      ? dailyCounts
      : Object.entries(dailyCounts && typeof dailyCounts === 'object' ? dailyCounts : {}),
  );

  const eligibleMap = new Map();
  for (const item of safeItems) {
    const check = isItemGateEligible(item, nowMs);
    if (check.eligible) {
      eligibleMap.set(item.item_id, item);
    }
  }

  // Luật cứng: không có phiên/kèo nào đạt cổng thì không gửi bất kỳ tin nào.
  if (eligibleMap.size === 0) {
    return {
      due: [],
      skipped: [{ watch_id: null, reason: 'no_gate_passed_items' }],
      stats: {
        eligibleItems: 0,
        evaluatedWatches: 0,
        dueCount: 0,
        skippedCount: safeWatches.length,
      },
    };
  }

  const vnDate = getVnDateKey(nowMs);
  const due = [];
  const skipped = [];

  for (const watch of safeWatches) {
    if (!watch || typeof watch !== 'object') continue;
    const watchId = watch.watch_id || null;

    if (watch.status !== 'active') {
      skipped.push({ watch_id: watchId, reason: 'watch_inactive' });
      continue;
    }

    const channel = watch.channel;
    if (channel !== 'webpush' && channel !== 'telegram') {
      skipped.push({ watch_id: watchId, reason: 'invalid_channel' });
      continue;
    }

    if (channelState?.[channel]?.paused) {
      skipped.push({ watch_id: watchId, reason: 'channel_paused' });
      continue;
    }

    const item = eligibleMap.get(watch.item_id);
    if (!item) {
      skipped.push({ watch_id: watchId, reason: 'item_not_eligible' });
      continue;
    }

    if (watch.muc && item.muc && watch.muc !== item.muc) {
      skipped.push({ watch_id: watchId, reason: 'muc_mismatch' });
      continue;
    }

    let triggered = false;
    let dedupKey = '';
    let startMs = null;

    if (watch.watch_type === 'pre_start') {
      startMs = parseTimestampMs(item.start_at);
      const leadMinutes = Number.isInteger(watch.lead_minutes) && watch.lead_minutes >= MIN_LEAD_MINUTES
        ? Math.min(watch.lead_minutes, MAX_LEAD_MINUTES)
        : DEFAULT_LEAD_MINUTES;
      const leadMs = leadMinutes * 60 * 1000;
      if (startMs !== null && startMs > nowMs && (startMs - nowMs) <= leadMs) {
        triggered = true;
        dedupKey = `pre_start:${item.item_id}:${startMs}`;
      } else {
        skipped.push({ watch_id: watchId, reason: 'outside_lead_window' });
        continue;
      }
    } else if (watch.watch_type === 'price_target') {
      const targetPrice = Number(watch.target_price);
      const currentPrice = Number(item.current_price);
      if (
        Number.isFinite(targetPrice)
        && targetPrice > 0
        && Number.isFinite(currentPrice)
        && currentPrice > 0
        && currentPrice <= targetPrice
      ) {
        triggered = true;
        dedupKey = `price_target:${item.item_id}:${targetPrice}:${vnDate}`;
      } else {
        skipped.push({ watch_id: watchId, reason: 'target_not_reached' });
        continue;
      }
    } else {
      skipped.push({ watch_id: watchId, reason: 'unknown_watch_type' });
      continue;
    }

    if (!triggered) continue;

    const dedupComposite = `${watchId}|${dedupKey}`;
    if (sentSet.has(dedupComposite)) {
      skipped.push({ watch_id: watchId, reason: 'already_notified' });
      continue;
    }

    const recipientKey = typeof watch.device_id === 'string' && watch.device_id
      ? watch.device_id
      : null;
    if (!recipientKey) {
      skipped.push({ watch_id: watchId, reason: 'missing_device_id' });
      continue;
    }

    const sentToday = Number(runningCounts.get(recipientKey) || 0);
    if (sentToday >= MAX_DAILY_NOTIFICATIONS) {
      skipped.push({ watch_id: watchId, reason: 'daily_cap_reached' });
      continue;
    }

    const copy = buildNotificationCopy(
      { item, watch, triggerType: watch.watch_type, startMs },
      { siteOrigin },
    );
    const titleCheck = validateJayTCopy(copy.title);
    const bodyCheck = validateJayTCopy(copy.body);
    if (!titleCheck.ok || !bodyCheck.ok) {
      skipped.push({
        watch_id: watchId,
        reason: 'copy_gate_rejected',
        violations: [...titleCheck.violations, ...bodyCheck.violations],
      });
      continue;
    }

    // Giữ chỗ trần 3 tin/ngày ngay trong cùng 1 tick cron để tránh vượt trần khi nhiều kèo khớp cùng lúc.
    runningCounts.set(recipientKey, sentToday + 1);
    sentSet.add(dedupComposite);

    due.push({
      watch,
      item,
      recipientKey,
      channel,
      muc: item.muc || watch.muc,
      triggerType: watch.watch_type,
      dedupKey,
      vnDate,
      startMs,
      copy,
    });
  }

  return {
    due,
    skipped,
    stats: {
      eligibleItems: eligibleMap.size,
      evaluatedWatches: safeWatches.length,
      dueCount: due.length,
      skippedCount: skipped.length,
    },
  };
}

export function evaluateChannelHealth(
  logs = [],
  {
    threshold = CHANNEL_ERROR_THRESHOLD,
    minSamples = CHANNEL_HEALTH_MIN_SAMPLES,
  } = {},
) {
  const buckets = {
    webpush: { total: 0, failed: 0 },
    telegram: { total: 0, failed: 0 },
  };
  const safeLogs = Array.isArray(logs) ? logs : [];

  for (const row of safeLogs) {
    if (!row || !buckets[row.channel]) continue;
    if (row.status !== 'sent' && row.status !== 'failed') continue;
    buckets[row.channel].total += 1;
    if (row.status === 'failed') {
      buckets[row.channel].failed += 1;
    }
  }

  const out = {};
  for (const ch of ['webpush', 'telegram']) {
    const { total, failed } = buckets[ch];
    const errorRate = total > 0 ? failed / total : 0;
    const shouldPause = total >= minSamples && errorRate > threshold;
    out[ch] = {
      total,
      failed,
      errorRate: Number(errorRate.toFixed(4)),
      shouldPause,
      reason: shouldPause
        ? `Tỉ lệ gửi lỗi kênh ${ch} đạt ${(errorRate * 100).toFixed(1)}% (${failed}/${total}), vượt ngưỡng ${(threshold * 100).toFixed(0)}%.`
        : null,
    };
  }
  return out;
}

export function estimateDailyD1Usage({
  activeUsers = 1000,
  avgWatchesPerUser = 2,
  activeHoursPerDay = 12,
  avgEligibleItems = 10,
  avgSentPerUserPerDay = 1.5,
  avgUpdatesPerSend = 1.5,
  dailyWatchMutations = null,
} = {}) {
  const users = Math.max(0, Number(activeUsers) || 0);
  const watchesPerUser = Math.max(0, Number(avgWatchesPerUser) || 0);
  const activeHours = Math.min(24, Math.max(0, Number(activeHoursPerDay) || 0));
  const eligibleItems = Math.max(0, Number(avgEligibleItems) || 0);
  const sentPerUser = Math.min(MAX_DAILY_NOTIFICATIONS, Math.max(0, Number(avgSentPerUserPerDay) || 0));
  const writesPerSend = Math.max(1, Number(avgUpdatesPerSend) || 1);

  const cronTicksPerDay = 1440;
  const activeTicks = Math.round(activeHours * 60);
  const idleTicks = cronTicksPerDay - activeTicks;

  const totalWatches = Math.round(users * watchesPerUser);
  const dailySends = Math.round(users * sentPerUser);
  const mutations = dailyWatchMutations !== null
    ? Math.max(0, Number(dailyWatchMutations) || 0)
    : Math.round(users * 0.5);

  // Đọc D1:
  // - Tick rỗng (không có kèo đạt cổng): 1 lượt kiểm trả 0 dòng.
  // - Tick có kèo: đọc danh sách kèo đạt cổng + watch khớp qua index + kiểm tra trạng thái kênh + log gửi.
  const itemReads = idleTicks * 1 + activeTicks * Math.max(1, eligibleItems);
  const indexedWatchReads = activeTicks * Math.min(totalWatches, Math.max(5, Math.ceil(totalWatches * 0.03)));
  const deliveryLookupReads = dailySends * 4;
  const totalReadsPerDay = itemReads + indexedWatchReads + deliveryLookupReads;

  // Ghi D1:
  // - Mỗi tin gửi: 1 INSERT san_notify_log + trung bình 0,5 UPDATE san_watch (chỉ pre_start chuyển sent).
  // - Thêm đăng ký mới, tắt nhắc, dọn log cũ.
  const deliveryWrites = Math.round(dailySends * writesPerSend);
  const pruneWrites = dailySends; // tương đương số dòng log xóa sau 14 ngày
  const totalWritesPerDay = deliveryWrites + mutations + Math.round(pruneWrites * 0.1);

  const D1_FREE_READS = 5_000_000;
  const D1_FREE_WRITES = 100_000;
  const JAYT_WRITE_TARGET = 20_000;

  return {
    assumptions: {
      activeUsers: users,
      totalActiveWatches: totalWatches,
      cronTicksPerDay,
      activeTicks,
      dailySends,
    },
    rowsReadPerDay: totalReadsPerDay,
    rowsWrittenPerDay: totalWritesPerDay,
    pctOfFreeReadLimit: Number(((totalReadsPerDay / D1_FREE_READS) * 100).toFixed(2)),
    pctOfFreeWriteLimit: Number(((totalWritesPerDay / D1_FREE_WRITES) * 100).toFixed(2)),
    withinFreeTier: totalReadsPerDay < D1_FREE_READS && totalWritesPerDay < D1_FREE_WRITES,
    withinJayTWriteTarget: totalWritesPerDay <= JAYT_WRITE_TARGET,
    steadyStateLogRows14d: dailySends * 14,
  };
}
