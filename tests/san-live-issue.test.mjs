import test from "node:test";
import assert from "node:assert/strict";

import { canBaoDong, issueBody } from "../scripts/san-live-issue.mjs";

// 11/12 M4 (luật 3): job xanh mà 0 phiên vẫn là lỗi -> một Issue nhãn san-live, chỉ đóng khi đã chấm > 0 phiên thật.
test("CHO_DAU_VAO (0 phiên) phải báo động", () => {
  assert.equal(canBaoDong({ ok: false, trangThai: "CHO_DAU_VAO", daXem: 0, giu: 0 }), true);
});

test("Chấm được phiên (daXem > 0) thì đóng báo động, kể cả khi giữ 0 món", () => {
  assert.equal(canBaoDong({ ok: true, daXem: 3, giu: 1 }), false);
  assert.equal(canBaoDong({ ok: true, daXem: 2, giu: 0 }), false);
});

test("Nguồn chặn, 0 dòng, tệp hỏng, thiếu status đều báo động", () => {
  assert.equal(canBaoDong({ ok: false, exitCode: 2, daXem: 5 }), true);
  assert.equal(canBaoDong({ ok: false, exitCode: 1, daXem: 0 }), true);
  assert.equal(canBaoDong({ ok: false, exitCode: 4 }), true);
  assert.equal(canBaoDong(null), true);
  assert.equal(canBaoDong({}), true);
});

test("Thân Issue nêu trạng thái, số phiên và lý do thật", () => {
  const b = issueBody({ ok: false, trangThai: "CHO_DAU_VAO", exitCode: 5, evaluatedAt: "2026-12-11T03:00:00Z", daXem: 0, giu: 0, bo: 0, lyDo: "Chưa có tệp phiên live" }, "https://github.com/x/y/actions/runs/1");
  assert.match(b, /CHO_DAU_VAO/);
  assert.match(b, /Phiên đã chấm: 0/);
  assert.match(b, /Chưa có tệp phiên live/);
  assert.match(b, /actions\/runs\/1/);
});
