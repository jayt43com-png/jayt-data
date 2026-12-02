// B14_DO_LUONG: Bo gom lo va ghi su kien pheu vao SQLite / Cloudflare D1
// Node.js >= 20, khong phu thuoc goi npm ngoai, tuong thich Cloudflare Workers.

export const MAX_WRITES_PER_1000_EVENTS = 50;
export const MAX_PARAMS_PER_STATEMENT = 100;
export const PARAMS_PER_FUNNEL_ROW = 9;
export const DEFAULT_ROWS_PER_STATEMENT = 10;

// Dung 12 gia tri `from` hop le theo pham vi de bai (12 nguon vao chinh tu tu-dien-tham-so.md)
export const VALID_FROM_LIST = Object.freeze([
  'telegram',
  'zalo',
  'fb',
  'seo',
  'seo_q',
  'qr',
  'clb',
  'vp',
  'ref',
  'bot',
  'google',
  'truc_tiep',
]);

export const VALID_FROM_SET = new Set(VALID_FROM_LIST);

export const FROM_ALIASES = Object.freeze({
  tele: 'telegram',
  tg: 'telegram',
  facebook: 'fb',
  zl: 'zalo',
});

export const VALID_B_SET = new Set([
  'sang',
  'trua',
  'toi',
  't6',
  'cn',
  'hero',
  'ke_mon',
  've_ma',
  'an_choi',
  'phim',
  'tim_kiem',
  'tu_do',
  'canh_gia',
  'hoi_jayt',
  'gui_ban',
  'qr_ban',
  'qr_quan',
  'bot_goi_y',
  'bot_ma',
  'ref_link',
  'khac',
  'qa',
]);

export const EVENT_TO_STEP = Object.freeze({
  xem_kenh: 1,
  hien_thi_google: 1,
  phien_vao: 2,
  xem_chi_tiet: 3,
  xem_gia_cuoi: 3,
  chep_ma: 3,
  mo_uu_dai_app: 3,
  go_click: 4,
  tin_nhan_bot: 5,
  hoi_jayt: 5,
  quay_lai_7n: 6,
  bat_canh_gia: 6,
  luu_tu: 6,
  bam_gui_ban: 7,
  gioi_thieu_hop_le: 7,
});

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const POS_RE = /^\d{1,2}$/;
const GOOGLE_HOST_RE = /(^|\.)google\.(com(\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/i;

function isGoogleReferer(referer) {
  if (typeof referer !== 'string' || !referer.trim()) {
    return false;
  }
  try {
    const parsed = new URL(referer.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return GOOGLE_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Dinh dang moc thoi gian thanh chuoi YYYY-MM-DD theo gio Viet Nam (UTC+7).
 */
export function formatNgayVN(date = new Date()) {
  const ms = date instanceof Date ? date.getTime() : Number(date);
  if (!Number.isFinite(ms)) {
    throw new RangeError('Thoi diem ngay khong hop le');
  }
  const vn = new Date(ms + VN_OFFSET_MS);
  const year = vn.getUTCFullYear();
  const month = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vn.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Kiem tra chuoi ngay YYYY-MM-DD hop le tren lich duong.
 */
export function isValidNgay(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Chuan hoa tham so `from`: chi tra ve 1 trong 12 gia tri hop le, nguoc lai tra ve null.
 */
export function normalizeFrom(rawFrom, options = {}) {
  const allowAliases = options.allowAliases !== false;
  const inferFromReferer = Boolean(options.inferFromReferer);

  if (rawFrom === null || rawFrom === undefined) {
    if (!inferFromReferer) {
      return null;
    }
    return isGoogleReferer(options.referer) ? 'google' : 'truc_tiep';
  }

  if (typeof rawFrom !== 'string') {
    return null;
  }

  const trimmed = rawFrom.trim().toLowerCase();
  if (!trimmed) {
    if (!inferFromReferer) {
      return null;
    }
    return isGoogleReferer(options.referer) ? 'google' : 'truc_tiep';
  }

  const mapped =
    allowAliases && Object.prototype.hasOwnProperty.call(FROM_ALIASES, trimmed)
      ? FROM_ALIASES[trimmed]
      : trimmed;

  return VALID_FROM_SET.has(mapped) ? mapped : null;
}

/**
 * Chuan hoa tham so `b` (khoi / khung gio); gia tri khong hop le dua ve 'khac'.
 */
export function normalizeBlock(rawB) {
  if (typeof rawB !== 'string') {
    return 'khac';
  }
  const cleaned = rawB.trim().toLowerCase();
  return VALID_B_SET.has(cleaned) ? cleaned : 'khac';
}

/**
 * Chuan hoa tham so `p` (vi tri 0..99); gia tri ngoai mien hoac sai kieu dua ve 0.
 */
export function normalizePosition(rawP) {
  if (typeof rawP === 'number') {
    return Number.isInteger(rawP) && rawP >= 0 && rawP <= 99 ? rawP : 0;
  }
  if (typeof rawP === 'string') {
    const trimmed = rawP.trim();
    if (POS_RE.test(trimmed)) {
      return Number.parseInt(trimmed, 10);
    }
  }
  return 0;
}

/**
 * Chuan hoa co chia se cheo kenh `ref_share` ve 0 hoac 1.
 */
export function normalizeRefShare(rawRefShare) {
  if (rawRefShare === 1 || rawRefShare === true || rawRefShare === '1') {
    return 1;
  }
  return 0;
}

/**
 * Xac thuc va chuan hoa 1 su kien pheu truoc khi gom lo.
 */
export function normalizeEvent(rawEvent, options = {}) {
  if (!rawEvent || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
    return { ok: false, reason: 'su_kien_khong_phai_doi_tuong' };
  }

  const rawFrom = rawEvent.from !== undefined ? rawEvent.from : rawEvent.from_kenh;
  const fromKenh = normalizeFrom(rawFrom, {
    allowAliases: options.allowAliases !== false,
    inferFromReferer: Boolean(options.inferFromReferer),
    referer: rawEvent.referer ?? options.referer,
  });
  if (!fromKenh) {
    return { ok: false, reason: 'from_khong_hop_le' };
  }

  if (typeof rawEvent.su_kien !== 'string') {
    return { ok: false, reason: 'su_kien_khong_hop_le' };
  }
  const suKien = rawEvent.su_kien.trim().toLowerCase();
  const expectedBuoc = Object.prototype.hasOwnProperty.call(EVENT_TO_STEP, suKien)
    ? EVENT_TO_STEP[suKien]
    : null;
  if (!expectedBuoc) {
    return { ok: false, reason: 'su_kien_khong_hop_le' };
  }

  if (rawEvent.buoc !== undefined && rawEvent.buoc !== null) {
    if (!Number.isInteger(rawEvent.buoc) || rawEvent.buoc !== expectedBuoc) {
      return { ok: false, reason: 'buoc_khong_khop_su_kien' };
    }
  }

  let ngay;
  if (rawEvent.ngay === undefined || rawEvent.ngay === null) {
    if (options.defaultNgay !== undefined && options.defaultNgay !== null) {
      if (!isValidNgay(options.defaultNgay)) {
        return { ok: false, reason: 'ngay_khong_hop_le' };
      }
      ngay = options.defaultNgay;
    } else {
      ngay = formatNgayVN(options.now ?? new Date());
    }
  } else if (isValidNgay(rawEvent.ngay)) {
    ngay = rawEvent.ngay;
  } else {
    return { ok: false, reason: 'ngay_khong_hop_le' };
  }

  let tyLeMau = 1;
  if (rawEvent.ty_le_mau !== undefined && rawEvent.ty_le_mau !== null) {
    if (
      typeof rawEvent.ty_le_mau !== 'number' ||
      !Number.isFinite(rawEvent.ty_le_mau) ||
      rawEvent.ty_le_mau <= 0 ||
      rawEvent.ty_le_mau > 1
    ) {
      return { ok: false, reason: 'ty_le_mau_khong_hop_le' };
    }
    tyLeMau = Math.round(rawEvent.ty_le_mau * 10000) / 10000;
    if (tyLeMau <= 0 || tyLeMau > 1) {
      return { ok: false, reason: 'ty_le_mau_khong_hop_le' };
    }
  }

  let dem = 1;
  if (rawEvent.dem !== undefined && rawEvent.dem !== null) {
    if (
      typeof rawEvent.dem !== 'number' ||
      !Number.isInteger(rawEvent.dem) ||
      rawEvent.dem <= 0
    ) {
      return { ok: false, reason: 'dem_khong_hop_le' };
    }
    dem = rawEvent.dem;
  }

  return {
    ok: true,
    value: {
      ngay,
      buoc: expectedBuoc,
      su_kien: suKien,
      from_kenh: fromKenh,
      b: normalizeBlock(rawEvent.b),
      p: normalizePosition(rawEvent.p),
      ref_share: normalizeRefShare(rawEvent.ref_share),
      ty_le_mau: tyLeMau,
      dem,
    },
  };
}

function buildRowKey(row) {
  return [
    row.ngay,
    row.buoc,
    row.su_kien,
    row.from_kenh,
    row.b,
    row.p,
    row.ref_share,
    row.ty_le_mau,
  ].join('|');
}

/**
 * Gom danh sach su kien theo khoa chinh `funnel_daily` va cong don `dem`.
 */
export function aggregateFunnelEvents(events, options = {}) {
  const buckets = new Map();
  const rejected = [];
  let acceptedCount = 0;
  let totalDem = 0;

  if (!events || typeof events[Symbol.iterator] !== 'function' || typeof events === 'string') {
    return { rows: [], acceptedCount: 0, totalDem: 0, rejected };
  }

  let index = 0;
  for (const item of events) {
    const res = normalizeEvent(item, options);
    if (!res.ok) {
      rejected.push({ index, reason: res.reason });
      index += 1;
      continue;
    }

    const row = res.value;
    const key = buildRowKey(row);
    const existing = buckets.get(key);
    if (existing) {
      existing.dem += row.dem;
    } else {
      buckets.set(key, { ...row });
    }
    acceptedCount += 1;
    totalDem += row.dem;
    index += 1;
  }

  return {
    rows: Array.from(buckets.values()),
    acceptedCount,
    totalDem,
    rejected,
  };
}

/**
 * Tao danh sach cau lenh UPSERT voi prepared bindings (?1..?N), khong noi chuoi du lieu vao SQL.
 */
export function buildFunnelUpsertStatements(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }

  const maxSafeRows = Math.floor(MAX_PARAMS_PER_STATEMENT / PARAMS_PER_FUNNEL_ROW);
  const rowsPerStatement = options.rowsPerStatement ?? DEFAULT_ROWS_PER_STATEMENT;
  if (
    !Number.isInteger(rowsPerStatement) ||
    rowsPerStatement < 1 ||
    rowsPerStatement > maxSafeRows
  ) {
    throw new RangeError(`rowsPerStatement phai la so nguyen trong khoang 1..${maxSafeRows}`);
  }

  const statements = [];
  for (let i = 0; i < rows.length; i += rowsPerStatement) {
    const chunk = rows.slice(i, i + rowsPerStatement);
    const valueTuples = [];
    const params = [];

    for (let idx = 0; idx < chunk.length; idx += 1) {
      const row = chunk[idx];
      const base = idx * PARAMS_PER_FUNNEL_ROW;
      valueTuples.push(
        `(?${base + 1}, ?${base + 2}, ?${base + 3}, ?${base + 4}, ?${base + 5}, ?${base + 6}, ?${base + 7}, ?${base + 8}, ?${base + 9}, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
      );
      params.push(
        row.ngay,
        row.buoc,
        row.su_kien,
        row.from_kenh,
        row.b,
        row.p,
        row.ref_share,
        row.ty_le_mau,
        row.dem
      );
    }

    const sql = [
      'INSERT INTO funnel_daily (',
      '  ngay, buoc, su_kien, from_kenh, b, p, ref_share, ty_le_mau, dem, cap_nhat_at',
      ')',
      'VALUES',
      `  ${valueTuples.join(',\n  ')}`,
      'ON CONFLICT (ngay, buoc, su_kien, from_kenh, b, p, ref_share, ty_le_mau)',
      'DO UPDATE SET',
      '  dem = funnel_daily.dem + excluded.dem,',
      '  cap_nhat_at = excluded.cap_nhat_at',
    ].join('\n');

    statements.push({
      sql,
      params,
      rowCount: chunk.length,
    });
  }

  return statements;
}

function assertDbAdapter(db) {
  if (!db || typeof db.prepare !== 'function') {
    throw new TypeError('Ket noi co so du lieu phai co phuong thuc prepare(sql)');
  }
}

async function executeStatements(db, statements) {
  const prepared = statements.map((st) => db.prepare(st.sql).bind(...st.params));
  if (typeof db.batch === 'function') {
    await db.batch(prepared);
    return;
  }
  for (const stmt of prepared) {
    await stmt.run();
  }
}

/**
 * Gom lo va ghi danh sach su kien vao `funnel_daily` qua prepared bindings.
 */
export async function writeFunnelEvents(db, events, options = {}) {
  assertDbAdapter(db);

  const maxWritesPerThousand =
    options.maxWritesPerThousand ?? MAX_WRITES_PER_1000_EVENTS;
  const { rows, acceptedCount, totalDem, rejected } = aggregateFunnelEvents(
    events,
    options
  );
  const budgetLimit =
    Math.ceil(Math.max(acceptedCount, 1) / 1000) * maxWritesPerThousand;

  if (rows.length === 0) {
    return {
      writeCount: 0,
      rowCount: 0,
      acceptedCount: 0,
      totalDem: 0,
      rejected,
      budgetLimit,
      withinBudget: true,
    };
  }

  const statements = buildFunnelUpsertStatements(rows, options);
  const withinBudget = statements.length <= budgetLimit;
  if (options.enforceBudget && !withinBudget) {
    throw new RangeError(
      `Vuot tran ghi D1: ${statements.length} lenh > gioi han ${budgetLimit}`
    );
  }

  await executeStatements(db, statements);

  return {
    writeCount: statements.length,
    rowCount: rows.length,
    acceptedCount,
    totalDem,
    rejected,
    budgetLimit,
    withinBudget,
  };
}

/**
 * Tao bo dem gom lo theo phien/dot; chi xoa bo dem sau khi DB ghi thanh cong.
 */
export function createBatchWriter(db, options = {}) {
  assertDbAdapter(db);

  const buffer = new Map();
  let acceptedCount = 0;
  let totalDem = 0;
  let rejected = [];

  function push(rawEvent) {
    const res = normalizeEvent(rawEvent, options);
    if (!res.ok) {
      rejected.push({ reason: res.reason });
      return res;
    }

    const row = res.value;
    const key = buildRowKey(row);
    const existing = buffer.get(key);
    if (existing) {
      existing.dem += row.dem;
    } else {
      buffer.set(key, { ...row });
    }
    acceptedCount += 1;
    totalDem += row.dem;
    return res;
  }

  function pushMany(events) {
    if (!events || typeof events[Symbol.iterator] !== 'function' || typeof events === 'string') {
      return { accepted: 0, rejected: 0 };
    }
    let accepted = 0;
    let failed = 0;
    for (const item of events) {
      const res = push(item);
      if (res.ok) {
        accepted += 1;
      } else {
        failed += 1;
      }
    }
    return { accepted, rejected: failed };
  }

  async function flush() {
    const maxWritesPerThousand =
      options.maxWritesPerThousand ?? MAX_WRITES_PER_1000_EVENTS;
    const rows = Array.from(buffer.values());
    const budgetLimit =
      Math.ceil(Math.max(acceptedCount, 1) / 1000) * maxWritesPerThousand;

    if (rows.length === 0) {
      const currentRejected = rejected;
      rejected = [];
      return {
        writeCount: 0,
        rowCount: 0,
        acceptedCount: 0,
        totalDem: 0,
        rejected: currentRejected,
        budgetLimit,
        withinBudget: true,
      };
    }

    const statements = buildFunnelUpsertStatements(rows, options);
    const withinBudget = statements.length <= budgetLimit;
    if (options.enforceBudget && !withinBudget) {
      throw new RangeError(
        `Vuot tran ghi D1: ${statements.length} lenh > gioi han ${budgetLimit}`
      );
    }

    // Khong xoa buffer truoc khi DB ghi thanh cong de tranh mat du lieu khi loi mang/DB
    await executeStatements(db, statements);

    const summary = {
      writeCount: statements.length,
      rowCount: rows.length,
      acceptedCount,
      totalDem,
      rejected,
      budgetLimit,
      withinBudget,
    };

    buffer.clear();
    acceptedCount = 0;
    totalDem = 0;
    rejected = [];

    return summary;
  }

  return {
    push,
    pushMany,
    flush,
    pendingEventCount: () => acceptedCount,
    pendingRowCount: () => buffer.size,
  };
}
