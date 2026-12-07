import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_STATE_PATH,
  MAX_PHOTO_BYTES,
  buildTelegramCaption,
  detectImageInfo,
  getVietnamTimeParts,
  parseCliArgs,
  redactSecrets,
  resolveEffectiveStatePath,
  runCli,
  sendTelegramPost,
  validateCaption,
  verifyDealNumbersAgainstSource,
} from '../scripts/gui-telegram-kem-anh.mjs';
import {
  WEEKLY_SCHEDULE_VN,
  findDueScheduleSlots,
  parseSchedulerCliArgs,
  runScheduledTelegramDispatch,
  runSchedulerCli,
} from '../scripts/lich-telegram-7-ngay.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '../scripts/gui-telegram-kem-anh.mjs');

function createMinimalPng(width = 375, height = 667) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  const ihdrCrc = Buffer.from([0x00, 0x00, 0x00, 0x00]);
  const iend = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend]);
}

function createMemoryStream() {
  let buf = '';
  return {
    write(chunk) {
      buf += String(chunk);
      return true;
    },
    toString() {
      return buf;
    },
  };
}

const VALID_CAPTION = [
  '<b>Cây lau nhà Lock&amp;Lock ETM471 – còn 533.280đ, bớt 577.720đ</b>',
  'Giá đang treo: 1.111.000đ.',
  'Cách áp: nhập mã <b>TIKI30K</b> cho đơn từ 300.000đ, hạn 22:00 hôm nay.',
  'Ghi nhận lúc 08:00 · gian hàng Tiki Trading.',
  '<a href="https://jayt43.com/go?from=telegram&amp;b=sang&amp;p=1">Xem giá cuối và lấy mã trên JayT</a>',
].join('\n');

const blockedNetworkFetch = async (url) => {
  throw new Error(`Không được gọi mạng thật trong kiểm thử ngoại tuyến: ${String(url)}`);
};

async function withMockGlobalFetch(mockFetch, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prev;
  }
}

async function withTempCwd(dir, fn) {
  const prevCwd = process.cwd();
  await mkdir(dir, { recursive: true });
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(prevCwd);
  }
}

let originalGlobalFetch;
let tmpDir;
let validPngPath;
let emptyFilePath;
let fakeImagePath;
let missingImagePath;
let oversizedPngPath;
let registryPath;
let validRegistry;

before(async () => {
  originalGlobalFetch = globalThis.fetch;
  globalThis.fetch = blockedNetworkFetch;

  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'jayt-tg-r3-test-'));
  validPngPath = path.join(tmpDir, 'deal-375px.png');
  emptyFilePath = path.join(tmpDir, 'empty.png');
  fakeImagePath = path.join(tmpDir, 'not-an-image.png');
  missingImagePath = path.join(tmpDir, 'khong-ton-tai.png');
  oversizedPngPath = path.join(tmpDir, 'oversized.png');
  registryPath = path.join(tmpDir, 'so-anh.json');

  await writeFile(validPngPath, createMinimalPng(375, 667));
  await writeFile(emptyFilePath, Buffer.alloc(0));
  await writeFile(fakeImagePath, 'plain text pretending to be png', 'utf8');
  const bigBuf = Buffer.concat([createMinimalPng(375, 667), Buffer.alloc(MAX_PHOTO_BYTES + 16)]);
  await writeFile(oversizedPngPath, bigBuf);

  validRegistry = [
    {
      id: 'img-lock-etm471',
      url: 'https://jayt43.com/media/deal-375px.png',
      sourceUrl: 'https://jayt43.com/mua/lock-etm471',
      localPath: validPngPath,
      sourceType: 'web_screenshot',
    },
    {
      id: 'img-ai-bad',
      url: 'https://cdn.example.com/midjourney/deal-render.png',
      sourceUrl: 'https://jayt43.com/mua/render',
      localPath: validPngPath,
      aiGenerated: true,
    },
    {
      id: 'img-no-source',
      url: 'https://jayt43.com/media/no-source.png',
      localPath: validPngPath,
    },
    {
      id: 'img-corrupt',
      url: 'https://jayt43.com/media/corrupt.png',
      sourceUrl: 'https://jayt43.com/mua/corrupt',
      localPath: fakeImagePath,
    },
    {
      id: 'img-missing',
      url: 'https://jayt43.com/media/missing.png',
      sourceUrl: 'https://jayt43.com/mua/missing',
      localPath: missingImagePath,
    },
    {
      id: 'img-oversized',
      url: 'https://jayt43.com/media/oversized.png',
      sourceUrl: 'https://jayt43.com/mua/oversized',
      localPath: oversizedPngPath,
    },
  ];
  await writeFile(registryPath, JSON.stringify(validRegistry, null, 2), 'utf8');
});

after(async () => {
  globalThis.fetch = originalGlobalFetch;
  if (tmpDir) {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('1. validateCaption khóa tên miền: chặn link trần sàn và chỉ nhận jayt43.com?from=telegram hoặc go.isclix.com v6', () => {
  const okJayt = validateCaption(VALID_CAPTION);
  assert.equal(okJayt.links.length, 1);

  const isclixCaption = [
    '<b>Cáp sạc Anker – còn 149.000đ, bớt 101.000đ</b>',
    '<a href="https://go.isclix.com/deep_link/v6/56789/12345?url_enc=https%3A%2F%2Fshopee.vn%2Fproduct%2F1">Mở ưu đãi</a>',
  ].join('\n');
  const okIsclix = validateCaption(isclixCaption);
  assert.equal(okIsclix.links.length, 1);

  const blockedMarketplaceUrls = [
    'https://shopee.vn/san-pham-1?from=telegram',
    'https://s.shopee.vn/abc123?from=telegram',
    'https://shp.ee/xyz?from=telegram',
    'https://lazada.vn/products/a?from=telegram',
    'https://tiki.vn/san-pham-p123.html?from=telegram',
    'https://vt.tiktok.com/ZS123/?from=telegram',
  ];
  for (const badUrl of blockedMarketplaceUrls) {
    assert.throws(
      () => validateCaption(`<b>Món hay</b>\n<a href="${badUrl}">Xem ngay</a>`),
      /Liên kết trần tới sàn bị chặn/,
      `Phải chặn link trần tới sàn: ${badUrl}`,
    );
  }

  assert.throws(
    () => validateCaption('<b>Món hay xem tại shopee.vn/sp-1</b>\n<a href="https://jayt43.com/?from=telegram">Xem</a>'),
    /Liên kết trần tới sàn bị chặn/,
  );
  assert.throws(
    () => validateCaption('<b>Món hay</b>\n<a href="https://evil-jayt43.com/?from=telegram">Xem</a>'),
    /Tên miền liên kết không được phép/,
  );
  assert.throws(
    () => validateCaption('<b>Món hay</b>\n<a href="https://jayt43.com/go?from=cd-fb">Xem</a>'),
    /from=telegram/,
  );
  assert.throws(
    () => validateCaption('<b>Món hay</b>\n<a href="https://go.isclix.com/deep_link/v5/111/222?url_enc=https%3A%2F%2Fshopee.vn%2F1">Xem</a>'),
    /deep_link\/v6/,
  );
  assert.throws(
    () => validateCaption('<b>Món hay</b>\n<a href="https://go.isclix.com/deep_link/v6/111/222">Xem</a>'),
    /url_enc hợp lệ/,
  );
  assert.throws(
    () => validateCaption('<b>Món hay</b>\n<a href="http://jayt43.com/?from=telegram">Xem</a>'),
    /https:\/\//,
  );
});

test('2. Định dạng tin: chặn từ cấm, dấu chấm than, emoji, bịa phần trăm, HTML lạ và quá 1024 ký tự', () => {
  assert.throws(
    () => validateCaption('<b>Deal hot hôm nay</b>\n<a href="https://jayt43.com/?from=telegram">Xem</a>'),
    /từ ngữ bị cấm/,
  );
  assert.throws(
    () => validateCaption('<b>Bớt 100.000đ hôm nay!</b>\n<a href="https://jayt43.com/?from=telegram">Xem</a>'),
    /dấu chấm than/,
  );
  assert.throws(
    () => validateCaption('<b>Bớt 100.000đ 🔥</b>\n<a href="https://jayt43.com/?from=telegram">Xem</a>'),
    /emoji/,
  );
  assert.throws(
    () => validateCaption('<b>Tai nghe giảm 50% hôm nay</b>\n<a href="https://jayt43.com/?from=telegram">Xem</a>'),
    /phần trăm/,
  );
  assert.throws(
    () => validateCaption('<script>alert(1)</script><a href="https://jayt43.com/?from=telegram">Xem</a>'),
    /Thẻ HTML không được phép/,
  );
  const tooLong = `<b>${'a'.repeat(1000)}</b>\n<a href="https://jayt43.com/?from=telegram">Xem</a>`;
  assert.throws(() => validateCaption(tooLong), /vượt giới hạn 1024/);
});

test('3. Đối chiếu giá và số trong tin khớp dữ liệu nguồn, không bịa phần trăm', () => {
  const sourceData = {
    giaTreo: 250000,
    giaCuoi: 149000,
    tienBot: 101000,
    nguong: 150000,
    ma: 'ANKER20K',
  };

  const caption = buildTelegramCaption(
    {
      tenMon: 'Cáp sạc C-to-C Anker & Ugreen <bản 100W>',
      giaTreo: '250.000đ',
      giaCuoi: '149.000đ',
      tienBot: '101.000đ',
      ma: 'ANKER20K',
      nguong: '150.000đ',
      han: '22:00 hôm nay',
      gioGhiNhan: '11:30',
      link: 'https://jayt43.com/go?from=telegram&b=trua',
    },
    { sourceData },
  );
  assert.match(caption, /&amp;/);
  assert.match(caption, /&lt;bản 100W&gt;/);
  assert.equal(validateCaption(caption).links.length, 1);

  assert.throws(
    () => verifyDealNumbersAgainstSource({ giaTreo: '250.000đ', giaCuoi: '120.000đ', tienBot: '130.000đ' }, sourceData),
    /không khớp dữ liệu nguồn/,
  );
  assert.throws(
    () => verifyDealNumbersAgainstSource({ giaTreo: '250.000đ', giaCuoi: '149.000đ', tienBot: '120.000đ' }),
    /không khớp chênh lệch/,
  );
  assert.throws(
    () => buildTelegramCaption({ tenMon: 'Tai nghe giảm 45%', giaCuoi: 149000, link: 'https://jayt43.com/?from=telegram' }),
    /phần trăm/,
  );
});

test('4. Ảnh thiếu/hỏng/AI/quá 10MB/bị Telegram từ chối (400 & 413): mặc định hạ sang tin chữ qua globalThis.fetch đã khóa', async () => {
  const env = { TELEGRAM_BOT_TOKEN: '123456789:AAValidTokenTestValue', TELEGRAM_CHAT_ID: '-1009988776655' };
  const statePath = path.join(tmpDir, 'case4-state.json');
  const calls = [];

  await withMockGlobalFetch(
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1000 + calls.length } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    async () => {
      const photoOk = await sendTelegramPost({
        postId: 'case4-ok',
        photoPath: validPngPath,
        imageRegistry: validRegistry,
        caption: VALID_CAPTION,
        statePath,
        env,
      });
      assert.equal(photoOk.ok, true);
      assert.equal(photoOk.deliveryMode, 'photo');
      assert.match(calls[0].url, /\/sendPhoto$/);
      assert.ok(calls[0].init.body instanceof FormData);

      const fallbackCases = [
        { id: 'c4-no-img', name: 'thiếu ảnh', opts: { imageRegistry: validRegistry } },
        { id: 'c4-missing', name: 'tệp ảnh không tồn tại', opts: { imageId: 'img-missing', imageRegistry: validRegistry } },
        { id: 'c4-ai', name: 'ảnh AI', opts: { imageId: 'img-ai-bad', imageRegistry: validRegistry } },
        { id: 'c4-nosrc', name: 'thiếu sourceUrl', opts: { imageId: 'img-no-source', imageRegistry: validRegistry } },
        { id: 'c4-noreg', name: 'không có trong sổ ảnh', opts: { photoPath: validPngPath, imageRegistry: [] } },
        { id: 'c4-corrupt', name: 'ảnh hỏng sai magic bytes', opts: { imageId: 'img-corrupt', imageRegistry: validRegistry } },
        { id: 'c4-oversize', name: 'ảnh vượt quá 10MB', opts: { imageId: 'img-oversized', imageRegistry: validRegistry } },
        {
          id: 'c4-empty',
          name: 'ảnh 0 byte',
          opts: {
            photoPath: emptyFilePath,
            imageRegistry: [{ id: 'e', url: 'https://jayt43.com/e.png', sourceUrl: 'https://jayt43.com/e', localPath: emptyFilePath }],
          },
        },
      ];

      for (const tc of fallbackCases) {
        const beforeCount = calls.length;
        const res = await sendTelegramPost({
          postId: tc.id,
          ...tc.opts,
          caption: VALID_CAPTION,
          statePath,
          env,
        });
        assert.equal(res.ok, true, `Phải hạ sang gửi chữ thành công cho ca: ${tc.name}`);
        assert.equal(res.deliveryMode, 'text_fallback', `deliveryMode phải là text_fallback cho ca: ${tc.name}`);
        assert.ok(res.fallbackReason);
        assert.match(calls[beforeCount].url, /\/sendMessage$/);
      }
    },
  );

  assert.throws(() => detectImageInfo(Buffer.alloc(MAX_PHOTO_BYTES + 1)), /vượt quá giới hạn 10MB/);

  for (const rejectCase of [
    { id: 'c4-tg400', status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: IMAGE_PROCESS_FAILED' } },
    { id: 'c4-tg413', status: 413, body: { ok: false, error_code: 413, description: 'Request Entity Too Large' } },
  ]) {
    let tgCallIdx = 0;
    await withMockGlobalFetch(
      async (url) => {
        tgCallIdx += 1;
        if (String(url).endsWith('/sendPhoto')) {
          return new Response(JSON.stringify(rejectCase.body), {
            status: rejectCase.status,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 2222 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      async () => {
        const fallbackRes = await sendTelegramPost({
          postId: rejectCase.id,
          photoPath: validPngPath,
          imageRegistry: validRegistry,
          caption: VALID_CAPTION,
          statePath,
          env,
        });
        assert.equal(tgCallIdx, 2);
        assert.equal(fallbackRes.ok, true);
        assert.equal(fallbackRes.deliveryMode, 'text_fallback');
        assert.equal(fallbackRes.messageId, 2222);
      },
    );
  }
});

test('5. Không truyền --state vẫn chống trùng mặc định tại state/telegram-da-gui.json; chỉ tắt khi truyền --khong-chong-trung', async () => {
  // 07/12 TĐH (soát r3 P1): bộ đọc lệnh để statePath rỗng; đường dẫn thực dùng = --state > TELEGRAM_STATE_PATH > DEFAULT_STATE_PATH.
  const defaultParsed = parseCliArgs([]);
  assert.equal(defaultParsed.statePath, '');
  assert.equal(resolveEffectiveStatePath({ ...defaultParsed, env: {} }), DEFAULT_STATE_PATH);
  assert.equal(resolveEffectiveStatePath({ ...defaultParsed, env: { TELEGRAM_STATE_PATH: 'D:/tam/tg.json' } }), 'D:/tam/tg.json');
  assert.equal(resolveEffectiveStatePath({ ...parseCliArgs(['--state', 'x/y.json']), env: { TELEGRAM_STATE_PATH: 'D:/tam/tg.json' } }), 'x/y.json');
  assert.equal(defaultParsed.disableDedupe, false);

  const disabledParsed = parseCliArgs(['--khong-chong-trung']);
  assert.equal(disabledParsed.disableDedupe, true);
  assert.equal(disabledParsed.statePath, '');

  const defaultSchedParsed = parseSchedulerCliArgs([]);
  assert.equal(defaultSchedParsed.statePath, '');
  assert.equal(resolveEffectiveStatePath({ ...defaultSchedParsed, env: {} }), DEFAULT_STATE_PATH);
  assert.equal(resolveEffectiveStatePath({ ...defaultSchedParsed, env: { TELEGRAM_STATE_PATH: 'D:/tam/tg.json' } }), 'D:/tam/tg.json');
  assert.equal(defaultSchedParsed.disableDedupe, false);

  const disabledSchedParsed = parseSchedulerCliArgs(['--khong-chong-trung']);
  assert.equal(disabledSchedParsed.disableDedupe, true);
  assert.equal(disabledSchedParsed.statePath, '');

  const workDir = path.join(tmpDir, 'default-state-cwd');
  const env = { TELEGRAM_BOT_TOKEN: '222333444:AADedupeSecretToken', TELEGRAM_CHAT_ID: '-1007766554433' };
  let networkCalls = 0;

  await withTempCwd(workDir, async () => {
    await withMockGlobalFetch(
      async () => {
        networkCalls += 1;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 3000 + networkCalls } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      async () => {
        const out1 = createMemoryStream();
        const err1 = createMemoryStream();
        const code1 = await runCli(
          [
            '--photo',
            validPngPath,
            '--images',
            registryPath,
            '--caption',
            VALID_CAPTION,
            '--post-id',
            'bai-mac-dinh-cli',
            '--now',
            '2026-12-07T01:30:00.000Z',
          ],
          { env, stdout: out1, stderr: err1 },
        );
        assert.equal(code1, 0, err1.toString());
        const json1 = JSON.parse(out1.toString());
        assert.equal(json1.ok, true);
        assert.equal(json1.skipped, false);
        assert.equal(json1.dedupeEnabled, true);
        assert.equal(json1.statePath, DEFAULT_STATE_PATH);
        assert.equal(networkCalls, 1);

        const out2 = createMemoryStream();
        const err2 = createMemoryStream();
        const code2 = await runCli(
          [
            '--photo',
            validPngPath,
            '--images',
            registryPath,
            '--caption',
            VALID_CAPTION,
            '--post-id',
            'bai-mac-dinh-cli',
            '--now',
            '2026-12-07T16:45:00.000Z',
          ],
          { env, stdout: out2, stderr: err2 },
        );
        assert.equal(code2, 0, err2.toString());
        const json2 = JSON.parse(out2.toString());
        assert.equal(json2.ok, true);
        assert.equal(json2.skipped, true);
        assert.equal(json2.reason, 'duplicate_already_sent');
        assert.equal(networkCalls, 1);

        const outNoDedupe = createMemoryStream();
        const errNoDedupe = createMemoryStream();
        const codeNoDedupe = await runCli(
          [
            '--photo',
            validPngPath,
            '--images',
            registryPath,
            '--caption',
            VALID_CAPTION,
            '--post-id',
            'bai-mac-dinh-cli',
            '--now',
            '2026-12-07T16:45:00.000Z',
            '--khong-chong-trung',
          ],
          { env, stdout: outNoDedupe, stderr: errNoDedupe },
        );
        assert.equal(codeNoDedupe, 0, errNoDedupe.toString());
        const jsonNoDedupe = JSON.parse(outNoDedupe.toString());
        assert.equal(jsonNoDedupe.ok, true);
        assert.equal(jsonNoDedupe.skipped, false);
        assert.equal(jsonNoDedupe.dedupeEnabled, false);
        assert.equal(networkCalls, 2);

        const nextDayFn = await sendTelegramPost({
          postId: 'bai-mac-dinh-cli',
          photoPath: validPngPath,
          imageRegistry: validRegistry,
          caption: VALID_CAPTION,
          now: '2026-12-07T17:05:00.000Z',
          env,
        });
        assert.equal(nextDayFn.ok, true);
        assert.equal(nextDayFn.skipped, false);
        assert.equal(nextDayFn.dateVn, '2026-12-08');
        assert.equal(networkCalls, 3);
      },
    );

    const defaultStateFile = path.join(workDir, DEFAULT_STATE_PATH);
    const rawState = await readFile(defaultStateFile, 'utf8');
    const parsedState = JSON.parse(rawState);
    assert.ok(parsedState.sent['2026-12-07::bai-mac-dinh-cli']);
    assert.ok(parsedState.sent['2026-12-08::bai-mac-dinh-cli']);
    assert.equal(rawState.includes(env.TELEGRAM_BOT_TOKEN), false);
    assert.equal(rawState.includes(env.TELEGRAM_CHAT_ID), false);
  });
});

test('6. Lô 7 bài có 1 ảnh hỏng: 6 bài gửi ảnh, 1 bài hỏng gửi chữ, chạy lại cùng ngày không gửi lại dù không truyền --state', async () => {
  const batchDir = path.join(tmpDir, 'batch-7-cwd');
  const feed7Path = path.join(tmpDir, 'feed-7-bai.json');
  const env = { TELEGRAM_BOT_TOKEN: '888999000:AASchedulerToken', TELEGRAM_CHAT_ID: '-1001122334455' };

  const feedItems = Array.from({ length: 7 }, (_, idx) => {
    const num = idx + 1;
    const isBroken = num === 3;
    return {
      postId: `t2-lo7-bai-${num}`,
      slotId: 't2-hop-cho-dau-tuan',
      tenMon: `Món gia dụng số ${num}`,
      giaTreo: 300000 + num * 10000,
      giaCuoi: 200000 + num * 10000,
      tienBot: 100000,
      ma: `JAYT${num}0K`,
      nguong: 150000,
      han: '22:00 hôm nay',
      gioGhiNhan: '08:30',
      link: `https://jayt43.com/go?from=telegram&b=lo7-${num}`,
      imageId: isBroken ? 'img-corrupt' : 'img-lock-etm471',
    };
  });
  await writeFile(feed7Path, JSON.stringify(feedItems, null, 2), 'utf8');

  const calls = [];

  await withTempCwd(batchDir, async () => {
    await withMockGlobalFetch(
      async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 5000 + calls.length } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      async () => {
        const out1 = createMemoryStream();
        const err1 = createMemoryStream();
        const code1 = await runSchedulerCli(
          ['--feed', feed7Path, '--images', registryPath, '--now', '2026-12-07T01:35:00.000Z'],
          { env, stdout: out1, stderr: err1 },
        );
        assert.equal(code1, 0, err1.toString());
        const run1 = JSON.parse(out1.toString());
        assert.equal(run1.ok, true);
        assert.equal(run1.dedupeEnabled, true);
        assert.equal(run1.statePath, DEFAULT_STATE_PATH);
        assert.equal(run1.counts.processed, 7);
        assert.equal(run1.counts.sent, 7);
        assert.equal(run1.counts.skippedDuplicate, 0);
        assert.equal(run1.counts.textFallback, 1);
        assert.equal(run1.counts.failed, 0);
        assert.equal(calls.length, 7);

        const photoCalls = calls.filter((c) => c.url.endsWith('/sendPhoto'));
        const textCalls = calls.filter((c) => c.url.endsWith('/sendMessage'));
        assert.equal(photoCalls.length, 6);
        assert.equal(textCalls.length, 1);
        assert.match(calls[2].url, /\/sendMessage$/);

        const out2 = createMemoryStream();
        const err2 = createMemoryStream();
        const code2 = await runSchedulerCli(
          ['--feed', feed7Path, '--images', registryPath, '--now', '2026-12-07T02:05:00.000Z'],
          { env, stdout: out2, stderr: err2 },
        );
        assert.equal(code2, 0, err2.toString());
        const run2 = JSON.parse(out2.toString());
        assert.equal(run2.ok, true);
        assert.equal(run2.counts.processed, 7);
        assert.equal(run2.counts.sent, 0);
        assert.equal(run2.counts.skippedDuplicate, 7);
        assert.equal(run2.counts.failed, 0);
        assert.equal(calls.length, 7);

        const run2Direct = await runScheduledTelegramDispatch({
          now: '2026-12-07T02:10:00.000Z',
          feedItems,
          imageRegistry: validRegistry,
          env,
        });
        assert.equal(run2Direct.ok, true);
        assert.equal(run2Direct.counts.sent, 0);
        assert.equal(run2Direct.counts.skippedDuplicate, 7);
        assert.equal(calls.length, 7);

        const out3 = createMemoryStream();
        const err3 = createMemoryStream();
        const code3 = await runSchedulerCli(
          ['--feed', feed7Path, '--images', registryPath, '--now', '2026-12-07T02:15:00.000Z', '--khong-chong-trung'],
          { env, stdout: out3, stderr: err3 },
        );
        assert.equal(code3, 0, err3.toString());
        const run3 = JSON.parse(out3.toString());
        assert.equal(run3.ok, true);
        assert.equal(run3.dedupeEnabled, false);
        assert.equal(run3.counts.sent, 7);
        assert.equal(run3.counts.textFallback, 1);
        assert.equal(calls.length, 14);
      },
    );

    const rawLedger = await readFile(path.join(batchDir, DEFAULT_STATE_PATH), 'utf8');
    const ledger = JSON.parse(rawLedger);
    assert.equal(Object.keys(ledger.sent).length, 7);
    assert.equal(ledger.sent['2026-12-07::t2-lo7-bai-3'].deliveryMode, 'text_fallback');
    assert.equal(ledger.sent['2026-12-07::t2-lo7-bai-4'].deliveryMode, 'photo');
    assert.equal(rawLedger.includes(env.TELEGRAM_BOT_TOKEN), false);
    assert.equal(rawLedger.includes(env.TELEGRAM_CHAT_ID), false);
  });
});

test('7. Xử lý HTTP 429 retry_after (JSON parameters và header Retry-After) rồi thử lại thành công qua globalThis.fetch', async () => {
  const env = { TELEGRAM_BOT_TOKEN: '333444555:AARetrySecretToken', TELEGRAM_CHAT_ID: '-1005544332211' };
  const sleptMs = [];
  let attempts = 0;

  await withMockGlobalFetch(
    async (_url, init) => {
      attempts += 1;
      assert.ok(init.body instanceof FormData);
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 429,
            description: 'Too Many Requests: retry after 3',
            parameters: { retry_after: 3 },
          }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        );
      }
      if (attempts === 2) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'retry-after': '2' },
        });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9001 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    async () => {
      const result = await sendTelegramPost({
        photoPath: validPngPath,
        imageRegistry: validRegistry,
        caption: VALID_CAPTION,
        disableDedupe: true,
        env,
        sleepImpl: async (ms) => {
          sleptMs.push(ms);
        },
      });

      assert.equal(attempts, 3);
      assert.deepEqual(sleptMs, [3000, 2000]);
      assert.equal(result.ok, true);
      assert.equal(result.messageId, 9001);
      assert.equal(result.retryCount, 2);
    },
  );

  await withMockGlobalFetch(
    async () =>
      new Response(
        JSON.stringify({
          ok: false,
          error_code: 429,
          description: `bot${env.TELEGRAM_BOT_TOKEN} chat ${env.TELEGRAM_CHAT_ID} too fast`,
          parameters: { retry_after: 1 },
        }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      ),
    async () => {
      await assert.rejects(
        () =>
          sendTelegramPost({
            photoPath: validPngPath,
            imageRegistry: validRegistry,
            caption: VALID_CAPTION,
            disableDedupe: true,
            env,
            maxRetries: 1,
            sleepImpl: async () => {},
          }),
        (err) => {
          assert.match(err.message, /429/);
          assert.equal(err.message.includes(env.TELEGRAM_BOT_TOKEN), false);
          assert.equal(err.message.includes(env.TELEGRAM_CHAT_ID), false);
          return true;
        },
      );
    },
  );
});

test('8. Bảo mật: khóa bot và chat id chỉ đọc từ biến môi trường, không truyền CLI, không in ra stdout/stderr/lỗi', async () => {
  const fakeToken = '777888999:AACliSecretNeverPrint';
  const fakeChatId = '-1006655443322';

  assert.throws(() => parseCliArgs(['--token', fakeToken]), /biến môi trường TELEGRAM_BOT_TOKEN/);
  assert.throws(() => parseCliArgs(['--chat-id', fakeChatId]), /biến môi trường TELEGRAM_CHAT_ID/);
  assert.throws(() => parseSchedulerCliArgs(['--token', fakeToken]), /biến môi trường TELEGRAM_BOT_TOKEN/);
  assert.throws(() => parseSchedulerCliArgs(['--chat-id', fakeChatId]), /biến môi trường TELEGRAM_CHAT_ID/);
  await assert.rejects(
    () => sendTelegramPost({ caption: VALID_CAPTION, token: fakeToken, dryRun: true }),
    /chỉ được đọc từ biến môi trường/,
  );
  await assert.rejects(
    () => sendTelegramPost({ caption: VALID_CAPTION, chatId: fakeChatId, dryRun: true }),
    /chỉ được đọc từ biến môi trường/,
  );

  const dryRunProc = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--photo', validPngPath, '--images', registryPath, '--caption', VALID_CAPTION, '--dry-run'],
    {
      cwd: tmpDir,
      env: { ...process.env, TELEGRAM_BOT_TOKEN: fakeToken, TELEGRAM_CHAT_ID: fakeChatId },
      encoding: 'utf8',
    },
  );
  assert.equal(dryRunProc.status, 0, dryRunProc.stderr);
  assert.equal(dryRunProc.stdout.includes(fakeToken), false);
  assert.equal(dryRunProc.stdout.includes(fakeChatId), false);
  assert.equal(dryRunProc.stderr.includes(fakeToken), false);
  assert.equal(dryRunProc.stderr.includes(fakeChatId), false);
  const dryJson = JSON.parse(dryRunProc.stdout);
  assert.equal(dryJson.hasToken, true);
  assert.equal(dryJson.hasChatId, true);
  assert.equal(dryJson.dedupeEnabled, true);
  assert.equal(dryJson.statePath, DEFAULT_STATE_PATH);
  assert.equal('chatId' in dryJson, false);

  const redacted = redactSecrets(`bot${fakeToken} ${fakeChatId}`, { token: fakeToken, chatId: fakeChatId });
  assert.equal(redacted.includes(fakeToken), false);
  assert.equal(redacted.includes(fakeChatId), false);
});

test('9. Lịch 7 ngày UTC+7, xử lý an toàn null/undefined/mảng rỗng và xác nhận khóa mạng mặc định', async () => {
  assert.equal(WEEKLY_SCHEDULE_VN.length, 7);
  const vnMon = getVietnamTimeParts('2026-12-07T01:35:00.000Z');
  assert.equal(vnMon.dateVn, '2026-12-07');
  assert.equal(vnMon.dayOfWeek, 1);
  assert.equal(vnMon.timeVn, '08:35');

  assert.equal(findDueScheduleSlots('2026-12-07T01:35:00.000Z').dueSlots[0].slotId, 't2-hop-cho-dau-tuan');
  assert.equal(findDueScheduleSlots('2026-12-10T12:40:00.000Z').dueSlots[0].slotId, 't5-ghep-ma-vi-ngan-hang');
  assert.equal(findDueScheduleSlots('2026-12-13T13:15:00.000Z').dueSlots[0].slotId, 'cn-tong-ket-5-mon');

  assert.throws(() => validateCaption(null), /không được để trống/);
  assert.throws(() => buildTelegramCaption(null), /Thiếu thông tin bản tin/);
  await assert.rejects(() => sendTelegramPost(null), /Thiếu tham số đầu vào/);

  const emptyRun = await runScheduledTelegramDispatch({
    now: '2026-12-07T01:35:00.000Z',
    feedItems: [],
    imageRegistry: null,
    dryRun: true,
  });
  assert.equal(emptyRun.ok, true);
  assert.equal(emptyRun.counts.processed, 0);

  await assert.rejects(
    () =>
      sendTelegramPost({
        caption: VALID_CAPTION,
        disableDedupe: true,
        env: { TELEGRAM_BOT_TOKEN: '111:AABlockedNet', TELEGRAM_CHAT_ID: '-100123' },
      }),
    /Không được gọi mạng thật trong kiểm thử ngoại tuyến/,
  );
});
