import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chuongTrinh, khopHaiKhoa, lichChuongTrinh, monTrangChu, xepMau, dungTam, loaiTam, lyDoAnhTam, nenGhi, xetBanner, NHIP_MS} from '../lib/banner-tam.mjs';
import {rutTen} from '../lib/ten-gon.mjs';
import {doAnh} from '../lib/banner-ba-mon.mjs';

const bang = JSON.parse(readFileSync(new URL('../config/chuong-trinh.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-12T15:00:00Z'), gio = (n) => new Date(NOW - n * 3600e3).toISOString();
const dep = {nen: 250, vien: 1, rong: .7, cao: .7, khoi: 1, canh: 900, vuong: true, cat: [.15, .15, .7, .7], kin: .9, cham: ''};
const histKey = (d, id) => d + '|' + String(id).split(':').pop();
const mk = (id, loai, them = {}) => ({id: 'x:d.vn:' + id, domain: 'd.vn', name: 'Món ' + id, loai, platform: 'Tiki', image: 'https://a/' + id, goPath: '/go/' + id, priceVnd: 100000, listingPriceVnd: 200000, observed_at: gio(1), ...them});
const ls = (...x) => new Map(x.map((m) => [histKey(m.domain, m.id), [{price_vnd: 150000, observed_at: gio(480)}, {price_vnd: m.priceVnd, observed_at: gio(24)}]]));
const kho = [mk('loa', 'tai'), mk('s1', 'sach'), mk('s2', 'sach'), mk('s3', 'sach'), mk('s4', 'sach'), mk('chao', 'bep'), mk('but', 'hoc'), mk('ao', 'mac'), mk('kem', 'da')];
const dung = (uv, o = {}) => dungTam(uv, {hist: ls(uv[0]), histKey, doCua: () => dep, bang, now: NOW, ...o});

test('chuong trinh theo ngay VN, ngoai mua la HOM NAY', () => {
  const c = (n) => chuongTrinh(bang.chuong_trinh, n).chu;
  assert.deepEqual(['2026-12-12', '2026-12-14', '2026-12-15', '2026-12-25', '2026-12-26', '2027-01-16', '2027-02-06'].map(c), ['12.12', '12.12', 'NOEL', 'NOEL', 'HÔM NAY', 'TẾT', 'HÔM NAY']);
});
test('3-6 tam, tam 1 la chuong trinh, khong trung mon, mon chinh o giua, du truong', () => {
  const {tam} = dung(kho), hien = tam.filter((t) => !t.tu || t.tu <= '2026-12-12'), id = hien.flatMap((t) => t.mon.map((m) => m.id));
  assert.equal(tam[0].loai, 'chuong-trinh'); assert.equal(tam[0].den, '2026-12-14'); assert.ok(hien.length >= 3 && hien.length <= 6);
  assert.equal(new Set(id).size, id.length); assert.equal(tam[0].mon[1].chinh, true); assert.equal(tam[0].mon[1].id, kho[0].id);
  for (const k of ['ten', 'gia', 'cu', 'san', 'go', 'anh', 'cat']) assert.ok(tam[0].mon[0][k], k);
  assert.ok(tam.some((t) => t.id === 'bep')); // chảo duy nhất để dành cho tấm bếp
});
test('chuong trinh sap toi ghi san, noi lien khong chong ngay', () => {
  const l = (n) => lichChuongTrinh(bang.chuong_trinh, n).map((c) => [c.chu, c.tu, c.den]);
  assert.deepEqual(l('2026-12-12'), [['12.12', '2026-12-10', '2026-12-14'], ['NOEL', '2026-12-15', '2026-12-25']]);
  assert.deepEqual(l('2026-12-24'), [['NOEL', '2026-12-15', '2026-12-25'], ['HÔM NAY', '2026-12-26', '2027-01-15']]);
  assert.deepEqual(l('2027-03-01'), [['HÔM NAY', '2027-03-01', null]]);
  const {tam, du_phong} = dung([...kho, mk('s5', 'sach'), mk('s6', 'sach')]); assert.equal(tam[1].chu, 'NOEL'); assert.ok(du_phong.length >= 1);
  const m = tam[0].mon.find((x) => x.chinh); for (const k of ['gia_cu_can_cu', 'nen_sang', 'het_hang', 'expires_at']) assert.ok(k in m, k);
});
test('mon het hang thi thay, doi gia thi gia moi', () => {
  const a = dung(kho).tam, bo = a[2].mon.find((m) => m.chinh).id;
  const b = dung(kho.filter((x) => x.id !== bo), {truoc: {ngay: '2026-12-12', tam: a}}).tam;
  assert.ok(!JSON.stringify(b).includes(bo + '"')); assert.ok(b.length >= 3);
  const c = dung(kho.map((x) => x.id === kho[5].id ? {...x, priceVnd: 90000} : x), {truoc: {ngay: '2026-12-12', tam: a}}).tam;
  assert.equal(c.flatMap((t) => t.mon).find((m) => m.id === kho[5].id).gia, 90000);
});
test('nhom khach bam nhieu len truoc khi du so, it so thi giu bang', () => {
  const thu = (bam) => dung(kho, {bam}).tam.filter((t) => t.loai !== 'chuong-trinh').map((t) => t.id);
  assert.equal(thu(new Map([['hoc', 30]]))[0], 'hoc'); assert.equal(thu(new Map([['hoc', 5]]))[0], 'sach');
});
test('khong bia gia cu: lich su bac gia san thi mon khong vao', () => {
  const x = kho[1], hist = new Map([[histKey(x.domain, x.id), [{price_vnd: 100000, observed_at: gio(480)}]]]);
  assert.ok(!JSON.stringify(dung([x, ...kho.slice(2)], {hist}).tam).includes(x.id + '"'));
});
test('quat khong phai do bep; sach tre em khong vao', () => {
  assert.equal(loaiTam({name: 'Quạt cầm tay mini', loai: 'bep'}), 'may'); assert.equal(loaiTam({name: 'Chảo chống dính', loai: 'bep'}), 'bep');
  assert.ok(!JSON.stringify(dung([...kho, mk('tre', 'sach', {name: 'Sách Cơ Thể Con Là Của Con', priceVnd: 20000})]).tam).includes('x:d.vn:tre'));
});
test('cat vien trang: khung cat om sat hang; bia sach cham mep tren duoi duoc, mon khac thi khong', () => {
  const w = 100, data = new Uint8Array(w * w * 4).fill(255);
  const to = (x0, x1, y0, y1) => { const d = data.slice(); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) d.fill(40, (y * w + x) * 4, (y * w + x) * 4 + 3); return doAnh({width: w, height: w, originalWidth: 900, originalHeight: 900, data: d}); };
  assert.deepEqual(to(20, 79, 30, 69).cat, [.19, .29, .62, .42]);
  const s = to(15, 84, 0, 99); assert.equal(s.cham, 'LD'); assert.equal(lyDoAnhTam(s, 'sach'), null); assert.ok(lyDoAnhTam(s, 'bep'));
  assert.ok(lyDoAnhTam(to(0, 99, 0, 99), 'sach')); // ảnh đầy khung: không biết đâu là nền
});
test('khong ghi khi khong doi; doi thi ghi; qua 1 gio ghi nhip', () => {
  const tam = dung(kho).tam, cu = {tam, generatedAt: new Date(NOW).toISOString()};
  assert.equal(nenGhi(tam, cu, NOW + 1800e3), null); assert.equal(nenGhi(tam, cu, NOW + NHIP_MS), 'nhip-1-gio');
  assert.equal(nenGhi(tam.slice(1), cu, NOW), 'doi-noi-dung'); assert.equal(nenGhi([], cu, NOW), 'giu-ban-cu');
});
test('bo do: cu qua 3 gio, duoi 3 tam, gia lech ke, mon mat khoi ke, chuong trinh het han', () => {
  const p = {generatedAt: new Date(NOW).toISOString(), tam: dung(kho).tam};
  assert.match(xetBanner(p, kho, NOW).join(), /thiếu ảnh tách nền/); // dungTam chưa gắn ảnh
  for (const m of p.tam.flatMap((t) => t.mon)) if (m.chinh) m.anh_tach = '/anh-mon/0123456789.webp';
  assert.deepEqual(xetBanner(p, kho, NOW), []);
  assert.match(xetBanner(p, kho, NOW + 4 * 3600e3)[0], /cũ 4\.0 giờ/);
  assert.match(xetBanner({...p, tam: p.tam.slice(0, 3)}, kho, Date.parse('2026-12-15T00:00:00Z')).join(), /chỉ 2 tấm/);
  assert.match(xetBanner(p, kho.map((x) => x.id === kho[0].id ? {...x, priceVnd: 1} : x), NOW).join(), /giá lệch kệ/);
  assert.match(xetBanner(p, kho.slice(1), NOW).join(), /không còn trên kệ/); assert.equal(xetBanner(null, [], NOW).length, 1);
});
test('chu toi da 14 ky tu; tui khong nam trong do mac', () => {
  for (const x of [...bang.chuong_trinh, ...bang.nhom]) assert.ok(x.chu.normalize('NFC').length <= 14, x.chu);
  assert.deepEqual(bang.nhom.find((n) => n.loai.includes('tui')).chu, 'TÚI ĐẸP'); assert.deepEqual(bang.nhom.find((n) => n.id === 'mac').loai, ['mac']);
});
test('ten gon dung o cho tron nghia (ten that 12/12)', () => {
  for (const [a, b] of [['Sách Tôi Ổn - Bạn Ổn', 'Tôi Ổn, Bạn Ổn'], ['Sách Perfect English Vocabulary Tất Tần Tật Về Từ Vựng Tiếng Anh Gen Z', 'Perfect English Vocabulary'],
    ['Túi Đeo Chéo Hông Thời Trang Túi đeo bụng Chất liệu Vải Dệt Cao cấp Chống Nước.', 'Túi đeo chéo hông'], ['Bình nước giữ nhiệt mini 300ml inox 304, Chất liệu thép không rỉ', 'Bình nước giữ nhiệt mini'],
    ['Chảo chiên trứng 4 ngăn phù hợp mọi loại bếp, Chảo tráng men', 'Chảo chiên trứng 4 ngăn'], ['BÌNH NƯỚC GIỮ NHIỆT MY WATER CUP 1000ML INOX 304 CAO CẤP', 'Bình nước giữ nhiệt My Water Cup'],
    ['Loa Bluetooth Alpha Works AW-Ride', 'Loa Bluetooth Alpha Works AW-Ride'], ['Combo Đắc Nhân Tâm Quẳng Gánh Lo Đi &amp; Vui Sống Bìa Cứng - Bộ 2 Cuốn', 'Combo Đắc Nhân Tâm Quẳng Gánh Lo Đi']])
    assert.deepEqual(rutTen(a), {ten: b, tron: true});
  assert.equal(rutTen('Sách Công Chúa Ngủ Trong Rừng Thuật Giả Kim Trong Tâm Lý').tron, false);
});
test('khong hai tam lien nhau trung mau, ke ca vong ve dau, voi moi chuong trinh da ghi', () => {
  const ct = (mau) => ({loai: 'chuong-trinh', mau}), g = (id, mau) => ({id, loai: 'nhom-hang', mau});
  const dat = (tam) => { const c = tam.filter((t) => t.loai === 'chuong-trinh'), n = tam.filter((t) => t.loai !== 'chuong-trinh'); return c.every((x) => [x, ...n].every((t, i, a) => t.mau !== a[(i + 1) % a.length].mau)); };
  const a = xepMau([ct('xanh'), ct('noel'), g('sach', 'lam'), g('bep', 'cam'), g('tui', 'lam')]); assert.deepEqual(a.map((t) => t.id), [undefined, undefined, 'sach', 'bep', 'tui']);
  for (const m of [['lam', 'lam', 'cam'], ['xanh', 'lam', 'cam'], ['lam', 'cam', 'lam', 'lam'], ['lam', 'cam', 'xanh', 'lam', 'lam'], ['cam', 'cam', 'cam']]) {
    const t = xepMau([ct('xanh'), ct('noel'), ...m.map((x, i) => g('g' + i, x))]); assert.ok(dat(t), m + ' -> ' + t.map((x) => x.mau)); assert.equal(t.length, m.length + 2);
  }
});
test('banner khong trung mon lon va 5 mon; het mon chinh thi mon lon nhuong, khong lam trang chu thieu mon', () => {
  const the = (x) => ({id: x.id, goPath: x.goPath}), chon = {mon_lon: {500000: the(kho[0]), 50000: null}, nam_mon: [the(kho[5])], thieu: []};
  const goi = (uv, hist) => (cam) => dungTam(uv, {hist, histKey, doCua: () => dep, bang, cam, now: NOW});
  const id = (t) => [...t.tam, ...t.du_phong].flatMap((x) => x.mon.map((m) => m.id)), khongGoi = () => { throw Error('khong duoc goi'); };
  // Còn món chính khác (s1 có giá JayT ghi): trang chủ giữ nguyên.
  const a = khopHaiKhoa(chon, goi(kho, ls(kho[0], kho[1])), khongGoi);
  assert.equal(a.nhuong, null); assert.equal(a.t.tam[0].loai, 'chuong-trinh'); assert.ok(!id(a.t).some((x) => monTrangChu(a.chon).has(x)));
  // Loa là món chính duy nhất: món lớn nhường.
  const lai = {...chon, mon_lon: {500000: the(kho[8]), 50000: null}};
  const b = khopHaiKhoa(chon, goi(kho, ls(kho[0])), (tranh) => { assert.deepEqual([...tranh], [kho[0].id]); return lai; });
  assert.equal(b.nhuong, kho[0].id); assert.equal(b.t.tam[0].mon.find((m) => m.chinh).id, kho[0].id); assert.ok(!id(b.t).some((x) => monTrangChu(b.chon).has(x)));
  // Nhường mà trang chủ thiếu món thì không nhường.
  assert.equal(khopHaiKhoa(chon, goi(kho, ls(kho[0])), () => ({...lai, thieu: ['mon_lon_500000']})).nhuong, null);
  const p = {generatedAt: new Date(NOW).toISOString(), tam: dung(kho).tam};
  assert.match(xetBanner(p, kho, NOW, chon).join(), /trùng món với trang chủ/);
});

test('mon phu cu khong tu thanh mon chinh khi mon chinh cu mat; mon chinh cu con thi giu', () => {
  const pin = mk('pin', 'sac', {priceVnd: 120000}), hist = ls(kho[0], kho[1], pin), a = dung(kho, {hist}).tam, truoc = {ngay: '2026-12-12', tam: a};
  const chinh = (uv) => dung(uv, {hist, truoc}).tam[0].mon.find((m) => m.chinh).id;
  assert.equal(chinh([...kho, pin]), kho[0].id); assert.equal(chinh([...kho.slice(1), pin]), pin.id);
});
