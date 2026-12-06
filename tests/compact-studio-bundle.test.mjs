import test from 'node:test';
import assert from 'node:assert/strict';
import {
 compactPriceSeries,
 compactStudioBundle,
 hydrateStudioBundle as libHydrateStudioBundle,
 resolveCompactFlags
} from '../lib/compact-studio-bundle.mjs';

// Bản sao nguyên văn hàm hydrateStudioBundle từ Worker (worker-hydrate.txt)
// --- hydrateStudioBundle:start ---
function workerHydrateStudioBundle(value) {
  const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  if (!isPlainObject(value) || !isPlainObject(value.snapshot)) return value;

  const snapshot = value.snapshot;
  const shelves = Array.isArray(snapshot.shelves) ? snapshot.shelves : null;
  const productDetails = Array.isArray(snapshot.productDetails) ? snapshot.productDetails : null;
  const listingOffers = Array.isArray(snapshot.listingOffers) ? snapshot.listingOffers : null;
  const liveDealsMulti = Array.isArray(value.liveDealsMulti) ? value.liveDealsMulti : null;

  const targetNeedsHydration = (it) => {
    if (!isPlainObject(it)) return false;
    if (typeof it.best_coupon === "string") return true;
    if ("coupon_savings" in it) return true;
    if (Array.isArray(it.coupons_applicable)) {
      for (let i = 0; i < it.coupons_applicable.length; i++) {
        if (typeof it.coupons_applicable[i] === "string") return true;
      }
    }
    return false;
  };

  let needsHydrate = isPlainObject(snapshot.couponCatalog);
  if (!needsHydrate && shelves) {
    outerShelves: for (let i = 0; i < shelves.length; i++) {
      const sh = shelves[i];
      if (!sh || (typeof sh.id === "string" && sh.id.startsWith("vouchers-")) || !Array.isArray(sh.items)) continue;
      for (let j = 0; j < sh.items.length; j++) {
        if (targetNeedsHydration(sh.items[j])) { needsHydrate = true; break outerShelves; }
      }
    }
  }
  if (!needsHydrate && productDetails) {
    for (let i = 0; i < productDetails.length; i++) {
      const det = productDetails[i];
      if (targetNeedsHydration(det)) { needsHydrate = true; break; }
      if (isPlainObject(det) && Array.isArray(det.similar) && det.similar.some((s) => typeof s === "string")) {
        needsHydrate = true; break;
      }
    }
  }
  if (!needsHydrate && listingOffers) {
    for (let i = 0; i < listingOffers.length; i++) {
      if (targetNeedsHydration(listingOffers[i])) { needsHydrate = true; break; }
    }
  }
  if (!needsHydrate && liveDealsMulti) {
    for (let i = 0; i < liveDealsMulti.length; i++) {
      if (targetNeedsHydration(liveDealsMulti[i])) { needsHydrate = true; break; }
    }
  }
  if (!needsHydrate) return value;

  const getCouponId = (c) => {
    if (typeof c === "string") return c.trim() || null;
    if (!isPlainObject(c)) return null;
    if (typeof c.voucher_id === "string" && c.voucher_id.trim()) return c.voucher_id.trim();
    if (c.voucher_id != null && String(c.voucher_id).trim()) return String(c.voucher_id).trim();
    if (typeof c.id === "string" && c.id.trim()) return c.id.trim();
    if (c.id != null && String(c.id).trim()) return String(c.id).trim();
    if (typeof c.couponId === "string" && c.couponId.trim()) return c.couponId.trim();
    if (typeof c.code === "string" && c.code.trim()) {
      const plat = typeof c.platform === "string" ? c.platform.trim().toLowerCase() : "";
      return plat ? `${plat}:${c.code.trim()}` : c.code.trim();
    }
    return null;
  };

  const stripVoucherShelfMeta = (v) => {
    const copy = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === "applies_to" || k === "applies_count") continue;
      copy[k] = val;
    }
    return copy;
  };

  const voucherMap = new Map();
  const addVoucher = (v) => {
    if (!isPlainObject(v)) return;
    const cid = getCouponId(v);
    if (cid && !voucherMap.has(cid)) voucherMap.set(cid, stripVoucherShelfMeta(v));
  };

  const seenHub = new WeakSet();
  const collectVoucherHub = (node) => {
    if (!node || typeof node !== "object" || seenHub.has(node)) return;
    seenHub.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) collectVoucherHub(node[i]);
      return;
    }
    if (typeof node.code === "string" || typeof node.voucher_id === "string" || typeof node.goPath === "string") {
      addVoucher(node);
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === "object") collectVoucherHub(val);
    }
  };

  if (Array.isArray(value.liveCouponsMulti)) {
    for (let i = 0; i < value.liveCouponsMulti.length; i++) addVoucher(value.liveCouponsMulti[i]);
  }
  if (Array.isArray(snapshot.liveCouponsMulti)) {
    for (let i = 0; i < snapshot.liveCouponsMulti.length; i++) addVoucher(snapshot.liveCouponsMulti[i]);
  }
  if (shelves) {
    for (let i = 0; i < shelves.length; i++) {
      const sh = shelves[i];
      if (!sh || typeof sh.id !== "string" || !sh.id.startsWith("vouchers-") || !Array.isArray(sh.items)) continue;
      for (let j = 0; j < sh.items.length; j++) addVoucher(sh.items[j]);
    }
  }
  if (snapshot.voucherHub) collectVoucherHub(snapshot.voucherHub);

  if (isPlainObject(snapshot.couponCatalog)) {
    for (const [cid, delta] of Object.entries(snapshot.couponCatalog)) {
      if (!isPlainObject(delta)) continue;
      const base = voucherMap.get(cid);
      voucherMap.set(cid, base ? { ...base, ...delta } : { ...delta });
    }
  }

  const impliedBestSaving = (item) => {
    if (Number.isSafeInteger(item?.priceVnd) && Number.isSafeInteger(item?.price_after_coupon)) {
      const diff = item.priceVnd - item.price_after_coupon;
      if (diff > 0) return diff;
    }
    return null;
  };

  const hydrateCouponRef = (ref, item, isBest) => {
    if (typeof ref !== "string") return ref;
    const trimmed = ref.trim();
    const base = voucherMap.get(ref) || (trimmed ? voucherMap.get(trimmed) : undefined);
    if (!base) return ref;
    const out = { ...base };
    const savingsMap = isPlainObject(item.coupon_savings) ? item.coupon_savings : null;
    const ov = savingsMap ? (ref in savingsMap ? savingsMap[ref] : (trimmed ? savingsMap[trimmed] : undefined)) : undefined;
    if (typeof ov === "number" && Number.isFinite(ov)) {
      out.save_vnd = ov;
      out.discount_vnd = ov;
    } else if (isPlainObject(ov)) {
      if (ov.s !== null && ov.s !== undefined) out.save_vnd = ov.s;
      else delete out.save_vnd;
      if (ov.d !== null && ov.d !== undefined) out.discount_vnd = ov.d;
      else delete out.discount_vnd;
    } else if (isBest) {
      const implied = impliedBestSaving(item);
      if (implied != null) {
        if ("save_vnd" in out) out.save_vnd = implied;
        if ("discount_vnd" in out) out.discount_vnd = implied;
      }
    }
    return out;
  };

  const hydrateTargetCoupons = (target) => {
    if (!targetNeedsHydration(target)) return target;
    const next = { ...target };
    const bestId = typeof target.best_coupon === "string"
      ? (target.best_coupon.trim() || null)
      : getCouponId(target.best_coupon);
    if (typeof target.best_coupon === "string") {
      next.best_coupon = hydrateCouponRef(target.best_coupon, target, true);
    }
    if (Array.isArray(target.coupons_applicable)) {
      next.coupons_applicable = target.coupons_applicable.map((entry) =>
        typeof entry === "string"
          ? hydrateCouponRef(entry, target, bestId !== null && entry.trim() === bestId)
          : entry
      );
    }
    if ("coupon_savings" in next) delete next.coupon_savings;
    return next;
  };

  const nextShelves = shelves
    ? shelves.map((sh) => {
        if (!sh || (typeof sh.id === "string" && sh.id.startsWith("vouchers-")) || !Array.isArray(sh.items)) return sh;
        let changed = false;
        const nextItems = sh.items.map((it) => {
          const h = hydrateTargetCoupons(it);
          if (h !== it) changed = true;
          return h;
        });
        return changed ? { ...sh, items: nextItems } : sh;
      })
    : shelves;

  const nextListingOffers = listingOffers
    ? listingOffers.map((offer) => hydrateTargetCoupons(offer))
    : listingOffers;

  const nextLiveDealsMulti = liveDealsMulti
    ? liveDealsMulti.map((row) => hydrateTargetCoupons(row))
    : liveDealsMulti;

  let nextProductDetails = productDetails
    ? productDetails.map((det) => hydrateTargetCoupons(det))
    : productDetails;

  const hasStringSimilar = Boolean(
    nextProductDetails &&
    nextProductDetails.some((det) => isPlainObject(det) && Array.isArray(det.similar) && det.similar.some((s) => typeof s === "string"))
  );

  if (hasStringSimilar) {
    const SIMILAR_CARD_OMIT_KEYS = new Set([
      "similar",
      "price_series",
      "sparkline",
      "coupons_applicable",
      "highlights",
      "coupon_savings"
    ]);
    const itemById = new Map();
    if (nextShelves) {
      for (let i = 0; i < nextShelves.length; i++) {
        const sh = nextShelves[i];
        if (!sh || (typeof sh.id === "string" && sh.id.startsWith("vouchers-")) || !Array.isArray(sh.items)) continue;
        for (let j = 0; j < sh.items.length; j++) {
          const it = sh.items[j];
          if (isPlainObject(it) && it.id != null && !itemById.has(String(it.id))) {
            itemById.set(String(it.id), it);
          }
        }
      }
    }
    for (let i = 0; i < nextProductDetails.length; i++) {
      const det = nextProductDetails[i];
      if (isPlainObject(det) && det.itemId != null && !itemById.has(String(det.itemId))) {
        itemById.set(String(det.itemId), det);
      }
    }
    const toSimilarSummary = (sourceItem) => {
      const out = {};
      for (const [k, v] of Object.entries(sourceItem)) {
        if (SIMILAR_CARD_OMIT_KEYS.has(k)) continue;
        out[k] = v;
      }
      if (out.id == null && sourceItem.itemId != null) out.id = sourceItem.itemId;
      return out;
    };
    nextProductDetails = nextProductDetails.map((det) => {
      if (!isPlainObject(det) || !Array.isArray(det.similar)) return det;
      if (!det.similar.some((s) => typeof s === "string")) return det;
      const nextSimilar = det.similar.map((entry) => {
        if (typeof entry !== "string") return entry;
        const found = itemById.get(entry);
        return found ? toSimilarSummary(found) : entry;
      });
      return { ...det, similar: nextSimilar };
    });
  }

  const nextSnapshot = { ...snapshot };
  if ("couponCatalog" in nextSnapshot) delete nextSnapshot.couponCatalog;
  if (nextShelves !== shelves) nextSnapshot.shelves = nextShelves;
  if (nextProductDetails !== productDetails) nextSnapshot.productDetails = nextProductDetails;
  if (nextListingOffers !== listingOffers) nextSnapshot.listingOffers = nextListingOffers;

  const out = { ...value, snapshot: nextSnapshot };
  if (nextLiveDealsMulti !== liveDealsMulti) out.liveDealsMulti = nextLiveDealsMulti;
  return out;
}
// --- hydrateStudioBundle:end ---

function makeSampleBundle() {
 const fixedVoucher = {
  id: 'shopee:GIAM30K',
  voucher_id: 'shopee:GIAM30K',
  code: 'GIAM30K',
  platform: 'shopee',
  title: 'Giảm 30.000đ cho đơn từ 150.000đ',
  min_spend: 150000,
  save_vnd: 30000,
  discount_vnd: 30000,
  goPath: '/go/snapshot-111111111111111111111111',
  expires_at: '2026-12-31T16:59:59.000Z'
 };

 // Cố ý không có khóa id trong khi voucherHub.shopee có khóa id để kiểm tra đối xứng sâu
 const pctVoucherItem1 = {
  voucher_id: 'shopee:GIAM15PT',
  code: 'GIAM15PT',
  platform: 'shopee',
  title: 'Giảm 15% tối đa 50.000đ',
  min_spend: 100000,
  save_vnd: 15000,
  discount_vnd: 15000,
  goPath: '/go/snapshot-222222222222222222222222',
  expires_at: '2026-12-31T16:59:59.000Z'
 };

 const pctVoucherItem2 = {
  ...pctVoucherItem1,
  save_vnd: 45000,
  discount_vnd: 45000
 };

 const pctBackupItem2 = {
  voucher_id: 'shopee:GIAM10PT',
  code: 'GIAM10PT',
  platform: 'shopee',
  title: 'Giảm 10% tối đa 40.000đ',
  min_spend: 100000,
  save_vnd: 30000,
  discount_vnd: 30000,
  goPath: '/go/snapshot-333333333333333333333333',
  expires_at: '2026-12-31T16:59:59.000Z'
 };

 const pctBackupItem3 = {
  ...pctBackupItem2,
  save_vnd: 20000,
  discount_vnd: 20000
 };

 const shopOnlyVoucher = {
  voucher_id: 'shopee:SHOPVIP25',
  code: 'SHOPVIP25',
  platform: 'shopee',
  title: 'Mã riêng của gian hàng giảm 25.000đ',
  min_spend: 199000,
  save_vnd: 25000,
  discount_vnd: 25000,
  goPath: '/go/snapshot-444444444444444444444444',
  expires_at: '2026-12-31T16:59:59.000Z'
 };

 const freeshipVoucher = {
  id: 'lazada:FREESHIP0D',
  voucher_id: 'lazada:FREESHIP0D',
  code: 'FREESHIP0D',
  platform: 'lazada',
  title: 'Miễn phí vận chuyển đơn từ 49.000đ',
  goPath: '/go/snapshot-555555555555555555555555',
  expires_at: '2026-12-31T16:59:59.000Z'
 };

 const bookVoucher = {
  id: 'tiki:SACH25K',
  voucher_id: 'tiki:SACH25K',
  code: 'SACH25K',
  platform: 'tiki',
  title: 'Giảm 25.000đ đơn sách từ 120.000đ',
  min_spend: 120000,
  save_vnd: 25000,
  discount_vnd: 25000,
  goPath: '/go/snapshot-666666666666666666666666',
  expires_at: '2026-12-31T16:59:59.000Z'
 };

 const deal1 = {
  id: 'sp-1',
  title: 'Bình giữ nhiệt inox 500ml',
  platform: 'shopee',
  status: 'AVAILABLE',
  priceVnd: 100000,
  price_after_coupon: 85000,
  best_coupon: pctVoucherItem1,
  coupons_applicable: [pctVoucherItem1, fixedVoucher],
  coupon_scope: 'platform_wide',
  goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa',
  sparkline: [
   {date: '2026-11-28', priceVnd: 120000},
   {date: '2026-11-29', priceVnd: 120000},
   {date: '2026-11-30', priceVnd: 120000},
   {date: '2026-12-01', priceVnd: 100000},
   {date: '2026-12-02', priceVnd: 100000},
   {date: '2026-12-03', priceVnd: 100000},
   {date: '2026-12-04', priceVnd: 100000}
  ]
 };

 const deal2 = {
  id: 'sp-2',
  title: 'Tai nghe không dây chống ồn',
  platform: 'shopee',
  status: 'AVAILABLE',
  priceVnd: 300000,
  price_after_coupon: 255000,
  best_coupon: pctVoucherItem2,
  coupons_applicable: [pctVoucherItem2, pctBackupItem2, shopOnlyVoucher],
  coupon_scope: 'platform_wide',
  goPath: '/go/snapshot-bbbbbbbbbbbbbbbbbbbbbbbb',
  sparkline: [300000, 300000, 299999.6, 300000]
 };

 const deal3 = {
  id: 'sp-3',
  title: 'Chuột không dây yên tĩnh',
  platform: 'shopee',
  status: 'AVAILABLE',
  priceVnd: 200000,
  price_after_coupon: 170000,
  best_coupon: fixedVoucher,
  coupons_applicable: [fixedVoucher, pctBackupItem3],
  coupon_scope: 'platform_wide',
  goPath: '/go/snapshot-cccccccccccccccccccccccc'
 };

 const dealFreeshipOnly = {
  id: 'lz-4',
  title: 'Cáp sạc nhanh Type-C 1m',
  platform: 'lazada',
  status: 'AVAILABLE',
  priceVnd: 59000,
  best_coupon: null,
  coupons_applicable: [freeshipVoucher],
  goPath: '/go/snapshot-dddddddddddddddddddddddd'
 };

 const book1 = {
  id: 'bk-1',
  title: 'Tư duy nhanh và chậm',
  platform: 'tiki',
  status: 'AVAILABLE',
  priceVnd: 165000,
  price_after_coupon: 140000,
  best_coupon: bookVoucher,
  coupons_applicable: [bookVoucher],
  goPath: '/go/snapshot-eeeeeeeeeeeeeeeeeeeeeeee'
 };

 const deal1SimilarCard = {
  id: deal1.id,
  title: deal1.title,
  platform: deal1.platform,
  status: deal1.status,
  priceVnd: deal1.priceVnd,
  price_after_coupon: deal1.price_after_coupon,
  best_coupon: pctVoucherItem1,
  coupon_scope: deal1.coupon_scope,
  goPath: deal1.goPath
 };

 const book1SimilarCard = {
  id: book1.id,
  title: book1.title,
  platform: book1.platform,
  status: book1.status,
  priceVnd: book1.priceVnd,
  price_after_coupon: book1.price_after_coupon,
  best_coupon: bookVoucher,
  goPath: book1.goPath
 };

 const orphanSimilar = {
  id: 'legacy-999',
  title: 'Món lưu kho không còn trên kệ',
  priceVnd: 99000,
  platform: 'tiki'
 };

 const customFieldSimilar = {
  id: 'sp-3',
  title: deal3.title,
  priceVnd: deal3.priceVnd,
  platform: deal3.platform,
  match_note: 'Cùng nhóm phụ kiện bàn làm việc'
 };

 return {
  schema: 'studio-bundle-v1',
  generatedAt: '2026-12-06T12:27:00.000Z',
  snapshot: {
   shelves: [
    {id: 'deals', title: 'Deal nổi bật', status: 'READY', items: [deal1, deal2, deal3, dealFreeshipOnly]},
    {id: 'books', title: 'Sách chọn lọc', status: 'READY', items: [book1]},
    {
     id: 'vouchers-shopee',
     title: 'Mã Shopee',
     status: 'READY',
     items: [
      {
       id: 'shopee:GIAM30K',
       code: 'GIAM30K',
       platform: 'shopee',
       title: 'Giảm 30.000đ cho đơn từ 150.000đ',
       min_spend: 150000,
       goPath: '/go/snapshot-111111111111111111111111',
       expires_at: '2026-12-31T16:59:59.000Z',
       applies_to: ['sp-1', 'sp-3'],
       applies_count: 2
      }
     ]
    },
    {
     id: 'vouchers-tiki',
     title: 'Mã Tiki',
     status: 'READY',
     items: [
      {
       ...bookVoucher,
       applies_to: ['bk-1'],
       applies_count: 1
      }
     ]
    }
   ],
   voucherHub: {
    shopee: [
     {
      id: 'shopee:GIAM15PT',
      code: 'GIAM15PT',
      platform: 'shopee',
      title: 'Giảm 15% tối đa 50.000đ',
      min_spend: 100000,
      goPath: '/go/snapshot-222222222222222222222222',
      expires_at: '2026-12-31T16:59:59.000Z'
     }
    ]
   },
   listingOffers: [
    {
     id: 'tt-1',
     title: 'Nồi chiên không dầu 4L',
     platform: 'tiktokshop',
     status: 'AVAILABLE',
     priceVnd: 500000,
     price_after_coupon: 470000,
     best_coupon: fixedVoucher,
     coupons_applicable: [fixedVoucher]
    }
   ],
   productDetails: [
    {
     itemId: 'sp-2',
     priceVnd: 300000,
     price_after_coupon: 255000,
     best_coupon: pctVoucherItem2,
     coupons_applicable: [pctVoucherItem2, pctBackupItem2, shopOnlyVoucher],
     similar: [
      deal1SimilarCard,
      book1SimilarCard,
      orphanSimilar,
      customFieldSimilar
     ],
     price_history_summary: {days_observed: 7, current_vnd: 300000},
     price_series: [
      {date: '2026-11-30', priceVnd: 320000},
      {date: '2026-12-01', priceVnd: 320000},
      {date: '2026-12-02', priceVnd: 320000},
      {date: '2026-12-03', priceVnd: 300000},
      {date: '2026-12-04', priceVnd: 300000},
      {date: '2026-12-05', priceVnd: 300000},
      {date: '2026-12-06', priceVnd: 300000}
     ]
    }
   ]
  },
  routes: [
   {goPath: '/go/snapshot-111111111111111111111111', destination_url: 'https://shopee.vn/'}
  ],
  liveDealsMulti: [
   {
    id: 'sp-2',
    title: deal2.title,
    platform: 'shopee',
    priceVnd: 300000,
    price_after_coupon: 255000,
    best_coupon: pctVoucherItem2,
    coupons_applicable: [pctVoucherItem2, pctBackupItem2, shopOnlyVoucher]
   },
   {
    id: 'bk-1',
    title: book1.title,
    platform: 'tiki',
    priceVnd: 165000,
    price_after_coupon: 140000,
    best_coupon: bookVoucher,
    coupons_applicable: [bookVoucher]
   }
  ],
  liveCouponsMulti: [freeshipVoucher]
 };
}

function collectCouponTargets(bundle) {
 const rows = [];
 for (const sh of bundle.snapshot.shelves) {
  if (sh.id.startsWith('vouchers-')) continue;
  for (const it of sh.items) rows.push({zone: `shelf:${sh.id}`, item: it});
 }
 for (const det of bundle.snapshot.productDetails) rows.push({zone: 'productDetails', item: det});
 for (const offer of bundle.snapshot.listingOffers) rows.push({zone: 'listingOffers', item: offer});
 for (const row of bundle.liveDealsMulti) rows.push({zone: 'liveDealsMulti', item: row});
 return rows;
}

test('cờ mặc định TẮT: không đặt cờ hoặc khác 1 thì đầu ra export y hệt trước vá', () => {
 assert.deepEqual(resolveCompactFlags({}), {
  compactCoupons: false,
  compactSimilar: false,
  compactSeries: false
 });
 assert.deepEqual(resolveCompactFlags({BUNDLE_COMPACT_REFS: '0', BUNDLE_COMPACT_SERIES: '0'}), {
  compactCoupons: false,
  compactSimilar: false,
  compactSeries: false
 });
 assert.deepEqual(resolveCompactFlags({BUNDLE_COMPACT_REFS: 'true', BUNDLE_COMPACT_SERIES: 'yes'}), {
  compactCoupons: false,
  compactSimilar: false,
  compactSeries: false
 });
 assert.deepEqual(resolveCompactFlags({BUNDLE_COMPACT_REFS: '1'}), {
  compactCoupons: true,
  compactSimilar: true,
  compactSeries: false
 });
 assert.deepEqual(resolveCompactFlags({BUNDLE_COMPACT_SERIES: '1'}), {
  compactCoupons: false,
  compactSimilar: false,
  compactSeries: true
 });

 const before = makeSampleBundle();
 const beforeJson = JSON.stringify(before) + '\n';
 const flagsOff = resolveCompactFlags({});
 const exported = compactStudioBundle(before, flagsOff);

 assert.equal(exported, before);
 assert.equal(JSON.stringify(exported) + '\n', beforeJson);
 // Gói chưa nén đi qua hydrateStudioBundle của Worker giữ nguyên tham chiếu
 assert.equal(workerHydrateStudioBundle(exported), exported);
});

test('cặp nghịch đảo với hydrateStudioBundle của Worker: deepEqual coupons_applicable, best_coupon, similar trên đủ khu vực', () => {
 const before = makeSampleBundle();
 const beforeJson = JSON.stringify(before);
 const flagsOn = resolveCompactFlags({
  BUNDLE_COMPACT_REFS: '1',
  BUNDLE_COMPACT_SERIES: '1'
 });

 const compacted = compactStudioBundle(before, flagsOn);
 assert.equal(JSON.stringify(before), beforeJson);

 // Xác nhận gói nén thật sự rút gọn tham chiếu và giảm dung lượng
 const compactedDeals = compacted.snapshot.shelves.find(sh => sh.id === 'deals').items;
 const compactedBooks = compacted.snapshot.shelves.find(sh => sh.id === 'books').items;
 const compactedPdp = compacted.snapshot.productDetails[0];
 assert.equal(typeof compactedDeals[1].best_coupon, 'string');
 assert.ok(compactedDeals[1].coupons_applicable.every(c => typeof c === 'string'));
 assert.equal(compactedBooks[0].best_coupon, 'tiki:SACH25K');
 assert.equal(compactedPdp.similar[0], 'sp-1');
 assert.equal(compactedPdp.similar[1], 'bk-1');
 assert.equal(typeof compactedPdp.similar[2], 'object');
 assert.equal(typeof compactedPdp.similar[3], 'object');
 assert.ok(
  Buffer.byteLength(JSON.stringify(compacted), 'utf8') < Buffer.byteLength(beforeJson, 'utf8')
 );

 // Bơm lại bằng bản sao hàm hydrateStudioBundle của Worker
 const hydrated = workerHydrateStudioBundle(compacted);
 assert.equal('couponCatalog' in hydrated.snapshot, false);

 const beforeTargets = collectCouponTargets(before);
 const hydratedTargets = collectCouponTargets(hydrated);
 assert.equal(hydratedTargets.length, beforeTargets.length);

 for (let i = 0; i < beforeTargets.length; i++) {
  assert.equal(hydratedTargets[i].zone, beforeTargets[i].zone);
  assert.deepEqual(hydratedTargets[i].item.best_coupon, beforeTargets[i].item.best_coupon);
  assert.deepEqual(hydratedTargets[i].item.coupons_applicable, beforeTargets[i].item.coupons_applicable);
  assert.equal('coupon_savings' in hydratedTargets[i].item, false);
 }

 assert.deepEqual(
  hydrated.snapshot.productDetails[0].similar,
  before.snapshot.productDetails[0].similar
 );
 assert.deepEqual(hydrated.routes, before.routes);
 assert.deepEqual(
  hydrated.snapshot.shelves.filter(sh => sh.id.startsWith('vouchers-')),
  before.snapshot.shelves.filter(sh => sh.id.startsWith('vouchers-'))
 );

 // Hàm hydrate trong thư viện jayt-data cũng khớp hệt Worker
 const libHydrated = libHydrateStudioBundle(compacted);
 assert.deepEqual(libHydrated, hydrated);
});

test('chỉ bật BUNDLE_COMPACT_REFS=1 thì toàn bộ gói sau Worker hydrate deepEqual bản gốc', () => {
 const before = makeSampleBundle();
 const compacted = compactStudioBundle(before, resolveCompactFlags({BUNDLE_COMPACT_REFS: '1'}));
 const hydrated = workerHydrateStudioBundle(compacted);
 assert.deepEqual(hydrated, before);
});

test('compactPriceSeries bỏ điểm giá trùng ở giữa đoạn phẳng có mốc thời gian và giữ nguyên độ dài mảng số thuần', () => {
 const dated = [
  {date: '2026-11-30', priceVnd: 320000},
  {date: '2026-12-01', priceVnd: 320000},
  {date: '2026-12-02', priceVnd: 320000},
  {date: '2026-12-03', priceVnd: 300000},
  {date: '2026-12-04', priceVnd: 300000},
  {date: '2026-12-05', priceVnd: 300000},
  {date: '2026-12-06', priceVnd: 300000}
 ];
 assert.deepEqual(compactPriceSeries(dated), [
  {date: '2026-11-30', priceVnd: 320000},
  {date: '2026-12-02', priceVnd: 320000},
  {date: '2026-12-03', priceVnd: 300000},
  {date: '2026-12-06', priceVnd: 300000}
 ]);

 const plain = [300000, 300000, 299999.6, 300000];
 assert.deepEqual(compactPriceSeries(plain), [300000, 300000, 300000, 300000]);
});

test('chịu dữ liệu thiếu, hỗ trợ snapshot.liveCouponsMulti và bất biến khi nén lặp lại', () => {
 assert.equal(compactStudioBundle(null), null);
 assert.equal(workerHydrateStudioBundle(undefined), undefined);
 assert.equal(libHydrateStudioBundle(undefined), undefined);
 assert.deepEqual(compactStudioBundle({}), {});

 const sparse = {
  snapshot: {
   liveCouponsMulti: [
    {
     voucher_id: 'shopee:MINI5K',
     code: 'MINI5K',
     platform: 'shopee',
     save_vnd: 5000,
     discount_vnd: 5000
    }
   ],
   shelves: [
    {
     id: 'deals',
     items: [
      {id: 'x1', priceVnd: 50000, best_coupon: null, coupons_applicable: []},
      {
       id: 'x2',
       priceVnd: 50000,
       price_after_coupon: 45000,
       best_coupon: {
        voucher_id: 'shopee:MINI5K',
        code: 'MINI5K',
        platform: 'shopee',
        save_vnd: 5000,
        discount_vnd: 5000
       },
       coupons_applicable: [
        {
         voucher_id: 'shopee:MINI5K',
         code: 'MINI5K',
         platform: 'shopee',
         save_vnd: 5000,
         discount_vnd: 5000
        }
       ]
      }
     ]
    }
   ],
   productDetails: [{itemId: 'x1', similar: [], price_series: []}]
  }
 };

 const once = compactStudioBundle(sparse);
 const twice = compactStudioBundle(once);
 assert.deepEqual(twice, once);
 assert.deepEqual(workerHydrateStudioBundle(once), sparse);

 const full = makeSampleBundle();
 const doubleCompact = compactStudioBundle(compactStudioBundle(full));
 const hydratedDouble = workerHydrateStudioBundle(doubleCompact);
 const beforeTargets = collectCouponTargets(full);
 const afterTargets = collectCouponTargets(hydratedDouble);
 for (let i = 0; i < beforeTargets.length; i++) {
  assert.deepEqual(afterTargets[i].item.best_coupon, beforeTargets[i].item.best_coupon);
  assert.deepEqual(afterTargets[i].item.coupons_applicable, beforeTargets[i].item.coupons_applicable);
 }
 assert.deepEqual(
  hydratedDouble.snapshot.productDetails[0].similar,
  full.snapshot.productDetails[0].similar
 );
});
