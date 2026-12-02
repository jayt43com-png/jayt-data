import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy} from '../scripts/copy-engine.mjs';
import {selectorInput} from '../scripts/deal-selector.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {platformKey} from '../lib/fair-ranking.mjs';
import {validateCopy} from '../lib/copy-gate.mjs';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const HOUR = 3600000;
const iso = value => new Date(value).toISOString();

async function fixture() {
 const input = await snapshotSample();
 for (const coupon of input.feeds.coupons.records) {
  delete coupon.product_url;
  Object.assign(coupon, {
   validation: 'PUBLISHED',
   scope: 'toan_san',
   not_before: iso(now - 2 * HOUR),
   stop_display_at: iso(now + HOUR),
   classification: {
    kind: 'AMOUNT',
    discount_value: 20000,
    discount_percentage: null,
    max_value: null,
    minimum_spend: 0,
    all_categories: true,
    new_customer_only: false
   }
  });
 }
 return input;
}

async function baseDealFixture() {
 const input = await fixture();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const dealTip = snapshot.copy.tips.find(tip => tip.template === 'deal');
 assert.ok(dealTip, 'fixture phải có ít nhất một mẹo deal có giá gạch chứng minh');
 const dealsShelf = snapshot.shelves.find(shelf => shelf.id === 'deals');
 const baseItem = dealsShelf.items.find(item => item.id === dealTip.sources[0].itemId);
 assert.ok(baseItem, 'mục deal mẫu phải nằm trên kệ deals');
 const catalogRecords = Array.isArray(input.catalog?.records) ? input.catalog.records : selectorInput(input.catalog).records;
 const baseRaw = catalogRecords.find(item =>
  baseItem.id === platformKey(item) + ':' + item.id &&
  sourceTime(item.observed_at ?? item.observedAt) === sourceTime(baseItem.source.checkedAt)
 );
 assert.ok(baseRaw, 'bản ghi catalog gốc của deal mẫu phải tồn tại');
 return {input, snapshot, baseItem, baseRaw, basePlatform: platformKey(baseRaw)};
}

function cloneDeal({baseItem, baseRaw, basePlatform}, {platform, suffix, checkedAt, title}) {
 const raw = structuredClone(baseRaw);
 raw.id = `${baseRaw.id}-${suffix}`;
 delete raw.sourceWalletOffers;
 for (const [key, value] of Object.entries(raw)) {
  if (typeof value === 'string' && value.toLowerCase().replace(/\s+/g, '') === basePlatform) raw[key] = platform;
 }
 raw.platform = platform;
 if (checkedAt !== undefined) {
  if ('observed_at' in raw || !('observedAt' in raw)) raw.observed_at = checkedAt;
  if ('observedAt' in raw) raw.observedAt = checkedAt;
 }
 const resolvedPlatform = platformKey(raw);
 const item = structuredClone(baseItem);
 item.id = `${resolvedPlatform}:${raw.id}`;
 item.platform = resolvedPlatform;
 if (checkedAt !== undefined) item.source = {...item.source, checkedAt};
 if (title !== undefined) item.title = title;
 return {raw, item};
}

function cloneCatalog(baseCatalog, baseRaw, baseItemId, pairs) {
 const catalog = structuredClone(baseCatalog);
 catalog.records = pairs.map(pair => pair.raw);
 for (const [key, value] of Object.entries(catalog)) {
  if (key === 'records' || !value || typeof value !== 'object') continue;
  if (Array.isArray(value)) {
   const extra = [];
   for (const row of value) {
    if (!row || typeof row !== 'object') continue;
    const values = Object.values(row);
    if (!values.includes(baseRaw.id) && !values.includes(baseItemId)) continue;
    for (const pair of pairs) {
     extra.push(Object.fromEntries(Object.entries(row).map(([k, v]) => [
      k, v === baseItemId ? pair.item.id : v === baseRaw.id ? pair.raw.id : v
     ])));
    }
   }
   catalog[key] = [...value, ...extra];
  } else {
   for (const pair of pairs) {
    if (Object.hasOwn(value, baseRaw.id)) value[pair.raw.id] = structuredClone(value[baseRaw.id]);
    if (Object.hasOwn(value, baseItemId)) value[pair.item.id] = structuredClone(value[baseItemId]);
   }
  }
 }
 return catalog;
}

function prepareDealCase(base, pairs) {
 const input = structuredClone(base.input);
 input.feeds.coupons.records = [];
 input.saleCalendar = null;
 input.catalog = cloneCatalog(base.input.catalog, base.baseRaw, base.baseItem.id, pairs);
 const snapshot = structuredClone(base.snapshot);
 const dealsShelf = snapshot.shelves.find(shelf => shelf.id === 'deals');
 dealsShelf.items = pairs.map(pair => pair.item);
 return {input, snapshot, dealsShelf};
}

test('F1B (a): 3 deal hôm nay có giá gạch, không mã -> 3 mẹo với 3 id khác nhau, ưu tiên khác sàn và bỏ qua deal rớt honestyGate', async () => {
 const base = await baseDealFixture();

 // 3 deal hôm nay trên 3 sàn, không mã
 const three = [
  cloneDeal(base, {platform: 'shopee', suffix: 'a1'}),
  cloneDeal(base, {platform: 'lazada', suffix: 'a2'}),
  cloneDeal(base, {platform: 'tiki', suffix: 'a3'})
 ];
 const case1 = prepareDealCase(base, three);
 const copy1 = generateCopy(case1.input, {snapshot: case1.snapshot, coupons: [], now});
 assert.equal(copy1.tips.length, 3);
 assert.ok(copy1.tips.every(tip => tip.template === 'deal' && tip.id.startsWith('deal:')));
 assert.equal(new Set(copy1.tips.map(tip => tip.id)).size, 3);
 assert.equal(validateCopy(copy1, {snapshot: case1.snapshot, links: case1.input.links, now}), true);

 // Ưu tiên khác sàn + bỏ qua deal rớt honestyGate (tiêu đề chứa từ cấm 'DEAL HOT')
 const mixed = [
  cloneDeal(base, {platform: 'cellphones', suffix: '0-bad', title: 'DEAL HOT giảm sốc'}),
  cloneDeal(base, {platform: 'lazada', suffix: '1'}),
  cloneDeal(base, {platform: 'lazada', suffix: '2'}),
  cloneDeal(base, {platform: 'shopee', suffix: '3'}),
  cloneDeal(base, {platform: 'tiki', suffix: '4'})
 ];
 const case2 = prepareDealCase(base, mixed);
 const copy2 = generateCopy(case2.input, {snapshot: case2.snapshot, coupons: [], now});
 assert.equal(copy2.tips.length, 3);
 assert.equal(new Set(copy2.tips.map(tip => tip.id)).size, 3);
 assert.ok(copy2.tips.every(tip => !tip.text.includes('DEAL HOT')));
 const chosenPlatforms = copy2.tips.map(tip => case2.dealsShelf.items.find(item => item.id === tip.sources[0].itemId)?.platform);
 assert.equal(new Set(chosenPlatforms).size, 3);
 assert.equal(validateCopy(copy2, {snapshot: case2.snapshot, links: case2.input.links, now}), true);

 // Fallback cùng sàn khi chỉ có 1 sàn nhưng đủ 3 deal hôm nay
 const samePlatform = [
  cloneDeal(base, {platform: 'shopee', suffix: 's1'}),
  cloneDeal(base, {platform: 'shopee', suffix: 's2'}),
  cloneDeal(base, {platform: 'shopee', suffix: 's3'})
 ];
 const case3 = prepareDealCase(base, samePlatform);
 const copy3 = generateCopy(case3.input, {snapshot: case3.snapshot, coupons: [], now});
 assert.equal(copy3.tips.length, 3);
 assert.equal(new Set(copy3.tips.map(tip => tip.id)).size, 3);
 assert.equal(validateCopy(copy3, {snapshot: case3.snapshot, links: case3.input.links, now}), true);
});

test('F1B (b): deal hôm qua -> 0 mẹo deal (giữ nguyên cổng sameDay)', async () => {
 const base = await baseDealFixture();
 const yesterday = iso(now - 24 * HOUR);
 const pairs = [
  cloneDeal(base, {platform: 'shopee', suffix: 'y1', checkedAt: yesterday}),
  cloneDeal(base, {platform: 'lazada', suffix: 'y2', checkedAt: yesterday}),
  cloneDeal(base, {platform: 'tiki', suffix: 'y3', checkedAt: yesterday})
 ];
 const {input, snapshot} = prepareDealCase(base, pairs);
 const copy = generateCopy(input, {snapshot, coupons: [], now});
 assert.equal(copy.tips.filter(tip => tip.template === 'deal').length, 0);
 assert.equal(copy.tips.length, 0);
 assert.equal(validateCopy(copy, {snapshot, links: input.links, now}), true);
});


test('F1B (d): mã hết hạn hoặc thiếu expires_at (kể cả platform_wide) -> không được dùng', async () => {
 const input = await fixture();
 const baseSnapshot = buildSnapshot(input, {now, allowFixtures: true});

 for (const patch of [
  {expires_at: iso(now - 1000)},
  {expires_at: iso(now)},
  {expires_at: undefined},
  {starts_at: iso(now + HOUR)},
  {stop_display_at: iso(now)}
 ]) {
  const coupons = structuredClone(input.feeds.coupons.records).map(coupon => {
   const next = {...coupon, scope: 'platform_wide'};
   delete next.not_before;
   delete next.starts_at;
   delete next.stop_display_at;
   Object.assign(next, patch);
   if (patch.expires_at === undefined && Object.hasOwn(patch, 'expires_at')) delete next.expires_at;
   return next;
  });
  const snap = structuredClone(baseSnapshot);
  const copy = generateCopy(input, {snapshot: snap, coupons, now});
  const couponTips = copy.tips.filter(tip =>
   tip.template === 'basket' || tip.template === 'freeship' || tip.template.startsWith('tip-v2:')
  );
  assert.equal(couponTips.length, 0, 'mã không hợp lệ phải bị loại: ' + JSON.stringify(patch));
 }
});
