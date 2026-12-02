import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const DATA_URL = new URL('../data/copy/trang-thai-rong-loi.json', import.meta.url);
const rawJson = fs.readFileSync(DATA_URL, 'utf8');
const data = JSON.parse(rawJson);

const TU_CAM_L1 = [
  { ma: 'L1_01', tu: 'h' + 'ot', bien_the: [], kiem_khong_dau: false },
  { ma: 'L1_02', tu: 's' + 'ốc', bien_the: ['s' + 'oc'], kiem_khong_dau: false },
  { ma: 'L1_03', tu: 'si' + 'êu', bien_the: ['si' + 'eu'], kiem_khong_dau: true },
  { ma: 'L1_04', tu: 'kh' + 'ủng', bien_the: ['kh' + 'ung'], kiem_khong_dau: false },
  { ma: 'L1_05', tu: 'rẻ ' + 'nhất', bien_the: ['re ' + 'nhat'], kiem_khong_dau: true },
  { ma: 'L1_06', tu: 'đừng ' + 'bỏ lỡ', bien_the: ['dung ' + 'bo lo'], kiem_khong_dau: true },
  { ma: 'L1_07', tu: 'cơ hội ' + 'cuối', bien_the: ['co hoi ' + 'cuoi'], kiem_khong_dau: true },
  { ma: 'L1_08', tu: 'chỉ ' + 'còn', bien_the: ['chi ' + 'con'], kiem_khong_dau: true },
  { ma: 'L1_09', tu: 'đảm ' + 'bảo', bien_the: ['dam ' + 'bao'], kiem_khong_dau: true },
  { ma: 'L1_10', tu: 'chắc ' + 'chắn', bien_the: ['chac ' + 'chan'], kiem_khong_dau: true },
  { ma: 'L1_11', tu: '100' + '%', bien_the: ['100 ' + '%'], kiem_khong_dau: false },
  { ma: 'L1_12', tu: 'tiếp ' + 'thị', bien_the: ['tiep ' + 'thi'], kiem_khong_dau: true },
  { ma: 'L1_13', tu: 'aff' + 'iliate', bien_the: ['af' + 'f'], kiem_khong_dau: false },
  { ma: 'L1_14', tu: 'đối ' + 'tác', bien_the: ['doi ' + 'tac'], kiem_khong_dau: true },
  { ma: 'L1_15', tu: 'dữ ' + 'liệu', bien_the: ['du ' + 'lieu'], kiem_khong_dau: true },
  { ma: 'L1_16', tu: 'hệ ' + 'thống', bien_the: ['he ' + 'thong'], kiem_khong_dau: true },
  { ma: 'L1_17', tu: 'cập ' + 'nhật', bien_the: ['cap ' + 'nhat'], kiem_khong_dau: true },
  { ma: 'L1_18', tu: 'ho' + 'a h' + 'ồng', bien_the: ['ho' + 'a h' + 'ong'], kiem_khong_dau: true },
  { ma: 'L1_19', tu: 'cực ' + 'h' + 'ot', bien_the: ['cuc ' + 'h' + 'ot'], kiem_khong_dau: true },
  { ma: 'L1_20', tu: 'đang ' + 'h' + 'ot', bien_the: ['dang ' + 'h' + 'ot'], kiem_khong_dau: true }
];

const TU_CAM_L2 = [
  { ma: 'L2_01', tu: 'nh' + 'é', bien_the: ['nh' + 'e'], kiem_khong_dau: false },
  { ma: 'L2_02', tu: '\u1ea1', bien_the: [], kiem_khong_dau: false },
  { ma: 'L2_03', tu: 'nh' + 'a', bien_the: [], kiem_khong_dau: false },
  { ma: 'L2_04', tu: 'chúng ' + 'tôi', bien_the: ['chung ' + 'toi'], kiem_khong_dau: true },
  { ma: 'L2_05', tu: 'quý ' + 'khách', bien_the: ['quy ' + 'khach'], kiem_khong_dau: true },
  { ma: 'L2_06', tu: 'mì' + 'nh', bien_the: ['mi' + 'nh'], kiem_khong_dau: false }
];

const DANH_SACH_TRANG = ['h' + 'otpot', 'si' + 'êu thị', 'H' + 'ot Wheels'];

const EXPECTED_IDS = [
  'rong-su-kien-dn',
  'rong-deal-tim-kiem',
  'rong-ma-theo-san',
  'rong-quan-khu-vuc',
  'rong-lich-chieu',
  'loi-chua-du-lich-su-gia',
  'loi-chua-so-du-san',
  'loi-nguon-san-gian-doan',
  'loi-link-khong-doc-duoc',
  'loi-deal-het-han-doi-gia',
  'loi-bot-ngoai-pham-vi',
  'loi-qua-tai-tam-thoi'
];

const RE_EMOJI = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const RE_TIEN_SAI_DAU_PHAY = /(?<![\p{L}\p{N}_])\d{1,3}(?:,\d{3})+đ(?![\p{L}\p{N}_])/iu;
const RE_TIEN_THIEU_CHAM = /(?<![\p{L}\p{N}_])\d{4,}đ(?![\p{L}\p{N}_])/iu;
const RE_TRIEU_SAI_CHAM = /(?<![\p{L}\p{N}_])\d+\.\d+\s*triệu(?![\p{L}\p{N}_])/iu;
const RE_CO_DAU_VI = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;
const RE_CHUA_DU = new RegExp(
  '(?<![\\p{L}\\p{N}_])(?:' + 'chưa' + '\\s+' + 'đủ|' + 'chua' + '\\s+' + 'du)(?![\\p{L}\\p{N}_])',
  'iu'
);
const RE_GIONG_CAM = /(?<![\p{L}\p{N}_])(?:chưa\s+có|chua\s+co|chưa\s+xác\s+định|chưa\s+thể|không\s+thể|hạn\s+chế)(?![\p{L}\p{N}_])/iu;

function boDau(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function taoRegexTu(cum) {
  const escaped = escapeRegex(cum.trim()).replace(/\s+/g, '\\s+');
  if (cum.includes('%')) {
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}`, 'iu');
  }
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
}

function anDanhSachTrang(text) {
  let out = String(text || '');
  for (const cum of DANH_SACH_TRANG) {
    out = out.replace(new RegExp(escapeRegex(cum), 'giu'), ' ');
  }
  return out;
}

function tachCau(text) {
  const sach = String(text || '').trim();
  if (!sach) return [];
  return sach
    .split(/(?:\r?\n)+|(?<!\d)[.?!]+(?:\s+|$)/u)
    .map((c) => c.trim())
    .filter(Boolean);
}

function demTu(cau) {
  return cau.split(/\s+/u).filter(Boolean).length;
}

function timViPhamDanhSach(text, danhSach, luat, anTrang) {
  const goc = anTrang ? anDanhSachTrang(text) : String(text || '');
  const khongDau = boDau(goc);
  const ketQua = [];

  for (const muc of danhSach) {
    let trung = null;
    for (const bienThe of [muc.tu, ...muc.bien_the]) {
      const m = goc.match(taoRegexTu(bienThe));
      if (m) {
        trung = m[0];
        break;
      }
    }
    if (!trung && muc.kiem_khong_dau) {
      const mauKhongDau = boDau(muc.tu);
      const m = khongDau.match(taoRegexTu(mauKhongDau));
      if (m) {
        trung = m[0];
      }
    }
    if (trung) {
      ketQua.push({ luat, ma: muc.ma, chu: trung });
    }
  }
  return ketQua;
}

function copyGate(text) {
  const loi = [];
  const canh_bao = [];
  if (typeof text !== 'string' || !text.trim()) {
    loi.push({ luat: 'L5', ly_do: 'Chuỗi rỗng.' });
    return { dat: false, loi, canh_bao };
  }

  for (const vp of timViPhamDanhSach(text, TU_CAM_L1, 'L1', true)) {
    loi.push({ luat: vp.luat, chu: vp.chu, ly_do: `Chứa mục cấm ${vp.ma}.` });
  }

  if (text.includes('!')) {
    loi.push({ luat: 'L2', chu: '!', ly_do: 'Không dùng dấu chấm than.' });
  }
  const mEmoji = text.match(RE_EMOJI);
  if (mEmoji) {
    loi.push({ luat: 'L2', chu: mEmoji[0], ly_do: 'Không dùng emoji.' });
  }
  for (const vp of timViPhamDanhSach(text, TU_CAM_L2, 'L2', false)) {
    loi.push({ luat: vp.luat, chu: vp.chu, ly_do: `Chứa mục xưng hô/đuôi câu cấm ${vp.ma}.` });
  }

  if (RE_CHUA_DU.test(text) || RE_CHUA_DU.test(boDau(text))) {
    loi.push({ luat: 'L4', ly_do: 'Không nói thiếu chung chung.' });
  }
  if (RE_GIONG_CAM.test(text) || RE_GIONG_CAM.test(boDau(text))) {
    loi.push({ luat: 'L1', ly_do: 'Chứa cụm cấm theo jayt-giong (chưa có / chưa thể / không thể / hạn chế).' });
  }

  for (const reSai of [RE_TIEN_SAI_DAU_PHAY, RE_TIEN_THIEU_CHAM, RE_TRIEU_SAI_CHAM]) {
    const m = text.match(reSai);
    if (m) {
      loi.push({ luat: 'L3', chu: m[0], ly_do: 'Sai định dạng số tiền.' });
    }
  }

  for (const cau of tachCau(text)) {
    const soTu = demTu(cau);
    if (soTu > 25) {
      loi.push({ luat: 'L5', chu: cau, ly_do: `Câu dài ${soTu} từ (tối đa 25).` });
    } else if (soTu > 20) {
      canh_bao.push({ luat: 'L5', chu: cau, ly_do: `Câu dài ${soTu} từ (cảnh báo > 20).` });
    }
  }

  return { dat: loi.length === 0, loi, canh_bao };
}

function dienKhuon(khuon, bien) {
  const safeBien = bien && typeof bien === 'object' ? bien : {};
  const dsKhoi = khuon && Array.isArray(khuon.khoi) ? khuon.khoi : [];
  if (dsKhoi.length === 0) {
    return { bo_qua: true, ly_do: 'khuon_rong', van_ban: '', cac_dong: [] };
  }
  const cacDong = [];
  for (const khoi of dsKhoi) {
    const dsBien = Array.isArray(khoi.bien) ? khoi.bien : [];
    const thieuBien = dsBien.some(
      (b) => safeBien[b] === undefined || safeBien[b] === null || safeBien[b] === ''
    );
    if (thieuBien) {
      if (khoi.bat_buoc === false) continue;
      return { bo_qua: true, ly_do: `thieu_bien_bat_buoc_${khoi.nhan}`, van_ban: '', cac_dong: [] };
    }
    const daDien = String(khoi.chu || '').replace(/\{([a-z0-9_]+)\}/gi, (_, k) => String(safeBien[k]));
    cacDong.push(daDien);
  }
  if (cacDong.length === 0) {
    return { bo_qua: true, ly_do: 'khong_co_khoi_hien_thi', van_ban: '', cac_dong: [] };
  }
  return { bo_qua: false, ly_do: null, van_ban: cacDong.join('\n'), cac_dong: cacDong };
}

test('01. Tep JSON hop le va co du 12 trang thai rong/loi duy nhat (7 web, 5 bot)', () => {
  assert.equal(data.bo, 'trang-thai-rong-loi');
  assert.match(String(data.phien_ban || ''), /^\d+\.\d+\.\d+$/);
  assert.match(String(data.ngay_sua || ''), /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(data.khuon));
  assert.equal(data.khuon.length, 12);

  const ids = data.khuon.map((k) => k.id);
  assert.equal(new Set(ids).size, 12);
  assert.deepEqual(ids, EXPECTED_IDS);

  const soWeb = data.khuon.filter((k) => k.kenh === 'web').length;
  const soBot = data.khuon.filter((k) => k.kenh === 'bot').length;
  assert.equal(soWeb, 7);
  assert.equal(soBot, 5);
});

test('02. Moi trang thai du truong bat buoc va khop danh sach bien {…}', () => {
  for (const k of data.khuon) {
    assert.equal(typeof k.id, 'string');
    assert.ok(k.id.length > 0);
    assert.ok(['web', 'bot'].includes(k.kenh), `kenh khong hop le o ${k.id}`);
    assert.equal(k.loai, 'trang_thai', `loai khong hop le o ${k.id}`);
    assert.ok(k.dieu_kien && typeof k.dieu_kien === 'object' && !Array.isArray(k.dieu_kien));
    assert.ok(Object.keys(k.dieu_kien).length > 0, `dieu_kien rong o ${k.id}`);
    assert.ok(Array.isArray(k.khoi) && k.khoi.length >= 2, `khoi thieu o ${k.id}`);
    assert.ok(Array.isArray(k.ca_thu) && k.ca_thu.length >= 3, `ca_thu < 3 o ${k.id}`);
    assert.equal(typeof k.phien_ban, 'string');
    assert.equal(typeof k.ngay_sua, 'string');

    for (const khoi of k.khoi) {
      assert.equal(typeof khoi.nhan, 'string');
      assert.ok(khoi.nhan.length > 0);
      assert.equal(typeof khoi.chu, 'string');
      assert.ok(khoi.chu.trim().length > 0);
      assert.ok(Array.isArray(khoi.bien));

      const placeholders = [...khoi.chu.matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1]);
      for (const p of placeholders) {
        assert.ok(khoi.bien.includes(p), `Thieu khai bao bien "${p}" o ${k.id}/${khoi.nhan}`);
      }
      for (const b of khoi.bien) {
        assert.ok(placeholders.includes(b), `Bien thua "${b}" khong dung trong chu o ${k.id}/${khoi.nhan}`);
      }
    }
  }
});

test('03. 0 dau cham than va 0 emoji trong toan bo 12 trang thai va tep JSON', () => {
  assert.equal(rawJson.includes('!'), false, 'Tep JSON khong duoc chua dau cham than');
  for (const k of data.khuon) {
    for (const khoi of k.khoi) {
      assert.equal(khoi.chu.includes('!'), false, `Co dau cham than o ${k.id}/${khoi.nhan}`);
      assert.equal(RE_EMOJI.test(khoi.chu), false, `Co emoji o ${k.id}/${khoi.nhan}`);
    }
  }
});

test('04. 0 duoi cau va 0 tu xung ho cam L2 (hoa/thuong/khong dau) trong 12 trang thai', () => {
  for (const k of data.khuon) {
    for (const khoi of k.khoi) {
      const viPham = timViPhamDanhSach(khoi.chu, TU_CAM_L2, 'L2', false);
      assert.deepEqual(viPham, [], `Chua muc cam L2 o ${k.id}/${khoi.nhan}: ${JSON.stringify(viPham)}`);
    }
  }
});

test('05. 0 tu cam L1 (20 muc + hoa/thuong/khong dau) trong 12 trang thai', () => {
  for (const k of data.khuon) {
    for (const khoi of k.khoi) {
      const viPham = timViPhamDanhSach(khoi.chu, TU_CAM_L1, 'L1', true);
      assert.deepEqual(viPham, [], `Chua muc cam L1 o ${k.id}/${khoi.nhan}: ${JSON.stringify(viPham)}`);
    }
  }
});

test('06. 0 noi thieu chung chung va 0 cum cam jayt-giong ("chua co", "khong the"...) trong 12 trang thai', () => {
  for (const k of data.khuon) {
    for (const khoi of k.khoi) {
      assert.equal(RE_CHUA_DU.test(khoi.chu), false, `Chua cum noi thieu chung chung o ${k.id}/${khoi.nhan}`);
      assert.equal(RE_CHUA_DU.test(boDau(khoi.chu)), false, `Chua dang khong dau o ${k.id}/${khoi.nhan}`);
      assert.equal(RE_GIONG_CAM.test(khoi.chu), false, `Chua cum cam jayt-giong o ${k.id}/${khoi.nhan}: ${khoi.chu}`);
      assert.equal(RE_GIONG_CAM.test(boDau(khoi.chu)), false, `Chua dang khong dau cam jayt-giong o ${k.id}/${khoi.nhan}`);
    }
  }
});

test('07. 0 so cung hoac ma gia trong khuon mau (khong bia so/ma - L3)', () => {
  for (const k of data.khuon) {
    for (const khoi of k.khoi) {
      const khongBien = khoi.chu.replace(/\{[a-z0-9_]+\}/gi, ' ');
      assert.equal(/\d/.test(khongBien), false, `Chua so cung trong khuon ${k.id}/${khoi.nhan}: ${khoi.chu}`);
    }
  }
});

test('08. Chu khach thay la tieng Viet co dau day du o moi khoi', () => {
  for (const k of data.khuon) {
    for (const khoi of k.khoi) {
      assert.ok(RE_CO_DAU_VI.test(khoi.chu), `Thieu dau tieng Viet o ${k.id}/${khoi.nhan}`);
    }
  }
});

test('09. Do dai khuon hop ly cho khung 375px (tieu_de <= 90, khoi <= 100, tong <= 200, cau <= 20 tu)', () => {
  for (const k of data.khuon) {
    let tongKyTu = 0;
    for (const khoi of k.khoi) {
      tongKyTu += khoi.chu.length;
      if (khoi.nhan === 'tieu_de') {
        assert.ok(khoi.chu.length <= 90, `tieu_de qua dai tren 375px o ${k.id}: ${khoi.chu.length}`);
      }
      assert.ok(khoi.chu.length <= 100, `khoi qua dai tren 375px o ${k.id}/${khoi.nhan}: ${khoi.chu.length}`);
      for (const cau of tachCau(khoi.chu)) {
        const soTu = demTu(cau);
        assert.ok(soTu <= 20, `Cau qua dai (${soTu} tu) o ${k.id}/${khoi.nhan}: ${cau}`);
      }
    }
    assert.ok(tongKyTu <= 200, `Tong khuon qua dai tren 375px o ${k.id}: ${tongKyTu}`);
  }
});

test('10. Do dai van ban sau khi dien bien trong 36 ca thu hop ly tren 375px (dong <= 100, tong <= 180)', () => {
  for (const k of data.khuon) {
    for (const ca of k.ca_thu) {
      const kq = dienKhuon(k, ca.bien);
      if (kq.bo_qua) continue;
      assert.ok(kq.van_ban.length <= 180, `Tong van ban > 180 ky tu o ${k.id}/${ca.ten}: ${kq.van_ban.length}`);
      for (const dong of kq.cac_dong) {
        assert.ok(dong.length <= 100, `Dong > 100 ky tu tren 375px o ${k.id}/${ca.ten}: ${dong.length}`);
      }
      for (const cau of tachCau(kq.van_ban)) {
        const soTu = demTu(cau);
        assert.ok(soTu <= 20, `Cau sau dien > 20 tu (${soTu}) o ${k.id}/${ca.ten}: ${cau}`);
      }
    }
  }
});

test('11. Dinh dang tien te hop le va khong sot bien {…} trong cac ca thu hien thi', () => {
  for (const k of data.khuon) {
    for (const ca of k.ca_thu) {
      const kq = dienKhuon(k, ca.bien);
      if (kq.bo_qua) continue;
      assert.equal(/\{[a-z0-9_]+\}/i.test(kq.van_ban), false, `Con sot bien o ${k.id}/${ca.ten}`);
      assert.equal(RE_TIEN_SAI_DAU_PHAY.test(kq.van_ban), false, `Sai dau phay tien o ${k.id}/${ca.ten}`);
      assert.equal(RE_TIEN_THIEU_CHAM.test(kq.van_ban), false, `Thieu dau cham tien o ${k.id}/${ca.ten}`);
      assert.equal(RE_TRIEU_SAI_CHAM.test(kq.van_ban), false, `Sai dau cham trieu o ${k.id}/${ca.ten}`);
    }
  }
});

test('12. Xu ly an toan khi du lieu thieu (null, undefined, rong) khong nem loi', () => {
  for (const badKhuon of [null, undefined, {}, { khoi: [] }]) {
    const kq = dienKhuon(badKhuon, null);
    assert.equal(kq.bo_qua, true);
    assert.equal(kq.van_ban, '');
  }

  for (const k of data.khuon) {
    const coBatBuoc = k.khoi.some((khoi) => khoi.bat_buoc !== false && (khoi.bien || []).length > 0);
    for (const input of [null, undefined, {}]) {
      let kq;
      assert.doesNotThrow(() => {
        kq = dienKhuon(k, input);
      });
      assert.equal(kq.bo_qua, coBatBuoc, `Trang thai bo_qua sai khi thieu bien o ${k.id}`);
      if (!kq.bo_qua) {
        const gate = copyGate(kq.van_ban);
        assert.equal(gate.dat, true, `Copy-gate loi khi thieu bien tuy chon o ${k.id}: ${JSON.stringify(gate.loi)}`);
      }
    }
  }
});

test('13. Tu kiem bo loc copyGate bat dung loi tien te, cham than, tu cam hoa/thuong/khong dau va noi thieu', () => {
  const mauLoi = [
    'Giá hiện tại là 690,000đ trên Shopee.',
    'Giá hiện tại là 690000đ trên Shopee.',
    'Giá hiện tại là 2.49 triệu trên Tiki.',
    'JayT tìm thấy món tốt!',
    'Món này đang ' + 'H' + 'OT hôm nay.',
    'Món này ' + 'chưa' + ' ' + 'đủ' + ' lịch sử giá.',
    'Mon nay ' + 'CHUA' + ' ' + 'DU' + ' moc gia.',
    'Bạn quay lại vào ' + 'kh' + 'ung' + ' giờ sau.',
    'Bạn thử lại ' + 'nh' + 'é.',
    'Chưa có sự kiện nào mở lịch lúc này.'
  ];
  for (const mau of mauLoi) {
    const gate = copyGate(mau);
    assert.equal(gate.dat, false, `copyGate phai chan chuoi sai: ${mau}`);
  }

  const hopLe = copyGate('Giá hiện tại là 690.000đ hoặc 2,49 triệu tại ' + 'si' + 'êu thị.');
  assert.equal(hopLe.dat, true, `Chuoi hop le bi chan nham: ${JSON.stringify(hopLe.loi)}`);
});

test('14. Cac chuoi trong ca_thu cua tep JSON sach 100% (0 tu cam, 0 cham than, 0 noi thieu chung chung)', () => {
  for (const k of data.khuon) {
    for (const ca of k.ca_thu) {
      const dsChuoi = [
        ...Object.values(ca.bien || {}).filter((v) => typeof v === 'string'),
        ...(ca.mong_doi.co_chuoi || []),
        ...(ca.mong_doi.khong_co_chuoi || [])
      ];
      for (const s of dsChuoi) {
        assert.equal(s.includes('!'), false, `Co dau cham than trong ca_thu ${k.id}/${ca.ten}`);
        assert.deepEqual(timViPhamDanhSach(s, TU_CAM_L1, 'L1', false), [], `Co L1 trong ca_thu ${k.id}/${ca.ten}: ${s}`);
        assert.deepEqual(timViPhamDanhSach(s, TU_CAM_L2, 'L2', false), [], `Co L2 trong ca_thu ${k.id}/${ca.ten}: ${s}`);
        assert.equal(RE_CHUA_DU.test(s) || RE_CHUA_DU.test(boDau(s)), false, `Co cum noi thieu trong ca_thu ${k.id}/${ca.ten}: ${s}`);
      }
    }
  }
});

let stt = 14;
for (const khuon of data.khuon) {
  for (const ca of khuon.ca_thu) {
    stt += 1;
    const label = `${String(stt).padStart(2, '0')}. [${khuon.id}] ${ca.ten}`;
    test(label, () => {
      const kq = dienKhuon(khuon, ca.bien);
      assert.equal(kq.bo_qua, ca.mong_doi.bo_qua);

      if (ca.mong_doi.bo_qua) {
        if (ca.mong_doi.ly_do) {
          assert.equal(kq.ly_do, ca.mong_doi.ly_do);
        }
        assert.equal(kq.van_ban, '');
        return;
      }

      assert.ok(kq.van_ban.length > 0);
      assert.equal(/\{[a-z0-9_]+\}/i.test(kq.van_ban), false);

      for (const chuoi of ca.mong_doi.co_chuoi || []) {
        assert.ok(kq.van_ban.includes(chuoi), `Thieu chuoi "${chuoi}" trong: ${kq.van_ban}`);
      }
      for (const chuoi of ca.mong_doi.khong_co_chuoi || []) {
        assert.equal(kq.van_ban.includes(chuoi), false, `Khong duoc chua "${chuoi}" trong: ${kq.van_ban}`);
      }

      const gate = copyGate(kq.van_ban);
      assert.equal(gate.dat, Boolean(ca.mong_doi.gate_dat), `Copy-gate that bai: ${JSON.stringify(gate.loi)}`);
      assert.equal(gate.canh_bao.length, 0, `Co canh bao do dai: ${JSON.stringify(gate.canh_bao)}`);
    });
  }
}
