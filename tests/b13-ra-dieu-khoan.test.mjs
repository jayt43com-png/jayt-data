import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_USER_AGENT,
  MIN_DELAY_MS,
  comparePolicyHash,
  computeExitCode,
  createLineDiff,
  fetchPolicyPage,
  getPreviousMonthKey,
  normalizeHtmlToText,
  parseCliArgs,
  renderMarkdownReport,
  runMonthlyCheck,
  sha256Hex,
  validateSourcesConfig,
} from '../scripts/b13-ra-dieu-khoan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_CONFIG_PATH = path.resolve(__dirname, '..', 'config', 'nguon-dieu-khoan.json');

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'b13-ra-dieu-khoan-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function makeMockResponse(status, body = '') {
  return {
    status,
    async text() {
      return body;
    },
  };
}

test('TC01_config_14_nguon_du_truong_va_url_https_hop_le', async () => {
  const raw = await readFile(REAL_CONFIG_PATH, 'utf8');
  const sources = JSON.parse(raw);

  assert.equal(Array.isArray(sources), true);
  assert.equal(sources.length, 14);

  const check = validateSourcesConfig(sources);
  assert.equal(check.valid, true, check.errors.join('; '));

  const ids = new Set();
  for (const s of sources) {
    assert.equal(typeof s.id, 'string');
    assert.equal(ids.has(s.id), false);
    ids.add(s.id);

    const parsed = new URL(s.url);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(s.hash_thang_truoc, null);
    assert.equal(s.lan_ra, null);
    assert.equal(Array.isArray(s.bo_phan_anh_huong), true);
    assert.ok(s.bo_phan_anh_huong.length > 0);
    assert.equal(typeof s.ten, 'string');
    assert.equal(typeof s.ghi_chu_kiem_tra, 'string');
    assert.equal(/hoa hồng/i.test(`${s.ten} ${s.ghi_chu_kiem_tra}`), false);
    assert.equal(`${s.ten} ${s.ghi_chu_kiem_tra}`.includes('!'), false);
  }
});

test('TC02_chuan_hoa_html_bo_script_style_header_footer_va_khoang_trang', () => {
  const htmlA = `
    <html>
      <head>
        <style>.box { color: red; }</style>
        <script>window.__ts = 111111;</script>
      </head>
      <body>
        <header><nav>Trang chủ | Đăng nhập</nav></header>
        <!-- comment build 1 -->
        <main>
          <h1>Điều khoản sử dụng</h1>
          <p>Mục   1:   Quy định &amp; phạm vi áp dụng.</p>
          <p>Mục 2:   Bảo vệ dữ liệu cá nhân.</p>
        </main>
        <footer>Bản quyền 2026</footer>
      </body>
    </html>
  `;
  const htmlB = `
    <html>
      <head>
        <style>.box { color: blue; margin: 4px; }</style>
        <script>window.__ts = 999999; const nonce = "xyz";</script>
      </head>
      <body>
        <header><nav>Menu phiên bản mới</nav></header>
        <!-- comment build 2 -->
        <main>
          <h1>Điều khoản sử dụng</h1>
          <p>Mục 1: Quy định &amp; phạm vi áp dụng.</p>
          <p>Mục 2: Bảo vệ dữ liệu cá nhân.</p>
        </main>
        <footer>Bản quyền cập nhật</footer>
      </body>
    </html>
  `;

  const normA = normalizeHtmlToText(htmlA);
  const normB = normalizeHtmlToText(htmlB);

  assert.equal(
    normA,
    'Điều khoản sử dụng\nMục 1: Quy định & phạm vi áp dụng.\nMục 2: Bảo vệ dữ liệu cá nhân.'
  );
  assert.equal(normA, normB);
  assert.equal(sha256Hex(normA), sha256Hex(normB));
});

test('TC03_sha256_va_ham_thuan_an_toan_voi_du_lieu_thieu', () => {
  const emptySha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.equal(sha256Hex(''), emptySha256);
  assert.equal(sha256Hex(null), emptySha256);
  assert.equal(sha256Hex(undefined), emptySha256);
  assert.equal(normalizeHtmlToText(null), '');
  assert.equal(normalizeHtmlToText(undefined), '');
  assert.equal(comparePolicyHash(null, emptySha256), 'LAN_DAU');
  assert.equal(comparePolicyHash(emptySha256, emptySha256), 'KHONG_DOI');
  assert.equal(comparePolicyHash(emptySha256, sha256Hex('khac')), 'DOI_NOI_DUNG');
  assert.equal(getPreviousMonthKey('2026-01'), '2025-12');
  assert.equal(getPreviousMonthKey('2026-12'), '2026-11');
});

test('TC04_createLineDiff_tao_diff_co_so_dong_va_dau_tru_cong', () => {
  assert.equal(createLineDiff('A\nB', 'A\nB'), '');
  assert.equal(createLineDiff(null, null), '');

  const diff = createLineDiff(
    'Điều 1: Chung\nĐiều 2: Thời hạn 30 ngày\nĐiều 3: Kết thúc',
    'Điều 1: Chung\nĐiều 2: Thời hạn 15 ngày\nĐiều 3: Kết thúc'
  );
  assert.equal(diff, '- L2: Điều 2: Thời hạn 30 ngày\n+ L2: Điều 2: Thời hạn 15 ngày');
});

test('TC05_lan_dau_luu_ban_goc_cap_nhat_hash_khong_sinh_diff', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const sampleSources = [
      {
        id: 'shopee-affiliate-vn',
        ten: 'Điều khoản Shopee',
        url: 'https://shopee.vn/docs/affiliate-terms',
        bo_phan_anh_huong: ['B1', 'B11'],
        hash_thang_truoc: null,
        lan_ra: null,
        ghi_chu_kiem_tra: 'Kiểm lần đầu',
      },
    ];
    await writeFile(configPath, JSON.stringify(sampleSources, null, 2), 'utf8');

    const html = '<main><h1>Shopee Terms</h1><p>Nội dung điều khoản gốc.</p></main>';
    const expectedHash = sha256Hex(normalizeHtmlToText(html));

    const { report, jsonReportPath, markdownReportPath } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async () => makeMockResponse(200, html),
      sleepImpl: async () => {},
      nowImpl: () => '2026-12-02T07:00:00.000Z',
    });

    assert.equal(report.tong_nguon, 1);
    assert.equal(report.thanh_cong, 1);
    assert.equal(report.lan_dau.length, 1);
    assert.equal(report.doi_noi_dung.length, 0);
    assert.equal(report.loi_tai.length, 0);
    assert.equal(report.ma_thoat, 0);

    const savedTxt = path.join(outDir, 'shopee-affiliate-vn', '2026-12.txt');
    const savedDiff = path.join(outDir, 'shopee-affiliate-vn', '2026-12.diff');
    assert.equal(await fileExists(savedTxt), true);
    assert.equal(await fileExists(savedDiff), false);
    assert.equal(await fileExists(jsonReportPath), true);
    assert.equal(await fileExists(markdownReportPath), true);

    const updatedCfg = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(updatedCfg[0].hash_thang_truoc, expectedHash);
    assert.equal(updatedCfg[0].lan_ra, '2026-12-02T07:00:00.000Z');
  });
});

test('TC06_http_200_khong_doi_bo_qua_timestamp_exit_0', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const htmlOld = '<script>window.__ts=100</script><p>Điều khoản không thay đổi.</p>';
    const oldHash = sha256Hex(normalizeHtmlToText(htmlOld));

    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'lazada-affiliate-vn',
          ten: 'Điều khoản Lazada',
          url: 'https://www.lazada.vn/helpcenter/lazada-affiliate-program-terms-and-conditions.html',
          bo_phan_anh_huong: ['B1'],
          hash_thang_truoc: oldHash,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Kiểm định kỳ',
        },
      ]),
      'utf8'
    );

    const htmlNew =
      '<script>window.__ts=987654</script><style>body{margin:0}</style><p>Điều   khoản   không   thay   đổi.</p>';

    const { report } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async () => makeMockResponse(200, htmlNew),
      sleepImpl: async () => {},
      nowImpl: () => '2026-12-02T07:00:00.000Z',
    });

    assert.equal(report.khong_doi.length, 1);
    assert.equal(report.doi_noi_dung.length, 0);
    assert.equal(report.loi_tai.length, 0);
    assert.equal(report.can_ra, false);
    assert.equal(report.ma_thoat, 0);
    assert.equal(await fileExists(path.join(outDir, 'lazada-affiliate-vn', '2026-12.diff')), false);
  });
});

test('TC07_http_200_doi_noi_dung_sinh_diff_va_exit_1', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const sourceDir = path.join(outDir, 'accesstrade-vn');
    await mkdir(sourceDir, { recursive: true });

    const oldHtml = '<p>Điều 1: Đối soát theo tháng.</p><p>Điều 2: Thời hạn lưu 30 ngày.</p>';
    const oldNorm = normalizeHtmlToText(oldHtml);
    const oldHash = sha256Hex(oldNorm);
    await writeFile(path.join(sourceDir, '2026-11.txt'), oldNorm, 'utf8');

    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'accesstrade-vn',
          ten: 'Điều khoản AccessTrade',
          url: 'https://accesstrade.vn/dieu-khoan-su-dung',
          bo_phan_anh_huong: ['B1', 'B12'],
          hash_thang_truoc: oldHash,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Kiểm định kỳ',
        },
      ]),
      'utf8'
    );

    const newHtml = '<p>Điều 1: Đối soát theo tháng.</p><p>Điều 2: Thời hạn lưu 60 ngày.</p>';
    const expectedNewHash = sha256Hex(normalizeHtmlToText(newHtml));

    const { report } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async () => makeMockResponse(200, newHtml),
      sleepImpl: async () => {},
      nowImpl: () => '2026-12-02T07:00:00.000Z',
    });

    assert.equal(report.doi_noi_dung.length, 1);
    assert.equal(report.doi_noi_dung[0].hash_cu, oldHash);
    assert.equal(report.doi_noi_dung[0].hash_moi, expectedNewHash);
    assert.equal(report.can_ra, true);
    assert.equal(report.ma_thoat, 1);

    const diffPath = path.join(sourceDir, '2026-12.diff');
    assert.equal(await fileExists(diffPath), true);
    const diffText = await readFile(diffPath, 'utf8');
    assert.match(diffText, /^- L2: Điều 2: Thời hạn lưu 30 ngày\.$/m);
    assert.match(diffText, /^\+ L2: Điều 2: Thời hạn lưu 60 ngày\.$/m);

    const updatedCfg = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(updatedCfg[0].hash_thang_truoc, expectedNewHash);
  });
});

test('TC08_http_403_bi_chan_khong_ghi_de_hash_va_exit_1', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const oldHash = sha256Hex('ban-goc-thang-truoc');

    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'cloudflare-terms',
          ten: 'Cloudflare Terms',
          url: 'https://www.cloudflare.com/terms/',
          bo_phan_anh_huong: ['B10'],
          hash_thang_truoc: oldHash,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Kiểm định kỳ',
        },
      ]),
      'utf8'
    );

    const { report } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async () => makeMockResponse(403, 'Forbidden'),
      sleepImpl: async () => {},
    });

    assert.equal(report.thanh_cong, 0);
    assert.equal(report.loi_tai.length, 1);
    assert.equal(report.loi_tai[0].trang_thai, 'BLOCKED');
    assert.equal(report.loi_tai[0].http_status, 403);
    assert.equal(report.ma_thoat, 1);

    const updatedCfg = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(updatedCfg[0].hash_thang_truoc, oldHash);
    assert.equal(updatedCfg[0].lan_ra, '2026-11-01T07:00:00.000Z');
  });
});

test('TC09_http_404_va_500_bao_loi_khong_ghi_de_hash_va_exit_1', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const hashA = sha256Hex('nguon-a');
    const hashB = sha256Hex('nguon-b');

    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'nguon-404',
          ten: 'Nguồn 404',
          url: 'https://example.test/404',
          bo_phan_anh_huong: ['B1'],
          hash_thang_truoc: hashA,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Kiểm 404',
        },
        {
          id: 'nguon-500',
          ten: 'Nguồn 500',
          url: 'https://example.test/500',
          bo_phan_anh_huong: ['B10'],
          hash_thang_truoc: hashB,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Kiểm 500',
        },
      ]),
      'utf8'
    );

    const { report } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async (url) =>
        url.endsWith('/404')
          ? makeMockResponse(404, 'Not Found')
          : makeMockResponse(500, 'Server Error'),
      sleepImpl: async () => {},
    });

    assert.equal(report.loi_tai.length, 2);
    assert.equal(report.loi_tai[0].trang_thai, 'HTTP_ERROR');
    assert.equal(report.loi_tai[0].http_status, 404);
    assert.equal(report.loi_tai[1].trang_thai, 'HTTP_ERROR');
    assert.equal(report.loi_tai[1].http_status, 500);
    assert.equal(report.ma_thoat, 1);

    const updatedCfg = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(updatedCfg[0].hash_thang_truoc, hashA);
    assert.equal(updatedCfg[1].hash_thang_truoc, hashB);
  });
});

test('TC10_loi_mang_va_trang_captcha_bao_loi_khong_nuot_loi', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');

    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'nguon-loi-mang',
          ten: 'Nguồn lỗi mạng',
          url: 'https://example.test/net-err',
          bo_phan_anh_huong: ['B10'],
          hash_thang_truoc: null,
          lan_ra: null,
          ghi_chu_kiem_tra: 'Kiểm lỗi mạng',
        },
        {
          id: 'nguon-captcha',
          ten: 'Nguồn gặp CAPTCHA',
          url: 'https://example.test/captcha',
          bo_phan_anh_huong: ['B11'],
          hash_thang_truoc: null,
          lan_ra: null,
          ghi_chu_kiem_tra: 'Kiểm CAPTCHA',
        },
      ]),
      'utf8'
    );

    const { report } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async (url) => {
        if (url.endsWith('/net-err')) {
          throw new Error('ECONNRESET');
        }
        return makeMockResponse(
          200,
          '<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div></body></html>'
        );
      },
      sleepImpl: async () => {},
    });

    assert.equal(report.loi_tai.length, 2);
    assert.equal(report.loi_tai[0].trang_thai, 'FETCH_ERROR');
    assert.match(report.loi_tai[0].ly_do, /ECONNRESET/);
    assert.equal(report.loi_tai[1].trang_thai, 'BLOCKED');
    assert.equal(report.loi_tai[1].http_status, 200);
    assert.equal(report.ma_thoat, 1);
  });
});

test('TC11_gian_cach_toi_thieu_1500ms_giua_cac_yeu_cau', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const sources = ['a', 'b', 'c'].map((k) => ({
      id: `nguon-${k}`,
      ten: `Nguồn ${k}`,
      url: `https://example.test/${k}`,
      bo_phan_anh_huong: ['B10'],
      hash_thang_truoc: null,
      lan_ra: null,
      ghi_chu_kiem_tra: 'Kiểm giãn cách',
    }));
    await writeFile(configPath, JSON.stringify(sources), 'utf8');

    const sleepCalls = [];
    const { report } = await runMonthlyCheck({
      configPath,
      outDir,
      monthKey: '2026-12',
      delayMs: 200,
      fetchImpl: async () => makeMockResponse(200, '<p>OK</p>'),
      sleepImpl: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    assert.equal(report.gian_cach_ms, MIN_DELAY_MS);
    assert.deepEqual(sleepCalls, [1500, 1500]);
  });
});

test('TC12_xuat_bien_ban_markdown_va_json_du_thong_tin_va_giong_van', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'nguon.json');
    const outDir = path.join(dir, 'out');
    const mdPath = path.join(dir, 'bien-ban', '2026-12.md');

    const unchangedHash = sha256Hex('Không đổi');
    const oldChangedHash = sha256Hex('Bản cũ');

    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'nguon-khong-doi',
          ten: 'Nguồn không đổi',
          url: 'https://example.test/same',
          bo_phan_anh_huong: ['B1'],
          hash_thang_truoc: unchangedHash,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Ổn định',
        },
        {
          id: 'nguon-thay-doi',
          ten: 'Nguồn thay đổi',
          url: 'https://example.test/changed',
          bo_phan_anh_huong: ['B8', 'B10'],
          hash_thang_truoc: oldChangedHash,
          lan_ra: '2026-11-01T07:00:00.000Z',
          ghi_chu_kiem_tra: 'Theo dõi đổi',
        },
        {
          id: 'nguon-loi-500',
          ten: 'Nguồn lỗi 500',
          url: 'https://example.test/err',
          bo_phan_anh_huong: ['B11'],
          hash_thang_truoc: null,
          lan_ra: null,
          ghi_chu_kiem_tra: 'Kiểm lỗi',
        },
      ]),
      'utf8'
    );

    const { jsonReportPath, markdownReportPath } = await runMonthlyCheck({
      configPath,
      outDir,
      markdownReportPath: mdPath,
      monthKey: '2026-12',
      fetchImpl: async (url) => {
        if (url.endsWith('/same')) return makeMockResponse(200, '<p>Không đổi</p>');
        if (url.endsWith('/changed')) return makeMockResponse(200, '<p>Bản mới</p>');
        return makeMockResponse(500, 'Internal Server Error');
      },
      sleepImpl: async () => {},
    });

    const jsonReport = JSON.parse(await readFile(jsonReportPath, 'utf8'));
    const mdContent = await readFile(markdownReportPath, 'utf8');

    assert.equal(jsonReport.tong_nguon, 3);
    assert.equal(jsonReport.thanh_cong, 2);
    assert.equal(jsonReport.khong_doi.length, 1);
    assert.equal(jsonReport.doi_noi_dung.length, 1);
    assert.equal(jsonReport.loi_tai.length, 1);
    assert.equal(jsonReport.ma_thoat, 1);

    assert.match(mdContent, /Biên bản rà soát điều khoản tháng 2026-12/);
    assert.match(mdContent, /nguon-khong-doi/);
    assert.match(mdContent, /nguon-thay-doi/);
    assert.match(mdContent, /nguon-loi-500/);
    assert.equal(/hoa hồng/i.test(mdContent), false);
    assert.equal(mdContent.includes('!'), false);

    assert.equal(typeof renderMarkdownReport({}), 'string');
    assert.equal(computeExitCode({}), 0);
  });
});

test('TC13_gui_dung_user_agent_va_tu_choi_url_khong_phai_https', async () => {
  let fetchCalled = false;
  const badRes = await fetchPolicyPage('http://example.com/terms', 5000, async () => {
    fetchCalled = true;
    return makeMockResponse(200, '<p>HTTP</p>');
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.status, 'INVALID_URL');
  assert.equal(fetchCalled, false);

  let capturedHeaders = null;
  const okRes = await fetchPolicyPage('https://example.test/terms', 5000, async (_url, init) => {
    capturedHeaders = init?.headers;
    return makeMockResponse(200, '<p>HTTPS OK</p>');
  });
  assert.equal(okRes.ok, true);
  assert.equal(capturedHeaders?.['User-Agent'], DEFAULT_USER_AGENT);
});

test('TC14_chay_du_14_nguon_tu_config_that_offline_va_parseCliArgs', async () => {
  await withTempDir(async (dir) => {
    const tempConfig = path.join(dir, 'nguon-dieu-khoan.json');
    const outDir = path.join(dir, 'dieu-khoan');
    const rawRealConfig = await readFile(REAL_CONFIG_PATH, 'utf8');
    await writeFile(tempConfig, rawRealConfig, 'utf8');

    const sleepCalls = [];
    const requestedUrls = [];
    const { report } = await runMonthlyCheck({
      configPath: tempConfig,
      outDir,
      monthKey: '2026-12',
      fetchImpl: async (url) => {
        requestedUrls.push(url);
        return makeMockResponse(200, `<main><h1>Điều khoản</h1><p>Nguồn: ${url}</p></main>`);
      },
      sleepImpl: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    assert.equal(report.tong_nguon, 14);
    assert.equal(report.thanh_cong, 14);
    assert.equal(report.lan_dau.length, 14);
    assert.equal(report.loi_tai.length, 0);
    assert.equal(report.doi_noi_dung.length, 0);
    assert.equal(report.ma_thoat, 0);
    assert.equal(requestedUrls.length, 14);
    assert.equal(sleepCalls.length, 13);
    assert.equal(sleepCalls.every((ms) => ms >= 1500), true);
  });

  const parsed = parseCliArgs([
    '--month',
    '2026-12',
    '--delay-ms',
    '100',
    '--no-write-config',
  ]);
  assert.equal(parsed.monthKey, '2026-12');
  assert.equal(parsed.delayMs, 1500);
  assert.equal(parsed.writeConfig, false);
});
