import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_CAPTION_LENGTH = 1024;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const DEFAULT_MAX_429_RETRIES = 3;
export const DEFAULT_MAX_RETRY_AFTER_SECONDS = 120;
export const DEFAULT_STATE_PATH = 'state/telegram-da-gui.json';
const STALE_LOCK_MS = 5 * 60 * 1000;
const STATE_RETENTION_DAYS = 30;

let atomicWriteSeq = 0;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EXCLAMATION_REGEX = /[!！¡]/;
const EMOJI_REGEX = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u20E3/u;
const FABRICATED_PERCENT_REGEX = /(?:giảm|bớt|sale|off|ưu\s+đãi|-)\s*\d+(?:[.,]\d+)?\s*%/iu;
const ALLOWED_JAYT_HOSTS = new Set(['jayt43.com', 'www.jayt43.com']);
const ISCLIX_HOST = 'go.isclix.com';
const ISCLIX_DEEP_LINK_V6_REGEX = /^\/deep_link\/v6\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/?$/;
const MARKETPLACE_DOMAINS = [
  'shopee.vn',
  'shp.ee',
  'lazada.vn',
  'lzd.co',
  'tiki.vn',
  'ti.ki',
  'sendo.vn',
  'tiktok.com',
  'tiktokshop.com',
];
const BARE_MARKETPLACE_REGEX =
  /(?<![\p{L}\p{N}_@.-])(?:[a-z0-9-]+\.)*(?:shopee\.vn|shp\.ee|lazada\.vn|lzd\.co|tiki\.vn|ti\.ki|sendo\.vn|tiktok\.com|tiktokshop\.com)(?:\/[^\s<>()]*)?(?![\p{L}\p{N}_])/iu;
const AI_IMAGE_MARKER_REGEX =
  /(?:^|[\s/_.,:-])(ai[-_\s]?gen(?:erated)?|midjourney|dall-?e|stable[-_\s]?diffusion|flux|imagen|ideogram|leonardo\.ai|synthetic[-_\s]?image|ai[-_\s]?art)(?:$|[\s/_.,:-])/i;
const TELEGRAM_PHOTO_ERROR_REGEX =
  /photo|image|media|file|dimension|wrong type|failed to get http url|external_url|too big|too large|webp|jpeg|jpg|png|invalid_dimensions|save_file/i;

export const FORBIDDEN_RULES = [
  { label: 'hot', pattern: /(?<![\p{L}\p{N}_])hot(?![\p{L}\p{N}_])/iu },
  { label: 'sốc', pattern: /(?<![\p{L}\p{N}_])sốc(?![\p{L}\p{N}_])/iu },
  { label: 'siêu', pattern: /(?<![\p{L}\p{N}_])siêu(?![\p{L}\p{N}_])/iu },
  { label: 'khủng', pattern: /(?<![\p{L}\p{N}_])khủng(?![\p{L}\p{N}_])/iu },
  { label: 'rẻ nhất', pattern: /(?<![\p{L}\p{N}_])rẻ\s+nhất(?![\p{L}\p{N}_])/iu },
  { label: 'đừng bỏ lỡ', pattern: /(?<![\p{L}\p{N}_])đừng\s+bỏ\s+lỡ(?![\p{L}\p{N}_])/iu },
  { label: 'cơ hội cuối', pattern: /(?<![\p{L}\p{N}_])cơ\s+hội\s+cuối(?![\p{L}\p{N}_])/iu },
  { label: 'chỉ còn X', pattern: /(?<![\p{L}\p{N}_])chỉ\s+còn(?![\p{L}\p{N}_])/iu },
  { label: 'đảm bảo', pattern: /(?<![\p{L}\p{N}_])đảm\s+bảo(?![\p{L}\p{N}_])/iu },
  { label: 'chắc chắn', pattern: /(?<![\p{L}\p{N}_])chắc\s+chắn(?![\p{L}\p{N}_])/iu },
  { label: '100%', pattern: /(?<![\p{L}\p{N}_])100\s*%/iu },
  { label: 'hoa hồng', pattern: /(?<![\p{L}\p{N}_])hoa\s+hồng(?![\p{L}\p{N}_])/iu },
  { label: 'tiếp thị', pattern: /(?<![\p{L}\p{N}_])tiếp\s+thị(?![\p{L}\p{N}_])/iu },
  { label: 'affiliate', pattern: /(?<![\p{L}\p{N}_])affiliate(?![\p{L}\p{N}_])/iu },
  { label: 'đối tác', pattern: /(?<![\p{L}\p{N}_])đối\s+tác(?![\p{L}\p{N}_])/iu },
  { label: 'dữ liệu', pattern: /(?<![\p{L}\p{N}_])dữ\s+liệu(?![\p{L}\p{N}_])/iu },
  { label: 'hệ thống', pattern: /(?<![\p{L}\p{N}_])hệ\s+thống(?![\p{L}\p{N}_])/iu },
  { label: 'cập nhật', pattern: /(?<![\p{L}\p{N}_])cập\s+nhật(?![\p{L}\p{N}_])/iu },
  { label: 'nhé', pattern: /(?<![\p{L}\p{N}_])nhé(?![\p{L}\p{N}_])/iu },
  { label: 'ạ', pattern: /(?<![\p{L}\p{N}_])ạ(?![\p{L}\p{N}_])/iu },
  { label: 'nha', pattern: /(?<![\p{L}\p{N}_])nha(?![\p{L}\p{N}_])/iu },
  { label: 'hủy diệt', pattern: /(?<![\p{L}\p{N}_])hủy\s+diệt(?![\p{L}\p{N}_])/iu },
];

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function escapeHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function unescapeHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function redactSecrets(text, secrets = {}) {
  if (text == null) return '';
  let result = String(text);
  const token = typeof secrets === 'string' ? secrets : secrets?.token || '';
  const chatId = typeof secrets === 'object' && secrets !== null ? secrets.chatId || '' : '';

  if (typeof token === 'string' && token.trim().length > 0) {
    result = result.split(token.trim()).join('[REDACTED]');
  }
  if (typeof chatId === 'string' && chatId.trim().length > 0) {
    result = result.split(chatId.trim()).join('[REDACTED_CHAT_ID]');
  }
  result = result.replace(/bot\d+:[A-Za-z0-9_-]{8,}/g, 'bot[REDACTED]');
  return result;
}

export function redactSecret(text, secret = '') {
  return redactSecrets(text, { token: secret });
}

export function resolveEffectiveStatePath({
  statePath = '',
  disableDedupe = false,
  noDedupe = false,
  env = process.env,
} = {}) {
  if (disableDedupe === true || noDedupe === true) {
    return '';
  }
  if (typeof statePath === 'string' && statePath.trim().length > 0) {
    return statePath.trim();
  }
  if (typeof env?.TELEGRAM_STATE_PATH === 'string' && env.TELEGRAM_STATE_PATH.trim().length > 0) {
    return env.TELEGRAM_STATE_PATH.trim();
  }
  return DEFAULT_STATE_PATH;
}

export function getVietnamTimeParts(now = new Date()) {
  const dateObj = now instanceof Date ? now : new Date(now);
  const ms = dateObj.getTime();
  if (!Number.isFinite(ms)) {
    throw new Error('Mốc thời gian không hợp lệ để tính giờ Việt Nam (UTC+7).');
  }
  const vn = new Date(ms + VN_OFFSET_MS);
  const year = vn.getUTCFullYear();
  const month = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vn.getUTCDate()).padStart(2, '0');
  const hour = vn.getUTCHours();
  const minute = vn.getUTCMinutes();
  const second = vn.getUTCSeconds();
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const ss = String(second).padStart(2, '0');
  return {
    dateVn: `${year}-${month}-${day}`,
    timeVn: `${hh}:${mm}`,
    isoVn: `${year}-${month}-${day}T${hh}:${mm}:${ss}+07:00`,
    dayOfWeek: vn.getUTCDay(),
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
  };
}

export function buildDedupeKey({ dateVn, postId, caption = '' }) {
  const cleanDate = typeof dateVn === 'string' && dateVn.trim() ? dateVn.trim() : getVietnamTimeParts().dateVn;
  const cleanPostId =
    postId != null && String(postId).trim().length > 0
      ? String(postId).trim()
      : `hash-${createHash('sha256').update(String(caption || '')).digest('hex').slice(0, 16)}`;
  return `${cleanDate}::${cleanPostId}`;
}

function isMarketplaceHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return MARKETPLACE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isValidHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateAllowedTelegramUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('Liên kết không được để trống.');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Liên kết không đúng định dạng URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Liên kết phải dùng giao thức https://: ${rawUrl}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Liên kết không được chứa thông tin đăng nhập trong URL: ${rawUrl}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (isMarketplaceHost(host)) {
    throw new Error(`Liên kết trần tới sàn bị chặn: ${host}`);
  }

  if (ALLOWED_JAYT_HOSTS.has(host)) {
    if (parsed.searchParams.get('from') !== 'telegram') {
      throw new Error(`Liên kết jayt43.com thiếu tham số bắt buộc from=telegram: ${rawUrl}`);
    }
    return { url: parsed.toString(), type: 'jayt43' };
  }

  if (host === ISCLIX_HOST) {
    const pathMatch = parsed.pathname.match(ISCLIX_DEEP_LINK_V6_REGEX);
    if (!pathMatch) {
      throw new Error(
        `Liên kết go.isclix.com phải đúng định dạng /deep_link/v6/<pub>/<campaign>?url_enc=...: ${rawUrl}`,
      );
    }
    const urlEnc = parsed.searchParams.get('url_enc');
    if (!isValidHttpUrl(urlEnc)) {
      throw new Error(`Liên kết go.isclix.com thiếu tham số url_enc hợp lệ: ${rawUrl}`);
    }
    return {
      url: parsed.toString(),
      type: 'isclix_v6',
      pub: pathMatch[1],
      campaign: pathMatch[2],
    };
  }

  throw new Error(
    `Tên miền liên kết không được phép: ${host}. Chỉ cho phép jayt43.com (có from=telegram) hoặc go.isclix.com/deep_link/v6/<pub>/<campaign>?url_enc=...`,
  );
}

function parseJpegDimensions(buffer) {
  let offset = 2;
  while (offset + 8 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buffer.length) break;
    const marker = buffer[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buffer.length) break;
    const segmentLength = buffer.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buffer.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 7 < buffer.length) {
      return {
        height: buffer.readUInt16BE(offset + 3),
        width: buffer.readUInt16BE(offset + 5),
      };
    }
    offset += segmentLength;
  }
  return { width: null, height: null };
}

export function detectImageInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Ảnh không hợp lệ: tệp ảnh bị rỗng.');
  }
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw new Error('Ảnh vượt quá giới hạn 10MB của Telegram sendPhoto.');
  }

  if (buffer.length >= 24 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    const hasIhdr = buffer.subarray(12, 16).toString('ascii') === 'IHDR';
    return {
      format: 'png',
      mimeType: 'image/png',
      width: hasIhdr ? buffer.readUInt32BE(16) : null,
      height: hasIhdr ? buffer.readUInt32BE(20) : null,
      sizeBytes: buffer.length,
    };
  }

  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const { width, height } = parseJpegDimensions(buffer);
    return {
      format: 'jpeg',
      mimeType: 'image/jpeg',
      width,
      height,
      sizeBytes: buffer.length,
    };
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return {
      format: 'webp',
      mimeType: 'image/webp',
      width: null,
      height: null,
      sizeBytes: buffer.length,
    };
  }

  throw new Error('Ảnh không hợp lệ: tệp phải đúng định dạng PNG, JPEG hoặc WebP.');
}

export async function validatePhotoFile(photoPath) {
  if (typeof photoPath !== 'string' || photoPath.trim().length === 0) {
    throw new Error('Thiếu đường dẫn ảnh hợp lệ để gửi kèm tin Telegram.');
  }

  const resolvedPath = path.resolve(photoPath.trim());
  let fileStat;
  try {
    fileStat = await stat(resolvedPath);
  } catch {
    throw new Error(`Không tìm thấy tệp ảnh tại đường dẫn: ${resolvedPath}`);
  }

  if (!fileStat.isFile()) {
    throw new Error(`Đường dẫn ảnh không phải tệp hợp lệ: ${resolvedPath}`);
  }
  if (fileStat.size === 0) {
    throw new Error(`Tệp ảnh bị rỗng (0 byte): ${resolvedPath}`);
  }
  if (fileStat.size > MAX_PHOTO_BYTES) {
    throw new Error(`Tệp ảnh vượt quá 10MB (${fileStat.size} byte): ${resolvedPath}`);
  }

  const buffer = await readFile(resolvedPath);
  const info = detectImageInfo(buffer);

  return {
    path: resolvedPath,
    fileName: path.basename(resolvedPath),
    ...info,
    buffer,
  };
}

function normalizeImageRegistry(imageRegistry) {
  if (!imageRegistry) return [];
  if (Array.isArray(imageRegistry)) return imageRegistry.filter((item) => item && typeof item === 'object');
  if (typeof imageRegistry === 'object') {
    if (Array.isArray(imageRegistry.items)) return imageRegistry.items.filter((item) => item && typeof item === 'object');
    if (Array.isArray(imageRegistry.images)) return imageRegistry.images.filter((item) => item && typeof item === 'object');
    if (Array.isArray(imageRegistry.entries)) return imageRegistry.entries.filter((item) => item && typeof item === 'object');
    return Object.values(imageRegistry).filter((item) => item && typeof item === 'object');
  }
  return [];
}

export function isAiGeneratedImage(entry) {
  if (!entry || typeof entry !== 'object') return true;
  if (entry.aiGenerated === true || entry.isAi === true || entry.is_ai === true || entry.ai === true) {
    return true;
  }
  const directTypeFields = [entry.sourceType, entry.origin, entry.kind, entry.generator];
  for (const field of directTypeFields) {
    if (typeof field !== 'string') continue;
    const trimmed = field.trim().toLowerCase();
    if (trimmed === 'ai' || AI_IMAGE_MARKER_REGEX.test(trimmed)) return true;
  }
  const textFields = [entry.url, entry.sourceUrl, entry.note];
  for (const field of textFields) {
    if (typeof field === 'string' && AI_IMAGE_MARKER_REGEX.test(field)) return true;
  }
  if (Array.isArray(entry.tags)) {
    for (const tag of entry.tags) {
      if (typeof tag !== 'string') continue;
      const trimmed = tag.trim().toLowerCase();
      if (trimmed === 'ai' || AI_IMAGE_MARKER_REGEX.test(trimmed)) return true;
    }
  }
  return false;
}

export function findRegistryPhoto({ photoPath, imageUrl, imageId, imageRegistry }) {
  const entries = normalizeImageRegistry(imageRegistry);
  if (entries.length === 0) {
    return { ok: false, reason: 'Thiếu sổ ảnh đã xác minh (url + sourceUrl).' };
  }

  const resolvedTargetPath =
    typeof photoPath === 'string' && photoPath.trim().length > 0 ? path.resolve(photoPath.trim()) : '';
  const cleanImageUrl = typeof imageUrl === 'string' ? imageUrl.trim() : '';
  const cleanImageId = imageId != null ? String(imageId).trim() : '';

  const matched = entries.find((entry) => {
    if (cleanImageId && entry.id != null && String(entry.id).trim() === cleanImageId) return true;
    if (cleanImageUrl && typeof entry.url === 'string' && entry.url.trim() === cleanImageUrl) return true;
    if (resolvedTargetPath && typeof entry.localPath === 'string' && entry.localPath.trim().length > 0) {
      if (entry.localPath.trim() === photoPath.trim()) return true;
      if (path.resolve(entry.localPath.trim()) === resolvedTargetPath) return true;
    }
    return false;
  });

  if (!matched) {
    return { ok: false, reason: 'Ảnh không có trong sổ ảnh được duyệt.' };
  }
  if (!isValidHttpUrl(matched.url) || !isValidHttpUrl(matched.sourceUrl)) {
    return { ok: false, reason: 'Bản ghi sổ ảnh thiếu url hoặc sourceUrl hợp lệ.' };
  }
  if (isAiGeneratedImage(matched)) {
    return { ok: false, reason: 'Từ chối ảnh AI: chỉ cho phép ảnh thật từ sổ ảnh.' };
  }

  return { ok: true, entry: matched };
}

export async function resolveVerifiedPhoto({
  photoPath,
  imageUrl,
  imageId,
  imageRegistry,
  fetchImpl,
  dryRun = false,
} = {}) {
  const effectiveFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  if (!photoPath && !imageUrl && !imageId) {
    return { ok: false, reason: 'Không có ảnh đính kèm, chuyển sang gửi tin chữ.' };
  }

  const reg = findRegistryPhoto({ photoPath, imageUrl, imageId, imageRegistry });
  if (!reg.ok) {
    return reg;
  }

  const targetLocalPath =
    typeof photoPath === 'string' && photoPath.trim().length > 0
      ? photoPath.trim()
      : typeof reg.entry.localPath === 'string'
        ? reg.entry.localPath.trim()
        : '';

  if (targetLocalPath) {
    try {
      const localInfo = await validatePhotoFile(targetLocalPath);
      return {
        ok: true,
        photo: {
          ...localInfo,
          url: reg.entry.url,
          sourceUrl: reg.entry.sourceUrl,
        },
      };
    } catch (err) {
      return { ok: false, reason: err?.message || 'Ảnh cục bộ không hợp lệ.' };
    }
  }

  if (dryRun) {
    let fileName = 'photo.jpg';
    try {
      const parsed = new URL(reg.entry.url);
      const base = path.basename(parsed.pathname);
      if (base) fileName = base;
    } catch {
      fileName = 'photo.jpg';
    }
    return {
      ok: true,
      photo: {
        remoteOnly: true,
        fileName,
        url: reg.entry.url,
        sourceUrl: reg.entry.sourceUrl,
        format: null,
        mimeType: null,
        width: null,
        height: null,
        sizeBytes: null,
        buffer: null,
      },
    };
  }

  if (typeof effectiveFetch !== 'function') {
    return { ok: false, reason: 'Không có hàm fetch để tải ảnh từ sổ ảnh.' };
  }

  try {
    const response = await effectiveFetch(reg.entry.url, { method: 'GET' });
    if (!response || !response.ok) {
      return { ok: false, reason: `Không tải được ảnh từ sổ ảnh (HTTP ${response?.status ?? 'lỗi'}).` };
    }
    const contentLengthHeader = response.headers?.get?.('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_PHOTO_BYTES) {
      return { ok: false, reason: 'Ảnh từ sổ ảnh vượt quá giới hạn 10MB.' };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const info = detectImageInfo(buffer);
    const parsedUrl = new URL(reg.entry.url);
    const fileName = path.basename(parsedUrl.pathname) || `photo.${info.format}`;
    return {
      ok: true,
      photo: {
        fileName,
        url: reg.entry.url,
        sourceUrl: reg.entry.sourceUrl,
        ...info,
        buffer,
      },
    };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Ảnh tải từ sổ ảnh bị hỏng.' };
  }
}

function validateAndExtractHtml(caption) {
  const tagRegex = /<[^>]*>/g;
  const withoutTags = caption.replace(tagRegex, '');
  if (/[<>]/.test(withoutTags)) {
    throw new Error('Caption chứa ký tự < hoặc > chưa được thoát HTML hợp lệ.');
  }

  const stack = [];
  const hrefLinks = [];
  const matches = caption.match(tagRegex) || [];

  for (const tag of matches) {
    if (/^<b>$/i.test(tag)) {
      if (stack.includes('b')) {
        throw new Error('Thẻ <b> không được lồng nhau trong caption.');
      }
      stack.push('b');
      continue;
    }

    if (/^<\/b>$/i.test(tag)) {
      if (stack[stack.length - 1] !== 'b') {
        throw new Error('Thẻ </b> đóng sai thứ tự hoặc thiếu thẻ mở <b>.');
      }
      stack.pop();
      continue;
    }

    const anchorMatch = tag.match(/^<a\s+href=(?:"([^"]+)"|'([^']+)')>$/i);
    if (anchorMatch) {
      if (stack.includes('a')) {
        throw new Error('Thẻ <a> không được lồng nhau trong caption.');
      }
      const rawHref = unescapeHtml(anchorMatch[1] ?? anchorMatch[2] ?? '').trim();
      if (!/^https:\/\//i.test(rawHref)) {
        throw new Error(`Liên kết trong thẻ <a> phải bắt đầu bằng https://: ${rawHref}`);
      }
      hrefLinks.push(rawHref);
      stack.push('a');
      continue;
    }

    if (/^<\/a>$/i.test(tag)) {
      if (stack[stack.length - 1] !== 'a') {
        throw new Error('Thẻ </a> đóng sai thứ tự hoặc thiếu thẻ mở <a>.');
      }
      stack.pop();
      continue;
    }

    throw new Error(`Thẻ HTML không được phép trong caption: ${tag}. Chỉ hỗ trợ <b> và <a href="...">.`);
  }

  if (stack.length > 0) {
    throw new Error(`Thẻ HTML chưa được đóng: <${stack[stack.length - 1]}>.`);
  }

  return {
    visibleText: unescapeHtml(withoutTags),
    hrefLinks,
  };
}

export function validateCaption(caption) {
  if (typeof caption !== 'string' || caption.trim().length === 0) {
    throw new Error('Caption không được để trống.');
  }

  if (caption.length > MAX_CAPTION_LENGTH) {
    throw new Error(`Caption dài ${caption.length} ký tự, vượt giới hạn ${MAX_CAPTION_LENGTH} ký tự của Telegram sendPhoto.`);
  }

  const { visibleText, hrefLinks } = validateAndExtractHtml(caption);
  if (visibleText.trim().length === 0) {
    throw new Error('Caption không có nội dung chữ hiển thị.');
  }

  if (EXCLAMATION_REGEX.test(visibleText)) {
    throw new Error('Caption vi phạm quy chuẩn: không được chứa dấu chấm than.');
  }

  if (EMOJI_REGEX.test(visibleText)) {
    throw new Error('Caption vi phạm quy chuẩn: không được chứa emoji.');
  }

  const textWithoutUrls = visibleText.replace(/https?:\/\/[^\s<>()]+/gi, ' ');
  if (BARE_MARKETPLACE_REGEX.test(textWithoutUrls)) {
    throw new Error('Liên kết trần tới sàn bị chặn trong nội dung bản tin.');
  }
  if (FABRICATED_PERCENT_REGEX.test(textWithoutUrls)) {
    throw new Error('Caption không được dùng hoặc bịa phần trăm giảm giá; hãy ghi số tiền bớt thật.');
  }
  for (const rule of FORBIDDEN_RULES) {
    if (rule.pattern.test(textWithoutUrls)) {
      throw new Error(`Caption chứa từ ngữ bị cấm theo NGON_TU_MARKETING_2911: "${rule.label}".`);
    }
  }

  const bareMatches = visibleText.match(/https?:\/\/[^\s<>()]+/gi) || [];
  const bareLinks = bareMatches.map((item) => item.replace(/[.,;:)]+$/, ''));
  const allLinks = [...hrefLinks, ...bareLinks];

  if (allLinks.length === 0) {
    throw new Error(
      'Caption bắt buộc phải có ít nhất một liên kết hợp lệ (jayt43.com có from=telegram hoặc go.isclix.com/deep_link/v6/...).',
    );
  }

  const verifiedLinks = [];
  for (const rawUrl of allLinks) {
    const checked = validateAllowedTelegramUrl(rawUrl);
    verifiedLinks.push(checked.url);
  }

  return {
    caption,
    length: caption.length,
    visibleText,
    links: [...new Set(verifiedLinks)],
  };
}

export function parseVndAmount(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return value;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('%')) return null;
  const cleaned = trimmed.replace(/\s*(?:vnđ|vnd|đ|₫)\s*$/i, '').trim();
  if (!/^\d+(?:[.,]\d{3})*$/.test(cleaned)) return null;
  const parsed = Number.parseInt(cleaned.replace(/[.,]/g, ''), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function formatVnd(amount) {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error('Số tiền VND không hợp lệ để định dạng.');
  }
  return `${String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

export function verifyDealNumbersAgainstSource(payload, sourceData = null) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Thiếu thông tin bản tin để đối chiếu giá.');
  }

  const textFieldsToScan = ['tenMon', 'giaTreo', 'giaCuoi', 'tienBot', 'nguong', 'viUuDai', 'han', 'gianHang'];
  for (const key of textFieldsToScan) {
    const raw = payload[key];
    if (typeof raw !== 'string') continue;
    if (FABRICATED_PERCENT_REGEX.test(raw) || (['giaTreo', 'giaCuoi', 'tienBot', 'nguong'].includes(key) && raw.includes('%'))) {
      throw new Error(`Không được bịa hoặc dùng phần trăm giảm giá ở trường ${key}.`);
    }
  }

  const numericFields = ['giaTreo', 'giaCuoi', 'tienBot', 'nguong'];
  const parsedPayload = {};
  for (const field of numericFields) {
    const raw = payload[field];
    if (raw == null || String(raw).trim() === '') {
      parsedPayload[field] = null;
      continue;
    }
    const parsed = parseVndAmount(raw);
    if (parsed === null) {
      throw new Error(`Giá trị số tiền không hợp lệ cho trường ${field}: ${raw}`);
    }
    parsedPayload[field] = parsed;
  }

  if (sourceData && typeof sourceData === 'object') {
    const parsedSource = {};
    for (const field of numericFields) {
      const raw = sourceData[field];
      parsedSource[field] = raw == null || String(raw).trim() === '' ? null : parseVndAmount(raw);
    }
    if (parsedSource.giaTreo !== null && parsedSource.giaCuoi !== null && parsedSource.tienBot === null) {
      parsedSource.tienBot = parsedSource.giaTreo - parsedSource.giaCuoi;
    }

    for (const field of numericFields) {
      if (parsedPayload[field] !== null && parsedSource[field] !== null && parsedPayload[field] !== parsedSource[field]) {
        throw new Error(
          `Số liệu ${field} (${parsedPayload[field]}) không khớp dữ liệu nguồn (${parsedSource[field]}).`,
        );
      }
    }

    if (payload.ma && sourceData.ma && String(payload.ma).trim() !== String(sourceData.ma).trim()) {
      throw new Error('Mã giảm giá trong bản tin không khớp dữ liệu nguồn.');
    }
  }

  if (parsedPayload.giaTreo !== null && parsedPayload.giaCuoi !== null) {
    if (parsedPayload.giaCuoi > parsedPayload.giaTreo) {
      throw new Error(
        `Giá cuối (${parsedPayload.giaCuoi}) không thể cao hơn giá đang treo (${parsedPayload.giaTreo}).`,
      );
    }
    const expectedDiscount = parsedPayload.giaTreo - parsedPayload.giaCuoi;
    if (parsedPayload.tienBot !== null && parsedPayload.tienBot !== expectedDiscount) {
      throw new Error(
        `Số tiền bớt (${parsedPayload.tienBot}) không khớp chênh lệch giá treo trừ giá cuối (${expectedDiscount}).`,
      );
    }
    if (parsedPayload.tienBot === null && expectedDiscount > 0) {
      parsedPayload.tienBot = expectedDiscount;
    }
  }

  return parsedPayload;
}

export function buildTelegramCaption(payload, options = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Thiếu thông tin bản tin để tạo caption Telegram.');
  }

  const sourceData = options?.sourceData ?? payload.sourceData ?? null;
  const verifiedNumbers = verifyDealNumbersAgainstSource(payload, sourceData);

  const lines = [];
  const tenMon = payload.tenMon ? String(payload.tenMon).trim() : '';
  const giaCuoiText = verifiedNumbers.giaCuoi !== null ? formatVnd(verifiedNumbers.giaCuoi) : '';
  const tienBotText = verifiedNumbers.tienBot !== null ? formatVnd(verifiedNumbers.tienBot) : '';
  const giaTreoText = verifiedNumbers.giaTreo !== null ? formatVnd(verifiedNumbers.giaTreo) : '';
  const nguongText = verifiedNumbers.nguong !== null ? formatVnd(verifiedNumbers.nguong) : '';

  if (tenMon || giaCuoiText || tienBotText) {
    const headlineParts = [];
    if (tenMon) headlineParts.push(tenMon);
    const priceParts = [];
    if (giaCuoiText) priceParts.push(`còn ${giaCuoiText}`);
    if (tienBotText) priceParts.push(`bớt ${tienBotText}`);
    const headline =
      headlineParts.length > 0 && priceParts.length > 0
        ? `${headlineParts.join(' ')} – ${priceParts.join(', ')}`
        : headlineParts.concat(priceParts).join(' ');
    lines.push(`<b>${escapeHtml(headline)}</b>`);
  }

  if (giaTreoText) {
    lines.push(`Giá đang treo: ${escapeHtml(giaTreoText)}.`);
  }

  if (payload.ma) {
    const maParts = [`Cách áp: nhập mã <b>${escapeHtml(String(payload.ma).trim())}</b>`];
    if (nguongText) {
      maParts.push(`cho đơn từ ${escapeHtml(nguongText)}`);
    }
    if (payload.han) {
      maParts.push(`hạn ${escapeHtml(String(payload.han).trim())}`);
    }
    lines.push(`${maParts.join(', ')}.`);
  }

  if (payload.viUuDai) {
    lines.push(`Ghép thêm ví: ${escapeHtml(String(payload.viUuDai).trim())}.`);
  }

  const metaParts = [];
  if (payload.gioGhiNhan) {
    metaParts.push(`Ghi nhận lúc ${escapeHtml(String(payload.gioGhiNhan).trim())}`);
  }
  if (payload.gianHang) {
    metaParts.push(`gian hàng ${escapeHtml(String(payload.gianHang).trim())}`);
  }
  if (metaParts.length > 0) {
    lines.push(`${metaParts.join(' · ')}.`);
  }

  if (payload.link) {
    const linkLabel = payload.linkText
      ? String(payload.linkText).trim()
      : 'Xem giá cuối và lấy mã trên JayT';
    lines.push(`<a href="${escapeHtml(String(payload.link).trim())}">${escapeHtml(linkLabel)}</a>`);
  }

  return lines.join('\n');
}

async function readStateLedger(statePath) {
  if (!statePath) return { version: 1, sent: {} };
  const resolved = path.resolve(statePath);
  try {
    const raw = await readFile(resolved, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.sent && typeof parsed.sent === 'object') {
      return { version: 1, sent: { ...parsed.sent } };
    }
  } catch (err) {
    if (err?.code === 'ENOENT') return { version: 1, sent: {} };
    throw new Error(`Không đọc được tệp khóa chống trùng: ${err?.message || String(err)}`);
  }
  return { version: 1, sent: {} };
}

function pruneOldLedgerEntries(sentMap, currentDateVn) {
  const cutoffDate = new Date(`${currentDateVn}T00:00:00Z`);
  if (!Number.isFinite(cutoffDate.getTime())) return sentMap;
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - STATE_RETENTION_DAYS);
  const cutoffStr = cutoffDate.toISOString().slice(0, 10);
  const next = {};
  for (const [key, value] of Object.entries(sentMap)) {
    const recordDate = typeof value?.dateVn === 'string' ? value.dateVn : key.split('::')[0];
    if (!recordDate || recordDate >= cutoffStr) {
      next[key] = value;
    }
  }
  return next;
}

async function writeStateLedgerAtomic(statePath, ledger, currentDateVn) {
  const resolved = path.resolve(statePath);
  await mkdir(path.dirname(resolved), { recursive: true });
  const cleanLedger = {
    version: 1,
    sent: pruneOldLedgerEntries(ledger.sent || {}, currentDateVn),
  };
  atomicWriteSeq += 1;
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.${atomicWriteSeq}.tmp`;
  try {
    await writeFile(tmpPath, `${JSON.stringify(cleanLedger, null, 2)}\n`, 'utf8');
    await rename(tmpPath, resolved);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function acquireStateLock(statePath, sleepImpl = defaultSleep) {
  if (!statePath) return async () => {};
  const resolved = path.resolve(statePath);
  await mkdir(path.dirname(resolved), { recursive: true });
  const lockPath = `${resolved}.lock`;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const handle = await open(lockPath, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
      await handle.close();
      return async () => {
        await rm(lockPath, { force: true }).catch(() => {});
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const lockStat = await stat(lockPath);
        if (Date.now() - lockStat.mtimeMs > STALE_LOCK_MS) {
          await rm(lockPath, { force: true }).catch(() => {});
          continue;
        }
      } catch {
        continue;
      }
      await sleepImpl(50);
    }
  }

  throw new Error('Không thể lấy khóa chống gửi trùng: đang có phiên gửi Telegram khác chạy song song.');
}

function extractRetryAfterSeconds(response, responseBody) {
  const fromBody = Number(responseBody?.parameters?.retry_after);
  if (Number.isFinite(fromBody) && fromBody > 0) return fromBody;
  const fromHeader = Number(response?.headers?.get?.('retry-after'));
  if (Number.isFinite(fromHeader) && fromHeader > 0) return fromHeader;
  return 1;
}

async function callTelegramApiWithRetry({
  method,
  apiBaseUrl,
  token,
  chatId,
  buildRequestInit,
  fetchImpl,
  sleepImpl = defaultSleep,
  maxRetries = DEFAULT_MAX_429_RETRIES,
  maxRetryAfterSeconds = DEFAULT_MAX_RETRY_AFTER_SECONDS,
}) {
  const endpoint = `${apiBaseUrl}/bot${token}/${method}`;
  const retryDelaysMs = [];

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(endpoint, buildRequestInit());
    } catch (err) {
      const safeMessage = redactSecrets(err?.message || String(err), { token, chatId });
      throw new Error(`Gửi Telegram (${method}) thất bại do lỗi kết nối: ${safeMessage}`);
    }

    let responseBody = null;
    try {
      responseBody = await response.json();
    } catch {
      responseBody = null;
    }

    if (response.status === 429 || responseBody?.error_code === 429) {
      const rawRetryAfter = extractRetryAfterSeconds(response, responseBody);
      if (attempt < maxRetries) {
        const waitSeconds = Math.min(Math.max(1, Math.ceil(rawRetryAfter)), maxRetryAfterSeconds);
        const waitMs = waitSeconds * 1000;
        retryDelaysMs.push(waitMs);
        await sleepImpl(waitMs);
        continue;
      }
      const safeDetail = redactSecrets(responseBody?.description || 'HTTP 429 Too Many Requests', { token, chatId });
      throw new Error(`Telegram giới hạn tốc độ (429) vượt quá ${maxRetries} lần thử lại: ${safeDetail}`);
    }

    if (!response.ok || !responseBody || responseBody.ok !== true) {
      const rawDetail = responseBody?.description || `HTTP ${response.status}`;
      return {
        ok: false,
        status: response.status,
        errorCode: responseBody?.error_code ?? response.status,
        description: redactSecrets(rawDetail, { token, chatId }),
        retryCount: retryDelaysMs.length,
        retryDelaysMs,
      };
    }

    return {
      ok: true,
      responseBody,
      retryCount: retryDelaysMs.length,
      retryDelaysMs,
    };
  }

  throw new Error(`Telegram (${method}) không hoàn tất sau các lần thử lại.`);
}

function isTelegramPhotoRejection(result) {
  if (!result || result.ok) return false;
  if (result.status === 413 || result.errorCode === 413) return true;
  return (result.status === 400 || result.errorCode === 400) && TELEGRAM_PHOTO_ERROR_REGEX.test(result.description || '');
}

export async function sendTelegramPost(options) {
  if (!options || typeof options !== 'object') {
    throw new Error('Thiếu tham số đầu vào cho sendTelegramPost.');
  }
  if (options.token !== undefined || options.chatId !== undefined) {
    throw new Error(
      'Khóa bot và chat id chỉ được đọc từ biến môi trường TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID, không truyền trực tiếp qua tham số.',
    );
  }

  const {
    photoPath = '',
    imageUrl = '',
    imageId = '',
    imageRegistry = null,
    caption,
    postId = '',
    statePath = '',
    disableDedupe = false,
    noDedupe = false,
    now = new Date(),
    dryRun = false,
    env = process.env,
    fetchImpl,
    sleepImpl,
    maxRetries = DEFAULT_MAX_429_RETRIES,
    maxRetryAfterSeconds = DEFAULT_MAX_RETRY_AFTER_SECONDS,
    apiBaseUrl = 'https://api.telegram.org',
  } = options;

  const effectiveFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  const effectiveSleep = typeof sleepImpl === 'function' ? sleepImpl : defaultSleep;
  const effectiveStatePath = resolveEffectiveStatePath({ statePath, disableDedupe, noDedupe, env });
  const dedupeEnabled = Boolean(effectiveStatePath);
  const effectiveToken = typeof env?.TELEGRAM_BOT_TOKEN === 'string' ? env.TELEGRAM_BOT_TOKEN.trim() : '';
  const effectiveChatId = typeof env?.TELEGRAM_CHAT_ID === 'string' ? env.TELEGRAM_CHAT_ID.trim() : '';
  const vnTime = getVietnamTimeParts(now);
  const captionCheck = validateCaption(caption);
  const dedupeKey = buildDedupeKey({ dateVn: vnTime.dateVn, postId, caption: captionCheck.caption });
  const baseUrl = String(apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');

  if (effectiveStatePath) {
    const existingLedger = await readStateLedger(effectiveStatePath);
    if (existingLedger.sent[dedupeKey]) {
      return {
        ok: true,
        dryRun,
        skipped: true,
        reason: 'duplicate_already_sent',
        dedupeEnabled,
        statePath: effectiveStatePath,
        dedupeKey,
        dateVn: vnTime.dateVn,
        previousRecord: existingLedger.sent[dedupeKey],
        hasToken: Boolean(effectiveToken),
        hasChatId: Boolean(effectiveChatId),
      };
    }
  }

  const photoResolution = await resolveVerifiedPhoto({
    photoPath,
    imageUrl,
    imageId,
    imageRegistry,
    fetchImpl: effectiveFetch,
    dryRun,
  });

  let deliveryMode = photoResolution.ok ? 'photo' : 'text_fallback';
  let fallbackReason = photoResolution.ok ? null : photoResolution.reason;
  const photo = photoResolution.ok ? photoResolution.photo : null;

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      skipped: false,
      dedupeEnabled,
      statePath: effectiveStatePath || null,
      deliveryMode,
      fallbackReason,
      dedupeKey,
      dateVn: vnTime.dateVn,
      timeVn: vnTime.timeVn,
      endpoint: `${baseUrl}/bot[REDACTED]/${deliveryMode === 'photo' ? 'sendPhoto' : 'sendMessage'}`,
      method: 'POST',
      contentType: deliveryMode === 'photo' ? 'multipart/form-data' : 'application/json',
      hasToken: Boolean(effectiveToken),
      hasChatId: Boolean(effectiveChatId),
      photo: photo
        ? {
            fileName: photo.fileName,
            url: photo.url,
            sourceUrl: photo.sourceUrl,
            format: photo.format,
            mimeType: photo.mimeType,
            sizeBytes: photo.sizeBytes,
            width: photo.width,
            height: photo.height,
          }
        : null,
      caption: captionCheck.caption,
      captionLength: captionCheck.length,
      parseMode: 'HTML',
      links: captionCheck.links,
      checks: {
        photoVerifiedFromRegistry: photoResolution.ok,
        htmlSafe: true,
        lengthOk: true,
        forbiddenWordsOk: true,
        noExclamationOrEmoji: true,
        allowedDomainOk: true,
      },
    };
  }

  if (!effectiveToken) {
    throw new Error('Thiếu biến môi trường TELEGRAM_BOT_TOKEN để gửi tin Telegram.');
  }
  if (!effectiveChatId) {
    throw new Error('Thiếu biến môi trường TELEGRAM_CHAT_ID để gửi tin Telegram.');
  }
  if (typeof effectiveFetch !== 'function') {
    throw new Error('Môi trường Node hiện tại không hỗ trợ hàm fetch.');
  }

  const releaseLock = await acquireStateLock(effectiveStatePath, effectiveSleep);
  try {
    const ledger = effectiveStatePath ? await readStateLedger(effectiveStatePath) : { version: 1, sent: {} };
    if (effectiveStatePath && ledger.sent[dedupeKey]) {
      return {
        ok: true,
        dryRun: false,
        skipped: true,
        reason: 'duplicate_already_sent',
        dedupeEnabled,
        statePath: effectiveStatePath,
        dedupeKey,
        dateVn: vnTime.dateVn,
        previousRecord: ledger.sent[dedupeKey],
        hasToken: true,
        hasChatId: true,
      };
    }

    let apiResult = null;
    const allRetryDelaysMs = [];

    if (deliveryMode === 'photo' && photo && photo.buffer) {
      const photoRes = await callTelegramApiWithRetry({
        method: 'sendPhoto',
        apiBaseUrl: baseUrl,
        token: effectiveToken,
        chatId: effectiveChatId,
        fetchImpl: effectiveFetch,
        sleepImpl: effectiveSleep,
        maxRetries,
        maxRetryAfterSeconds,
        buildRequestInit: () => {
          const formData = new FormData();
          formData.append('chat_id', effectiveChatId);
          formData.append('caption', captionCheck.caption);
          formData.append('parse_mode', 'HTML');
          formData.append('photo', new Blob([photo.buffer], { type: photo.mimeType }), photo.fileName);
          return { method: 'POST', body: formData };
        },
      });
      allRetryDelaysMs.push(...photoRes.retryDelaysMs);

      if (photoRes.ok) {
        apiResult = photoRes;
      } else if (isTelegramPhotoRejection(photoRes)) {
        deliveryMode = 'text_fallback';
        fallbackReason = `Telegram từ chối ảnh, chuyển sang gửi chữ: ${photoRes.description}`;
      } else {
        throw new Error(`Telegram sendPhoto từ chối yêu cầu: ${photoRes.description}`);
      }
    } else if (deliveryMode === 'photo') {
      deliveryMode = 'text_fallback';
      fallbackReason = 'Không có dữ liệu ảnh hợp lệ để tải lên, chuyển sang gửi chữ.';
    }

    if (!apiResult) {
      const textRes = await callTelegramApiWithRetry({
        method: 'sendMessage',
        apiBaseUrl: baseUrl,
        token: effectiveToken,
        chatId: effectiveChatId,
        fetchImpl: effectiveFetch,
        sleepImpl: effectiveSleep,
        maxRetries,
        maxRetryAfterSeconds,
        buildRequestInit: () => ({
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: effectiveChatId,
            text: captionCheck.caption,
            parse_mode: 'HTML',
          }),
        }),
      });
      allRetryDelaysMs.push(...textRes.retryDelaysMs);
      if (!textRes.ok) {
        throw new Error(`Telegram sendMessage từ chối yêu cầu: ${textRes.description}`);
      }
      apiResult = textRes;
    }

    const messageId = apiResult.responseBody.result?.message_id ?? null;
    if (effectiveStatePath) {
      ledger.sent[dedupeKey] = {
        dedupeKey,
        dateVn: vnTime.dateVn,
        postId: postId ? String(postId).trim() : dedupeKey.split('::')[1],
        sentAtVn: vnTime.isoVn,
        messageId,
        deliveryMode,
      };
      await writeStateLedgerAtomic(effectiveStatePath, ledger, vnTime.dateVn);
    }

    return {
      ok: true,
      dryRun: false,
      skipped: false,
      dedupeEnabled,
      statePath: effectiveStatePath || null,
      deliveryMode,
      fallbackReason,
      dedupeKey,
      dateVn: vnTime.dateVn,
      timeVn: vnTime.timeVn,
      messageId,
      retryCount: allRetryDelaysMs.length,
      retryDelaysMs: allRetryDelaysMs,
      hasToken: true,
      hasChatId: true,
      photo:
        deliveryMode === 'photo' && photo
          ? {
              fileName: photo.fileName,
              url: photo.url,
              sourceUrl: photo.sourceUrl,
              format: photo.format,
              mimeType: photo.mimeType,
              sizeBytes: photo.sizeBytes,
              width: photo.width,
              height: photo.height,
            }
          : null,
      captionLength: captionCheck.length,
      parseMode: 'HTML',
      links: captionCheck.links,
    };
  } finally {
    await releaseLock();
  }
}

export async function sendTelegramPhoto(options) {
  return sendTelegramPost(options);
}

export function parseCliArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const parsed = {
    photoPath: '',
    imageUrl: '',
    imageId: '',
    imagesPath: '',
    caption: '',
    captionFile: '',
    postId: '',
    statePath: '', // 07/12 TĐH: rỗng để resolveEffectiveStatePath đọc TELEGRAM_STATE_PATH trước, rồi mới về DEFAULT_STATE_PATH
    disableDedupe: false,
    now: '',
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--token' || arg.startsWith('--token=')) {
      throw new Error('Không truyền TELEGRAM_BOT_TOKEN qua tham số dòng lệnh. Hãy đặt trong biến môi trường TELEGRAM_BOT_TOKEN.');
    }
    if (arg === '--chat-id' || arg.startsWith('--chat-id=')) {
      throw new Error('Không truyền TELEGRAM_CHAT_ID qua tham số dòng lệnh. Hãy đặt trong biến môi trường TELEGRAM_CHAT_ID.');
    }
    if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--khong-chong-trung') {
      parsed.disableDedupe = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--photo' && i + 1 < args.length) {
      parsed.photoPath = args[i + 1];
      i += 1;
    } else if (arg === '--image-url' && i + 1 < args.length) {
      parsed.imageUrl = args[i + 1];
      i += 1;
    } else if (arg === '--image-id' && i + 1 < args.length) {
      parsed.imageId = args[i + 1];
      i += 1;
    } else if (arg === '--images' && i + 1 < args.length) {
      parsed.imagesPath = args[i + 1];
      i += 1;
    } else if (arg === '--caption' && i + 1 < args.length) {
      parsed.caption = args[i + 1];
      i += 1;
    } else if (arg === '--caption-file' && i + 1 < args.length) {
      parsed.captionFile = args[i + 1];
      i += 1;
    } else if (arg === '--post-id' && i + 1 < args.length) {
      parsed.postId = args[i + 1];
      i += 1;
    } else if (arg === '--now' && i + 1 < args.length) {
      parsed.now = args[i + 1];
      i += 1;
    } else if (arg === '--state') {
      if (i + 1 >= args.length || !String(args[i + 1]).trim()) {
        throw new Error('Thiếu đường dẫn tệp trạng thái sau cờ --state.');
      }
      parsed.statePath = String(args[i + 1]).trim();
      i += 1;
    } else if (arg.startsWith('--state=')) {
      const value = arg.slice('--state='.length).trim();
      if (!value) {
        throw new Error('Thiếu đường dẫn tệp trạng thái sau cờ --state=.');
      }
      parsed.statePath = value;
    }
  }

  if (parsed.disableDedupe) {
    parsed.statePath = '';
  }

  return parsed;
}

export async function runCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const env = io.env || process.env;
  const secrets = {
    token: (env?.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (env?.TELEGRAM_CHAT_ID || '').trim(),
  };

  try {
    const parsed = parseCliArgs(argv);
    if (parsed.help) {
      stdout.write(
        [
          `Cách dùng: node scripts/gui-telegram-kem-anh.mjs [--photo <anh> | --image-url <url> | --image-id <id>] --images <so-anh.json> (--caption <html-text> | --caption-file <tep>) [--post-id <ma-bai>] [--state <tep-khoa.json>] [--khong-chong-trung] [--now <iso>] [--dry-run]`,
          `Chống gửi trùng bật mặc định tại ${DEFAULT_STATE_PATH}; chỉ tắt khi truyền cờ --khong-chong-trung.`,
          'Biến môi trường bắt buộc khi gửi thật: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (không truyền qua dòng lệnh, không in ra màn hình, không ghi tệp).',
        ].join('\n') + '\n',
      );
      return 0;
    }

    let caption = parsed.caption;
    if (!caption && parsed.captionFile) {
      caption = await readFile(path.resolve(parsed.captionFile), 'utf8');
    }

    let imageRegistry = null;
    if (parsed.imagesPath) {
      imageRegistry = JSON.parse(await readFile(path.resolve(parsed.imagesPath), 'utf8'));
    }

    const result = await sendTelegramPost({
      photoPath: parsed.photoPath,
      imageUrl: parsed.imageUrl,
      imageId: parsed.imageId,
      imageRegistry,
      caption,
      postId: parsed.postId,
      statePath: parsed.statePath,
      disableDedupe: parsed.disableDedupe,
      now: parsed.now || new Date(),
      dryRun: parsed.dryRun,
      env,
      fetchImpl: io.fetchImpl,
      sleepImpl: io.sleepImpl,
      apiBaseUrl: io.apiBaseUrl,
    });

    const safeJson = redactSecrets(JSON.stringify(result, null, 2), secrets);
    stdout.write(`${safeJson}\n`);
    return 0;
  } catch (err) {
    const safeError = redactSecrets(err?.message || String(err), secrets);
    stderr.write(`Lỗi: ${safeError}\n`);
    return 1;
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
