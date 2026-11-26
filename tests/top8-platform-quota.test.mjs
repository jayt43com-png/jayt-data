import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {interleavePlatforms} from '../lib/platform-interleave.mjs';
import {selectAffordableDeals} from '../lib/deal-price-band.mjs';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/top8-quota/deals.json', import.meta.url), 'utf8')
);

function countByPlatform(items) {
  const counts = new Map();
  for (const item of items) {
    counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
  }
  return counts;
}

test('dương: 8 Tiki đầu + Shopee/Lazada/TikTok ở dưới với maxPerPlatform=3 -> top 8 có >=3 sàn, mỗi sàn <=3 món', () => {
  const input = fixture.mixed.map(item => Object.freeze({...item}));
  const result = interleavePlatforms(input, {window: 8, maxRun: 2, maxPerPlatform: 3});
  const top8 = result.items.slice(0, 8);
  const counts = countByPlatform(top8);

  assert.equal(result.items.length, input.length);
  assert.ok(counts.size >= 3, `cần >=3 sàn trong top 8, thực tế ${counts.size}`);
  for (const [platform, count] of counts.entries()) {
    assert.ok(count <= 3, `sàn ${platform} vượt hạn ngach: ${count}`);
  }
  for (const platform of counts.keys()) {
    assert.deepEqual(
      result.items.filter(item => item.platform === platform).map(item => item.id),
      input.filter(item => item.platform === platform).map(item => item.id)
    );
  }
  assert.ok(result.moves.length > 0);
});

test('dương: selectAffordableDeals chấp nhận deal_tier B (sale_pct_declared 10..50%) kèm fallback nhóm khi category rỗng', () => {
  const tierBItems = fixture.mixed.filter(item => item.deal_tier === 'B');
  const result = selectAffordableDeals(tierBItems, {
    perPlatformMin: {shopee: 1, lazada: 1, tiktokshop: 1}
  });
  const selectedPlatforms = new Set(result.selected.map(item => item.platform));

  assert.equal(result.selected.length, tierBItems.length);
  assert.equal(result.rejected.length, 0);
  assert.ok(selectedPlatforms.size >= 3);
  assert.ok(result.selected.every(item => item.source && item.observed_at));
});

test('âm: deal_tier B thiếu observed_at, giá >500k hoặc sale_pct_declared ngoài 10..50% -> bị selectAffordableDeals loại', () => {
  const missingObserved = {...fixture.tierBValid};
  delete missingObserved.observed_at;

  const result = selectAffordableDeals([
    missingObserved,
    fixture.tierBOverPrice,
    fixture.tierBOutOfRangePct,
    fixture.tierBValid
  ]);

  assert.deepEqual(result.selected.map(item => item.id), [fixture.tierBValid.id]);
  assert.equal(result.rejected.length, 3);
  const reasonById = new Map(result.rejected.map(entry => [entry.deal.id, entry.reason]));
  assert.equal(reasonById.get(missingObserved.id), 'evidence');
  assert.equal(reasonById.get(fixture.tierBOverPrice.id), 'price');
  assert.equal(reasonById.get(fixture.tierBOutOfRangePct.id), 'evidence');
});

test('biên: chỉ có 1 sàn đơn lẻ -> giữ đủ 8 món trung thực không mất thẻ', () => {
  const onlyTiki = fixture.mixed.filter(item => item.platform === 'tiki');
  const result = interleavePlatforms(onlyTiki, {window: 8, maxRun: 2, maxPerPlatform: 3});

  assert.equal(result.items.length, onlyTiki.length);
  assert.deepEqual(result.items.map(item => item.id), onlyTiki.map(item => item.id));
  assert.deepEqual(result.moves, []);
});

test('biên rỗng: mảng [] -> trả về mảng rỗng', () => {
  assert.deepEqual(interleavePlatforms([], {window: 8, maxRun: 2, maxPerPlatform: 3}), {items: [], moves: []});
  assert.deepEqual(selectAffordableDeals([]), {selected: [], rejected: []});
});

test('biên tham số: maxPerPlatform sai báo RangeError và mặc định giữ nguyên hành vi không kéo đuôi', () => {
  for (const invalid of [0, -1, 0.5, NaN, '3', null]) {
    assert.throws(() => interleavePlatforms([], {maxPerPlatform: invalid}), RangeError);
  }
  const defaultResult = interleavePlatforms(fixture.mixed, {window: 8, maxRun: 2});
  assert.deepEqual(
    defaultResult.items.slice(0, 8).map(item => item.id),
    fixture.mixed.slice(0, 8).map(item => item.id)
  );
  assert.deepEqual(defaultResult.moves, []);
});
