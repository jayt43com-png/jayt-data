'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Đúng 12 giá trị `from` hợp lệ theo từ điển B14
const FROM_HOP_LE = Object.freeze([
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
  'web',
  'qa',
]);

const TAP_FROM_HOP_LE = new Set(FROM_HOP_LE);

// Các giá trị do Worker gán, không hợp lệ khi xuất hiện trực tiếp trên link
const FROM_WORKER_GAN = Object.freeze(['truc_tiep', 'google', 'khac']);

const MAU_FROM = /^[a-z0-9_]{1,16}$/;

const THU_MUC_BO_QUA_MAC_DINH = new Set([
  '.git',
  'node_modules',
  'tests',
  '__tests__',
  'test',
  'qa',
]);

const DUOI_TEP_JS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);

const DUOI_TEP_MAC_DINH = new Set([
  '.html',
  '.htm',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.vue',
  '.svelte',
  '.json',
  '.xml',
  '.njk',
  '.ejs',
  '.hbs',
  '.pug',
]);

const TEP_HIEN_TAI = path.resolve(__filename);
const MAU_TEP_KIEM_THU = /\.(?:test|spec)\.[^.]+$/i;
const TIEN_TO_GO = '/' + 'go';

const TU_KHOA_TRUOC_REGEX = new Set([
  'return',
  'case',
  'throw',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'await',
  'yield',
  'else',
  'do',
]);

const DAU_TRUOC_GO = new Set([
  ' ',
  '\t',
  '\r',
  '\n',
  '"',
  "'",
  '`',
  '=',
  '(',
  '[',
  '{',
  ',',
  ':',
  '}',
]);

const DAU_TRUOC_URL_DAY_DU = new Set([...DAU_TRUOC_GO, '<']);

const KY_TU_NGAT_URL = new Set([
  ' ',
  '\t',
  '\r',
  '\n',
  '"',
  "'",
  '`',
  '\\',
  '<',
  '>',
  '(',
  ')',
  '[',
  ']',
]);

const KY_TU_SAU_GO_HOP_LE = new Set([
  '/',
  '?',
  '#',
  ...KY_TU_NGAT_URL,
  '}',
  ';',
  ',',
]);

function giaiMaAnToan(chuoi) {
  if (typeof chuoi !== 'string') return '';
  try {
    return decodeURIComponent(chuoi.replace(/\+/g, ' '));
  } catch {
    return chuoi;
  }
}

function chuanHoaFrom(giaTri) {
  if (typeof giaTri !== 'string') return '';
  return giaTri.trim().toLowerCase();
}

function taoTapBien(tuyChon) {
  const ds = tuyChon && Array.isArray(tuyChon.bienDuocDuyet) ? tuyChon.bienDuocDuyet : [];
  return new Set(ds.filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()));
}

function laFromHopLe(giaTri, tuyChon = {}) {
  if (typeof giaTri !== 'string') return false;
  const goc = giaTri.trim();
  const tapBien = taoTapBien(tuyChon);
  if (tapBien.size > 0 && tapBien.has(goc)) return true;
  const chuan = chuanHoaFrom(giaTri);
  return MAU_FROM.test(chuan) && TAP_FROM_HOP_LE.has(chuan);
}

function quetBieuThucTemplate(text, startIdx) {
  let j = startIdx + 2;
  let depth = 1;
  const len = text.length;

  while (j < len && depth > 0) {
    const ch = text[j];
    if (ch === "'" || ch === '"') {
      const q = ch;
      j += 1;
      while (j < len) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (text[j] === q) {
          j += 1;
          break;
        }
        j += 1;
      }
      continue;
    }
    if (ch === '`') {
      j += 1;
      while (j < len) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (text[j] === '$' && text[j + 1] === '{') {
          const sau = quetBieuThucTemplate(text, j);
          if (sau === -1) return -1;
          j = sau;
          continue;
        }
        if (text[j] === '`') {
          j += 1;
          break;
        }
        j += 1;
      }
      continue;
    }
    if (ch === '{') {
      depth += 1;
      j += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      j += 1;
      continue;
    }
    j += 1;
  }

  return depth === 0 ? j : -1;
}

function khoangTrangGiuDong(doan) {
  return doan.replace(/[^\r\n]/g, ' ');
}

function loaiChuThichVaRegexJs(src) {
  const len = src.length;
  let out = '';
  let i = 0;
  let prevToken = 'start';
  const nganXepTemplate = [];

  function quetPhanTemplate() {
    while (i < len) {
      const ch = src[i];
      if (ch === '\\' && i + 1 < len) {
        out += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '`') {
        out += '`';
        i += 1;
        prevToken = 'other';
        return;
      }
      if (ch === '$' && src[i + 1] === '{') {
        out += '${';
        i += 2;
        nganXepTemplate.push(0);
        prevToken = 'punct_re';
        return;
      }
      out += ch;
      i += 1;
    }
  }

  while (i < len) {
    const ch = src[i];

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const q = ch;
      const start = i;
      i += 1;
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (src[i] === q) {
          i += 1;
          break;
        }
        if (src[i] === '\n' || src[i] === '\r') {
          break;
        }
        i += 1;
      }
      out += src.slice(start, i);
      prevToken = 'other';
      continue;
    }

    if (ch === '`') {
      out += '`';
      i += 1;
      quetPhanTemplate();
      continue;
    }

    if (ch === '/' && src[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && src[i] !== '\n' && src[i] !== '\r') {
        i += 1;
      }
      out += ' '.repeat(i - start);
      continue;
    }

    if (ch === '/' && src[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) {
        i += 1;
      }
      if (i < len) i += 2;
      out += khoangTrangGiuDong(src.slice(start, i));
      continue;
    }

    if (
      ch === '/' &&
      (prevToken === 'start' || prevToken === 'punct_re' || prevToken === 'kw_re') &&
      (i === 0 || src[i - 1] !== '<')
    ) {
      let j = i + 1;
      let inClass = false;
      let timThay = false;
      while (j < len) {
        const c = src[j];
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') {
          inClass = true;
          j += 1;
          continue;
        }
        if (c === ']') {
          inClass = false;
          j += 1;
          continue;
        }
        if (c === '/' && !inClass) {
          timThay = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (timThay) {
        while (j < len && /[a-zA-Z]/.test(src[j])) {
          j += 1;
        }
        out += ' '.repeat(j - i);
        i = j;
        prevToken = 'other';
        continue;
      }
      out += '/';
      i += 1;
      prevToken = 'punct_re';
      continue;
    }

    if (ch === '{') {
      if (nganXepTemplate.length > 0) {
        nganXepTemplate[nganXepTemplate.length - 1] += 1;
      }
      out += '{';
      i += 1;
      prevToken = 'punct_re';
      continue;
    }

    if (ch === '}') {
      out += '}';
      i += 1;
      if (nganXepTemplate.length > 0) {
        if (nganXepTemplate[nganXepTemplate.length - 1] === 0) {
          nganXepTemplate.pop();
          quetPhanTemplate();
        } else {
          nganXepTemplate[nganXepTemplate.length - 1] -= 1;
          prevToken = 'other';
        }
      } else {
        prevToken = 'other';
      }
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$') {
      const start = i;
      i += 1;
      while (
        i < len &&
        ((src[i] >= 'a' && src[i] <= 'z') ||
          (src[i] >= 'A' && src[i] <= 'Z') ||
          (src[i] >= '0' && src[i] <= '9') ||
          src[i] === '_' ||
          src[i] === '$')
      ) {
        i += 1;
      }
      const word = src.slice(start, i);
      out += word;
      prevToken = TU_KHOA_TRUOC_REGEX.has(word) ? 'kw_re' : 'other';
      continue;
    }

    if (ch >= '0' && ch <= '9') {
      const start = i;
      i += 1;
      while (i < len && /[0-9a-fA-FxXoObBn._]/.test(src[i])) {
        i += 1;
      }
      out += src.slice(start, i);
      prevToken = 'other';
      continue;
    }

    out += ch;
    i += 1;
    if (ch === ')' || ch === ']' || ch === '<') {
      prevToken = 'other';
    } else {
      prevToken = 'punct_re';
    }
  }

  return out;
}

function quetThanUrl(text, startIdx) {
  const len = text.length;
  let p = startIdx;
  if (p >= len) return p;
  const dauTien = text[p];
  if (dauTien !== '/' && dauTien !== '?' && dauTien !== '#') {
    return KY_TU_SAU_GO_HOP_LE.has(dauTien) ? p : -1;
  }
  while (p < len) {
    const ch = text[p];
    if (ch === '$' && text[p + 1] === '{') {
      const sau = quetBieuThucTemplate(text, p);
      if (sau === -1) break;
      p = sau;
      continue;
    }
    if (KY_TU_NGAT_URL.has(ch)) {
      break;
    }
    p += 1;
  }
  return p;
}

function demNgoacNhonLech(chuoi) {
  let mo = 0;
  let dong = 0;
  for (let k = 0; k < chuoi.length; k += 1) {
    if (chuoi[k] === '{') mo += 1;
    else if (chuoi[k] === '}') dong += 1;
  }
  return dong - mo;
}

function catDuoiLink(rawLink, ketThucBangNhay) {
  let link = rawLink;
  let lech = demNgoacNhonLech(link);
  while (lech > 0 && link.endsWith('}')) {
    link = link.slice(0, -1);
    lech -= 1;
  }
  if (!ketThucBangNhay) {
    while (link.length > 0) {
      if (link.endsWith(',')) {
        link = link.slice(0, -1);
        continue;
      }
      if (link.endsWith(';') && !/&[a-zA-Z0-9#]+;$/.test(link)) {
        link = link.slice(0, -1);
        continue;
      }
      break;
    }
  }
  return link;
}

function trichLinkGo(noiDung, tuyChon = {}) {
  if (typeof noiDung !== 'string' || noiDung.length === 0) return [];
  const text = tuyChon && tuyChon.laMaJs ? loaiChuThichVaRegexJs(noiDung) : noiDung;
  if (!text.includes(TIEN_TO_GO)) return [];

  const ketQua = [];
  const len = text.length;
  let i = 0;
  let dong = 1;

  function demDongTrongDoan(tu, den) {
    for (let k = tu; k < den; k += 1) {
      if (text[k] === '\n') dong += 1;
    }
  }

  while (i < len) {
    const ch = text[i];

    let viTriSauHost = -1;
    if (
      (ch === 'h' || ch === 'H') &&
      (i === 0 || DAU_TRUOC_URL_DAY_DU.has(text[i - 1])) &&
      /^https?:\/\//i.test(text.slice(i, i + 8))
    ) {
      const batDauHost = text.indexOf('://', i) + 3;
      let h = batDauHost;
      while (h < len && !KY_TU_NGAT_URL.has(text[h]) && text[h] !== '/' && text[h] !== ',') {
        h += 1;
      }
      if (h > batDauHost && text.slice(h, h + 3) === TIEN_TO_GO) {
        viTriSauHost = h;
      }
    } else if (
      ch === '/' &&
      text[i + 1] === '/' &&
      (i === 0 || DAU_TRUOC_URL_DAY_DU.has(text[i - 1]))
    ) {
      let h = i + 2;
      let coDauHost = false;
      while (h < len && !KY_TU_NGAT_URL.has(text[h]) && text[h] !== '/' && text[h] !== ',') {
        if (text[h] === '.' || text[h] === ':') coDauHost = true;
        h += 1;
      }
      if (coDauHost && h > i + 2 && text.slice(h, h + 3) === TIEN_TO_GO) {
        viTriSauHost = h;
      }
    }

    if (viTriSauHost !== -1) {
      const ketThuc = quetThanUrl(text, viTriSauHost + 3);
      if (ketThuc !== -1) {
        const kyTuSau = ketThuc < len ? text[ketThuc] : '';
        const ketThucBangNhay =
          kyTuSau === '"' || kyTuSau === "'" || kyTuSau === '`' || kyTuSau === '\\';
        const link = catDuoiLink(text.slice(i, ketThuc), ketThucBangNhay);
        ketQua.push({ link, dong });
        demDongTrongDoan(i, ketThuc);
        i = ketThuc;
        continue;
      }
    }

    if (
      ch === '/' &&
      text[i + 1] === 'g' &&
      text[i + 2] === 'o' &&
      (i === 0 || DAU_TRUOC_GO.has(text[i - 1]))
    ) {
      const ketThuc = quetThanUrl(text, i + 3);
      if (ketThuc !== -1) {
        const kyTuSau = ketThuc < len ? text[ketThuc] : '';
        const ketThucBangNhay =
          kyTuSau === '"' || kyTuSau === "'" || kyTuSau === '`' || kyTuSau === '\\';
        const link = catDuoiLink(text.slice(i, ketThuc), ketThucBangNhay);
        ketQua.push({ link, dong });
        demDongTrongDoan(i, ketThuc);
        i = ketThuc;
        continue;
      }
    }

    if (ch === '\n') dong += 1;
    i += 1;
  }

  return ketQua;
}

function timKyTuNgoaiTemplate(chuoi, kyTu) {
  const len = chuoi.length;
  let i = 0;
  while (i < len) {
    if (chuoi[i] === '$' && chuoi[i + 1] === '{') {
      const sau = quetBieuThucTemplate(chuoi, i);
      if (sau === -1) return -1;
      i = sau;
      continue;
    }
    if (chuoi[i] === kyTu) return i;
    i += 1;
  }
  return -1;
}

function tachQueryNgoaiTemplate(chuoiQuery) {
  const phan = [];
  const len = chuoiQuery.length;
  let batDau = 0;
  let i = 0;
  while (i < len) {
    if (chuoiQuery[i] === '$' && chuoiQuery[i + 1] === '{') {
      const sau = quetBieuThucTemplate(chuoiQuery, i);
      if (sau === -1) break;
      i = sau;
      continue;
    }
    if (chuoiQuery[i] === '&') {
      phan.push(chuoiQuery.slice(batDau, i));
      batDau = i + 1;
    }
    i += 1;
  }
  phan.push(chuoiQuery.slice(batDau));
  return phan;
}

function kiemTraLinkGo(link, tuyChon = {}) {
  if (typeof link !== 'string' || link.trim() === '') {
    return { link: '', hopLe: false, from: null, lyDo: 'link_rong' };
  }

  const viTriHash = timKyTuNgoaiTemplate(link, '#');
  const khongHash = viTriHash === -1 ? link : link.slice(0, viTriHash);
  const viTriHoi = timKyTuNgoaiTemplate(khongHash, '?');
  if (viTriHoi === -1) {
    return { link, hopLe: false, from: null, lyDo: 'thieu_from' };
  }

  const chuoiQuery = khongHash
    .slice(viTriHoi + 1)
    .replace(/&(?:amp|#38|#x26);/gi, '&');

  const giaTriFrom = [];
  for (const cap of tachQueryNgoaiTemplate(chuoiQuery)) {
    if (!cap) continue;
    const viTriBang = timKyTuNgoaiTemplate(cap, '=');
    const tenGoc = viTriBang === -1 ? cap : cap.slice(0, viTriBang);
    const ten = giaiMaAnToan(tenGoc).trim().toLowerCase();
    if (ten === 'from') {
      const valGoc = viTriBang === -1 ? '' : cap.slice(viTriBang + 1);
      giaTriFrom.push(valGoc);
    }
  }

  if (giaTriFrom.length === 0) {
    return { link, hopLe: false, from: null, lyDo: 'thieu_from' };
  }

  const tapBien = taoTapBien(tuyChon);
  const daChuan = [];

  for (const valGoc of giaTriFrom) {
    const gocTrim = valGoc.trim();
    const decoded = giaiMaAnToan(valGoc);
    const cat = decoded.trim();
    if (gocTrim === '' || cat === '') {
      return { link, hopLe: false, from: '', lyDo: 'thieu_from' };
    }
    if (tapBien.size > 0 && (tapBien.has(gocTrim) || tapBien.has(cat))) {
      daChuan.push(tapBien.has(gocTrim) ? gocTrim : cat);
      continue;
    }
    const chuan = chuanHoaFrom(decoded);
    if (!MAU_FROM.test(chuan) || !TAP_FROM_HOP_LE.has(chuan)) {
      return { link, hopLe: false, from: decoded, lyDo: 'from_khong_hop_le' };
    }
    daChuan.push(chuan);
  }

  if (daChuan.length > 1) {
    return { link, hopLe: false, from: daChuan.join(','), lyDo: 'trung_from' };
  }

  return { link, hopLe: true, from: daChuan[0], lyDo: null };
}

function kiemTraNoiDung(noiDung, nguon = '<chuoi>', tuyChon = {}) {
  const tenNguon = typeof nguon === 'string' && nguon.length > 0 ? nguon : '<chuoi>';
  const duoi = path.extname(tenNguon).toLowerCase();
  const laMaJs =
    tuyChon && typeof tuyChon.laMaJs === 'boolean'
      ? tuyChon.laMaJs
      : DUOI_TEP_JS.has(duoi);
  const danhSach = trichLinkGo(noiDung, { ...tuyChon, laMaJs });
  const ketQua = [];
  const loi = [];

  for (const muc of danhSach) {
    const kt = kiemTraLinkGo(muc.link, tuyChon);
    const banGhi = {
      nguon: tenNguon,
      dong: muc.dong,
      link: kt.link,
      hopLe: kt.hopLe,
      from: kt.from,
      lyDo: kt.lyDo,
    };
    ketQua.push(banGhi);
    if (!kt.hopLe) loi.push(banGhi);
  }

  return {
    nguon: tenNguon,
    tongLink: ketQua.length,
    soHopLe: ketQua.length - loi.length,
    soLoi: loi.length,
    hopLe: loi.length === 0,
    ketQua,
    loi,
  };
}

function gomTepCanQuet(duongDan, boQuaThuMuc, duoiTep, ketQuaTep, loiDoc, laGoc, tuyChonQuet) {
  let stat;
  try {
    stat = laGoc ? fs.statSync(duongDan) : fs.lstatSync(duongDan);
  } catch (err) {
    loiDoc.push({ nguon: duongDan, lyDo: err.message });
    return;
  }

  if (!laGoc && stat.isSymbolicLink()) return;

  if (stat.isFile()) {
    const duongDanThuc = path.resolve(duongDan);
    if (!laGoc && tuyChonQuet.boQuaBanThan && duongDanThuc === TEP_HIEN_TAI) return;
    if (!laGoc && tuyChonQuet.boQuaTepKiemThu && MAU_TEP_KIEM_THU.test(path.basename(duongDan))) {
      return;
    }
    const duoi = path.extname(duongDan).toLowerCase();
    if (laGoc || duoiTep.has(duoi)) {
      ketQuaTep.push(duongDan);
    }
    return;
  }

  if (stat.isDirectory()) {
    let mucCon;
    try {
      mucCon = fs.readdirSync(duongDan, { withFileTypes: true });
    } catch (err) {
      loiDoc.push({ nguon: duongDan, lyDo: err.message });
      return;
    }

    for (const entry of mucCon) {
      if (entry.isSymbolicLink()) continue;
      if (boQuaThuMuc.has(entry.name)) continue;
      const duongDanCon = path.join(duongDan, entry.name);
      if (entry.isDirectory()) {
        gomTepCanQuet(duongDanCon, boQuaThuMuc, duoiTep, ketQuaTep, loiDoc, false, tuyChonQuet);
      } else if (entry.isFile()) {
        const duongDanThuc = path.resolve(duongDanCon);
        if (tuyChonQuet.boQuaBanThan && duongDanThuc === TEP_HIEN_TAI) continue;
        if (tuyChonQuet.boQuaTepKiemThu && MAU_TEP_KIEM_THU.test(entry.name)) continue;
        const duoi = path.extname(entry.name).toLowerCase();
        if (duoiTep.has(duoi)) {
          ketQuaTep.push(duongDanCon);
        }
      }
    }
  }
}

function quetThuMuc(danhSachDuongDan, tuyChon = {}) {
  const mucTieu = Array.isArray(danhSachDuongDan)
    ? danhSachDuongDan.filter((p) => typeof p === 'string' && p.trim() !== '')
    : typeof danhSachDuongDan === 'string' && danhSachDuongDan.trim() !== ''
      ? [danhSachDuongDan]
      : [];

  const boQuaThuMuc =
    tuyChon && tuyChon.boQuaThuMuc instanceof Set
      ? tuyChon.boQuaThuMuc
      : Array.isArray(tuyChon && tuyChon.boQuaThuMuc)
        ? new Set(tuyChon.boQuaThuMuc)
        : THU_MUC_BO_QUA_MAC_DINH;

  const duoiTep =
    tuyChon && tuyChon.duoiTep instanceof Set
      ? tuyChon.duoiTep
      : Array.isArray(tuyChon && tuyChon.duoiTep)
        ? new Set(tuyChon.duoiTep.map((d) => d.toLowerCase()))
        : DUOI_TEP_MAC_DINH;

  const tuyChonQuet = {
    boQuaBanThan: !(tuyChon && tuyChon.boQuaBanThan === false),
    boQuaTepKiemThu: !(tuyChon && tuyChon.boQuaTepKiemThu === false),
  };

  const danhSachTep = [];
  const loiDoc = [];

  for (const duongDan of mucTieu) {
    gomTepCanQuet(duongDan, boQuaThuMuc, duoiTep, danhSachTep, loiDoc, true, tuyChonQuet);
  }

  let tongLink = 0;
  let soHopLe = 0;
  let soLoi = 0;
  const loi = [];
  const chiTiet = [];

  for (const tep of danhSachTep) {
    let noiDung;
    try {
      noiDung = fs.readFileSync(tep, 'utf8');
    } catch (err) {
      loiDoc.push({ nguon: tep, lyDo: err.message });
      continue;
    }

    const kq = kiemTraNoiDung(noiDung, tep, tuyChon);
    tongLink += kq.tongLink;
    soHopLe += kq.soHopLe;
    soLoi += kq.soLoi;
    if (kq.loi.length > 0) loi.push(...kq.loi);
    if (kq.tongLink > 0) chiTiet.push(kq);
  }

  return {
    tongTep: danhSachTep.length,
    tongLink,
    soHopLe,
    soLoi,
    loi,
    loiDoc,
    chiTiet,
    hopLe: soLoi === 0 && loiDoc.length === 0,
  };
}

function chayCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const args = Array.isArray(argv) ? argv : [];
  let xuatJson = false;
  const bienDuocDuyet = [];
  const boQuaBoSung = [];
  const duongDan = [];
  let hetCo = false;

  for (let idx = 0; idx < args.length; idx += 1) {
    const arg = args[idx];
    if (typeof arg !== 'string' || arg === '') continue;
    if (!hetCo && arg === '--') {
      hetCo = true;
      continue;
    }
    if (!hetCo && arg === '--json') {
      xuatJson = true;
    } else if (!hetCo && arg.startsWith('--bien=')) {
      const val = arg.slice('--bien='.length).trim();
      if (!val) {
        io.stderr.write('Lỗi tham số: cờ --bien= yêu cầu giá trị không rỗng.\n');
        return 1;
      }
      bienDuocDuyet.push(val);
    } else if (!hetCo && arg === '--bien') {
      const next = args[idx + 1];
      if (typeof next !== 'string' || next.trim() === '' || next.startsWith('-')) {
        io.stderr.write('Lỗi tham số: cờ --bien yêu cầu một giá trị đi kèm.\n');
        return 1;
      }
      bienDuocDuyet.push(next.trim());
      idx += 1;
    } else if (!hetCo && arg.startsWith('--bo-qua=')) {
      const val = arg.slice('--bo-qua='.length).trim();
      if (!val) {
        io.stderr.write('Lỗi tham số: cờ --bo-qua= yêu cầu tên thư mục hoặc tệp.\n');
        return 1;
      }
      for (const muc of val.split(',')) {
        if (muc.trim()) boQuaBoSung.push(muc.trim());
      }
    } else if (!hetCo && arg === '--bo-qua') {
      const next = args[idx + 1];
      if (typeof next !== 'string' || next.trim() === '' || next.startsWith('-')) {
        io.stderr.write('Lỗi tham số: cờ --bo-qua yêu cầu tên thư mục hoặc tệp đi kèm.\n');
        return 1;
      }
      for (const muc of next.split(',')) {
        if (muc.trim()) boQuaBoSung.push(muc.trim());
      }
      idx += 1;
    } else if (!hetCo && arg.startsWith('-')) {
      io.stderr.write(
        `Lỗi tham số: cờ không được hỗ trợ "${arg}". Chỉ hỗ trợ --json, --bien=<giá_trị>, --bo-qua=<mục>.\n`,
      );
      return 1;
    } else {
      duongDan.push(arg);
    }
  }

  const mucTieu = duongDan.length > 0 ? duongDan : [process.cwd()];
  const boQuaThuMuc = new Set(THU_MUC_BO_QUA_MAC_DINH);
  for (const muc of boQuaBoSung) boQuaThuMuc.add(muc);

  const kq = quetThuMuc(mucTieu, { bienDuocDuyet, boQuaThuMuc });

  if (xuatJson) {
    io.stdout.write(`${JSON.stringify(kq, null, 2)}\n`);
  } else {
    io.stdout.write(
      `Đã quét ${kq.tongTep} tệp, tìm thấy ${kq.tongLink} liên kết chuyển hướng (${kq.soHopLe} hợp lệ, ${kq.soLoi} lỗi).\n`,
    );
    for (const muc of kq.loi) {
      const chiTietFrom = muc.from === null ? 'thiếu tham số from' : `from="${muc.from}"`;
      io.stderr.write(`LỖI [${muc.lyDo}] ${muc.nguon}:${muc.dong} -> ${muc.link} (${chiTietFrom})\n`);
    }
    for (const err of kq.loiDoc) {
      io.stderr.write(`LỖI ĐỌC ${err.nguon}: ${err.lyDo}\n`);
    }
  }

  return kq.hopLe ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = chayCli(process.argv.slice(2));
}

module.exports = {
  FROM_HOP_LE,
  TAP_FROM_HOP_LE,
  FROM_WORKER_GAN,
  MAU_FROM,
  chuanHoaFrom,
  laFromHopLe,
  loaiChuThichVaRegexJs,
  trichLinkGo,
  kiemTraLinkGo,
  kiemTraNoiDung,
  quetThuMuc,
  chayCli,
};
