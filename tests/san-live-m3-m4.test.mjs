import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  chamNhieuPhien,
  chamPhien,
  formatVnd,
  kiemTraCopyJayt,
  phatHienChanNguon
} from "../scripts/lib/san-live-m3-m4.mjs";
import { EXIT_CODES, runJob, taoSqlLiveVerdict } from "../scripts/san-live-m3-m4-job.mjs";

const NOW = "2026-12-09T20:00:00+07:00";

function daysAgo(days) {
  return new Date(Date.parse(NOW) - days * 24 * 60 * 60 * 1000).toISOString();
}

function makeValidSession(overrides = {}) {
  return {
    sessionId: "sp-live-001",
    itemId: "item-001",
    tenMon: "Nồi chiên không dầu 5L",
    san: "shopee",
    shopId: "shop-mall-01",
    tenGian: "Lock&Lock Official Store",
    laGianChinhHang: true,
    loaiGian: "shopee_mall",
    conHang: true,
    soLuongTon: 25,
    linkPhongLive: "https://live.shopee.vn/p/share?session=889900",
    linkJayt:
      "https://go.isclix.com/deep_link/12345?url=https%3A%2F%2Flive.shopee.vn%2Fp%2Fshare%3Fsession%3D889900",
    giaLive: 200000,
    giamMa: 20000,
    lichSuGia: [
      { gia: 420000, thoiDiem: daysAgo(2), shopId: "shop-mall-01" },
      { gia: 400000, thoiDiem: daysAgo(12), shopId: "shop-mall-01" },
      { gia: 380000, thoiDiem: daysAgo(25), shopId: "shop-mall-01" }
    ],
    lichSuLiveTruoc: [
      { giaSauMa: 210000, thoiDiem: daysAgo(10), sessionId: "sp-live-old-1", shopId: "shop-mall-01" },
      { giaSauMa: 200000, thoiDiem: daysAgo(20), sessionId: "sp-live-old-2", shopId: "shop-mall-01" }
    ],
    ...overrides
  };
}

function assertCopyClean(result) {
  assert.equal(kiemTraCopyJayt(result.canCu).ok, true, `canCu vi phạm: ${result.canCu}`);
  assert.equal(kiemTraCopyJayt(result.lyDo).ok, true, `lyDo vi phạm: ${result.lyDo}`);
}

test("Ca dương chuẩn: đạt đủ 5 điều M3 và M4 chốt MUA khi thấp hơn đáy phiên live trước", () => {
  const res = chamPhien(makeValidSession(), { now: NOW });
  assert.equal(res.giu, true);
  assert.equal(res.daXem, 1);
  assert.equal(res.nhan, "MUA");
  assert.match(res.canCu, /55%/);
  assert.match(res.canCu, /220\.000đ/);
  assert.match(res.canCu, /20\.000đ/);
  assert.match(res.canCu, /2 phiên live trước/);
  assertCopyClean(res);
});

test("Ca dương M3 nhưng M4 chốt CHỜ khi giá sau mã cao hơn đáy các phiên live trước quá biên", () => {
  const res = chamPhien(
    makeValidSession({
      lichSuLiveTruoc: [
        { giaSauMa: 150000, thoiDiem: daysAgo(14), sessionId: "sp-live-old-1", shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(res.giu, true);
  assert.equal(res.nhan, "CHO");
  assert.match(res.canCu, /30\.000đ/);
  assert.match(res.canCu, /nên chờ/);
  assertCopyClean(res);
});

test("M4 vẫn chốt MUA khi nhỉnh hơn đáy live trước trong biên 2% và khi chạm đúng đáy", () => {
  const exact = chamPhien(
    makeValidSession({
      lichSuLiveTruoc: [{ giaSauMa: 180000, thoiDiem: daysAgo(5), shopId: "shop-mall-01" }]
    }),
    { now: NOW }
  );
  assert.equal(exact.giu, true);
  assert.equal(exact.nhan, "MUA");
  assert.match(exact.canCu, /chạm đáy thấp nhất/);
  assertCopyClean(exact);

  const withinTolerance = chamPhien(
    makeValidSession({
      giaLive: 183000,
      giamMa: 0,
      lichSuLiveTruoc: [{ giaSauMa: 180000, thoiDiem: daysAgo(5), shopId: "shop-mall-01" }]
    }),
    { now: NOW }
  );
  assert.equal(withinTolerance.giu, true);
  assert.equal(withinTolerance.nhan, "MUA");
  assert.match(withinTolerance.canCu, /3\.000đ/);
  assertCopyClean(withinTolerance);
});

test("M4 khi chưa có lịch sử phiên live trước: mặc định MUA minh bạch, đổi config sang CHO được", () => {
  const session = makeValidSession({ lichSuLiveTruoc: [] });
  const resMua = chamPhien(session, { now: NOW });
  assert.equal(resMua.giu, true);
  assert.equal(resMua.nhan, "MUA");
  assert.match(resMua.canCu, /chưa có phiên live trước/);
  assertCopyClean(resMua);

  const resCho = chamPhien(session, { now: NOW, config: { m4DefaultWhenNoPrevLive: "CHO" } });
  assert.equal(resCho.giu, true);
  assert.equal(resCho.nhan, "CHO");
  assertCopyClean(resCho);
});

test("Ca biên Điều 1: giảm đúng 50% đạt, giảm dưới 50% 1 đồng bị bỏ", () => {
  const passExact50 = chamPhien(
    makeValidSession({
      giaLive: 200000,
      giamMa: 0,
      lichSuGia: [
        { gia: 400000, thoiDiem: daysAgo(3), shopId: "shop-mall-01" },
        { gia: 400000, thoiDiem: daysAgo(10), shopId: "shop-mall-01" },
        { gia: 400000, thoiDiem: daysAgo(20), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(passExact50.giu, true);
  assertCopyClean(passExact50);

  const failBy1Vnd = chamPhien(
    makeValidSession({
      giaLive: 200001,
      giamMa: 0,
      lichSuGia: [
        { gia: 400000, thoiDiem: daysAgo(3), shopId: "shop-mall-01" },
        { gia: 400000, thoiDiem: daysAgo(10), shopId: "shop-mall-01" },
        { gia: 400000, thoiDiem: daysAgo(20), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(failBy1Vnd.giu, false);
  assert.equal(failBy1Vnd.nhan, "CHO");
  assert.match(failBy1Vnd.lyDo, /chưa đạt 50%/);
  assertCopyClean(failBy1Vnd);
});

test("Ca biên Điều 2: giá live đúng bằng đáy 90 ngày đạt, cao hơn 1 đồng bị bỏ", () => {
  const history = [
    { gia: 500000, thoiDiem: daysAgo(2), shopId: "shop-mall-01" },
    { gia: 500000, thoiDiem: daysAgo(10), shopId: "shop-mall-01" },
    { gia: 500000, thoiDiem: daysAgo(20), shopId: "shop-mall-01" },
    { gia: 200000, thoiDiem: daysAgo(60), shopId: "shop-mall-01" }
  ];

  const passAtLow = chamPhien(
    makeValidSession({ giaLive: 200000, giamMa: 0, lichSuGia: history }),
    { now: NOW }
  );
  assert.equal(passAtLow.giu, true);

  const failAboveLow = chamPhien(
    makeValidSession({ giaLive: 200001, giamMa: 0, lichSuGia: history }),
    { now: NOW }
  );
  assert.equal(failAboveLow.giu, false);
  assert.equal(failAboveLow.nhan, "CHO");
  assert.match(failAboveLow.lyDo, /cao hơn đáy 90 ngày/);
  assertCopyClean(failAboveLow);
});

test("Ca biên Điều 3: bớt đúng 100.000đ đạt, giảm đủ 50% nhưng chỉ bớt 99.999đ bị bỏ", () => {
  const pass100k = chamPhien(
    makeValidSession({
      giaLive: 100000,
      giamMa: 0,
      lichSuGia: [
        { gia: 200000, thoiDiem: daysAgo(1), shopId: "shop-mall-01" },
        { gia: 200000, thoiDiem: daysAgo(8), shopId: "shop-mall-01" },
        { gia: 200000, thoiDiem: daysAgo(15), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(pass100k.giu, true);

  const fail99999 = chamPhien(
    makeValidSession({
      giaLive: 99999,
      giamMa: 0,
      lichSuGia: [
        { gia: 199998, thoiDiem: daysAgo(1), shopId: "shop-mall-01" },
        { gia: 199998, thoiDiem: daysAgo(8), shopId: "shop-mall-01" },
        { gia: 199998, thoiDiem: daysAgo(15), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(fail99999.giu, false);
  assert.equal(fail99999.nhan, "CHO");
  assert.match(fail99999.lyDo, /99\.999đ/);
  assert.match(fail99999.lyDo, /100\.000đ/);
  assertCopyClean(fail99999);
});

test("Cộng mã live từ danh sách maLive: bỏ mã hết hạn và chưa đủ đơn tối thiểu, chọn mã hợp lệ tốt nhất", () => {
  const res = chamPhien(
    makeValidSession({
      giaLive: 210000,
      giamMa: undefined,
      maLive: [
        { ma: "HETHAN", giamTien: 100000, conHieuLuc: false },
        { ma: "DON300K", giamTien: 80000, donToiThieu: 300000, conHieuLuc: true },
        { ma: "LIVE15", giamPhanTram: 15, giamToiDa: 25000, donToiThieu: 150000, conHieuLuc: true }
      ]
    }),
    { now: NOW }
  );
  assert.equal(res.giu, true);
  assert.equal(res.chiTiet.giamMa, 25000);
  assert.equal(res.chiTiet.maApDung, "LIVE15");
  assert.equal(res.chiTiet.giaSauMa, 185000);
  assertCopyClean(res);
});

test("Ca âm lịch sử giá: thiếu lịch sử, dưới 3 điểm, chỉ có giá gạch ảo hoặc lịch sử của gian khác đều bị bỏ", () => {
  const noHistory = chamPhien(
    makeValidSession({ giaGach: 2000000, lichSuGia: [] }),
    { now: NOW }
  );
  assert.equal(noHistory.giu, false);
  assert.equal(noHistory.nhan, "CHO");
  assert.match(noHistory.lyDo, /Thiếu lịch sử giá 30 ngày và 90 ngày/);
  assertCopyClean(noHistory);

  const twoPoints = chamPhien(
    makeValidSession({
      lichSuGia: [
        { gia: 400000, thoiDiem: daysAgo(2), shopId: "shop-mall-01" },
        { gia: 400000, thoiDiem: daysAgo(10), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(twoPoints.giu, false);
  assert.match(twoPoints.lyDo, /Thiếu lịch sử giá/);

  const onlyOld90d = chamPhien(
    makeValidSession({
      lichSuGia: [
        { gia: 400000, thoiDiem: daysAgo(45), shopId: "shop-mall-01" },
        { gia: 420000, thoiDiem: daysAgo(60), shopId: "shop-mall-01" },
        { gia: 410000, thoiDiem: daysAgo(75), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(onlyOld90d.giu, false);
  assert.match(onlyOld90d.lyDo, /Thiếu lịch sử giá 30 ngày/);

  const fakeStrikethrough = chamPhien(
    makeValidSession({
      giaGach: 2000000,
      giaLive: 250000,
      giamMa: 0,
      lichSuGia: [
        { gia: 300000, thoiDiem: daysAgo(2), shopId: "shop-mall-01" },
        { gia: 300000, thoiDiem: daysAgo(9), shopId: "shop-mall-01" },
        { gia: 300000, thoiDiem: daysAgo(19), shopId: "shop-mall-01" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(fakeStrikethrough.giu, false);
  assert.match(fakeStrikethrough.lyDo, /16%/);

  const wrongShopHistory = chamPhien(
    makeValidSession({
      lichSuGia: [
        { gia: 500000, thoiDiem: daysAgo(2), shopId: "shop-khac" },
        { gia: 500000, thoiDiem: daysAgo(8), shopId: "shop-khac" },
        { gia: 500000, thoiDiem: daysAgo(16), shopId: "shop-khac" }
      ]
    }),
    { now: NOW }
  );
  assert.equal(wrongShopHistory.giu, false);
  assert.match(wrongShopHistory.lyDo, /Thiếu lịch sử giá/);
});

test("Ca âm Điều 4: shop thường giả danh Official, sai badge sàn, hoặc sàn ngoài 3 sàn đều bị bỏ", () => {
  const fakeOfficial = chamPhien(
    makeValidSession({
      tenGian: "Gia Dung Official Mall",
      laGianChinhHang: false,
      loaiGian: "shopee_mall"
    }),
    { now: NOW }
  );
  assert.equal(fakeOfficial.giu, false);
  assert.match(fakeOfficial.lyDo, /Không phải gian chính hãng/);

  const mismatchedBadge = chamPhien(
    makeValidSession({
      san: "shopee",
      laGianChinhHang: undefined,
      loaiGian: "lazmall"
    }),
    { now: NOW }
  );
  assert.equal(mismatchedBadge.giu, false);

  const unsupportedPlatform = chamPhien(
    makeValidSession({ san: "tiki", laGianChinhHang: true, loaiGian: "official" }),
    { now: NOW }
  );
  assert.equal(unsupportedPlatform.giu, false);

  const lazMallValid = chamPhien(
    makeValidSession({
      san: "lazada",
      laGianChinhHang: true,
      loaiGian: "lazmall",
      linkPhongLive: "https://pages.lazada.vn/wow/gcp/vn/lazlive/room?id=999",
      linkJayt: undefined
    }),
    { now: NOW }
  );
  assert.equal(lazMallValid.giu, true);

  const tiktokValid = chamPhien(
    makeValidSession({
      san: "tiktok",
      laGianChinhHang: true,
      loaiGian: "tiktok_official",
      linkPhongLive: "https://www.tiktok.com/@brandvn/live",
      linkJayt: undefined
    }),
    { now: NOW }
  );
  assert.equal(tiktokValid.giu, true);
});

test("Ca âm Điều 5: hết hàng, tồn kho 0, phiên kết thúc, link sai phòng live hoặc link JayT sai đích đều bị bỏ", () => {
  const outOfStock = chamPhien(makeValidSession({ conHang: false }), { now: NOW });
  assert.equal(outOfStock.giu, false);
  assert.match(outOfStock.lyDo, /hết hàng/);

  const zeroStock = chamPhien(makeValidSession({ conHang: true, soLuongTon: 0 }), { now: NOW });
  assert.equal(zeroStock.giu, false);

  const endedSession = chamPhien(makeValidSession({ trangThaiPhien: "ended" }), { now: NOW });
  assert.equal(endedSession.giu, false);
  assert.match(endedSession.lyDo, /kết thúc/);

  const shopPageNotRoom = chamPhien(
    makeValidSession({
      linkPhongLive: "https://shopee.vn/apple_flagship_store",
      linkJayt: undefined
    }),
    { now: NOW }
  );
  assert.equal(shopPageNotRoom.giu, false);
  assert.match(shopPageNotRoom.lyDo, /chưa mở đúng phòng live/);

  const badWrappedTarget = chamPhien(
    makeValidSession({
      linkJayt: "https://go.isclix.com/deep_link/123?url=https%3A%2F%2Fshopee.vn%2Fshop-only"
    }),
    { now: NOW }
  );
  assert.equal(badWrappedTarget.giu, false);
  assert.match(badWrappedTarget.lyDo, /Link JayT không trỏ đúng phòng live/);

  const unverifiedLink = chamPhien(makeValidSession({ linkDaKiemTra: false }), { now: NOW });
  assert.equal(unverifiedLink.giu, false);

  const requireWrapperFail = chamPhien(
    makeValidSession({ linkJayt: undefined }),
    { now: NOW, config: { requireJaytWrapper: true } }
  );
  assert.equal(requireWrapperFail.giu, false);
  assert.match(requireWrapperFail.lyDo, /Thiếu link JayT/);
});

test("Dữ liệu thiếu hoặc dị dạng không ném lỗi (Luật 3)", () => {
  for (const input of [null, undefined, {}, { giaLive: NaN }, { giaLive: -50000 }, { giaLive: 100000, giaSauMa: 200000 }]) {
    const res = chamPhien(input, { now: NOW });
    assert.equal(res.giu, false);
    assert.equal(res.nhan, "CHO");
    assertCopyClean(res);
  }
  const emptyBatch = chamNhieuPhien(null, { now: NOW });
  assert.equal(emptyBatch.daXem, 0);
  assert.equal(emptyBatch.tomTat, "Đã xem 0 / giữ 0 / bỏ 0");
});

test("Phiên nhiều món chọn món giảm sâu nhất và chamNhieuPhien xếp theo % giảm thật giảm dần", () => {
  const multiItemSession = makeValidSession({
    sessionId: "sp-multi",
    sanPham: [
      {
        itemId: "bad-1",
        giaLive: 350000,
        conHang: true,
        lichSuGia: [
          { gia: 400000, thoiDiem: daysAgo(1), shopId: "shop-mall-01" },
          { gia: 400000, thoiDiem: daysAgo(5), shopId: "shop-mall-01" },
          { gia: 400000, thoiDiem: daysAgo(12), shopId: "shop-mall-01" }
        ]
      },
      {
        itemId: "good-52",
        giaLive: 192000,
        giamMa: 0,
        conHang: true,
        lichSuGia: [
          { gia: 400000, thoiDiem: daysAgo(1), shopId: "shop-mall-01" },
          { gia: 400000, thoiDiem: daysAgo(5), shopId: "shop-mall-01" },
          { gia: 400000, thoiDiem: daysAgo(12), shopId: "shop-mall-01" }
        ]
      },
      {
        itemId: "good-65",
        giaLive: 140000,
        giamMa: 0,
        conHang: true,
        lichSuGia: [
          { gia: 400000, thoiDiem: daysAgo(1), shopId: "shop-mall-01" },
          { gia: 400000, thoiDiem: daysAgo(5), shopId: "shop-mall-01" },
          { gia: 400000, thoiDiem: daysAgo(12), shopId: "shop-mall-01" }
        ]
      }
    ]
  });

  const batch = chamNhieuPhien(
    [
      makeValidSession({ sessionId: "sp-55" }),
      makeValidSession({ sessionId: "sp-bo", conHang: false }),
      multiItemSession
    ],
    { now: NOW }
  );

  assert.equal(batch.daXem, 3);
  assert.equal(batch.giu, 2);
  assert.equal(batch.bo, 1);
  assert.equal(batch.tomTat, "Đã xem 3 / giữ 2 / bỏ 1");
  assert.equal(batch.danhSachGiu[0].chiTiet.sessionId, "sp-multi");
  assert.equal(batch.danhSachGiu[0].chiTiet.itemId, "good-65");
  assert.equal(batch.danhSachGiu[0].daXem, 3);
  assert.equal(batch.danhSachGiu[1].chiTiet.sessionId, "sp-55");
});

test("Copy-gate giọng JayT bắt đủ dấu chấm than, hoa hồng và chữ cấm", () => {
  assert.equal(kiemTraCopyJayt("Giảm 55% so với mức 30 ngày!").ok, false);
  assert.equal(kiemTraCopyJayt("Link có hoa hồng từ sàn").ok, false);
  assert.equal(kiemTraCopyJayt("Link khong hoa hong").ok, false);
  assert.equal(kiemTraCopyJayt("Kèo siêu hời chốt đơn ngay").ok, false);
  assert.equal(kiemTraCopyJayt("Cam kết rẻ nhất lịch sử so với giá gốc").ok, false);
  assert.equal(kiemTraCopyJayt("Giảm thật 55% so với mức 30 ngày, bớt 220.000đ sau mã.").ok, true);
  assert.equal(formatVnd(1250000), "1.250.000đ");
});

test("Phát hiện chặn nguồn IP/captcha và chạy runJob offline dừng sạch, giữ bản tốt, thoát SQL an toàn", async (t) => {
  assert.equal(phatHienChanNguon({ status: 403, headers: {}, body: "Forbidden" }).biChan, true);
  assert.equal(
    phatHienChanNguon({
      status: 200,
      headers: { "content-type": "text/html" },
      body: "<html><title>Just a moment</title><div>Verify you are human cf-chl</div></html>"
    }).biChan,
    true
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jayt-m3-m4-"));
  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const configPath = fileURLToPath(new URL("../config/san-live-gate.json", import.meta.url));
  const inputPath = path.join(tmpDir, "input.json");
  const outputPath = path.join(tmpDir, "verdict.json");
  const sqlPath = path.join(tmpDir, "verdict.sql");
  const lastGoodPath = path.join(tmpDir, "last-good.json");
  const statusPath = path.join(tmpDir, "status.json");
  const silentLogger = { log() {}, error() {} };

  // 1. Lượt đầu thành công với 2 phiên (có dấu nháy đơn trong sessionId để kiểm SQL escape).
  await fs.writeFile(
    inputPath,
    JSON.stringify({
      sessions: [
        makeValidSession({ sessionId: "sp'live-1" }),
        makeValidSession({ sessionId: "sp-live-2", conHang: false })
      ]
    }),
    "utf8"
  );

  const okRun = await runJob({
    configPath,
    inputPath,
    outputPath,
    sqlPath,
    lastGoodPath,
    statusPath,
    now: NOW,
    logger: silentLogger
  });
  assert.equal(okRun.exitCode, EXIT_CODES.OK);
  assert.equal(okRun.summary.daXem, 2);
  assert.equal(okRun.summary.giu, 1);

  const sqlWritten = await fs.readFile(sqlPath, "utf8");
  assert.match(sqlWritten, /'sp''live-1'/);

  // 1b. Chưa có tệp phiên live (lịch chạy trên checkout sạch): exit = 5 chờ đầu vào, status ghi rõ, không ghi đè lastGood.
  const waitRun = await runJob({
    configPath,
    inputPath: inputPath + ".khong-co",
    outputPath,
    sqlPath,
    lastGoodPath,
    statusPath,
    now: NOW,
    logger: silentLogger
  });
  assert.equal(waitRun.exitCode, EXIT_CODES.NO_INPUT_WAITING);
  const waitStatus = JSON.parse(await fs.readFile(statusPath, "utf8"));
  assert.equal(waitStatus.trangThai, "CHO_DAU_VAO");
  assert.equal(waitStatus.ok, false);
  assert.equal(JSON.parse(await fs.readFile(lastGoodPath, "utf8")).daXem, 2);

  // 1c. Tệp có nhưng hỏng: vẫn exit = 4 (lỗi thật, workflow đỏ).
  await fs.writeFile(inputPath + ".hong", "{khong phai json", "utf8");
  const badRun = await runJob({ configPath, inputPath: inputPath + ".hong", outputPath, sqlPath, lastGoodPath, statusPath, now: NOW, logger: silentLogger });
  assert.equal(badRun.exitCode, EXIT_CODES.INVALID_INPUT);

  // 2. Nguồn bị chặn IP (HTTP 403): exit = 2, không ghi đè lastGood.
  const blockedRun = await runJob({
    configPath,
    sourceUrl: "https://example.invalid/live.json",
    outputPath,
    sqlPath,
    lastGoodPath,
    statusPath,
    now: NOW,
    logger: silentLogger,
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      headers: new Headers({ "content-type": "text/plain" }),
      text: async () => "Access Denied"
    })
  });
  assert.equal(blockedRun.exitCode, EXIT_CODES.SOURCE_BLOCKED);
  const lastGoodAfterBlock = JSON.parse(await fs.readFile(lastGoodPath, "utf8"));
  assert.equal(lastGoodAfterBlock.daXem, 2);

  // 3. Nguồn trả 0 phiên: exit = 1, không ghi đè lastGood.
  await fs.writeFile(inputPath, JSON.stringify({ sessions: [] }), "utf8");
  const zeroRun = await runJob({
    configPath,
    inputPath,
    outputPath,
    sqlPath,
    lastGoodPath,
    statusPath,
    now: NOW,
    logger: silentLogger
  });
  assert.equal(zeroRun.exitCode, EXIT_CODES.ZERO_ROWS_OR_EMPTY);
  const lastGoodAfterZero = JSON.parse(await fs.readFile(lastGoodPath, "utf8"));
  assert.equal(lastGoodAfterZero.daXem, 2);

  // 4. Nguồn tụt > 50% (từ 4 phiên xuống 1 phiên): chặn ghi đè theo luật dữ liệu không bao giờ tệ hơn.
  await fs.writeFile(lastGoodPath, JSON.stringify({ daXem: 4, giu: 2 }), "utf8");
  await fs.writeFile(inputPath, JSON.stringify({ sessions: [makeValidSession()] }), "utf8");
  const dropRun = await runJob({
    configPath,
    inputPath,
    outputPath,
    sqlPath,
    lastGoodPath,
    statusPath,
    now: NOW,
    logger: silentLogger
  });
  assert.equal(dropRun.exitCode, EXIT_CODES.SOURCE_BLOCKED);
  assert.match(dropRun.lyDo, /giữ bản tốt gần nhất/);

  // 5. Kiểm taoSqlLiveVerdict với mảng rỗng.
  assert.equal(taoSqlLiveVerdict([], NOW), "");
});
