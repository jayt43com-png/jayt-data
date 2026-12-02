import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import kiemFromGo from '../qa/kiem-from-go.cjs';
import { nCan, wilson, zHaiTyLe, ketLuan } from '../lib/ab-stats.mjs';

const {
  FROM_HOP_LE,
  trichLinkGo,
  kiemTraLinkGo,
  kiemTraNoiDung,
  quetThuMuc,
} = kiemFromGo;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PATH = path.resolve(__dirname, '..', 'qa', 'kiem-from-go.cjs');

const gan = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);

// --- PHẦN 1: 9 ca kiểm tra qa/kiem-from-go.cjs ---

test('1 kiem-from-go: đúng 12 giá trị từ điển B14 và chuẩn hóa hoa thường, &amp;, URL đầy đủ', () => {
  assert.equal(FROM_HOP_LE.length, 12);
  assert.deepEqual([...FROM_HOP_LE], [
    'telegram', 'zalo', 'fb', 'seo', 'seo_q', 'qr',
    'clb', 'vp', 'ref', 'bot', 'web', 'qa',
  ]);

  const html = [
    '<a href="/go?id=1&from=Telegram">1</a>',
    '<a href="/go?id=2&amp;from=zalo&amp;b=sang">2</a>',
    '<a href="https://shop.vn/go/deal-3?from=FB#top">3</a>',
    '<a href="/go?from=seo">4</a>',
    '<a href="/go/quan-1?id=5&from=SEO_Q">5</a>',
    '<a href="/go?from=qr">6</a>',
    '<a href="/go?from=clb">7</a>',
    '<a href="/go?from=vp">8</a>',
    '<a href="/go?from=ref">9</a>',
    '<a href="/go?from=bot">10</a>',
    '<a href="//cdn.shop.vn/go?id=11&from=web">11</a>',
    '<a href="/go?from=qa">12</a>',
  ].join('\n');

  const kq = kiemTraNoiDung(html, 'du-12-gia-tri.html');
  assert.equal(kq.tongLink, 12);
  assert.equal(kq.soHopLe, 12);
  assert.equal(kq.soLoi, 0);
  assert.equal(kq.hopLe, true);
  assert.deepEqual(kq.loi, []);
});

test('2 kiem-from-go: bắt 100% link /go thiếu from ở mọi biến thể', () => {
  const html = [
    '<a href="/go">trần</a>',
    '<a href="/go/">gạch chéo</a>',
    '<a href="/go/deal-123">không query</a>',
    '<a href="/go?id=123&b=hero">không có from</a>',
    '<a href="/go?id=123&from=">from rỗng</a>',
    '<a href="/go?id=123&xfrom=web">tham số giả xfrom</a>',
    '<a href="https://example.com/go/99?p=1">URL đầy đủ thiếu from</a>',
  ].join('\n');

  const kq = kiemTraNoiDung(html, 'thieu-from.html');
  assert.equal(kq.tongLink, 7);
  assert.equal(kq.soHopLe, 0);
  assert.equal(kq.soLoi, 7);
  assert.equal(kq.hopLe, false);
  for (const muc of kq.loi) {
    assert.equal(muc.lyDo, 'thieu_from');
  }
});

test('3 kiem-from-go: từ chối giá trị Worker gán, bí danh chưa duyệt, ký tự lạ và from trùng lặp', () => {
  const html = [
    '<a href="/go?id=1&from=truc_tiep">worker 1</a>',
    '<a href="/go?id=2&from=google">worker 2</a>',
    '<a href="/go?id=3&from=khac">worker 3</a>',
    '<a href="/go?id=4&from=facebook">bí danh chưa duyệt 1</a>',
    '<a href="/go?id=5&from=tele">bí danh chưa duyệt 2</a>',
    '<a href="/go?id=6&from=web-sai">sai ký tự</a>',
    '<a href="/go?id=7&from=web&from=sai">trùng và sai</a>',
    '<a href="/go?id=8&from=web&from=fb">trùng hai giá trị</a>',
  ].join('\n');

  const kq = kiemTraNoiDung(html, 'sai-tu-dien.html');
  assert.equal(kq.tongLink, 8);
  assert.equal(kq.soHopLe, 0);
  assert.equal(kq.soLoi, 8);
  assert.equal(kq.hopLe, false);
  assert.equal(kq.loi[7].lyDo, 'trung_from');
});

test('4 kiem-from-go: không bắt nhầm đường dẫn ngoài /go và an toàn khi đầu vào rỗng/null', () => {
  const nguon = [
    '<a href="/google.com">Google</a>',
    '<a href="/goods/1">Goods</a>',
    '<a href="/go-home">Go home</a>',
    '<a href="/api/go/1">API</a>',
    "import x from './go.js';",
    '//todo/go',
  ].join('\n');

  const kq = kiemTraNoiDung(nguon, 'khong-phai-go.js');
  assert.equal(kq.tongLink, 0);
  assert.equal(kq.soLoi, 0);
  assert.equal(kq.hopLe, true);

  assert.deepEqual(trichLinkGo(null), []);
  assert.equal(kiemTraNoiDung(undefined).hopLe, true);
  assert.equal(kiemTraNoiDung('').tongLink, 0);
  assert.equal(kiemTraLinkGo(null).hopLe, false);
});

test('5 kiem-from-go: kiểm tra số dòng chính xác và tùy chọn biến thay thế được duyệt', () => {
  const ma = [
    'const a = "/go?id=1&from=web";',
    'const b = "binh thuong";',
    'const c = `/go?id=${id}&from=${nguon}`;',
    'const d = 42;',
    'const e = "/go/thieu-from";',
  ].join('\n');

  const kqMacDinh = kiemTraNoiDung(ma, 'mau.js');
  assert.equal(kqMacDinh.tongLink, 3);
  assert.equal(kqMacDinh.soHopLe, 1);
  assert.equal(kqMacDinh.soLoi, 2);
  assert.deepEqual(kqMacDinh.loi.map((x) => x.dong), [3, 5]);

  const kqCoBien = kiemTraNoiDung(ma, 'mau.js', { bienDuocDuyet: ['${nguon}'] });
  assert.equal(kqCoBien.tongLink, 3);
  assert.equal(kqCoBien.soHopLe, 2);
  assert.equal(kqCoBien.soLoi, 1);
  assert.equal(kqCoBien.loi[0].dong, 5);
});

test('6 kiem-from-go: quét thư mục và CLI trả mã thoát 0 khi sạch, 1 khi có link lỗi', () => {
  const thuMucTam = fs.mkdtempSync(path.join(os.tmpdir(), 'b14-kiem-from-go-'));
  try {
    fs.writeFileSync(
      path.join(thuMucTam, 'sach.html'),
      '<a href="/go?id=1&from=web">A</a><a href="/go/deal-2?from=seo_q">B</a>',
      'utf8',
    );

    const kqSach = quetThuMuc([thuMucTam]);
    assert.equal(kqSach.tongTep, 1);
    assert.equal(kqSach.tongLink, 2);
    assert.equal(kqSach.soLoi, 0);
    assert.equal(kqSach.hopLe, true);

    const cliOk = spawnSync(process.execPath, [CLI_PATH, thuMucTam], { encoding: 'utf8' });
    assert.equal(cliOk.status, 0);

    fs.writeFileSync(
      path.join(thuMucTam, 'loi.html'),
      '<a href="/go/deal-3?b=hero">Thiếu from</a>',
      'utf8',
    );

    const kqLoi = quetThuMuc([thuMucTam]);
    assert.equal(kqLoi.tongTep, 2);
    assert.equal(kqLoi.tongLink, 3);
    assert.equal(kqLoi.soLoi, 1);
    assert.equal(kqLoi.hopLe, false);

    const cliFail = spawnSync(process.execPath, [CLI_PATH, thuMucTam], { encoding: 'utf8' });
    assert.equal(cliFail.status, 1);
  } finally {
    fs.rmSync(thuMucTam, { recursive: true, force: true });
  }
});

test('7 kiem-from-go: bắt link thiếu from dạng ${origin}/go và không báo giả trên template literal có biểu thức', () => {
  const thieu1 = kiemTraNoiDung('const u = `${origin}/go/deal-1`;');
  assert.equal(thieu1.tongLink, 1);
  assert.equal(thieu1.soLoi, 1);
  assert.equal(thieu1.loi[0].lyDo, 'thieu_from');

  const thieu2 = kiemTraNoiDung('const u = `${BASE_URL}/go?id=1`;');
  assert.equal(thieu2.tongLink, 1);
  assert.equal(thieu2.soLoi, 1);
  assert.equal(thieu2.loi[0].lyDo, 'thieu_from');

  const hopLe = kiemTraNoiDung([
    'const a = `/go?id=${encodeURIComponent(id)}&from=web`;',
    'const b = `/go/${slug.trim()}?from=web`;',
    'const c = `/go?id=${arr[0]}&from=web`;',
    'const d = `/go?id=${x || y}&from=web`;',
    'const e = `${origin}/go/${ok ? "a" : "b"}?id=${x && y}&from=seo_q`;',
  ].join('\n'), 'template.js');

  assert.equal(hopLe.tongLink, 5);
  assert.equal(hopLe.soHopLe, 5);
  assert.equal(hopLe.soLoi, 0);
  assert.equal(hopLe.hopLe, true);
  assert.equal(hopLe.ketQua[4].from, 'seo_q');
});

test('8 kiem-from-go: xử lý đúng chuỗi JSON thoát nháy, dấu phẩy trong URL, chú thích/regex JS và JSX', () => {
  const jsonText = '{"html":"<a href=\\"/go?ids=1,2&from=web\\">A</a>","bad":"<a href=\\"/go/deal-9\\">B</a>"}';
  const kqJson = kiemTraNoiDung(jsonText, 'data.json');
  assert.equal(kqJson.tongLink, 2);
  assert.equal(kqJson.soHopLe, 1);
  assert.equal(kqJson.soLoi, 1);
  assert.equal(kqJson.ketQua[0].link, '/go?ids=1,2&from=web');
  assert.equal(kqJson.ketQua[0].from, 'web');
  assert.equal(kqJson.loi[0].link, '/go/deal-9');
  assert.equal(kqJson.loi[0].lyDo, 'thieu_from');

  const jsx = [
    '// chú thích nhắc tới /go và /go/deal-1',
    '/* chú thích khối /go?id=1',
    '   dòng hai /go/test */',
    'const khop = /go/i.test(str);',
    'const nut = <a href="/go?ids=1,2&from=web">Xem</a>;',
  ].join('\n');
  const kqJsx = kiemTraNoiDung(jsx, 'Nut.jsx');
  assert.equal(kqJsx.tongLink, 1);
  assert.equal(kqJsx.soHopLe, 1);
  assert.equal(kqJsx.soLoi, 0);
  assert.equal(kqJsx.ketQua[0].dong, 5);
  assert.equal(kqJsx.ketQua[0].from, 'web');
});

test('9 kiem-from-go: cờ CLI --json, --bien, --bo-qua, từ chối cờ lạ, không tự lỗi và hỗ trợ symlink gốc', () => {
  const thuMucTam = fs.mkdtempSync(path.join(os.tmpdir(), 'b14-cli-nang-cao-'));
  try {
    fs.writeFileSync(
      path.join(thuMucTam, 'app.js'),
      'const u = `/go?id=${encodeURIComponent(id)}&from=${nguon}`;\n',
      'utf8',
    );
    const thuMucBoQua = path.join(thuMucTam, 'boqua');
    fs.mkdirSync(thuMucBoQua);
    fs.writeFileSync(path.join(thuMucBoQua, 'loi.html'), '<a href="/go">Loi</a>', 'utf8');

    const cliJson = spawnSync(
      process.execPath,
      [CLI_PATH, '--json', '--bien=${nguon}', '--bo-qua=boqua', thuMucTam],
      { encoding: 'utf8' },
    );
    assert.equal(cliJson.status, 0);
    const parsed = JSON.parse(cliJson.stdout);
    assert.equal(parsed.hopLe, true);
    assert.equal(parsed.tongLink, 1);
    assert.equal(parsed.soHopLe, 1);

    const cliTach = spawnSync(
      process.execPath,
      [CLI_PATH, '--bien', '${nguon}', '--bo-qua', 'boqua', thuMucTam],
      { encoding: 'utf8' },
    );
    assert.equal(cliTach.status, 0);

    const cliCoLa = spawnSync(process.execPath, [CLI_PATH, '--strict', thuMucTam], {
      encoding: 'utf8',
    });
    assert.equal(cliCoLa.status, 1);
    assert.match(cliCoLa.stderr, /không được hỗ trợ/);

    const cliTuQuet = spawnSync(process.execPath, [CLI_PATH, CLI_PATH], { encoding: 'utf8' });
    assert.equal(cliTuQuet.status, 0);

    const gocSach = path.join(thuMucTam, 'goc-sach');
    const lienKetGoc = path.join(thuMucTam, 'link-goc');
    fs.mkdirSync(gocSach);
    fs.writeFileSync(path.join(gocSach, 'ok.html'), '<a href="/go?from=web">OK</a>', 'utf8');
    try {
      fs.symlinkSync(gocSach, lienKetGoc, process.platform === 'win32' ? 'junction' : 'dir');
      const kqSym = quetThuMuc([lienKetGoc]);
      assert.equal(kqSym.tongTep, 1);
      assert.equal(kqSym.tongLink, 1);
      assert.equal(kqSym.hopLe, true);
    } catch (err) {
      if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
    }
  } finally {
    fs.rmSync(thuMucTam, { recursive: true, force: true });
  }
});

// --- PHẦN 2: 11 ca kiểm tra lib/ab-stats.mjs ---

test('10 ab-stats: nCan p=0,10 delta=0,02 -> 3600', () => {
  assert.equal(nCan(0.10, 0.02), 3600);
});

test('11 ab-stats: nCan p=0,05 delta=0,01 -> 7600', () => {
  assert.equal(nCan(0.05, 0.01), 7600);
});

test('12 ab-stats: nCan p=0,5 delta=0,1 -> 400; đầu vào không hợp lệ ném RangeError', () => {
  assert.equal(nCan(0.5, 0.1), 400);
  assert.throws(() => nCan(0.1, 0), RangeError);
  assert.throws(() => nCan(1, 0.1), RangeError);
  assert.throws(() => nCan(NaN, 0.1), RangeError);
  assert.throws(() => nCan(0.5, Infinity), RangeError);
  assert.throws(() => nCan(undefined, 0.1), RangeError);
});

test('13 ab-stats: wilson 10/100 -> [0,0552; 0,1744]', () => {
  const w = wilson(10, 100);
  gan(w.thap, 0.0552, 5e-4);
  gan(w.cao, 0.1744, 5e-4);
  gan(w.tam, 0.1, 1e-9);
});

test('14 ab-stats: wilson 0/100 -> [0; 0,0370]; 50/100 -> [0,4038; 0,5962]; 100/100 -> cao=1', () => {
  const a = wilson(0, 100);
  gan(a.thap, 0, 1e-9);
  gan(a.cao, 0.0370, 5e-4);

  const b = wilson(50, 100);
  gan(b.thap, 0.4038, 5e-4);
  gan(b.cao, 0.5962, 5e-4);

  const c = wilson(100, 100);
  gan(c.cao, 1, 1e-9);
  assert.ok(c.thap > 0.96 && c.thap < 1);
});

test('15 ab-stats: wilson n=0, x>n, x<0, NaN hoặc z<=0 ném RangeError', () => {
  assert.throws(() => wilson(0, 0), RangeError);
  assert.throws(() => wilson(5, 4), RangeError);
  assert.throws(() => wilson(-1, 10), RangeError);
  assert.throws(() => wilson(NaN, 100), RangeError);
  assert.throws(() => wilson(10, 100, 0), RangeError);
});

test('16 ab-stats: zHaiTyLe 100/1000 vs 130/1000 -> z=2,103, p=0,0355 và đối xứng dấu', () => {
  const r = zHaiTyLe(100, 1000, 130, 1000);
  gan(r.z, 2.103, 2e-3);
  gan(r.p, 0.0355, 1e-3);

  const nguoc = zHaiTyLe(130, 1000, 100, 1000);
  gan(nguoc.z, -2.103, 2e-3);
  gan(nguoc.p, 0.0355, 1e-3);
});

test('17 ab-stats: zHaiTyLe chống chia 0/NaN (bằng nhau, 0%, 100%) và 50/500 vs 60/500 -> p=0,312', () => {
  const a = zHaiTyLe(100, 1000, 100, 1000);
  gan(a.z, 0, 1e-9);
  gan(a.p, 1, 1e-6);

  const b = zHaiTyLe(0, 500, 0, 500);
  assert.deepEqual([b.z, b.p], [0, 1]);

  const c = zHaiTyLe(500, 500, 500, 500);
  assert.deepEqual([c.z, c.p], [0, 1]);

  gan(zHaiTyLe(50, 500, 60, 500).p, 0.312, 5e-3);

  assert.throws(() => zHaiTyLe(0, 0, 0, 100), RangeError);
  assert.throws(() => zHaiTyLe(NaN, 100, 10, 100), RangeError);
});

test('18 ab-stats: zHaiTyLe 30/300 vs 60/300 -> z=3,43, p<0,001', () => {
  const r = zHaiTyLe(30, 300, 60, 300);
  gan(r.z, 3.43, 5e-3);
  assert.ok(r.p < 0.001);
});

test('19 ab-stats: ketLuan đầy đủ trạng thái, không lộ z/p khi thiếu mẫu và an toàn khi thiếu dữ liệu', () => {
  const co = { xA: 0, nA: 100, xB: 0, nB: 100, nCan: 3600 };
  assert.deepEqual(ketLuan({ ...co, ngayChay: 10, loiA: 10, loiB: 21 }), {
    kq: 'hong_nhanh',
    nhanh: 'B',
  });
  assert.deepEqual(ketLuan({ ...co, ngayChay: 10, loiA: 21, loiB: 10 }), {
    kq: 'hong_nhanh',
    nhanh: 'A',
  });

  const dangChay = ketLuan({ ...co, ngayChay: 10, loiA: 10, loiB: 20 });
  assert.equal(dangChay.kq, 'dang_chay');
  assert.equal('z' in dangChay, false);
  assert.equal('p' in dangChay, false);

  const khongDuMau = ketLuan({ ...co, ngayChay: 21 });
  assert.equal(khongDuMau.kq, 'khong_du_mau');
  assert.equal('z' in khongDuMau, false);

  const rB = ketLuan({ xA: 360, nA: 3600, xB: 450, nB: 3600, nCan: 3600, ngayChay: 14 });
  assert.equal(rB.kq, 'khac_biet');
  assert.equal(rB.huong, 'B');

  const rA = ketLuan({ xA: 450, nA: 3600, xB: 360, nB: 3600, nCan: 3600, ngayChay: 14 });
  assert.equal(rA.kq, 'khac_biet');
  assert.equal(rA.huong, 'A');

  const hoa = ketLuan({ xA: 360, nA: 3600, xB: 365, nB: 3600, nCan: 3600, ngayChay: 14 });
  assert.equal(hoa.kq, 'khong_khac_biet');

  assert.equal(ketLuan(null).kq, 'dang_chay');
  assert.equal(ketLuan(undefined).kq, 'dang_chay');
  assert.equal(ketLuan({}).kq, 'dang_chay');
  assert.equal(ketLuan([]).kq, 'dang_chay');
});

test('20 ab-stats: ketLuan từ chối dữ liệu hỏng (NaN/âm/thiếu x) và nCan/wilson chặn tràn số cực trị', () => {
  assert.throws(
    () => ketLuan({ xA: NaN, nA: 3600, xB: 450, nB: 3600, nCan: 3600 }),
    RangeError,
  );
  assert.throws(
    () => ketLuan({ nA: 3600, xB: 450, nB: 3600, nCan: 3600 }),
    RangeError,
  );
  assert.throws(
    () => ketLuan({ xA: 10, nA: 100, xB: 10, nB: 100, nCan: 3600, loiA: NaN, loiB: 1 }),
    RangeError,
  );
  assert.throws(
    () => ketLuan({ xA: -1, nA: 100, xB: 10, nB: 100, nCan: 3600 }),
    RangeError,
  );
  assert.throws(
    () => ketLuan({ xA: 120, nA: 100, xB: 10, nB: 100, nCan: 3600 }),
    RangeError,
  );
  assert.throws(
    () => ketLuan({ xA: 10, nA: 100, xB: 10, nB: 100, nCan: 3600, alpha: NaN }),
    RangeError,
  );
  assert.throws(() => nCan(0.5, 1e-160), RangeError);
  assert.throws(() => wilson(10, 100, 1e200), RangeError);
});
