// 13/12 M1: sổ giá TikTok JayT tự ghi, đúng khuôn readHistory (domain tiktok.com, product_id đoạn cuối, run_id m2-ls:).
import test from 'node:test';
import assert from 'node:assert/strict';
import {soGiaSql, ghiSoGia} from '../scripts/kv-deals-refresh.mjs';
const row = (platform, id, gia, domain = 'tiktok.com') => ({platform, payload: JSON.stringify({id, domain, priceVnd: gia, discountRate: 0})});
test('chi ghi TikTok, mot cau moi mon, khuon M2', () => {
  const s = soGiaSql([row('TikTok', 'tiktokshop:tiktok.com:1731', 29000), row('TikTok', 'tiktokshop:tiktok.com:1731', 29000), row('Shopee', 'shopee:1', 1000, 'shopee.vn'), row('TikTok', 'x:2', 0)], {observedAt: '2026-12-13T01:00:00.000Z'});
  assert.equal(s.length, 1);
  assert.match(s[0], /SELECT 'tiktok\.com', '1731', 29000, 0, '2026-12-13T01:00:00\.000Z', 'm2-ls:/);
  assert.match(s[0], /last\.observed_at > '2026-12-12T05:00:00\.000Z'/);
});
test('moi mon mot cau, cong so dong ghi, loi khong chan', async () => {
  const rows = [...Array(60)].map((_, i) => row('TikTok', 'tiktokshop:tiktok.com:' + i, 1000 + i)), goi = [];
  const r = await ghiSoGia(async (sql) => { goi.push(sql); if (goi.length === 5) throw Error('x'); return {meta: {changes: goi.length % 2}}; }, rows, Date.parse('2026-12-13T01:00:00Z'));
  assert.equal(goi.length, 60); assert.equal(r.mon, 60); assert.equal(r.loi, 1); assert.equal(r.ghi, 29);
});
