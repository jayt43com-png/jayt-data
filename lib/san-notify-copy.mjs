// Bộ dựng câu chữ và kiểm cổng giọng JayT cho nhắc M6 (Săn live) + F6 (Săn ăn uống).
// Nguyên tắc: tiếng Việt có dấu, không dấu chấm than, không chữ cấm, không đếm ngược giả, không hứa điều không đo được.

export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export const FORBIDDEN_COPY_TERMS = Object.freeze([
  'hoa hồng',
  'sốc',
  'khủng',
  'cháy hàng',
  'nhanh tay',
  'kẻo lỡ',
  'đếm ngược',
  'còn vài giây',
  'duy nhất hôm nay',
  'giá gạch',
]);

const FAKE_COUNTDOWN_RE = /\b\d{1,2}:\d{2}:\d{2}\b/;

export function getVnDateKey(nowMs) {
  const ms = Number(nowMs);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + VN_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatVnTime(tsMs) {
  const ms = Number(tsMs);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + VN_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatVnd(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  const rounded = Math.round(num);
  return `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

function sanitizeSnippet(value, maxLen = 80) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[!]+/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trim()}…` : cleaned;
}

export function validateJayTCopy(text) {
  const violations = [];
  if (typeof text !== 'string' || !text.trim()) {
    violations.push('empty_copy');
    return { ok: false, violations };
  }
  if (text.includes('!')) {
    violations.push('exclamation_mark');
  }
  const lower = text.toLowerCase();
  for (const term of FORBIDDEN_COPY_TERMS) {
    if (lower.includes(term)) {
      violations.push(`forbidden_term:${term}`);
    }
  }
  if (FAKE_COUNTDOWN_RE.test(text)) {
    violations.push('fake_countdown');
  }
  return { ok: violations.length === 0, violations };
}

export function buildNotificationCopy(match, opts = {}) {
  const siteOrigin = String(opts.siteOrigin || 'https://jayt43.com').replace(/\/+$/, '');
  const item = match?.item || {};
  const watch = match?.watch || {};
  const triggerType = match?.triggerType || watch.watch_type || 'pre_start';
  const muc = item.muc || watch.muc || 'live';

  const brand = sanitizeSnippet(item.brand || '', 40);
  const titleText = sanitizeSnippet(item.title || 'Món bạn đang canh', 72);
  const goPath = typeof item.go_url === 'string' && item.go_url.startsWith('/')
    ? item.go_url
    : `/go/san-${encodeURIComponent(String(item.item_id || 'item'))}`;
  const url = `${siteOrigin}${goPath}`;
  const unsubToken = String(watch.unsub_token || '');
  const unsubUrl = unsubToken
    ? `${siteOrigin}/api/san/watch/unsub?token=${encodeURIComponent(unsubToken)}`
    : `${siteOrigin}/san`;

  let title = '';
  let body = '';

  if (triggerType === 'price_target') {
    const curStr = formatVnd(item.current_price);
    const targetStr = formatVnd(watch.target_price);
    title = brand ? `${brand} chạm mức giá bạn đặt` : 'Giá chạm mức bạn đặt';
    body = curStr && targetStr
      ? `${titleText} đang ở mức ${curStr}, đạt mức đặt ${targetStr}. Đã qua cổng JayT.`
      : `${titleText} vừa chạm mức giá bạn đặt. Đã qua cổng JayT.`;
  } else if (muc === 'an') {
    const startTime = formatVnTime(match?.startMs);
    const area = sanitizeSnippet(item.area || 'Đà Nẵng', 36);
    const dealLabel = sanitizeSnippet(item.deal_label || titleText, 64);
    title = brand ? `Kèo ${brand} sắp mở` : 'Kèo ăn uống sắp mở';
    const timePart = startTime ? `Mở lúc ${startTime}` : 'Sắp tới khung giờ áp dụng';
    body = `${timePart} tại ${area}. ${dealLabel}. Đã qua cổng JayT.`;
  } else {
    const startTime = formatVnTime(match?.startMs);
    const priceStr = formatVnd(item.current_price);
    const saveStr = formatVnd(item.save_amount);
    title = brand ? `Phiên live ${brand} sắp mở` : 'Phiên live sắp mở';
    const timePart = startTime ? `Mở lúc ${startTime}.` : 'Phiên sắp bắt đầu.';
    const pricePart = priceStr
      ? (saveStr ? ` ${titleText} dự kiến ${priceStr} (bớt ${saveStr}).` : ` ${titleText} dự kiến ${priceStr}.`)
      : ` ${titleText}.`;
    body = `${timePart}${pricePart} Đã qua cổng JayT.`;
  }

  return {
    title,
    body,
    url,
    unsubUrl,
    tag: `jayt-san-${muc}-${String(item.item_id || 'x')}`,
  };
}

export function buildTelegramReply(kind) {
  switch (kind) {
    case 'start_bound':
      return 'Đã nối nhắc ẩn danh cho thiết bị của bạn. JayT chỉ báo kèo qua cổng, tối đa 3 tin mỗi ngày. Bấm nút bên dưới hoặc gõ /stop để tắt nhắc ngay.';
    case 'start_unbound':
      return 'Chào bạn. Mở mục Săn trên jayt43.com, chọn kèo và bấm Nhắc qua Telegram để nối ẩn danh, không cần email hay số điện thoại. Gõ /stop bất cứ lúc nào để tắt.';
    case 'start_expired':
      return 'Mã nối nhắc đã hết hạn hoặc không hợp lệ. Bạn mở lại jayt43.com/san và bấm Nhắc qua Telegram để tạo mã mới.';
    case 'stop_ok':
      return 'Đã tắt nhắc cho thiết bị này. Bạn có thể bật lại bất cứ lúc nào trên jayt43.com/san.';
    case 'stop_none':
      return 'Hiện không có lịch nhắc nào đang bật cho cuộc trò chuyện này.';
    default:
      return 'JayT chỉ gửi nhắc cho kèo bạn đã chọn trên jayt43.com/san. Gõ /stop bất cứ lúc nào để tắt nhắc.';
  }
}

export function buildUnsubHtmlPage(ok) {
  const heading = ok ? 'Đã tắt nhắc' : 'Liên kết tắt nhắc không còn hiệu lực';
  const desc = ok
    ? 'Thiết bị của bạn sẽ không nhận thêm tin nhắc cho mục này. Bạn có thể bật lại bất cứ lúc nào trên jayt43.com/san.'
    : 'Có thể bạn đã tắt nhắc trước đó hoặc liên kết không đúng. Bạn có thể kiểm tra lại tại jayt43.com/san.';
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading} - JayT</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:48px auto;padding:0 20px;line-height:1.5;color:#111}a{color:#0f62fe}</style>
</head>
<body>
<h1>${heading}</h1>
<p>${desc}</p>
<p><a href="https://jayt43.com/san">Quay lại mục Săn trên JayT</a></p>
</body>
</html>`;
}
