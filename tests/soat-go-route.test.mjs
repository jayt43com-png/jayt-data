import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {CHI_MA, soatGoRoute} from '../lib/soat-go-route.mjs';

// 17/12 TĐH B1: kv-ma-refresh và coupon-shopee-hourly đỏ vì BUNDLE_GO_ROUTE_MISSING của deal/sách trong gói cũ.
// Khâu ghi mã chỉ chặn link /go của MÃ; link thiếu của phần khác ghi cảnh báo. Vòng gói (vong-du-lieu-cloud) vẫn chặn như cũ.
const have = new Set(['/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa']);
const deal = '/go/snapshot-bbbbbbbbbbbbbbbbbbbbbbbb', ma = '/go/snapshot-cccccccccccccccccccccccc';

test('job ghi mã: link deal thiếu route không làm đỏ, chỉ cảnh báo', () => {
  for (const job of ['kv-ma-refresh', 'coupon-shopee-hourly']) {
    const r = soatGoRoute({referenced: [deal], maRefs: [], have, job});
    assert.equal(r.loi, null, job); assert.deepEqual(r.ngoai_ma, [deal]);
  }
});
test('job ghi mã: link của mã thiếu route vẫn chặn', () => {
  const r = soatGoRoute({referenced: [deal, ma], maRefs: [ma], have, job: 'kv-ma-refresh'});
  assert.match(r.loi, /^BUNDLE_GO_ROUTE_MISSING 1: /); assert.deepEqual(r.ngoai_ma, [deal]);
});
test('vòng gói và chạy tay: thiếu route vẫn chặn như cũ', () => {
  for (const job of ['vong-du-lieu-cloud', '']) assert.match(soatGoRoute({referenced: [deal], maRefs: [], have, job}).loi, /^BUNDLE_GO_ROUTE_MISSING 1: /);
  assert.equal(soatGoRoute({referenced: ['/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa'], maRefs: [], have, job: ''}).loi, null);
});
test('export dùng soatGoRoute ở cả hai chỗ, không còn throw route thẳng', async () => {
  const t = await readFile(new URL('../scripts/export-studio-bundle.mjs', import.meta.url), 'utf8');
  assert.equal((t.match(/soatGoRoute\(/g) || []).length, 2);
  assert.doesNotMatch(t, /throw new Error\(`BUNDLE_GO_ROUTE_MISSING/);
  assert.deepEqual([...CHI_MA].sort(), ['coupon-shopee-hourly', 'kv-ma-refresh']);
});