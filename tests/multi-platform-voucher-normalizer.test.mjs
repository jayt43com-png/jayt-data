import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMultiPlatformVoucher, normalizeVouchers, VOUCHER_PLATFORMS} from '../lib/multi-platform-voucher-normalizer.mjs';

const now = Date.parse('2026-11-21T03:00:00Z');
const base = (platform, code, extra = {}) => ({platform, code, id: platform + '-' + code, source_url: 'https://example.test/' + code,
 end_time: '2026-11-30T16:59:59Z', observed_at: '2026-11-21T02:00:00Z', discount_value: 30000, min_spend: 300000, ...extra});

test('normalizes all five platforms to one contract with 0 wrong-platform rows', () => {
 const rows = [base('shopee', 'SP1'), base('lazada', 'LZ1'), base('TikTok Shop', 'TT1'), base('cps', 'CP1'), base('tikivn', 'TK1')];
 const out = normalizeVouchers(rows, {now});
 assert.deepEqual(out.vouchers.map(v => v.platform).sort(), ['cellphones', 'lazada', 'shopee', 'tiki', 'tiktokshop']);
 for (const v of out.vouchers) assert.ok(VOUCHER_PLATFORMS.includes(v.platform) && v.code && v.source_url.startsWith('https://') && v.scope === 'platform');
 assert.equal(out.rejected.length, 0);
});

test('detects freeship from flag, code prefix and text, and not from a negated sentence', () => {
 assert.equal(normalizeMultiPlatformVoucher(base('lazada', 'X', {is_freeship: true}), {now}).voucher.is_freeship, true);
 assert.equal(normalizeMultiPlatformVoucher(base('shopee', 'FSV-1'), {now}).voucher.is_freeship, true);
 assert.equal(normalizeMultiPlatformVoucher(base('tiki', 'T', {content: 'Miễn phí vận chuyển cho đơn từ 150k', discount_value: 25000}), {now}).voucher.is_freeship, true);
 assert.equal(normalizeMultiPlatformVoucher(base('tiki', 'T2', {content: 'Giảm 10% không áp dụng miễn phí vận chuyển'}), {now}).voucher.is_freeship, false);
 const f = normalizeMultiPlatformVoucher(base('lazada', 'F', {is_freeship: true, discount_value: 20000}), {now}).voucher;
 assert.equal(f.freeship_cap_vnd, 20000); assert.equal(f.min_spend_vnd, 300000); assert.equal(f.discount_value_vnd, null);
});

test('splits live and freeship counts by platform and by 100K/300K/500K basket', () => {
 const out = normalizeVouchers([base('shopee', 'A', {min_spend: 100000, is_freeship: true}), base('shopee', 'B', {min_spend: 300000}),
  base('shopee', 'C', {min_spend: 500000, is_freeship: true}), base('lazada', 'D', {min_spend: 0})], {now});
 const s = out.report.byPlatform.shopee;
 assert.deepEqual([s.live, s.freeship], [3, 2]);
 assert.deepEqual([s.byTier[100000].live, s.byTier[300000].live, s.byTier[500000].live], [1, 2, 3]);
 assert.deepEqual([s.byTier[100000].freeship, s.byTier[500000].freeship], [1, 2]);
 assert.equal(out.report.byPlatform.lazada.byTier[100000].live, 1);
 assert.equal(out.report.total_live, 4); assert.equal(out.report.total_freeship, 2);
});

test('rejects expired vouchers and those missing code or original link', () => {
 const out = normalizeVouchers([base('shopee', 'OLD', {end_time: '2026-11-20T00:00:00Z'}), base('shopee', '', {}), base('lazada', 'NOLINK', {source_url: 'http://x'}),
  base('tiki', 'OK')], {now});
 assert.deepEqual(out.vouchers.map(v => v.code), ['OK']);
 assert.deepEqual(out.rejected.map(r => r.reason).sort(), ['expired', 'missing_code', 'missing_link']);
});

test('rejects negative min_spend and absurd discounts', () => {
 const out = normalizeVouchers([base('shopee', 'NEG', {min_spend: -1}), base('lazada', 'PCT', {discount_percentage: 150, discount_value: undefined}),
  base('tiki', 'HUGE', {discount_value: 999999999}), base('tiktok', 'FINE', {discount_percentage: 15, discount_value: undefined})], {now});
 assert.deepEqual(out.vouchers.map(v => v.code), ['FINE']);
 assert.deepEqual(out.rejected.map(r => r.reason).sort(), ['absurd_discount', 'absurd_discount', 'bad_min_spend']);
});

test('dedupes same platform + code keeping the freshest observation; same code on another platform stays', () => {
 const out = normalizeVouchers([base('shopee', 'dup', {observed_at: '2026-11-21T01:00:00Z', discount_value: 10000}),
  base('shopee', ' DUP ', {observed_at: '2026-11-21T02:30:00Z', discount_value: 20000}), base('lazada', 'DUP')], {now});
 assert.equal(out.vouchers.length, 2);
 assert.equal(out.vouchers.find(v => v.platform === 'shopee').discount_value_vnd, 20000);
 assert.equal(out.rejected.filter(r => r.reason === 'duplicate').length, 1);
});

test('unknown platform, missing expiry and missing observation are rejected, never guessed', () => {
 const noExp = base('shopee', 'E'); delete noExp.end_time; const noObs = base('lazada', 'O'); delete noObs.observed_at;
 const out = normalizeVouchers([base('amazon', 'Z'), noExp, noObs, null], {now});
 assert.equal(out.vouchers.length, 0);
 assert.deepEqual(out.rejected.map(r => r.reason).sort(), ['missing_expiry', 'missing_observed_at', 'not_object', 'unknown_platform']);
});

test('scope reads shop and category without guessing', () => {
 assert.equal(normalizeMultiPlatformVoucher(base('shopee', 'S', {shop_id: 123}), {now}).voucher.scope, 'shop');
 assert.equal(normalizeMultiPlatformVoucher(base('lazada', 'C', {category: ['dien-thoai']}), {now}).voucher.scope, 'category');
 assert.equal(normalizeMultiPlatformVoucher(base('tiki', 'P', {scope: 'platform'}), {now}).voucher.scope, 'platform');
});

test('report lists every platform even when empty and refuses non-array input', () => {
 const out = normalizeVouchers([], {now});
 assert.deepEqual(Object.keys(out.report.byPlatform).sort(), [...VOUCHER_PLATFORMS].sort());
 assert.throws(() => normalizeVouchers({}), TypeError);
});
