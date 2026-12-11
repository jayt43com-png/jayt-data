import test from "node:test";
import assert from "node:assert/strict";

import { lyDoBaoDong, canBaoDong, issueBody } from "../scripts/san-live-issue.mjs";

// 11/12 TĐH định nghĩa lại Issue #18 cho khớp lời hứa với khách: báo động khi lịch/phiên đang phát cũ > 20 phút,
// link phòng hỏng, hoặc 0 phiên trong lịch. Chấm giá trong phiên là mục chờ nguồn riêng, KHÔNG làm Issue mở mãi.
const NOW = Date.UTC(2026, 11, 11, 13, 0, 0);
const room = "https://live.shopee.vn/share?from=plan&uid=1756170";
const ok = (over = {}) => ({ observed_at: new Date(NOW - 5 * 60e3).toISOString(), counts: { live: 1, upcoming: 20, total: 21 },
  sessions: [{ room_url: room, go_url: "https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=" + encodeURIComponent(room) }], ...over });

test("lịch tươi, có phiên, link đúng: không báo động (kể cả chưa có giá)", () => {
  assert.deepEqual(lyDoBaoDong(ok(), NOW), []);
  assert.equal(canBaoDong(ok(), NOW), false);
});

test("lịch cũ hơn 20 phút thì báo động", () => {
  assert.deepEqual(lyDoBaoDong(ok({ observed_at: new Date(NOW - 21 * 60e3).toISOString() }), NOW), ["CU"]);
});

test("0 phiên trong lịch thì báo động", () => {
  assert.deepEqual(lyDoBaoDong(ok({ counts: { live: 0, upcoming: 0, total: 0 }, sessions: [] }), NOW), ["RONG"]);
});

test("link phòng hỏng (sai mẫu hoặc link JayT không trỏ đúng phòng) thì báo động", () => {
  assert.deepEqual(lyDoBaoDong(ok({ sessions: [{ room_url: "https://shopee.vn/x", go_url: "https://go.isclix.com/deep_link/1/2?url=x" }] }), NOW), ["LINK_HONG"]);
  assert.deepEqual(lyDoBaoDong(ok({ sessions: [{ room_url: room, go_url: "https://evil.example/?url=" + encodeURIComponent(room) }] }), NOW), ["LINK_HONG"]);
});

test("không đọc được khóa thì báo động", () => {
  assert.equal(canBaoDong(null, NOW), true);
  assert.deepEqual(lyDoBaoDong(null, NOW), ["KHONG_DOC_DUOC"]);
});

test("thân Issue nêu số phiên, giờ quan sát, lý do; chấm giá ghi riêng là chờ nguồn", () => {
  const b = issueBody(ok({ observed_at: new Date(NOW - 30 * 60e3).toISOString() }), NOW, "https://github.com/x/y/actions/runs/1");
  assert.match(b, /Đang phát: 1/);
  assert.match(b, /Lý do: CU/);
  assert.match(b, /Chấm giá trong phiên: chờ nguồn/);
  assert.match(b, /actions\/runs\/1/);
});

test("giờ vàng 19–22h VN: phiên đã tới giờ mà 0 live quá 30 phút thì báo; ngoài khung hoặc chưa 30 phút thì không", () => {
  const t = Date.UTC(2026, 11, 11, 13, 0, 0); // 20:00 VN
  assert.ok(lyDoBaoDong(ok({ observed_at: new Date(t - 60e3).toISOString(), no_live_since: new Date(t - 31 * 60e3).toISOString() }), t).includes("KHONG_LIVE_GIO_VANG"));
  assert.ok(!lyDoBaoDong(ok({ observed_at: new Date(t - 60e3).toISOString(), no_live_since: new Date(t - 10 * 60e3).toISOString() }), t).includes("KHONG_LIVE_GIO_VANG"));
  const t2 = Date.UTC(2026, 11, 11, 3, 0, 0); // 10:00 VN
  assert.ok(!lyDoBaoDong(ok({ observed_at: new Date(t2 - 60e3).toISOString(), no_live_since: new Date(t2 - 90 * 60e3).toISOString() }), t2).includes("KHONG_LIVE_GIO_VANG"));
  assert.ok(lyDoBaoDong(ok({ observed_at: new Date(t - 60e3).toISOString(), live_check: { blocked: true } }), t).includes("DO_PHONG_BI_CHAN"));
});
