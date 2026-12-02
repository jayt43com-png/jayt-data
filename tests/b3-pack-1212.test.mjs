import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PACK_PATH = fileURLToPath(
  new URL('../kenh/lich-mua-1212-pack.json', import.meta.url)
);

const EXPECTED_STATUS = 'CHO_CHU_TICH_DUYET';
const THU_MAP = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const URL_IN_TEXT_RE = /jayt43\.com(\/[^\s]+)/g;

const EXCLAMATION_RE = /!/;
const NHE_RE = /(?<![\p{L}\p{N}_])(nhé|nhe)(?![\p{L}\p{N}_])/iu;
const HYPE_RE = /(?<![\p{L}\p{N}_])(hot|sốc|soc|siêu|sieu)(?![\p{L}\p{N}_])/iu;

const BANNED_RE_LIST = [
  { ten: 'hoa hồng', re: /(?<![\p{L}\p{N}_])hoa\s+hồng(?![\p{L}\p{N}_])/iu },
  { ten: 'hoa hong', re: /(?<![\p{L}\p{N}_])hoa\s+hong(?![\p{L}\p{N}_])/iu },
  { ten: 'affiliate', re: /(?<![\p{L}\p{N}_])affiliate(?![\p{L}\p{N}_])/iu },
  { ten: 'tiếp thị liên kết', re: /tiếp\s+thị\s+liên\s+kết/iu },
  { ten: 'năm ngoái', re: /năm\s+ngoái/iu },
  { ten: '12.12 năm trước', re: /12\.12\s+năm\s+trước/iu },
  { ten: 'cam kết rẻ nhất', re: /cam\s+kết\s+rẻ\s+nhất/iu },
  { ten: 'rẻ nhất thị trường', re: /rẻ\s+nhất\s+thị\s+trường/iu },
  { ten: 'bảo đảm rẻ nhất', re: /bảo\s+đảm\s+rẻ\s+nhất/iu }
];

const FAKE_SCARCITY_RE_LIST = [
  { ten: 'chỉ còn vài', re: /chỉ\s+còn\s+vài/iu },
  { ten: 'sắp hết', re: /sắp\s+hết/iu },
  { ten: 'cháy hàng', re: /cháy\s+hàng/iu },
  { ten: 'kẻo lỡ', re: /kẻo\s+lỡ/iu },
  { ten: 'bỏ lỡ', re: /bỏ\s+lỡ/iu },
  { ten: 'nhanh tay', re: /nhanh\s+tay/iu },
  { ten: 'chốt ngay kẻo', re: /chốt\s+ngay\s+kẻo/iu },
  { ten: 'mua ngay kẻo', re: /mua\s+ngay\s+kẻo/iu },
  { ten: 'duy nhất hôm nay', re: /duy\s+nhất\s+hôm\s+nay/iu },
  { ten: 'cơ hội cuối', re: /cơ\s+hội\s+cuối/iu },
  { ten: 'số lượng có hạn', re: /số\s+lượng\s+có\s+hạn/iu },
  { ten: 'đặt gấp', re: /đặt\s+gấp/iu }
];

function docPack() {
  const raw = readFileSync(PACK_PATH, 'utf8');
  return JSON.parse(raw);
}

function kiemTraTienTruocPhanTram(text) {
  const loi = [];
  if (typeof text !== 'string') return loi;
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes('%')) continue;
    const idxPct = line.indexOf('%');
    const idxTien = line.search(/(?:\d|\{[^}]+\})đ(?![\p{L}\p{N}])/u);
    if (idxTien === -1 || idxTien > idxPct) {
      loi.push(`Phần trăm không đứng sau số tiền: ${line.trim()}`);
    }
  }
  return loi;
}

function kiemTraCopyGate(text) {
  const loi = [];
  if (typeof text !== 'string') {
    return ['Nội dung thiếu hoặc không phải chuỗi'];
  }
  if (EXCLAMATION_RE.test(text)) {
    loi.push('Chứa dấu chấm than (!)');
  }
  if (NHE_RE.test(text)) {
    loi.push('Chứa từ "nhé"');
  }
  if (HYPE_RE.test(text)) {
    loi.push('Chứa từ thổi phồng (hot/sốc/siêu)');
  }
  for (const { ten, re } of BANNED_RE_LIST) {
    if (re.test(text)) {
      loi.push(`Chứa từ cấm: ${ten}`);
    }
  }
  for (const { ten, re } of FAKE_SCARCITY_RE_LIST) {
    if (re.test(text)) {
      loi.push(`Chứa khan hiếm giả: ${ten}`);
    }
  }
  loi.push(...kiemTraTienTruocPhanTram(text));
  return loi;
}

function trichXuatLinks(text) {
  if (typeof text !== 'string') return [];
  return Array.from(text.matchAll(URL_IN_TEXT_RE), (m) => m[1]);
}

function kiemTraLink(link, kenhHopLe, expectedKhung) {
  const loi = [];
  if (typeof link !== 'string' || !link.startsWith('/')) {
    return [`Link không hợp lệ: ${String(link)}`];
  }
  let parsed;
  try {
    parsed = new URL(link, 'https://jayt43.com');
  } catch {
    return [`Không phân tích được URL: ${link}`];
  }
  const from = parsed.searchParams.get('from');
  if (!from || !/^[a-z][a-z0-9_-]*$/.test(from) || !kenhHopLe.includes(from)) {
    loi.push(`Tham số from không hợp lệ (${String(from)}) trong ${link}`);
  }
  if (parsed.pathname === '/go') {
    const id = parsed.searchParams.get('id');
    const b = parsed.searchParams.get('b');
    const p = parsed.searchParams.get('p');
    if (!id || id.trim().length === 0) {
      loi.push(`Thiếu tham số id trong ${link}`);
    }
    if (expectedKhung && b !== expectedKhung) {
      loi.push(`Tham số b (${String(b)}) không khớp khung (${expectedKhung}) trong ${link}`);
    }
    if (!p || !/^[1-9]\d*$/.test(p)) {
      loi.push(`Tham số p không hợp lệ (${String(p)}) trong ${link}`);
    }
  }
  return loi;
}

function kiemTraGoi1212(pack) {
  const loi = [];
  if (!pack || typeof pack !== 'object') {
    return { hop_le: false, loi: ['Gói 12.12 thiếu hoặc không phải đối tượng JSON'] };
  }
  if (!Array.isArray(pack.lich) || pack.lich.length !== 10) {
    loi.push(`Cần đúng 10 ngày trong lich, thực tế: ${Array.isArray(pack.lich) ? pack.lich.length : 'không phải mảng'}`);
    return { hop_le: false, loi };
  }
  const kenhHopLe = Array.isArray(pack.quy_tac_chung?.kenh_hop_le)
    ? pack.quy_tac_chung.kenh_hop_le
    : ['telegram'];
  for (const item of pack.lich) {
    if (!item || typeof item !== 'object') {
      loi.push('Phần tử ngày trong lich bị rỗng');
      continue;
    }
    if (item.trang_thai !== EXPECTED_STATUS) {
      loi.push(`${item.ngay}: trang_thai không phải ${EXPECTED_STATUS}`);
    }
    loi.push(...kiemTraCopyGate(item.tieu_de));
    loi.push(...kiemTraCopyGate(item.noi_dung));
    const links = Array.isArray(item.links) ? item.links : [];
    for (const link of links) {
      loi.push(...kiemTraLink(link, kenhHopLe, item.khung));
    }
  }
  return { hop_le: loi.length === 0, loi };
}

function layTatCaChuoiVanBan(pack) {
  const ds = [];
  for (const day of pack.lich) {
    ds.push({ nhan: `${day.ngay}:tieu_de`, text: day.tieu_de });
    ds.push({ nhan: `${day.ngay}:noi_dung`, text: day.noi_dung });
    if (day.ghi_chu_he_thong !== undefined) {
      ds.push({ nhan: `${day.ngay}:ghi_chu_he_thong`, text: day.ghi_chu_he_thong });
    }
  }
  for (const [k, v] of Object.entries(pack.nhanh_du_lieu || {})) {
    ds.push({ nhan: `nhanh_du_lieu:${k}`, text: v });
  }
  return ds;
}

const pack = docPack();

test('01. Cấu trúc gói 12.12 hợp lệ và khóa cứng không tự đăng', () => {
  assert.equal(pack.chuoi, '12.12');
  assert.equal(pack.tu_ngay, '2026-12-03');
  assert.equal(pack.den_ngay, '2026-12-12');
  assert.equal(pack.trang_thai_goi, EXPECTED_STATUS);
  assert.equal(pack.tu_dong_dang, false);
  assert.equal(pack.du_lich_su_nam_ngoai, false);
  assert.equal(pack.quy_tac_chung.chan_khi_verdict_fail, true);
  assert.equal(pack.quy_tac_chung.gia_do_toi_da_gio, 2);
});

test('02. Đủ đúng 10 ngày liên tục từ 2026-12-03 đến 2026-12-12 và đúng thứ trong tuần', () => {
  assert.ok(Array.isArray(pack.lich));
  assert.equal(pack.lich.length, 10);

  const startMs = Date.parse('2026-12-03T00:00:00Z');
  const oneDayMs = 24 * 60 * 60 * 1000;
  const seenKhuon = new Set();

  for (let i = 0; i < 10; i += 1) {
    const day = pack.lich[i];
    const expectedDate = new Date(startMs + i * oneDayMs).toISOString().slice(0, 10);
    const expectedThu = THU_MAP[new Date(`${expectedDate}T00:00:00Z`).getUTCDay()];

    assert.equal(day.ngay, expectedDate, `Ngày thứ ${i + 1} bị lệch`);
    assert.equal(day.thu, expectedThu, `${expectedDate} sai thứ`);
    assert.match(day.gio_dang, /^\d{2}:\d{2}$/, `${expectedDate} sai định dạng giờ đăng`);
    assert.ok(!seenKhuon.has(day.khuon_id), `Trùng khuon_id: ${day.khuon_id}`);
    seenKhuon.add(day.khuon_id);
  }
});

test('03. 100% bài có trang_thai === CHO_CHU_TICH_DUYET, đủ tiêu đề và nội dung', () => {
  for (const day of pack.lich) {
    assert.equal(day.trang_thai, EXPECTED_STATUS, `${day.ngay} sai trang_thai`);
    assert.equal(typeof day.tieu_de, 'string');
    assert.ok(day.tieu_de.trim().length > 10, `${day.ngay} tieu_de quá ngắn`);
    assert.equal(typeof day.noi_dung, 'string');
    assert.ok(day.noi_dung.trim().length > 50, `${day.ngay} noi_dung quá ngắn`);
    assert.ok(
      day.noi_dung.startsWith(day.tieu_de),
      `${day.ngay} noi_dung không mở đầu bằng tieu_de`
    );
  }
});

test('04. 0 dấu chấm than (!) trên toàn bộ 10 bài và nhánh dự phòng', () => {
  for (const { nhan, text } of layTatCaChuoiVanBan(pack)) {
    assert.doesNotMatch(text, EXCLAMATION_RE, `${nhan} chứa dấu chấm than`);
  }
});

test('05. 0 từ "nhé" trên toàn bộ 10 bài và nhánh dự phòng', () => {
  for (const { nhan, text } of layTatCaChuoiVanBan(pack)) {
    assert.doesNotMatch(text, NHE_RE, `${nhan} chứa từ "nhé"`);
  }
});

test('06. 0 từ thổi phồng hot/sốc/siêu trên toàn bộ 10 bài và nhánh dự phòng', () => {
  for (const { nhan, text } of layTatCaChuoiVanBan(pack)) {
    assert.doesNotMatch(text, HYPE_RE, `${nhan} chứa từ thổi phồng`);
  }
});

test('07. 0 từ cấm (hoa hồng, affiliate, năm ngoái, cam kết không đo được)', () => {
  for (const { nhan, text } of layTatCaChuoiVanBan(pack)) {
    for (const { ten, re } of BANNED_RE_LIST) {
      assert.doesNotMatch(text, re, `${nhan} dính từ cấm "${ten}"`);
    }
  }
});

test('08. 0 khan hiếm giả và thúc ép giả trên toàn bộ 10 bài', () => {
  for (const { nhan, text } of layTatCaChuoiVanBan(pack)) {
    for (const { ten, re } of FAKE_SCARCITY_RE_LIST) {
      assert.doesNotMatch(text, re, `${nhan} dính khan hiếm giả "${ten}"`);
    }
  }
});

test('09. 100% giọng JayT: mọi dòng có % đều đặt số tiền (đ) trước phần trăm', () => {
  let soDongCoPhanTram = 0;
  for (const { nhan, text } of layTatCaChuoiVanBan(pack)) {
    for (const line of text.split(/\r?\n/)) {
      if (line.includes('%')) soDongCoPhanTram += 1;
    }
    const loi = kiemTraTienTruocPhanTram(text);
    assert.deepEqual(loi, [], `${nhan} sai thứ tự tiền trước %: ${loi.join('; ')}`);
  }
  assert.ok(soDongCoPhanTram > 0, 'Phải có ít nhất 1 dòng có % để kiểm chứng quy tắc');
});

test('10. 100% ngày đều có ít nhất 3 link /go hợp lệ đủ id, from, b, p', () => {
  const kenhHopLe = pack.quy_tac_chung.kenh_hop_le;
  for (const day of pack.lich) {
    assert.ok(Array.isArray(day.links) && day.links.length >= 3, `${day.ngay} thiếu links`);
    const goLinks = day.links.filter((l) => l.startsWith('/go?'));
    assert.ok(goLinks.length >= 3, `${day.ngay} cần ít nhất 3 link /go, thực tế ${goLinks.length}`);
    for (const link of goLinks) {
      const loi = kiemTraLink(link, kenhHopLe, day.khung);
      assert.deepEqual(loi, [], `${day.ngay} lỗi link /go: ${loi.join('; ')}`);
    }
  }
});

test('11. 100% link trong noi_dung và mảng links khớp nhau và đều có tham số from hợp lệ', () => {
  const kenhHopLe = pack.quy_tac_chung.kenh_hop_le;
  for (const day of pack.lich) {
    const linksInText = trichXuatLinks(day.noi_dung);
    assert.deepEqual(
      linksInText,
      day.links,
      `${day.ngay} links trong noi_dung không khớp mảng links`
    );
    for (const link of linksInText) {
      const loi = kiemTraLink(link, kenhHopLe, day.khung);
      assert.deepEqual(loi, [], `${day.ngay} link sai tham số from: ${loi.join('; ')}`);
    }
  }
});

test('12. Nhánh rỗng và nhánh lịch sử 30 ngày đầy đủ, link /ma có from hợp lệ', () => {
  const nhanh = pack.nhanh_du_lieu;
  assert.ok(nhanh && typeof nhanh === 'object');
  assert.match(nhanh.du_lich_su_30n, /30 ngày/u);
  assert.match(nhanh.du_lich_su_30n, /\{gio_do\}/);
  assert.match(nhanh.trang_thai_rong, /2 giờ/u);

  const emptyLinks = trichXuatLinks(nhanh.trang_thai_rong);
  assert.equal(emptyLinks.length, 1);
  assert.ok(emptyLinks[0].startsWith('/ma?'));
  const loi = kiemTraLink(emptyLinks[0], pack.quy_tac_chung.kenh_hop_le);
  assert.deepEqual(loi, []);
});

test('13. Bộ lọc copy-gate bắt đúng mọi mẫu vi phạm (test âm tính)', () => {
  assert.ok(kiemTraCopyGate('Món giảm mạnh!').length > 0);
  assert.ok(kiemTraCopyGate('Kiểm giá trước khi mua nhé').length > 0);
  assert.ok(kiemTraCopyGate('Món cực hot sáng nay').length > 0);
  assert.ok(kiemTraCopyGate('Giảm giá sốc 5 sàn').length > 0);
  assert.ok(kiemTraCopyGate('Siêu ưu đãi cuối tuần').length > 0);
  assert.ok(kiemTraCopyGate('Link có hoa hồng từ sàn').length > 0);
  assert.ok(kiemTraCopyGate('Rẻ hơn 12.12 năm ngoái').length > 0);
  assert.ok(kiemTraCopyGate('Nhanh tay đặt gấp kẻo lỡ').length > 0);
  assert.ok(kiemTraCopyGate('Giảm 30% (bớt 50.000đ)').length > 0);
  assert.deepEqual(kiemTraCopyGate('Áo mưa còn 95.000đ, bớt 45.000đ (32%).'), []);
});

test('14. Hàm kiểm tra gói chạy an toàn khi dữ liệu thiếu (null/undefined/mảng rỗng) và PASS với gói thật', () => {
  assert.equal(kiemTraGoi1212(null).hop_le, false);
  assert.equal(kiemTraGoi1212(undefined).hop_le, false);
  assert.equal(kiemTraGoi1212({}).hop_le, false);
  assert.equal(kiemTraGoi1212({ lich: [] }).hop_le, false);
  assert.ok(kiemTraCopyGate(null).length > 0);
  assert.ok(kiemTraCopyGate(undefined).length > 0);

  const kqThat = kiemTraGoi1212(pack);
  assert.equal(kqThat.hop_le, true, kqThat.loi.join('; '));
});
