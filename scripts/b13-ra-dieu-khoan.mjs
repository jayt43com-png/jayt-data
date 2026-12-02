#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_USER_AGENT = 'JayT-Compliance-Checker/1.0';
export const DEFAULT_TIMEOUT_MS = 20000;
export const MIN_DELAY_MS = 1500;

export function isValidHttpsUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function isValidSourceId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id);
}

export function validateSourceEntry(entry, index = 0) {
  const errors = [];
  const label = `Nguồn #${index + 1}`;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return { valid: false, errors: [`${label}: không phải đối tượng hợp lệ`] };
  }
  const idTag = entry.id ?? 'chưa có id';
  if (!isValidSourceId(entry.id)) {
    errors.push(`${label}: trường id không hợp lệ`);
  }
  if (typeof entry.ten !== 'string' || entry.ten.trim() === '') {
    errors.push(`${label} (${idTag}): thiếu trường ten`);
  }
  if (!isValidHttpsUrl(entry.url)) {
    errors.push(`${label} (${idTag}): url không hợp lệ hoặc không phải HTTPS`);
  }
  if (
    !Array.isArray(entry.bo_phan_anh_huong) ||
    entry.bo_phan_anh_huong.length === 0 ||
    !entry.bo_phan_anh_huong.every((bp) => typeof bp === 'string' && bp.trim() !== '')
  ) {
    errors.push(`${label} (${idTag}): bo_phan_anh_huong phải là mảng không rỗng`);
  }
  if (
    entry.hash_thang_truoc !== null &&
    (typeof entry.hash_thang_truoc !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.hash_thang_truoc))
  ) {
    errors.push(`${label} (${idTag}): hash_thang_truoc phải là null hoặc SHA-256 hex 64 ký tự`);
  }
  if (entry.lan_ra !== null && (typeof entry.lan_ra !== 'string' || entry.lan_ra.trim() === '')) {
    errors.push(`${label} (${idTag}): lan_ra phải là null hoặc chuỗi thời điểm`);
  }
  if (typeof entry.ghi_chu_kiem_tra !== 'string' || entry.ghi_chu_kiem_tra.trim() === '') {
    errors.push(`${label} (${idTag}): thiếu trường ghi_chu_kiem_tra`);
  }
  return { valid: errors.length === 0, errors };
}

export function validateSourcesConfig(sources) {
  if (!Array.isArray(sources)) {
    return { valid: false, errors: ['Danh sách nguồn phải là một mảng JSON'] };
  }
  if (sources.length === 0) {
    return { valid: false, errors: ['Danh sách nguồn không được rỗng'] };
  }
  const errors = [];
  const seenIds = new Set();
  for (let i = 0; i < sources.length; i++) {
    const res = validateSourceEntry(sources[i], i);
    if (!res.valid) {
      errors.push(...res.errors);
    }
    const id = sources[i]?.id;
    if (typeof id === 'string' && id.length > 0) {
      if (seenIds.has(id)) {
        errors.push(`Trùng lặp id nguồn: ${id}`);
      }
      seenIds.add(id);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function getCurrentMonthKey(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function getPreviousMonthKey(monthKey) {
  if (typeof monthKey !== 'string') return null;
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthKey.trim());
  if (!match) return null;
  let year = Number.parseInt(match[1], 10);
  let month = Number.parseInt(match[2], 10) - 1;
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function decodeHtmlEntities(input) {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (match, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    })
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    })
    .replace(/&amp;/gi, '&');
}

export function normalizeHtmlToText(html) {
  if (typeof html !== 'string' || html.length === 0) return '';

  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(
      /<\/?(?:p|li|h[1-6]|tr|div|section|article|blockquote|dt|dd|br|hr|table|ul|ol)\b[^>]*\/?>/gi,
      '\n'
    )
    .replace(/<\/?(?:td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '');

  cleaned = decodeHtmlEntities(cleaned);

  cleaned = cleaned.replace(
    /\b(?:nonce|csrf[_-]?token|request[_-]?id|trace[_-]?id|__ts)\s*[:=]\s*["']?[a-zA-Z0-9._-]{4,}["']?/gi,
    ''
  );

  return cleaned
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[\t \f\v\u00A0]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

export function sha256Hex(text) {
  const input = typeof text === 'string' ? text : String(text ?? '');
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function comparePolicyHash(previousHash, newHash) {
  if (typeof previousHash !== 'string' || previousHash.trim() === '') {
    return 'LAN_DAU';
  }
  if (previousHash.toLowerCase() === String(newHash ?? '').toLowerCase()) {
    return 'KHONG_DOI';
  }
  return 'DOI_NOI_DUNG';
}

export function createLineDiff(oldText, newText) {
  const oldStr = typeof oldText === 'string' ? oldText : '';
  const newStr = typeof newText === 'string' ? newText : '';
  if (oldStr === newStr) return '';

  const oldLines = oldStr === '' ? [] : oldStr.split('\n');
  const newLines = newStr === '' ? [] : newStr.split('\n');

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const a = oldLines.slice(prefix, oldEnd);
  const b = newLines.slice(prefix, newEnd);
  const m = a.length;
  const n = b.length;
  const diffLines = [];

  if (m === 0) {
    for (let j = 0; j < n; j++) {
      diffLines.push(`+ L${prefix + j + 1}: ${b[j]}`);
    }
    return diffLines.join('\n');
  }
  if (n === 0) {
    for (let i = 0; i < m; i++) {
      diffLines.push(`- L${prefix + i + 1}: ${a[i]}`);
    }
    return diffLines.join('\n');
  }

  if (m * n > 2_000_000) {
    for (let i = 0; i < m; i++) {
      diffLines.push(`- L${prefix + i + 1}: ${a[i]}`);
    }
    for (let j = 0; j < n; j++) {
      diffLines.push(`+ L${prefix + j + 1}: ${b[j]}`);
    }
    return diffLines.join('\n');
  }

  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diffLines.push(`- L${prefix + i + 1}: ${a[i]}`);
      i++;
    } else {
      diffLines.push(`+ L${prefix + j + 1}: ${b[j]}`);
      j++;
    }
  }
  while (i < m) {
    diffLines.push(`- L${prefix + i + 1}: ${a[i]}`);
    i++;
  }
  while (j < n) {
    diffLines.push(`+ L${prefix + j + 1}: ${b[j]}`);
    j++;
  }

  return diffLines.join('\n');
}

export function isCaptchaChallengeHtml(html) {
  if (typeof html !== 'string' || html.trim() === '') return false;
  return (
    /<title[^>]*>\s*(just a moment|attention required|access denied|robot check)[^<]*<\/title>/i.test(
      html
    ) ||
    /\b(cf-browser-verification|cf-challenge-running|cf-turnstile|g-recaptcha|h-captcha)\b/i.test(
      html
    ) ||
    /challenges\.cloudflare\.com\/turnstile/i.test(html)
  );
}

export async function fetchPolicyPage(
  url,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch
) {
  if (!isValidHttpsUrl(url)) {
    return {
      ok: false,
      status: 'INVALID_URL',
      httpStatus: null,
      html: '',
      reason: 'URL không hợp lệ hoặc không dùng giao thức HTTPS',
    };
  }
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      status: 'FETCH_ERROR',
      httpStatus: null,
      html: '',
      reason: 'Không tìm thấy hàm fetch hợp lệ',
    };
  }

  const effectiveTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      },
    });

    const httpStatus = typeof response?.status === 'number' ? response.status : null;

    if (httpStatus === 403 || httpStatus === 429) {
      return {
        ok: false,
        status: 'BLOCKED',
        httpStatus,
        html: '',
        reason: `Bị chặn truy cập (HTTP ${httpStatus}), cần kiểm thủ công`,
      };
    }

    if (httpStatus !== 200) {
      return {
        ok: false,
        status: 'HTTP_ERROR',
        httpStatus,
        html: '',
        reason: `Phản hồi HTTP không đạt 200 (nhận ${httpStatus ?? 'không xác định'})`,
      };
    }

    const html = typeof response.text === 'function' ? await response.text() : '';
    if (isCaptchaChallengeHtml(html)) {
      return {
        ok: false,
        status: 'BLOCKED',
        httpStatus: 200,
        html: '',
        reason: 'Phát hiện trang chặn xác minh hoặc CAPTCHA, cần kiểm thủ công',
      };
    }

    return {
      ok: true,
      status: 'OK',
      httpStatus: 200,
      html,
      reason: null,
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'TIMEOUT',
        httpStatus: null,
        html: '',
        reason: `Quá thời gian chờ (${effectiveTimeout} ms)`,
      };
    }
    return {
      ok: false,
      status: 'FETCH_ERROR',
      httpStatus: null,
      html: '',
      reason: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function computeExitCode(report) {
  if (!report || typeof report !== 'object') return 0;
  const loiTaiCount = Array.isArray(report.loi_tai) ? report.loi_tai.length : 0;
  const doiNoiDungCount = Array.isArray(report.doi_noi_dung) ? report.doi_noi_dung.length : 0;
  return loiTaiCount > 0 || doiNoiDungCount > 0 ? 1 : 0;
}

function escapeMdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function renderMarkdownReport(report) {
  const safe = report && typeof report === 'object' ? report : {};
  const thang = safe.thang ?? 'chưa xác định';
  const thoiDiem = safe.thoi_diem_chay ?? 'chưa xác định';
  const gianCach = Number.isFinite(safe.gian_cach_ms) ? safe.gian_cach_ms : MIN_DELAY_MS;
  const tongNguon = Number.isFinite(safe.tong_nguon) ? safe.tong_nguon : 0;
  const thanhCong = Number.isFinite(safe.thanh_cong) ? safe.thanh_cong : 0;
  const loiTai = Array.isArray(safe.loi_tai) ? safe.loi_tai : [];
  const doiNoiDung = Array.isArray(safe.doi_noi_dung) ? safe.doi_noi_dung : [];
  const lanDau = Array.isArray(safe.lan_dau) ? safe.lan_dau : [];
  const khongDoi = Array.isArray(safe.khong_doi) ? safe.khong_doi : [];
  const chiTiet = Array.isArray(safe.chi_tiet) ? safe.chi_tiet : [];
  const maThoat = computeExitCode({ loi_tai: loiTai, doi_noi_dung: doiNoiDung });

  const lines = [
    `# Biên bản rà soát điều khoản tháng ${thang} — B13_PHAP_LY`,
    '',
    `- Thời điểm chạy: ${thoiDiem}`,
    `- Giãn cách giữa các yêu cầu: ${gianCach} ms`,
    `- Kết luận mã thoát: ${maThoat} (${maThoat === 0 ? 'Đạt, không phát sinh lỗi tải hoặc thay đổi cần rà' : 'Cần rà soát do có nguồn lỗi tải hoặc thay đổi nội dung'})`,
    '',
    '## Tóm tắt kết quả',
    `- Tổng số nguồn: ${tongNguon}`,
    `- Tải thành công (HTTP 200): ${thanhCong}/${tongNguon}`,
    `- Lưu bản gốc lần đầu: ${lanDau.length}`,
    `- Không đổi so với tháng trước: ${khongDoi.length}`,
    `- Thay đổi nội dung cần rà: ${doiNoiDung.length}`,
    `- Lỗi tải hoặc bị chặn: ${loiTai.length}`,
    '',
    '## Chi tiết từng nguồn',
    '| ID | Tên nguồn | HTTP | Trạng thái | Bộ phận ảnh hưởng | Ghi chú |',
    '|---|---|---|---|---|---|',
  ];

  if (chiTiet.length === 0) {
    lines.push('| - | Không có nguồn nào được kiểm tra | - | - | - | - |');
  } else {
    for (const item of chiTiet) {
      const boPhan = Array.isArray(item?.bo_phan_anh_huong)
        ? item.bo_phan_anh_huong.join(', ')
        : '';
      const ghiChu = item?.ly_do ?? (item?.tep_diff ? `Diff: ${item.tep_diff}` : 'Bình thường');
      lines.push(
        `| ${escapeMdCell(item?.id)} | ${escapeMdCell(item?.ten)} | ${escapeMdCell(item?.http_status ?? '-')} | ${escapeMdCell(item?.trang_thai)} | ${escapeMdCell(boPhan)} | ${escapeMdCell(ghiChu)} |`
      );
    }
  }

  lines.push('', '## Nguồn thay đổi cần rà');
  if (doiNoiDung.length === 0) {
    lines.push('- Không có nguồn nào thay đổi nội dung so với tháng trước.');
  } else {
    for (const item of doiNoiDung) {
      const boPhan = Array.isArray(item?.bo_phan_anh_huong)
        ? item.bo_phan_anh_huong.join(', ')
        : '';
      const diffNote = item?.tep_diff ? ` | Tệp diff: \`${item.tep_diff}\`` : '';
      lines.push(
        `- \`${item?.id}\` (${item?.ten}): bộ phận ảnh hưởng ${boPhan}${diffNote}`
      );
    }
  }

  lines.push('', '## Nguồn lỗi tải hoặc bị chặn cần kiểm thủ công');
  if (loiTai.length === 0) {
    lines.push('- Không có nguồn nào gặp lỗi tải hoặc bị chặn.');
  } else {
    for (const item of loiTai) {
      lines.push(
        `- \`${item?.id}\` (${item?.url}): ${item?.trang_thai} (HTTP ${item?.http_status ?? 'không có'}) — ${item?.ly_do ?? 'Chưa rõ nguyên nhân'}`
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

async function readPreviousPolicyText(sourceDir, monthKey) {
  const prevKey = getPreviousMonthKey(monthKey);
  if (prevKey) {
    const prevPath = path.join(sourceDir, `${prevKey}.txt`);
    try {
      return await readFile(prevPath, 'utf8');
    } catch {
      // Thử tìm bản lưu gần nhất trước tháng hiện tại
    }
  }
  try {
    const entries = await readdir(sourceDir);
    const candidates = entries
      .filter((name) => /^\d{4}-(0[1-9]|1[0-2])\.txt$/.test(name) && name < `${monthKey}.txt`)
      .sort()
      .reverse();
    if (candidates.length > 0) {
      return await readFile(path.join(sourceDir, candidates[0]), 'utf8');
    }
  } catch {
    // Chưa có thư mục lưu cũ
  }
  return null;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runMonthlyCheck(options = {}) {
  const {
    configPath = path.resolve(process.cwd(), 'config', 'nguon-dieu-khoan.json'),
    outDir = path.resolve(process.cwd(), 'B13', 'dieu-khoan'),
    markdownReportPath = null,
    monthKey = getCurrentMonthKey(),
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    delayMs = MIN_DELAY_MS,
    sleepImpl = defaultSleep,
    nowImpl = () => new Date().toISOString(),
    writeConfig = true,
  } = options;

  const effectiveMonthKey =
    typeof monthKey === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey.trim())
      ? monthKey.trim()
      : getCurrentMonthKey();

  const rawConfig = await readFile(configPath, 'utf8');
  let parsedSources;
  try {
    parsedSources = JSON.parse(rawConfig);
  } catch (err) {
    throw new Error(
      `Không thể đọc JSON danh mục nguồn tại ${configPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!Array.isArray(parsedSources)) {
    throw new Error(`Tệp cấu hình ${configPath} phải chứa một mảng JSON`);
  }

  await mkdir(outDir, { recursive: true });

  const effectiveDelayMs = Math.max(
    MIN_DELAY_MS,
    Number.isFinite(delayMs) ? delayMs : MIN_DELAY_MS
  );
  const runTimestamp = nowImpl();

  const updatedSources = parsedSources.map((item) =>
    item && typeof item === 'object' && !Array.isArray(item) ? { ...item } : item
  );

  let thanhCong = 0;
  const loiTai = [];
  const doiNoiDung = [];
  const lanDau = [];
  const khongDoi = [];
  const chiTiet = [];

  for (let i = 0; i < updatedSources.length; i++) {
    if (i > 0) {
      await sleepImpl(effectiveDelayMs);
    }

    const entry = updatedSources[i];
    const id = entry?.id;
    const ten = entry?.ten ?? 'Chưa có tên';
    const url = entry?.url ?? '';
    const boPhan = Array.isArray(entry?.bo_phan_anh_huong) ? entry.bo_phan_anh_huong : [];

    if (!isValidSourceId(id)) {
      const errItem = {
        id: String(id ?? `nguon-${i + 1}`),
        ten,
        url,
        bo_phan_anh_huong: boPhan,
        trang_thai: 'INVALID_ID',
        http_status: null,
        ly_do: 'Mã id nguồn không hợp lệ',
      };
      loiTai.push(errItem);
      chiTiet.push({
        ...errItem,
        hash_cu: entry?.hash_thang_truoc ?? null,
        hash_moi: null,
        tep_van_ban: null,
        tep_diff: null,
      });
      continue;
    }

    const fetchRes = await fetchPolicyPage(url, timeoutMs, fetchImpl);
    if (!fetchRes.ok) {
      const errItem = {
        id,
        ten,
        url,
        bo_phan_anh_huong: boPhan,
        trang_thai: fetchRes.status,
        http_status: fetchRes.httpStatus,
        ly_do: fetchRes.reason,
      };
      loiTai.push(errItem);
      chiTiet.push({
        ...errItem,
        hash_cu: entry.hash_thang_truoc ?? null,
        hash_moi: null,
        tep_van_ban: null,
        tep_diff: null,
      });
      continue;
    }

    thanhCong += 1;
    const normalizedText = normalizeHtmlToText(fetchRes.html);
    const newHash = sha256Hex(normalizedText);
    const oldHash = entry.hash_thang_truoc ?? null;
    const changeState = comparePolicyHash(oldHash, newHash);

    const sourceDir = path.join(outDir, id);
    await mkdir(sourceDir, { recursive: true });
    const textPath = path.join(sourceDir, `${effectiveMonthKey}.txt`);
    let diffPath = null;

    if (changeState === 'DOI_NOI_DUNG') {
      const oldText = await readPreviousPolicyText(sourceDir, effectiveMonthKey);
      if (oldText !== null) {
        const diffContent = createLineDiff(oldText, normalizedText);
        if (diffContent.length > 0) {
          diffPath = path.join(sourceDir, `${effectiveMonthKey}.diff`);
          await writeFile(diffPath, `${diffContent}\n`, 'utf8');
        }
      }
    }

    await writeFile(textPath, `${normalizedText}\n`, 'utf8');

    entry.hash_thang_truoc = newHash;
    entry.lan_ra = runTimestamp;

    if (changeState === 'LAN_DAU') {
      lanDau.push({
        id,
        ten,
        url,
        bo_phan_anh_huong: boPhan,
        hash_moi: newHash,
        tep_van_ban: textPath,
      });
    } else if (changeState === 'KHONG_DOI') {
      khongDoi.push({
        id,
        ten,
        url,
        bo_phan_anh_huong: boPhan,
        hash_moi: newHash,
        tep_van_ban: textPath,
      });
    } else {
      doiNoiDung.push({
        id,
        ten,
        url,
        bo_phan_anh_huong: boPhan,
        hash_cu: oldHash,
        hash_moi: newHash,
        tep_van_ban: textPath,
        tep_diff: diffPath,
      });
    }

    chiTiet.push({
      id,
      ten,
      url,
      bo_phan_anh_huong: boPhan,
      trang_thai: changeState,
      http_status: 200,
      hash_cu: oldHash,
      hash_moi: newHash,
      tep_van_ban: textPath,
      tep_diff: diffPath,
      ly_do: null,
    });
  }

  const report = {
    thang: effectiveMonthKey,
    thoi_diem_chay: runTimestamp,
    gian_cach_ms: effectiveDelayMs,
    tong_nguon: updatedSources.length,
    thanh_cong: thanhCong,
    loi_tai: loiTai,
    doi_noi_dung: doiNoiDung,
    lan_dau: lanDau,
    khong_doi: khongDoi,
    can_ra: loiTai.length > 0 || doiNoiDung.length > 0,
    ma_thoat: computeExitCode({ loi_tai: loiTai, doi_noi_dung: doiNoiDung }),
    chi_tiet: chiTiet,
  };

  if (writeConfig) {
    await writeFile(configPath, `${JSON.stringify(updatedSources, null, 2)}\n`, 'utf8');
  }

  const jsonReportPath = path.join(outDir, `_bao-cao-${effectiveMonthKey}.json`);
  await writeFile(jsonReportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const resolvedMdPath =
    typeof markdownReportPath === 'string' && markdownReportPath.trim() !== ''
      ? markdownReportPath
      : path.join(outDir, `_bien-ban-${effectiveMonthKey}.md`);
  await mkdir(path.dirname(resolvedMdPath), { recursive: true });
  const markdown = renderMarkdownReport(report);
  await writeFile(resolvedMdPath, markdown, 'utf8');

  return {
    report,
    markdown,
    jsonReportPath,
    markdownReportPath: resolvedMdPath,
    sources: updatedSources,
  };
}

export function parseCliArgs(argv = []) {
  const args = Array.isArray(argv) ? argv : [];
  const opts = {
    configPath: path.resolve(process.cwd(), 'config', 'nguon-dieu-khoan.json'),
    outDir: path.resolve(process.cwd(), 'B13', 'dieu-khoan'),
    markdownReportPath: null,
    monthKey: getCurrentMonthKey(),
    delayMs: MIN_DELAY_MS,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    writeConfig: true,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--no-write-config') {
      opts.writeConfig = false;
    } else if (arg === '--config' && i + 1 < args.length) {
      opts.configPath = path.resolve(args[++i]);
    } else if (arg === '--out-dir' && i + 1 < args.length) {
      opts.outDir = path.resolve(args[++i]);
    } else if (arg === '--report-md' && i + 1 < args.length) {
      opts.markdownReportPath = path.resolve(args[++i]);
    } else if (arg === '--month' && i + 1 < args.length) {
      opts.monthKey = args[++i];
    } else if (arg === '--delay-ms' && i + 1 < args.length) {
      const val = Number(args[++i]);
      if (Number.isFinite(val)) opts.delayMs = Math.max(MIN_DELAY_MS, val);
    } else if (arg === '--timeout-ms' && i + 1 < args.length) {
      const val = Number(args[++i]);
      if (Number.isFinite(val) && val > 0) opts.timeoutMs = val;
    }
  }

  return opts;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    const selfPath = path.resolve(fileURLToPath(import.meta.url));
    const argPath = path.resolve(process.argv[1]);
    if (process.platform === 'win32') {
      return selfPath.toLowerCase() === argPath.toLowerCase();
    }
    return selfPath === argPath;
  } catch {
    return false;
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(
      [
        'Cách dùng: node scripts/b13-ra-dieu-khoan.mjs [tùy chọn]',
        '  --config <đường dẫn>      Đường dẫn tệp danh mục nguồn JSON (mặc định: config/nguon-dieu-khoan.json)',
        '  --out-dir <thư mục>       Thư mục lưu bản chuẩn hóa, diff và báo cáo JSON (mặc định: B13/dieu-khoan)',
        '  --report-md <đường dẫn>   Đường dẫn xuất biên bản Markdown',
        '  --month <YYYY-MM>         Tháng rà soát (mặc định: tháng hiện tại)',
        '  --delay-ms <ms>           Giãn cách giữa các yêu cầu, tối thiểu 1500 ms',
        '  --timeout-ms <ms>         Thời gian chờ mỗi yêu cầu HTTP (mặc định: 20000 ms)',
        '  --no-write-config         Không ghi đè hash mới vào tệp cấu hình nguồn',
        '',
      ].join('\n')
    );
    return;
  }

  try {
    const { report, jsonReportPath, markdownReportPath } = await runMonthlyCheck(opts);
    process.stdout.write(
      `${JSON.stringify(
        {
          thang: report.thang,
          tong_nguon: report.tong_nguon,
          thanh_cong: report.thanh_cong,
          lan_dau: report.lan_dau.length,
          khong_doi: report.khong_doi.length,
          doi_noi_dung: report.doi_noi_dung.length,
          loi_tai: report.loi_tai.length,
          ma_thoat: report.ma_thoat,
          json_report: jsonReportPath,
          markdown_report: markdownReportPath,
        },
        null,
        2
      )}\n`
    );
    process.exitCode = report.ma_thoat;
  } catch (err) {
    process.stderr.write(
      `Lỗi chạy b13-ra-dieu-khoan: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exitCode = 1;
  }
}

if (isDirectRun()) {
  await main();
}
