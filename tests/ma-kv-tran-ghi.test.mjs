import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dungViTranGhi} from '../scripts/publish-ma-kv.mjs';

// 17/12 TĐH B1 (2): lượt dừng vì trần ghi D1 không phải lỗi: ghi rõ "dừng vì trần ghi", giữ mã cũ, exit 0 (không đỏ như lỗi).
test('cổng trần ghi chặn: exit 0, câu nói rõ dừng vì trần ghi, không ::error', () => {
  const r = dungViTranGhi({ghi: false, ly: 'HET_TRAN_GHI_KHACH', rows: 95120, tran: 95000, job: 'coupon-shopee-hourly'});
  assert.equal(r.exit, 0);
  assert.match(r.dong.join('\n'), /dung vi tran ghi D1/);
  assert.match(r.dong.join('\n'), /95120\/95000/);
  assert.doesNotMatch(r.dong.join('\n'), /::error::/);
  assert.match(r.dong.join('\n'), /MA_KV \{"job":"ma-kv","status":"DUNG_TRAN_GHI"/);
});
test('cổng cho ghi hoặc không đọc được số: không dừng', () => {
  assert.equal(dungViTranGhi({ghi: true, ly: 'OK'}), null);
  assert.equal(dungViTranGhi({ghi: null, ly: 'KHONG_DOC_DUOC_SO_GHI'}), null);
});
test('script dùng dungViTranGhi và tên job đang chạy, không còn exit 1 khi chặn', async () => {
  const t = await readFile(new URL('../scripts/publish-ma-kv.mjs', import.meta.url), 'utf8');
  assert.match(t, /dungViTranGhi\(ghi\)/);
  assert.match(t, /xetGhi\(\{job: tenJob\(\) \|\| 'kv-ma-refresh'\}\)/);
  assert.doesNotMatch(t, /khong ghi: ' \+ ghi\.ly\); process\.exit\(1\)/);
});
