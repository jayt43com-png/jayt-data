#!/usr/bin/env node
// scripts/migrate-venues-76.mjs
// Ham thuan + CLI chuyen doi du lieu 76 quan Da Nang cu sang cau truc D1 (0001_b8_venues.sql).
// Khong phu thuoc goi npm ngoai (Node.js >= 20). Ho tro --dry-run.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const ALLOWED_LOAI = new Set(['an_uong', 'ca_phe', 'an_vat', 'nhau', 'khac']);
export const ALLOWED_MUC_GIA = new Set(['binh_dan', 'tam_trung', 'cao']);
export const ALLOWED_TRANG_THAI = new Set([
  'hoat_dong',
  'cho_duyet',
  'an_tam_thoi',
  'an_bao_sai',
  'da_dong_cua',
]);
export const ALLOWED_DISH_SOURCES = new Set(['thuc_don_chup', 'quan_gui']);
export const ALLOWED_PHOTO_SOURCES = new Set([
  'quan_gui',
  'tu_chup',
  'commons',
  'fanpage_dong_y',
]);
export const ALLOWED_REPORT_LOAI = new Set(['sai_gio', 'dong_cua', 'sai_gia', 'anh_sai']);
export const ALLOWED_REPORT_XU_LY = new Set([
  'mo',
  'dang_kiem',
  'da_sua',
  'da_an',
  'xac_minh_quan',
  'khong_hop_le',
]);
export const ALLOWED_REPORT_XAC_MINH = new Set(['quan', 'ctv', 'chu_tich', 'places']);

export const DA_NANG_BOUNDS = Object.freeze({
  minLat: 15.8,
  maxLat: 16.3,
  minLng: 107.8,
  maxLng: 108.5,
});

const DAY_MS = 24 * 60 * 60 * 1000;

function cleanStr(val) {
  if (typeof val !== 'string') return '';
  return val.trim();
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function shortHash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
}

export function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

export function isValidDaNangCoords(lat, lng) {
  const nLat = toFiniteNumber(lat);
  const nLng = toFiniteNumber(lng);
  if (nLat === null || nLng === null) return false;
  return (
    nLat >= DA_NANG_BOUNDS.minLat &&
    nLat <= DA_NANG_BOUNDS.maxLat &&
    nLng >= DA_NANG_BOUNDS.minLng &&
    nLng <= DA_NANG_BOUNDS.maxLng
  );
}

export function parseHHMM(hhmm) {
  if (typeof hhmm !== 'string' || !/^\d{4}$/.test(hhmm)) return null;
  const hh = Number(hhmm.slice(0, 2));
  const mm = Number(hhmm.slice(2, 4));
  if (hh === 24 && mm === 0) return 1440;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function isAlwaysOpenPeriod(period) {
  return Boolean(
    period &&
      typeof period === 'object' &&
      period.open &&
      typeof period.open === 'object' &&
      period.open.day === 0 &&
      period.open.time === '0000' &&
      (period.close === undefined || period.close === null)
  );
}

export function isValidPeriod(period) {
  if (!period || typeof period !== 'object' || !period.open || typeof period.open !== 'object') {
    return false;
  }
  if (isAlwaysOpenPeriod(period)) return true;
  if (!period.close || typeof period.close !== 'object') return false;
  const d1 = period.open.day;
  const d2 = period.close.day;
  const t1 = parseHHMM(period.open.time);
  const t2 = parseHHMM(period.close.time);
  if (!Number.isInteger(d1) || d1 < 0 || d1 > 6) return false;
  if (!Number.isInteger(d2) || d2 < 0 || d2 > 6) return false;
  if (t1 === null || t2 === null) return false;
  // Khong chap nhan ca cung ngay ma gio dong <= gio mo (sai khuon Google)
  if (d1 === d2 && t2 <= t1) return false;
  return true;
}

export function validatePeriods(rawPeriods) {
  if (rawPeriods === null || rawPeriods === undefined || rawPeriods === '') {
    return { valid: false, provided: false, periods: null, periodsJson: null, reason: 'missing' };
  }

  let parsed = rawPeriods;
  if (typeof rawPeriods === 'string') {
    try {
      parsed = JSON.parse(rawPeriods);
    } catch {
      return {
        valid: false,
        provided: true,
        periods: null,
        periodsJson: null,
        reason: 'invalid_json',
      };
    }
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return {
      valid: false,
      provided: true,
      periods: null,
      periodsJson: null,
      reason: 'empty_or_not_array',
    };
  }

  const normalized = [];
  for (const p of parsed) {
    if (!isValidPeriod(p)) {
      return {
        valid: false,
        provided: true,
        periods: null,
        periodsJson: null,
        reason: 'invalid_period_entry',
      };
    }
    if (isAlwaysOpenPeriod(p)) {
      normalized.push({ open: { day: 0, time: '0000' } });
    } else {
      normalized.push({
        open: { day: p.open.day, time: p.open.time },
        close: { day: p.close.day, time: p.close.time },
      });
    }
  }

  return {
    valid: true,
    provided: true,
    periods: normalized,
    periodsJson: JSON.stringify(normalized),
    reason: null,
  };
}

export function validateNgoaiLe(rawNgoaiLe) {
  if (rawNgoaiLe === null || rawNgoaiLe === undefined || rawNgoaiLe === '') {
    return { valid: true, provided: false, ngoaiLe: null, ngoaiLeJson: null, reason: null };
  }

  let parsed = rawNgoaiLe;
  if (typeof rawNgoaiLe === 'string') {
    try {
      parsed = JSON.parse(rawNgoaiLe);
    } catch {
      return {
        valid: false,
        provided: true,
        ngoaiLe: null,
        ngoaiLeJson: null,
        reason: 'invalid_json',
      };
    }
  }

  if (!Array.isArray(parsed)) {
    return {
      valid: false,
      provided: true,
      ngoaiLe: null,
      ngoaiLeJson: null,
      reason: 'not_array',
    };
  }

  const normalized = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || !isValidIsoDate(item.ngay)) {
      return {
        valid: false,
        provided: true,
        ngoaiLe: null,
        ngoaiLeJson: null,
        reason: 'invalid_exception_date',
      };
    }
    if (item.dong_cua === true) {
      normalized.push({
        ngay: item.ngay,
        dong_cua: true,
        ...(cleanStr(item.ly_do) ? { ly_do: cleanStr(item.ly_do) } : {}),
      });
      continue;
    }
    if (!Array.isArray(item.khung_gio) || item.khung_gio.length === 0) {
      return {
        valid: false,
        provided: true,
        ngoaiLe: null,
        ngoaiLeJson: null,
        reason: 'invalid_exception_slots',
      };
    }
    const slots = [];
    for (const slot of item.khung_gio) {
      if (!slot || typeof slot !== 'object') {
        return {
          valid: false,
          provided: true,
          ngoaiLe: null,
          ngoaiLeJson: null,
          reason: 'invalid_exception_slot',
        };
      }
      const m1 = parseHHMM(slot.mo);
      const m2 = parseHHMM(slot.dong);
      if (m1 === null || m2 === null || m1 === m2) {
        return {
          valid: false,
          provided: true,
          ngoaiLe: null,
          ngoaiLeJson: null,
          reason: 'invalid_exception_time',
        };
      }
      slots.push({ mo: slot.mo, dong: slot.dong });
    }
    normalized.push({
      ngay: item.ngay,
      dong_cua: false,
      khung_gio: slots,
      ...(cleanStr(item.ly_do) ? { ly_do: cleanStr(item.ly_do) } : {}),
    });
  }

  return {
    valid: true,
    provided: true,
    ngoaiLe: normalized,
    ngoaiLeJson: JSON.stringify(normalized),
    reason: null,
  };
}

export function isCheckedWithin90Days(lanKiem, now = new Date()) {
  if (!lanKiem || typeof lanKiem !== 'string') return false;
  const d = new Date(lanKiem);
  if (Number.isNaN(d.getTime())) return false;
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) return false;
  const diff = nowDate.getTime() - d.getTime();
  return diff >= 0 && diff <= 90 * DAY_MS;
}

export function hasValidPhotoEvidenceFields(photo) {
  if (!photo || typeof photo !== 'object') return false;
  return (
    Boolean(cleanStr(photo.path_r2)) &&
    ALLOWED_PHOTO_SOURCES.has(cleanStr(photo.nguon)) &&
    Boolean(cleanStr(photo.tac_gia)) &&
    Boolean(cleanStr(photo.giay_phep)) &&
    Boolean(cleanStr(photo.bang_chung_path))
  );
}

/**
 * Tinh du_chuan theo du 6 dieu kien B8:
 * 1. >= 1 anh da_duyet du bang chung nguon
 * 2. periods_json hop le
 * 3. >= 3 mon co gia_vnd > 0
 * 4. co quan va lat/lng trong vung Da Nang
 * 5. lan_kiem trong 90 ngay gan nhat
 * 6. 0 phieu bao sai dang o trang thai mo/dang_kiem
 */
export function recomputeDuChuan(venue, { photos = [], dishes = [], reports = [], now = new Date() } = {}) {
  const missing = [];
  const validPhotos = (Array.isArray(photos) ? photos : []).filter(
    (p) => p && p.trang_thai === 'da_duyet' && hasValidPhotoEvidenceFields(p)
  );
  if (validPhotos.length < 1) missing.push('thieu_anh_hop_le');

  const periodsCheck = validatePeriods(venue?.periods_json);
  if (!periodsCheck.valid) missing.push('thieu_periods');

  const pricedDishes = (Array.isArray(dishes) ? dishes : []).filter(
    (d) => d && cleanStr(d.ten_mon) && Number.isInteger(d.gia_vnd) && d.gia_vnd > 0
  );
  if (pricedDishes.length < 3) missing.push('duoi_3_mon_co_gia');

  if (!cleanStr(venue?.quan) || !isValidDaNangCoords(venue?.lat, venue?.lng)) {
    missing.push('thieu_quan_hoac_toa_do');
  }

  if (!isCheckedWithin90Days(venue?.lan_kiem, now)) {
    missing.push('qua_han_kiem_90_ngay');
  }

  const openReports = (Array.isArray(reports) ? reports : []).filter(
    (r) => r && (r.xu_ly === 'mo' || r.xu_ly === 'dang_kiem')
  );
  if (openReports.length > 0) missing.push('con_phieu_bao_sai_mo');

  return {
    du_chuan: missing.length === 0 ? 1 : 0,
    missing,
  };
}

function createEvidenceChecker({ evidenceDir = null, repoRoot = null, fileExists = null } = {}) {
  if (typeof fileExists === 'function') {
    return (bangChungPath, photo) => Boolean(fileExists(bangChungPath, photo));
  }
  if (!evidenceDir && !repoRoot) {
    return null;
  }
  return (bangChungPath) => {
    const trimmed = cleanStr(bangChungPath);
    if (!trimmed) return false;
    const candidates = [];
    if (path.isAbsolute(trimmed)) {
      candidates.push(trimmed);
    } else {
      if (evidenceDir) candidates.push(path.resolve(evidenceDir, trimmed));
      if (repoRoot) candidates.push(path.resolve(repoRoot, trimmed));
    }
    return candidates.some((candidate) => fs.existsSync(candidate));
  };
}

function normalizeInputCollections(rawInput) {
  if (!rawInput) {
    return { rawVenues: [], extraDishes: [], extraPhotos: [], extraReports: [] };
  }
  if (Array.isArray(rawInput)) {
    return { rawVenues: rawInput, extraDishes: [], extraPhotos: [], extraReports: [] };
  }
  if (typeof rawInput === 'object') {
    const rawVenues = Array.isArray(rawInput.venues) ? rawInput.venues : [];
    const extraDishes = Array.isArray(rawInput.venue_dishes) ? rawInput.venue_dishes : [];
    const extraPhotos = Array.isArray(rawInput.venue_photos) ? rawInput.venue_photos : [];
    const extraReports = Array.isArray(rawInput.venue_reports) ? rawInput.venue_reports : [];
    return { rawVenues, extraDishes, extraPhotos, extraReports };
  }
  return { rawVenues: [], extraDishes: [], extraPhotos: [], extraReports: [] };
}

function collectVenuePhotosRaw(rawVenue, externalPhotos) {
  const list = [];
  if (Array.isArray(rawVenue.photos)) list.push(...rawVenue.photos);
  if (Array.isArray(rawVenue.venue_photos)) list.push(...rawVenue.venue_photos);
  if (rawVenue.photo && typeof rawVenue.photo === 'object') list.push(rawVenue.photo);
  if (Array.isArray(externalPhotos)) list.push(...externalPhotos);
  return list;
}

function collectVenueDishesRaw(rawVenue, externalDishes) {
  const list = [];
  if (Array.isArray(rawVenue.dishes)) list.push(...rawVenue.dishes);
  if (Array.isArray(rawVenue.venue_dishes)) list.push(...rawVenue.venue_dishes);
  if (Array.isArray(externalDishes)) list.push(...externalDishes);
  return list;
}

function collectVenueReportsRaw(rawVenue, externalReports) {
  const list = [];
  if (Array.isArray(rawVenue.reports)) list.push(...rawVenue.reports);
  if (Array.isArray(rawVenue.venue_reports)) list.push(...rawVenue.venue_reports);
  if (Array.isArray(externalReports)) list.push(...externalReports);
  return list;
}

/**
 * Ham thuan chuyen doi danh sach quan cu sang cau truc 4 bang D1.
 * @param {Array|object|null|undefined} rawInput
 * @param {object} [options]
 */
export function migrateLegacyVenues(rawInput, options = {}) {
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const validNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = validNow.toISOString().slice(0, 10);
  const evaluateDuChuan = options.evaluateDuChuan !== false;
  const autoActivate = options.autoActivate === true;
  const evidenceChecker = createEvidenceChecker(options);

  const { rawVenues, extraDishes, extraPhotos, extraReports } = normalizeInputCollections(rawInput);

  const dishesByVenueId = new Map();
  for (const d of extraDishes) {
    const vid = cleanStr(d?.venue_id);
    if (!vid) continue;
    const arr = dishesByVenueId.get(vid) || [];
    arr.push(d);
    dishesByVenueId.set(vid, arr);
  }

  const photosByVenueId = new Map();
  for (const p of extraPhotos) {
    const vid = cleanStr(p?.venue_id);
    if (!vid) continue;
    const arr = photosByVenueId.get(vid) || [];
    arr.push(p);
    photosByVenueId.set(vid, arr);
  }

  const reportsByVenueId = new Map();
  for (const r of extraReports) {
    const vid = cleanStr(r?.venue_id);
    if (!vid) continue;
    const arr = reportsByVenueId.get(vid) || [];
    arr.push(r);
    reportsByVenueId.set(vid, arr);
  }

  const venues = [];
  const venue_dishes = [];
  const venue_photos = [];
  const venue_reports = [];
  const photoQueue = [];
  const warnings = [];
  const errors = [];
  const duChuanReport = {};

  const seenVenueIds = new Set();
  const seenPlaceIds = new Set();
  const seenPhotoIds = new Set();
  const phashToVenueIds = new Map();

  let duplicatesSkipped = 0;
  let invalidVenuesSkipped = 0;
  let venuesWithSourcedPhotoInput = 0;
  let venuesWithSourcedPhotoPreserved = 0;
  let sourcedPhotosExpected = 0;
  let sourcedPhotosPreserved = 0;

  for (let idx = 0; idx < rawVenues.length; idx += 1) {
    const raw = rawVenues[idx];
    if (!raw || typeof raw !== 'object') {
      invalidVenuesSkipped += 1;
      errors.push({
        index: idx,
        venue_id: null,
        code: 'INVALID_VENUE_RECORD',
        message: 'Bản ghi quán rỗng hoặc không phải đối tượng hợp lệ',
      });
      continue;
    }

    const id = cleanStr(raw.id);
    if (!id) {
      invalidVenuesSkipped += 1;
      errors.push({
        index: idx,
        venue_id: null,
        code: 'MISSING_VENUE_ID',
        message: 'Thiếu mã quán (id)',
      });
      continue;
    }

    if (seenVenueIds.has(id)) {
      duplicatesSkipped += 1;
      warnings.push({
        venue_id: id,
        code: 'DUPLICATE_VENUE_ID',
        message: `Bỏ qua quán trùng mã id: ${id}`,
      });
      continue;
    }

    const ten = cleanStr(raw.ten);
    const quan = cleanStr(raw.quan);
    const diaChi = cleanStr(raw.dia_chi);
    const missingRequired = [];
    if (!ten) missingRequired.push('ten');
    if (!quan) missingRequired.push('quan');
    if (!diaChi) missingRequired.push('dia_chi');
    if (missingRequired.length > 0) {
      invalidVenuesSkipped += 1;
      errors.push({
        index: idx,
        venue_id: id,
        code: 'MISSING_REQUIRED_FIELD',
        message: `Thiếu trường bắt buộc: ${missingRequired.join(', ')}`,
        missingFields: missingRequired,
      });
      continue;
    }

    const lat = toFiniteNumber(raw.lat);
    const lng = toFiniteNumber(raw.lng);
    if (!isValidDaNangCoords(lat, lng)) {
      invalidVenuesSkipped += 1;
      errors.push({
        index: idx,
        venue_id: id,
        code: 'INVALID_COORDS',
        message: `Tọa độ ngoài phạm vi Đà Nẵng (lat=${raw.lat}, lng=${raw.lng})`,
      });
      continue;
    }

    seenVenueIds.add(id);

    let placeId = cleanStr(raw.place_id) || null;
    if (placeId) {
      if (seenPlaceIds.has(placeId)) {
        warnings.push({
          venue_id: id,
          code: 'DUPLICATE_PLACE_ID',
          message: `Trùng place_id (${placeId}), đặt null cho bản ghi sau để tránh xung đột UNIQUE`,
        });
        placeId = null;
      } else {
        seenPlaceIds.add(placeId);
      }
    }

    const rawPeriods = raw.periods !== undefined ? raw.periods : raw.periods_json;
    const periodsCheck = validatePeriods(rawPeriods);
    if (!periodsCheck.valid) {
      warnings.push({
        venue_id: id,
        code: periodsCheck.provided ? 'INVALID_PERIODS' : 'MISSING_PERIODS',
        message: periodsCheck.provided
          ? `Giờ mở cửa không hợp lệ (${periodsCheck.reason}), đặt periods_json = null`
          : 'Quán chưa có khung giờ mở cửa (periods)',
      });
    }

    const rawNgoaiLe = raw.ngoai_le !== undefined ? raw.ngoai_le : raw.ngoai_le_json;
    const ngoaiLeCheck = validateNgoaiLe(rawNgoaiLe);
    if (!ngoaiLeCheck.valid) {
      warnings.push({
        venue_id: id,
        code: 'INVALID_NGOAI_LE',
        message: `Lịch ngoại lệ ngày lễ không hợp lệ (${ngoaiLeCheck.reason}), đặt ngoai_le_json = null`,
      });
    }

    let loai = cleanStr(raw.loai) || 'an_uong';
    if (!ALLOWED_LOAI.has(loai)) {
      warnings.push({
        venue_id: id,
        code: 'NORMALIZED_LOAI',
        message: `Loại quán "${loai}" không thuộc danh mục chuẩn, chuyển về an_uong`,
      });
      loai = 'an_uong';
    }

    let mucGia = cleanStr(raw.muc_gia) || null;
    if (mucGia && !ALLOWED_MUC_GIA.has(mucGia)) {
      warnings.push({
        venue_id: id,
        code: 'NORMALIZED_MUC_GIA',
        message: `Mức giá "${mucGia}" không thuộc danh mục chuẩn, đặt null`,
      });
      mucGia = null;
    }

    const doiTac = raw.doi_tac === 1 || raw.doi_tac === true ? 1 : 0;
    const tenCu = cleanStr(raw.ten_cu) || null;
    const uuDaiRieng = cleanStr(raw.uu_dai_rieng) || null;
    let lanKiem = cleanStr(raw.lan_kiem) || null;
    if (lanKiem && Number.isNaN(new Date(lanKiem).getTime())) {
      warnings.push({
        venue_id: id,
        code: 'INVALID_LAN_KIEM',
        message: `Ngày kiểm "${lanKiem}" không hợp lệ, đặt null`,
      });
      lanKiem = null;
    }

    // Buoc 1: Mac dinh du_chuan = 0, trang_thai = 'cho_duyet' truoc khi chay recomputeDuChuan
    const venueRow = {
      id,
      place_id: placeId,
      ten,
      ten_cu: tenCu,
      quan,
      dia_chi: diaChi,
      lat,
      lng,
      periods_json: periodsCheck.valid ? periodsCheck.periodsJson : null,
      ngoai_le_json: ngoaiLeCheck.valid ? ngoaiLeCheck.ngoaiLeJson : null,
      loai,
      muc_gia: mucGia,
      doi_tac: doiTac,
      uu_dai_rieng: uuDaiRieng,
      du_chuan: 0,
      lan_kiem: lanKiem,
      trang_thai: 'cho_duyet',
    };

    // Buoc 2: Xu ly anh cu (giu nguyen anh that du nguon va tep bang chung)
    const rawPhotos = collectVenuePhotosRaw(raw, photosByVenueId.get(id));
    const venuePhotos = [];
    const seenVenuePhotoPaths = new Set();
    let venueHadValidSource = false;
    let venueKeptValidSource = false;

    for (let pIdx = 0; pIdx < rawPhotos.length; pIdx += 1) {
      const rp = rawPhotos[pIdx];
      if (!rp || typeof rp !== 'object') continue;

      const pathR2 = cleanStr(rp.path_r2);
      const nguon = cleanStr(rp.nguon);
      const tacGia = cleanStr(rp.tac_gia);
      const giayPhep = cleanStr(rp.giay_phep);
      const bangChungPath = cleanStr(rp.bang_chung_path);

      if (pathR2 && seenVenuePhotoPaths.has(pathR2)) {
        warnings.push({
          venue_id: id,
          code: 'DUPLICATE_VENUE_PHOTO',
          message: `Bỏ qua ảnh trùng path_r2 trong cùng quán: ${pathR2}`,
        });
        continue;
      }

      const missingPhotoFields = [];
      if (!pathR2) missingPhotoFields.push('path_r2');
      if (!ALLOWED_PHOTO_SOURCES.has(nguon)) missingPhotoFields.push('nguon');
      if (!tacGia) missingPhotoFields.push('tac_gia');
      if (!giayPhep) missingPhotoFields.push('giay_phep');
      if (!bangChungPath) missingPhotoFields.push('bang_chung_path');

      if (missingPhotoFields.length > 0) {
        photoQueue.push({
          venue_id: id,
          ten,
          path_r2: pathR2 || null,
          reason: 'thieu_truong_nguon',
          missing_fields: missingPhotoFields,
        });
        warnings.push({
          venue_id: id,
          code: 'PHOTO_MISSING_SOURCE',
          message: `Ảnh quán ${id} thiếu thông tin nguồn hợp lệ (${missingPhotoFields.join(', ')}), chuyển vào hàng chờ`,
          missingFields: missingPhotoFields,
        });
        continue;
      }

      if (evidenceChecker && !evidenceChecker(bangChungPath, rp)) {
        photoQueue.push({
          venue_id: id,
          ten,
          path_r2: pathR2,
          bang_chung_path: bangChungPath,
          reason: 'thieu_tep_bang_chung',
          missing_fields: ['bang_chung_file'],
        });
        warnings.push({
          venue_id: id,
          code: 'PHOTO_EVIDENCE_FILE_MISSING',
          message: `Không tìm thấy tệp bằng chứng ảnh tại ${bangChungPath}, chuyển vào hàng chờ`,
        });
        continue;
      }

      // Anh dat du 4 truong nguon (+ tep bang chung neu kiem tra dia) -> giu nguyen
      venueHadValidSource = true;
      sourcedPhotosExpected += 1;
      seenVenuePhotoPaths.add(pathR2);

      let photoId = cleanStr(rp.id) || `${id}_p${pIdx + 1}`;
      if (seenPhotoIds.has(photoId)) {
        photoId = `${id}_p${pIdx + 1}_${shortHash(`${id}:${pathR2}:${pIdx}`).slice(0, 6)}`;
      }
      seenPhotoIds.add(photoId);

      let ngayChup = cleanStr(rp.ngay_chup);
      if (!isValidIsoDate(ngayChup)) {
        ngayChup = todayStr;
        warnings.push({
          venue_id: id,
          code: 'PHOTO_DEFAULT_DATE',
          message: `Ảnh ${photoId} thiếu hoặc sai ngay_chup, tạm dùng ${todayStr}`,
        });
      }

      let phash = cleanStr(rp.phash);
      if (!phash) {
        phash = `legacy-${shortHash(`${id}:${pathR2}`)}`;
        warnings.push({
          venue_id: id,
          code: 'PHOTO_FALLBACK_PHASH',
          message: `Ảnh ${photoId} thiếu phash, tạm gắn mã định danh từ nội dung đường dẫn`,
        });
      }

      const photoStatus = rp.trang_thai === 'da_go' ? 'da_go' : 'da_duyet';
      const photoRow = {
        id: photoId,
        venue_id: id,
        path_r2: pathR2,
        nguon,
        tac_gia: tacGia,
        giay_phep: giayPhep,
        bang_chung_path: bangChungPath,
        ngay_chup: ngayChup,
        phash,
        duyet_boi: cleanStr(rp.duyet_boi) || null,
        ngay_duyet: cleanStr(rp.ngay_duyet) || (photoStatus === 'da_duyet' ? todayStr : null),
        trang_thai: photoStatus,
      };

      venuePhotos.push(photoRow);
      venue_photos.push(photoRow);
      sourcedPhotosPreserved += 1;
      venueKeptValidSource = true;

      if (photoStatus !== 'da_go') {
        const set = phashToVenueIds.get(phash) || new Set();
        set.add(id);
        phashToVenueIds.set(phash, set);
      }
    }

    if (venueHadValidSource) venuesWithSourcedPhotoInput += 1;
    if (venueKeptValidSource) venuesWithSourcedPhotoPreserved += 1;

    if (rawPhotos.length === 0) {
      warnings.push({
        venue_id: id,
        code: 'VENUE_NO_PHOTO',
        message: `Quán ${id} chưa có ảnh thật, giữ du_chuan = 0`,
      });
    }

    // Chuyen doi mon an kem gia (venue_dishes)
    const rawDishes = collectVenueDishesRaw(raw, dishesByVenueId.get(id));
    const venueDishes = [];
    const seenDishKeys = new Set();
    for (const rd of rawDishes) {
      if (!rd || typeof rd !== 'object') continue;
      const tenMon = cleanStr(rd.ten_mon);
      const giaVnd = toFiniteNumber(rd.gia_vnd);
      const ngayThay = cleanStr(rd.ngay_thay);
      const nguonMon = cleanStr(rd.nguon);
      if (
        !tenMon ||
        giaVnd === null ||
        !Number.isInteger(giaVnd) ||
        giaVnd <= 0 ||
        !isValidIsoDate(ngayThay) ||
        !ALLOWED_DISH_SOURCES.has(nguonMon)
      ) {
        warnings.push({
          venue_id: id,
          code: 'INVALID_DISH',
          message: `Bỏ qua món ăn không hợp lệ của quán ${id} (${tenMon || 'khong_ten'})`,
        });
        continue;
      }
      const dishKey = tenMon.toLowerCase();
      if (seenDishKeys.has(dishKey)) continue;
      seenDishKeys.add(dishKey);

      const dishRow = {
        venue_id: id,
        ten_mon: tenMon,
        gia_vnd: giaVnd,
        ngay_thay: ngayThay,
        nguon: nguonMon,
      };
      venueDishes.push(dishRow);
      venue_dishes.push(dishRow);
    }

    // Chuyen doi phieu bao sai (venue_reports) neu co
    const rawReports = collectVenueReportsRaw(raw, reportsByVenueId.get(id));
    const venueReports = [];
    const seenOpenReportKeys = new Set();
    for (const rr of rawReports) {
      if (!rr || typeof rr !== 'object') continue;
      const userHash = cleanStr(rr.user_hash);
      const loaiBao = cleanStr(rr.loai);
      const ts = cleanStr(rr.ts);
      const xuLy = cleanStr(rr.xu_ly) || 'mo';
      const xacMinh = cleanStr(rr.xac_minh) || null;
      if (
        !userHash ||
        !ALLOWED_REPORT_LOAI.has(loaiBao) ||
        !ts ||
        !ALLOWED_REPORT_XU_LY.has(xuLy) ||
        (xacMinh !== null && !ALLOWED_REPORT_XAC_MINH.has(xacMinh))
      ) {
        warnings.push({
          venue_id: id,
          code: 'INVALID_REPORT',
          message: `Bỏ qua phiếu báo sai không hợp lệ của quán ${id}`,
        });
        continue;
      }
      if (xuLy === 'mo' || xuLy === 'dang_kiem') {
        const openKey = `${userHash}|${loaiBao}`;
        if (seenOpenReportKeys.has(openKey)) {
          warnings.push({
            venue_id: id,
            code: 'DUPLICATE_OPEN_REPORT',
            message: `Bỏ qua phiếu báo sai mở trùng lặp (${loaiBao}) của quán ${id}`,
          });
          continue;
        }
        seenOpenReportKeys.add(openKey);
      }

      const reportRow = {
        venue_id: id,
        user_hash: userHash,
        loai: loaiBao,
        ts,
        xu_ly: xuLy,
        xac_minh: xacMinh,
        ghi_chu: cleanStr(rr.ghi_chu) || null,
        closed_at: cleanStr(rr.closed_at) || null,
      };
      venueReports.push(reportRow);
      venue_reports.push(reportRow);
    }

    // Buoc 3: Tinh du_chuan theo 6 dieu kien
    if (evaluateDuChuan) {
      const evalRes = recomputeDuChuan(venueRow, {
        photos: venuePhotos,
        dishes: venueDishes,
        reports: venueReports,
        now: validNow,
      });
      venueRow.du_chuan = evalRes.du_chuan;
      duChuanReport[id] = evalRes;
      if (autoActivate && evalRes.du_chuan === 1) {
        venueRow.trang_thai = 'hoat_dong';
      }
    }

    venues.push(venueRow);
  }

  for (const [phash, venueSet] of phashToVenueIds.entries()) {
    if (venueSet.size > 1) {
      warnings.push({
        venue_id: Array.from(venueSet).join(','),
        code: 'DUPLICATE_PHOTO_PHASH',
        message: `Phát hiện trùng pHash (${phash}) giữa các quán: ${Array.from(venueSet).join(', ')}`,
      });
    }
  }

  const duChuanCount = venues.filter((v) => v.du_chuan === 1).length;

  return {
    venues,
    venue_dishes,
    venue_photos,
    venue_reports,
    photoQueue,
    warnings,
    errors,
    duChuanReport,
    stats: {
      inputCount: rawVenues.length,
      migratedVenues: venues.length,
      duplicatesSkipped,
      invalidVenuesSkipped,
      photosPreserved: venue_photos.length,
      photosQueued: photoQueue.length,
      venuesWithSourcedPhotoInput,
      venuesWithSourcedPhotoPreserved,
      sourcedPhotosLost: sourcedPhotosExpected - sourcedPhotosPreserved,
      dishesMigrated: venue_dishes.length,
      reportsMigrated: venue_reports.length,
      duChuanCount,
      warningCount: warnings.length,
      errorCount: errors.length,
    },
  };
}

export function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'NULL';
  }
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

/**
 * Sinh cau lenh SQL INSERT hop le cho SQLite/Cloudflare D1 (khong gom BEGIN/COMMIT).
 */
export function generateInsertSql(result, { useTransaction = false } = {}) {
  const lines = [
    '-- Auto-generated by scripts/migrate-venues-76.mjs',
    '-- Thu tu: venues -> venue_dishes -> venue_photos -> venue_reports',
  ];

  if (useTransaction) lines.push('BEGIN TRANSACTION;');

  for (const v of result?.venues || []) {
    const vals = [
      v.id,
      v.place_id,
      v.ten,
      v.ten_cu,
      v.quan,
      v.dia_chi,
      v.lat,
      v.lng,
      v.periods_json,
      v.ngoai_le_json,
      v.loai,
      v.muc_gia,
      v.doi_tac,
      v.uu_dai_rieng,
      v.du_chuan,
      v.lan_kiem,
      v.trang_thai,
    ].map(sqlLiteral);
    lines.push(
      `INSERT OR IGNORE INTO venues (id, place_id, ten, ten_cu, quan, dia_chi, lat, lng, periods_json, ngoai_le_json, loai, muc_gia, doi_tac, uu_dai_rieng, du_chuan, lan_kiem, trang_thai) VALUES (${vals.join(', ')});`
    );
  }

  for (const d of result?.venue_dishes || []) {
    const vals = [d.venue_id, d.ten_mon, d.gia_vnd, d.ngay_thay, d.nguon].map(sqlLiteral);
    lines.push(
      `INSERT INTO venue_dishes (venue_id, ten_mon, gia_vnd, ngay_thay, nguon) VALUES (${vals.join(', ')});`
    );
  }

  for (const p of result?.venue_photos || []) {
    const vals = [
      p.id,
      p.venue_id,
      p.path_r2,
      p.nguon,
      p.tac_gia,
      p.giay_phep,
      p.bang_chung_path,
      p.ngay_chup,
      p.phash,
      p.duyet_boi,
      p.ngay_duyet,
      p.trang_thai,
    ].map(sqlLiteral);
    lines.push(
      `INSERT OR IGNORE INTO venue_photos (id, venue_id, path_r2, nguon, tac_gia, giay_phep, bang_chung_path, ngay_chup, phash, duyet_boi, ngay_duyet, trang_thai) VALUES (${vals.join(', ')});`
    );
  }

  for (const r of result?.venue_reports || []) {
    const vals = [
      r.venue_id,
      r.user_hash,
      r.loai,
      r.ts,
      r.xu_ly,
      r.xac_minh,
      r.ghi_chu,
      r.closed_at,
    ].map(sqlLiteral);
    lines.push(
      `INSERT OR IGNORE INTO venue_reports (venue_id, user_hash, loai, ts, xu_ly, xac_minh, ghi_chu, closed_at) VALUES (${vals.join(', ')});`
    );
  }

  if (useTransaction) lines.push('COMMIT;');

  return `${lines.join('\n')}\n`;
}

function escapeMdCell(val) {
  return String(val ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatPhotoQueueMarkdown(photoQueue = []) {
  const header = [
    '# Hàng chờ rà soát ảnh cũ B8',
    '',
    'Các ảnh dưới đây thiếu trường nguồn bắt buộc hoặc thiếu tệp bằng chứng, chưa được đưa lên kệ.',
    '',
  ];
  if (!Array.isArray(photoQueue) || photoQueue.length === 0) {
    return `${header.join('\n')}Không có ảnh nào trong hàng chờ.\n`;
  }
  const rows = [
    '| Mã quán | Tên quán | Đường dẫn ảnh | Lý do | Trường thiếu |',
    '|---|---|---|---|---|',
    ...photoQueue.map(
      (item) =>
        `| ${escapeMdCell(item.venue_id)} | ${escapeMdCell(item.ten)} | ${escapeMdCell(item.path_r2 || '-')} | ${escapeMdCell(item.reason)} | ${escapeMdCell((item.missing_fields || []).join(', '))} |`
    ),
  ];
  return `${header.concat(rows).join('\n')}\n`;
}

export function parseCliArgs(argv = []) {
  const args = {
    input: null,
    outSql: null,
    outJson: null,
    outQueue: null,
    evidenceDir: null,
    repoRoot: null,
    now: null,
    dryRun: false,
    autoActivate: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--auto-activate') {
      args.autoActivate = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--input' || token === '-i') {
      args.input = argv[++i] || null;
    } else if (token.startsWith('--input=')) {
      args.input = token.slice('--input='.length) || null;
    } else if (token === '--out-sql') {
      args.outSql = argv[++i] || null;
    } else if (token.startsWith('--out-sql=')) {
      args.outSql = token.slice('--out-sql='.length) || null;
    } else if (token === '--out-json') {
      args.outJson = argv[++i] || null;
    } else if (token.startsWith('--out-json=')) {
      args.outJson = token.slice('--out-json='.length) || null;
    } else if (token === '--out-queue') {
      args.outQueue = argv[++i] || null;
    } else if (token.startsWith('--out-queue=')) {
      args.outQueue = token.slice('--out-queue='.length) || null;
    } else if (token === '--evidence-dir') {
      args.evidenceDir = argv[++i] || null;
    } else if (token.startsWith('--evidence-dir=')) {
      args.evidenceDir = token.slice('--evidence-dir='.length) || null;
    } else if (token === '--repo-root') {
      args.repoRoot = argv[++i] || null;
    } else if (token.startsWith('--repo-root=')) {
      args.repoRoot = token.slice('--repo-root='.length) || null;
    } else if (token === '--now') {
      args.now = argv[++i] || null;
    } else if (token.startsWith('--now=')) {
      args.now = token.slice('--now='.length) || null;
    }
  }
  return args;
}

function writeFileEnsured(filePath, content) {
  const dir = path.dirname(path.resolve(filePath));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

export function runCli(argv = [], io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const args = parseCliArgs(argv);

  if (args.help) {
    stdout.write(
      [
        'Cach dung: node scripts/migrate-venues-76.mjs --input <du-lieu-cu.json> [tuy-chon]',
        'Tuy chon:',
        '  --input, -i <path>     Tep JSON danh sach quan cu (bat buoc)',
        '  --out-sql <path>       Ghi cau lenh INSERT cho D1',
        '  --out-json <path>      Ghi snapshot JSON (4 bang) cho qa/kiem-da-nang.cjs',
        '  --out-queue <path>     Ghi bang Markdown hang cho anh cu',
        '  --evidence-dir <path>  Thu muc chua tep bang chung anh',
        '  --repo-root <path>     Thu muc goc repo de giai duong dan tuong doi',
        '  --now <ISO-8601>       Moc thoi gian tinh han kiem 90 ngay',
        '  --auto-activate        Dat trang_thai=hoat_dong cho quan dat du_chuan=1',
        '  --dry-run              Chi chay kiem tra va in tom tat, KHONG ghi tep nao',
      ].join('\n') + '\n'
    );
    return { exitCode: 0, dryRun: args.dryRun, writtenFiles: [], result: null };
  }

  if (!args.input) {
    stderr.write('Loi: thieu tham so bat buoc --input <path>\n');
    return { exitCode: 1, dryRun: args.dryRun, writtenFiles: [], result: null };
  }

  let rawData;
  try {
    const content = fs.readFileSync(args.input, 'utf8');
    rawData = JSON.parse(content);
  } catch (err) {
    stderr.write(`Loi doc hoac phan tich tep dau vao (${args.input}): ${err.message}\n`);
    return { exitCode: 1, dryRun: args.dryRun, writtenFiles: [], result: null };
  }

  const result = migrateLegacyVenues(rawData, {
    evidenceDir: args.evidenceDir,
    repoRoot: args.repoRoot,
    now: args.now ? new Date(args.now) : new Date(),
    autoActivate: args.autoActivate,
  });

  const sqlText = generateInsertSql(result);
  const queueMd = formatPhotoQueueMarkdown(result.photoQueue);
  const snapshotPayload = {
    venues: result.venues,
    venue_dishes: result.venue_dishes,
    venue_photos: result.venue_photos,
    venue_reports: result.venue_reports,
  };

  const writtenFiles = [];
  if (!args.dryRun) {
    if (args.outSql) {
      writeFileEnsured(args.outSql, sqlText);
      writtenFiles.push(args.outSql);
    }
    if (args.outJson) {
      writeFileEnsured(args.outJson, `${JSON.stringify(snapshotPayload, null, 2)}\n`);
      writtenFiles.push(args.outJson);
    }
    if (args.outQueue) {
      writeFileEnsured(args.outQueue, queueMd);
      writtenFiles.push(args.outQueue);
    }
  }

  const summary = {
    dryRun: args.dryRun,
    writtenFiles,
    stats: result.stats,
    warnings: result.warnings,
    errors: result.errors,
  };
  stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

  return { exitCode: 0, dryRun: args.dryRun, writtenFiles, result };
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const out = runCli(process.argv.slice(2));
  process.exitCode = out.exitCode;
}
