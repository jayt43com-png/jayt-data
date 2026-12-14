// Mô-đun xử lý phiên Flash Sale Shopee (thuần, không phụ thuộc đồng hồ hệ thống)

/**
 * Chọn phiên đang chạy (kết thúc sớm nhất nếu trùng) và phiên kế gần nhất.
 * @param {Array<{promotionid?: unknown, start_time: number, end_time: number}>} sessions
 * @param {number} now Thời điểm hiện tại (ms)
 */
export function chonPhien(sessions, now) {
  if (!Array.isArray(sessions) || !Number.isFinite(now)) {
    return { dangChay: null, phienKe: null };
  }

  let dangChay = null;
  let phienKe = null;

  for (const phien of sessions) {
    if (!phien || typeof phien !== 'object') continue;
    const { start_time: start, end_time: end } = phien;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      continue;
    }

    const startMs = start * 1000;
    const endMs = end * 1000;

    if (startMs <= now && now < endMs) {
      if (!dangChay || end < dangChay.end_time) {
        dangChay = phien;
      }
    } else if (startMs > now) {
      if (!phienKe || start < phienKe.start_time) {
        phienKe = phien;
      }
    }
  }

  return { dangChay, phienKe };
}

/**
 * Lọc món đúng giờ phiên, chuyển đổi qua `chuyen(it)` và bỏ trùng theo `record.id`.
 * @param {Array<object>} items
 * @param {{start_time: number, end_time: number}} session
 * @param {number} now Thời điểm hiện tại (ms)
 * @param {(it: object) => {record?: {id: string}, drop?: unknown}} chuyen
 */
export function monCuaPhien(items, session, now, chuyen) {
  if (
    !Array.isArray(items) ||
    !session ||
    typeof session !== 'object' ||
    !Number.isFinite(session.start_time) ||
    !Number.isFinite(session.end_time) ||
    typeof chuyen !== 'function'
  ) {
    return { records: [], saiPhien: 0, dropped: 0 };
  }

  const records = [];
  const daCo = new Set();
  let saiPhien = 0;
  let dropped = 0;

  for (const it of items) {
    if (!it || typeof it !== 'object') {
      dropped += 1;
      continue;
    }
    // Chặn bẫy API trả món của phiên đang chạy khi hỏi phiên kế
    if (it.start_time !== session.start_time || it.end_time !== session.end_time) {
      saiPhien += 1;
      continue;
    }

    const kq = chuyen(it);
    if (!kq || kq.drop || !kq.record || kq.record.id == null || kq.record.id === '') {
      dropped += 1;
      continue;
    }

    if (daCo.has(kq.record.id)) continue;
    daCo.add(kq.record.id);
    records.push(kq.record);
  }

  return { records, saiPhien, dropped };
}

/**
 * Dựng danh sách tối đa 2 phiên Flash Sale cho web (1 đang chạy, 1 sắp tới).
 * @param {{observed_at?: string, sessions?: Array<object>}} doc
 * @param {number} now Thời điểm hiện tại (ms)
 * @param {{tuoiToiDaMs?: number, toiDaMon?: number}} [opts]
 */
export function dungFlashSessions(
  doc,
  now,
  { tuoiToiDaMs = 2 * 3600000, toiDaMon = 24 } = {},
) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.sessions) || !Number.isFinite(now)) {
    return [];
  }

  const obsMs = typeof doc.observed_at === 'string' ? Date.parse(doc.observed_at) : NaN;
  const duLieuMoi =
    Number.isFinite(obsMs) && obsMs <= now && now - obsMs <= tuoiToiDaMs;

  let dangChay = null;
  let dangChayEnd = Infinity;
  let sapToi = null;
  let sapToiStart = Infinity;

  for (const s of doc.sessions) {
    if (!s || typeof s !== 'object') continue;
    const startMs = typeof s.starts_at === 'string' ? Date.parse(s.starts_at) : NaN;
    const endMs = typeof s.ends_at === 'string' ? Date.parse(s.ends_at) : NaN;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    if (endMs <= now) continue;

    if (startMs <= now) {
      if (!dangChay || endMs < dangChayEnd) {
        dangChay = s;
        dangChayEnd = endMs;
      }
    } else if (!sapToi || startMs < sapToiStart) {
      sapToi = s;
      sapToiStart = startMs;
    }
  }

  const chuanHoaMon = (phien, trangThai) => {
    if (!duLieuMoi || !Array.isArray(phien.records)) return [];

    const ds = [];
    for (const r of phien.records) {
      if (!r || typeof r !== 'object') continue;
      const gia = r.price_vnd;
      const goc = r.listing_price_vnd;
      if (!Number.isFinite(gia) || gia <= 0) continue;
      if (!Number.isFinite(goc) || goc <= gia) continue;
      if (typeof r.aff_link !== 'string' || r.aff_link.trim() === '') continue;

      // Luôn tính phần trăm giảm từ hai mức giá, không dùng sale_pct_declared
      const discountRate = Math.floor((100 * (goc - gia)) / goc);
      const flashSale = {
        starts_at: phien.starts_at,
        ends_at: phien.ends_at,
      };
      if (trangThai === 'dang-chay') {
        const stock = r.flash_sale?.stock;
        if (Number.isInteger(stock) && stock > 0) {
          flashSale.con_suat = stock;
        }
      }

      const mon = {
        id: r.id,
        name: r.name ?? '',
        image: r.image ?? '',
        priceVnd: gia,
        listingPriceVnd: goc,
        discountRate,
        flash_sale: flashSale,
        aff_link: r.aff_link,
        url: r.url ?? '',
      };
      if (Number.isInteger(r.units_sold) && r.units_sold > 0) {
        mon.units_sold = r.units_sold;
      }
      ds.push(mon);
    }

    ds.sort((a, b) => b.discountRate - a.discountRate);
    return ds.slice(0, Math.max(0, toiDaMon));
  };

  const ketQua = [];
  if (dangChay) {
    ketQua.push({
      platform: 'Shopee',
      trang_thai: 'dang-chay',
      starts_at: dangChay.starts_at,
      ends_at: dangChay.ends_at,
      observed_at: doc.observed_at ?? null,
      items: chuanHoaMon(dangChay, 'dang-chay'),
    });
  }
  if (sapToi) {
    ketQua.push({
      platform: 'Shopee',
      trang_thai: 'sap-toi',
      starts_at: sapToi.starts_at,
      ends_at: sapToi.ends_at,
      observed_at: doc.observed_at ?? null,
      items: chuanHoaMon(sapToi, 'sap-toi'),
    });
  }
  return ketQua;
}

/** Tách mã sản phẩm ở cuối sau ':' và sau '_' (nếu có). */
function tachMaSanPham(id) {
  if (typeof id !== 'string' || !id) return null;
  const cuoi = id.slice(id.lastIndexOf(':') + 1);
  const ma = cuoi.includes('_') ? cuoi.slice(cuoi.lastIndexOf('_') + 1) : cuoi;
  return ma.trim() || null;
}

/**
 * Gắn thông tin flash_sale vào bản sao món trên kệ nếu khớp Shopee, mã và đúng giá flash.
 * @param {object} mon
 * @param {Array<object>} flashSessions
 * @param {number} now Thời điểm hiện tại (ms)
 */
export function ganFlashSale(mon, flashSessions, now) {
  if (!mon || typeof mon !== 'object') return mon;
  const { flash_sale: _bo, ...banSao } = mon;

  if (
    typeof mon.platform !== 'string' ||
    mon.platform.toLowerCase() !== 'shopee' ||
    !Number.isFinite(mon.priceVnd) ||
    !Number.isFinite(now) ||
    !Array.isArray(flashSessions)
  ) {
    return banSao;
  }

  const maMon = tachMaSanPham(mon.id);
  if (!maMon) return banSao;

  for (const phien of flashSessions) {
    if (!phien || typeof phien !== 'object' || !Array.isArray(phien.items)) continue;
    if (phien.platform && String(phien.platform).toLowerCase() !== 'shopee') continue;

    const startMs = typeof phien.starts_at === 'string' ? Date.parse(phien.starts_at) : NaN;
    const endMs = typeof phien.ends_at === 'string' ? Date.parse(phien.ends_at) : NaN;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    if (now < startMs || now >= endMs) continue;

    for (const it of phien.items) {
      if (!it || typeof it !== 'object') continue;
      if (tachMaSanPham(it.id) !== maMon) continue;
      if (it.priceVnd !== mon.priceVnd) continue;

      const fs = {
        starts_at: it.flash_sale?.starts_at ?? phien.starts_at,
        ends_at: it.flash_sale?.ends_at ?? phien.ends_at,
      };
      if (Number.isInteger(it.flash_sale?.con_suat) && it.flash_sale.con_suat > 0) {
        fs.con_suat = it.flash_sale.con_suat;
      }
      return { ...banSao, flash_sale: fs };
    }
  }

  return banSao;
}
