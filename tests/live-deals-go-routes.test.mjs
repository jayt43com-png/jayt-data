import test from 'node:test';
import assert from 'node:assert/strict';
import {pruneResolverLinks, mergeLiveDealRoutes} from '../scripts/build-snapshot.mjs';
import {fillD1FromBundle, extractLiveDealsRoutes, compactSnapshotRoute, validSnapshotRoute} from '../lib/d1-fill-from-bundle.mjs';
import {HARD_PAYLOAD_BYTES} from '../lib/snapshot-regression-gate.mjs';

const hx = (n) => n.toString(16).padStart(24, '0');
const go = (n) => '/go/snapshot-' + hx(n);
const mkRoute = (n, {platform = 'lazada', dest = `https://www.lazada.vn/products/p-${n}.html`, extra = {}} = {}) => ({
  goPath: go(n),
  status: 'verified',
  fixtureOnly: false,
  platform,
  destination_url: dest,
  aff_link: `https://go.isclix.com/deep_link/7056405346456083290/508715308950367350?url=${encodeURIComponent(dest)}`,
  redirect_report: {checked: true, trace: 'x'.repeat(3200)},
  ...extra
});

test('pruneResolverLinks: giữ đủ extraPaths của liveDeals ngoài snapshot, tôn trọng trần maxExtra và maxExtraBytes', () => {
  const snapLinks = Array.from({length: 5}, (_, i) => mkRoute(i + 1));
  const liveOnlyLinks = Array.from({length: 10}, (_, i) => mkRoute(100 + i, {platform: 'shopee', dest: `https://shopee.vn/product/1/${100 + i}`}));
  const allLinks = [...snapLinks, ...liveOnlyLinks];
  const snapText = JSON.stringify({shelves: [{items: snapLinks.map(l => ({goPath: l.goPath}))}]});

  // 1) Giữ đủ extraPaths khi còn trong trần byte
  const res = pruneResolverLinks(allLinks, snapText, {}, {
    extraPaths: liveOnlyLinks.map(l => l.goPath),
    maxExtra: 8,
    maxExtraBytes: 100 * 1024
  });
  assert.equal(res.referenced, 5);
  assert.equal(res.extraKept, 8);
  assert.equal(res.links.length, 5 + 8);
  assert.deepEqual(res.state.current, snapLinks.map(l => l.goPath).sort());

  // 2) Chặn theo trần maxExtraBytes khi link mang redirect_report lớn
  const capped = pruneResolverLinks(allLinks, snapText, {}, {
    extraPaths: liveOnlyLinks.map(l => l.goPath),
    maxExtra: 10,
    maxExtraBytes: 8000
  });
  assert.ok(capped.extraKept >= 1 && capped.extraKept <= 2, `expected 1..2 extra links under 8KB, got ${capped.extraKept}`);
  assert.ok(capped.extraDroppedBudget > 0);
});

test('mergeLiveDealRoutes: nối route gọn (~366B) không trùng goPath, chặn route hỏng, giữ tổng dưới trần cứng 8,5 MB', () => {
  const existing = [compactSnapshotRoute(mkRoute(1)), compactSnapshotRoute(mkRoute(2))];
  const hLazada = '/go/snapshot-683b1c984505ca1213292ded';
  const hShopee = '/go/snapshot-cdec41563290713025e9174f';
  const extras = [
    mkRoute(2), // trùng goPath với existing -> phải bỏ qua để không làm Worker bỏ cả bảng route
    {...mkRoute(3), goPath: hLazada},
    {...mkRoute(4, {platform: 'shopee', dest: 'https://shopee.vn/product/52686604/53105560758'}), goPath: hShopee},
    {...mkRoute(5), status: 'pending'}, // không verified -> chặn
    {...mkRoute(6), aff_link: 'https://evil.example/deep_link/1?url=' + encodeURIComponent('https://www.lazada.vn/p')}, // host lạ -> chặn
  ];

  const merged = mergeLiveDealRoutes(existing, extras, {baseBytes: 7.4 * 1024 * 1024, maxBytes: HARD_PAYLOAD_BYTES - 64 * 1024});
  assert.equal(merged.added, 2);
  assert.equal(merged.skippedInvalid, 2);
  assert.equal(merged.skippedBudget, 0);
  const paths = merged.routes.map(r => r.goPath);
  assert.equal(new Set(paths).size, paths.length, 'không được trùng goPath');
  assert.ok(paths.includes(hLazada));
  assert.ok(paths.includes(hShopee));
  // Route thêm vào đã rút gọn (không chở redirect_report 3.2 KB)
  const lazadaEntry = merged.routes.find(r => r.goPath === hLazada);
  assert.equal(Object.hasOwn(lazadaEntry, 'redirect_report'), false);
  assert.equal(validSnapshotRoute(lazadaEntry), true);

  // Chặn vượt trần 8,5 MB
  const tight = mergeLiveDealRoutes(existing, extras, {baseBytes: HARD_PAYLOAD_BYTES - 500, maxBytes: HARD_PAYLOAD_BYTES});
  assert.ok(tight.added <= 1);
  assert.ok(tight.skippedBudget >= 1);
});

test('fillD1FromBundle + extractLiveDealsRoutes: đưa đủ 270 route liveDealsMulti vào D1 payload.routes dưới 8,5 MB kể cả khi không thêm voucher/tip', () => {
  const NOW = Date.parse('2026-12-08T02:30:00Z');
  const existingRoutes = Array.from({length: 154}, (_, i) => compactSnapshotRoute(mkRoute(i + 1)));
  const missingRoutes = Array.from({length: 116}, (_, i) => mkRoute(200 + i, {
    platform: i % 2 === 0 ? 'shopee' : 'lazada',
    dest: i % 2 === 0 ? `https://shopee.vn/product/100/${200 + i}` : `https://www.lazada.vn/products/p-${200 + i}.html`
  }));
  const allBundleRoutes = [...existingRoutes, ...missingRoutes];
  const liveDealsMulti = allBundleRoutes.map((r, idx) => ({
    id: `deal-${idx}`,
    platform: r.platform === 'shopee' ? 'Shopee' : 'Lazada',
    goPath: r.goPath,
    observedAt: '2026-12-08T02:00:00.000Z'
  }));
  // Thêm 1 deal hỏng route để kiểm bộ lọc
  liveDealsMulti.push({id: 'deal-bad', platform: 'Shopee', goPath: '/go/snapshot-ffffffffffffffffffffffff', observedAt: '2026-12-08T02:00:00.000Z'});

  const extracted = extractLiveDealsRoutes({liveDealsMulti, routes: allBundleRoutes});
  assert.equal(extracted.length, 270);

  const payload = {
    snapshot: {schema: 'site-snapshot-v1', generatedAt: '2026-12-08T02:25:36.914Z', copy: {tips: [{id: 't1'}, {id: 't2'}, {id: 't3'}]}, shelves: []},
    routes: [...existingRoutes]
  };
  const bundle = {
    generatedAt: '2026-12-08T02:25:36.914Z',
    snapshot: {schema: 'site-snapshot-v1', generatedAt: '2026-12-08T02:25:36.914Z', copy: {tips: []}, shelves: []},
    liveDealsMulti,
    routes: allBundleRoutes
  };

  const r = fillD1FromBundle(payload, bundle, {now: NOW});
  assert.equal(r.routes, 116);
  assert.equal(r.held, 0);
  assert.equal(payload.routes.length, 270);
  assert.equal(new Set(payload.routes.map(x => x.goPath)).size, 270);
  // 116 route gọn chỉ ~42 KB -> tổng payload xa dưới 8,5 MB
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < HARD_PAYLOAD_BYTES);
  // Kiểm tổng kích cỡ 270 route gọn < 120 KB
  assert.ok(Buffer.byteLength(JSON.stringify(payload.routes)) < 120 * 1024);
});
