import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {rankByScope, shopInTop6ByPlatform, couponScopeKind} from '../lib/voucher-scope-rank.mjs';

const OBSERVED_AT = '2026-11-18T00:00:00.000Z';

function makeCoupon(id, {platform = 'shopee', scope, code = `CODE_${id}`, shop_id} = {}) {
  const row = {
    id,
    code,
    platform,
    source: 'fixture',
    observed_at: OBSERVED_AT
  };
  if (scope !== undefined) row.scope = scope;
  if (shop_id !== undefined) row.shop_id = shop_id;
  return row;
}

test('toàn sàn lên đầu, tiếp theo ngành hàng, rồi shop lẻ và tính shop_in_top6 theo từng sàn', () => {
  const input = [
    makeCoupon('s1', {platform: 'shopee', scope: 'shop', shop_id: '101'}),
    makeCoupon('s2', {platform: 'shopee', scope: 'shop', shop_id: '102'}),
    makeCoupon('s3', {platform: 'shopee', scope: 'shop', shop_id: '103'}),
    makeCoupon('s4', {platform: 'shopee', scope: 'shop', shop_id: '104'}),
    makeCoupon('s5', {platform: 'shopee', scope: 'shop', shop_id: '105'}),
    makeCoupon('s6', {platform: 'shopee', scope: 'shop', shop_id: '106'}),
    makeCoupon('c1', {platform: 'shopee', scope: 'category'}),
    makeCoupon('p1', {platform: 'shopee', scope: 'toan_san'}),
    makeCoupon('p2', {platform: 'shopee', scope: 'platform_wide'}),
    makeCoupon('l1', {platform: 'lazada', scope: 'shop', shop_id: '201'}),
    makeCoupon('l2', {platform: 'lazada', scope: 'toan_san'})
  ];

  const before = shopInTop6ByPlatform(input);
  const result = rankByScope(input);

  assert.deepEqual(
    result.coupons.map(item => item.id),
    ['p1', 'p2', 'l2', 'c1', 's1', 's2', 's3', 's4', 's5', 's6', 'l1']
  );
  assert.deepEqual(before, {lazada: 1, shopee: 6});
  assert.deepEqual(result.shop_in_top6, {lazada: 1, shopee: 3});
  assert.deepEqual(result.scope_unknown, []);
});

test('giữ ổn định thứ tự cũ khi các mã cùng phạm vi', () => {
  const input = [
    makeCoupon('sh-a', {scope: 'shop', shop_id: '1'}),
    makeCoupon('cat-a', {scope: 'category'}),
    makeCoupon('all-a', {scope: 'toan_san'}),
    makeCoupon('sh-b', {scope: 'shop', shop_id: '2'}),
    makeCoupon('all-b', {scope: 'platform_wide'}),
    makeCoupon('cat-b', {scope: 'nganh_hang'}),
    makeCoupon('sh-c', {scope: 'shop', shop_id: '3'}),
    makeCoupon('all-c', {scope: 'toan_san'})
  ];

  const result = rankByScope(input);
  assert.deepEqual(
    result.coupons.map(item => item.id),
    ['all-a', 'all-b', 'all-c', 'cat-a', 'cat-b', 'sh-a', 'sh-b', 'sh-c']
  );
});

test('mã thiếu hoặc sai trường phạm vi xếp cuối, ghi scope_unknown và không đếm vào shop_in_top6', () => {
  const input = [
    makeCoupon('unk-missing', {platform: 'tiki'}),
    makeCoupon('unk-null', {platform: 'tiki', scope: null}),
    makeCoupon('unk-bad', {platform: 'tiki', scope: 'khong_xac_dinh'}),
    makeCoupon('sh-1', {platform: 'tiki', scope: 'shop', shop_id: '301'}),
    makeCoupon('all-1', {platform: 'tiki', scope: 'toan_san'})
  ];

  const result = rankByScope(input);
  assert.deepEqual(
    result.coupons.map(item => item.id),
    ['all-1', 'sh-1', 'unk-missing', 'unk-null', 'unk-bad']
  );
  assert.deepEqual(
    result.scope_unknown.map(entry => ({id: entry.id, reason: entry.reason, platform: entry.platform})),
    [
      {id: 'unk-missing', reason: 'scope_unknown', platform: 'tiki'},
      {id: 'unk-null', reason: 'scope_unknown', platform: 'tiki'},
      {id: 'unk-bad', reason: 'scope_unknown', platform: 'tiki'}
    ]
  );
  assert.deepEqual(result.shop_in_top6, {tiki: 1});
  assert.equal(couponScopeKind(input[0]), 'scope_unknown');
});

test('mảng rỗng và đầu vào mặc định trả kết quả rỗng an toàn; sai kiểu ném lỗi', () => {
  assert.deepEqual(rankByScope([]), {coupons: [], scope_unknown: [], shop_in_top6: {}});
  assert.deepEqual(rankByScope(), {coupons: [], scope_unknown: [], shop_in_top6: {}});
  assert.deepEqual(shopInTop6ByPlatform([]), {});
  assert.throws(() => rankByScope(null), /VOUCHER_SCOPE_RANK_INPUT_INVALID/);
  assert.throws(() => rankByScope({}), /VOUCHER_SCOPE_RANK_INPUT_INVALID/);
});

test('chạy lần 2 trên đầu ra cho đúng cùng kết quả (idempotent)', () => {
  const input = [
    makeCoupon('u1', {platform: 'shopee'}),
    makeCoupon('s1', {platform: 'shopee', scope: 'shop', shop_id: '1'}),
    makeCoupon('c1', {platform: 'shopee', scope: 'category'}),
    makeCoupon('p1', {platform: 'shopee', scope: 'toan_san'}),
    makeCoupon('s2', {platform: 'shopee', scope: 'shop', shop_id: '2'})
  ];

  const first = rankByScope(input);
  const second = rankByScope(first.coupons);
  assert.deepEqual(second, first);
});

test('không mất mã và không sửa nội dung mã gốc', () => {
  const input = Object.freeze([
    Object.freeze(makeCoupon('m1', {scope: 'shop', shop_id: '9'})),
    Object.freeze(makeCoupon('m2', {scope: 'toan_san'})),
    Object.freeze(makeCoupon('m3', {scope: 'category'})),
    Object.freeze(makeCoupon('m4'))
  ]);

  const result = rankByScope(input);
  assert.equal(result.coupons.length, input.length);
  for (const original of input) {
    assert.ok(result.coupons.includes(original), `thiếu mã ${original.id}`);
  }
  assert.deepEqual(
    result.coupons.map(item => item.code).sort(),
    input.map(item => item.code).sort()
  );
});

test('không nhân đôi mã khi xếp lại', () => {
  const input = [
    makeCoupon('d1', {scope: 'shop', shop_id: '1'}),
    makeCoupon('d2', {scope: 'shop', shop_id: '2'}),
    makeCoupon('d3', {scope: 'category'}),
    makeCoupon('d4', {scope: 'toan_san'}),
    makeCoupon('d5')
  ];

  const result = rankByScope(input);
  const uniqueIds = new Set(result.coupons.map(item => item.id));
  const uniqueRefs = new Set(result.coupons);
  assert.equal(result.coupons.length, input.length);
  assert.equal(uniqueIds.size, input.length);
  assert.equal(uniqueRefs.size, input.length);
});

test('chạy thật trên kệ Mã hiện có (state/out/coupons-optimized.json) và đo shop_in_top6 trước/sau theo sàn', async () => {
  const fileUrl = new URL('../state/out/coupons-optimized.json', import.meta.url);
  const data = JSON.parse((await readFile(fileUrl, 'utf8')).replace(/^\uFEFF/, ''));
  const coupons = Array.isArray(data.coupons) ? data.coupons : [];

  const before = shopInTop6ByPlatform(coupons);
  const after = rankByScope(coupons);
  const rerun = rankByScope(after.coupons);

  assert.equal(after.coupons.length, coupons.length);
  assert.equal(
    after.scope_unknown.length,
    coupons.filter(item => couponScopeKind(item) === 'scope_unknown').length
  );
  assert.deepEqual(rerun, after);
  assert.deepEqual(Object.keys(after.shop_in_top6), Object.keys(before));
  for (const platform of Object.keys(before)) {
    assert.ok(before[platform] >= 0 && before[platform] <= 6);
    assert.ok(after.shop_in_top6[platform] >= 0 && after.shop_in_top6[platform] <= 6);
    assert.ok(after.shop_in_top6[platform] <= before[platform]);
  }
  console.log('shop_in_top6 truoc/sau theo san:', JSON.stringify({before, after: after.shop_in_top6}));
});
