import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {bookCandidates} from '../scripts/books-feed-job.mjs';
import {redirectHttp} from '../scripts/cloud-feed-jobs.mjs';
import {buildFeedImageItems, runDealImageJob} from '../scripts/deal-image-job.mjs';
import {PUBLISHER_ID, exportStudioBundle, validateExportedBundle} from '../scripts/export-studio-bundle.mjs';
import {traceAffiliate} from '../scripts/redirect-evidence.mjs';
import {runSourceHealthReport} from '../scripts/source-health-report.mjs';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

test('P0-B2 tiki redirect: WAF 403 on tiki.vn after isclix -> accesstrade -> ti.ki passes when Tiki API v2 confirms live product', async () => {
 const source = 'https://tiki.vn/sach-toeic-p345902.html?spid=37086';
 const dest = source + '&utm_source=accesstrade&utm_medium=tiki-aff&utm_campaign=AFF_TIKI';
 const start = `https://go.isclix.com/deep_link/${PUBLISHER_ID}/4348614231480407268?url=${encodeURIComponent(source)}`;
 const hop2 = `https://go.isclix.com/deep_link/v2/62/${PUBLISHER_ID}`;
 const hop3 = 'https://click.accesstrade.vn/adv.php?rk=1';
 const hop4 = 'https://ti.ki/add/TESTWAF1';
 const apiUrl = 'https://tiki.vn/api/v2/products/345902?spid=37086';

 const mockFetch = async url => {
  if (url === start) return new Response('', {status: 302, headers: {location: hop2}});
  if (url === hop2) return new Response('', {status: 302, headers: {location: hop3}});
  if (url === hop3) return new Response('', {status: 302, headers: {location: hop4}});
  if (url === hop4) return new Response('', {status: 302, headers: {location: dest}});
  if (url === dest) return new Response('Forbidden', {status: 403, headers: {'content-type': 'text/html'}});
  if (url === apiUrl) {
   return new Response(JSON.stringify({id: 345902, current_seller: {product_id: 37086}, inventory_status: 'available', price: 95400}), {
    status: 200,
    headers: {'content-type': 'application/json'}
   });
  }
  throw Error('UNEXPECTED_URL:' + url);
 };

 const traced = await traceAffiliate({platform: 'tiki', product_url: source, aff_link: start}, {http: redirectHttp(mockFetch)});
 assert.equal(traced.status, 'PASS');
 assert.equal(traced.http_status, 200);
 assert.equal(traced.page_check, 'URL_REACHED');
 assert.equal(redirectResultPass(traced, 'tiki', undefined, {product_url: source, aff_link: start}), true);

 // Wrong product ID in API must still fail closed with HTTP_403
 const badApiFetch = async url => {
  if (url === apiUrl) return new Response(JSON.stringify({id: 999999, current_seller: {product_id: 37086}}), {status: 200, headers: {'content-type': 'application/json'}});
  return mockFetch(url);
 };
 const rejected = await traceAffiliate({platform: 'tiki', product_url: source, aff_link: start}, {http: redirectHttp(badApiFetch)});
 assert.equal(rejected.status, 'HELD');
 assert.equal(rejected.reason, 'HTTP_403');
});

test('P0-B2 deal-image-job: preserves cached redirectReport across replacements and supports lazada', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-img-proof-'));
 try {
  const now = Date.parse('2026-11-28T03:00:00.000Z');
  const at = new Date(now - 60000).toISOString();
  const lazUrl = 'https://www.lazada.vn/products/binh-giu-nhiet-i3291374754-s1001.html';
  const lazAff = `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${permissions.channels.lazada.campaignId}?url=${encodeURIComponent(lazUrl)}`;
  const lazImg = 'https://filebroker-cdn.lazada.vn/kf/Sclean.png';
  const lazRow = {
   id: 'lazada:3291374754',
   platform: 'lazada',
   product_id: '3291374754',
   image: lazImg,
   affiliate_url: lazAff,
   observed_at: at,
   fixtureOnly: false
  };
  const rights = {
   channels: Object.fromEntries(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].map(p => [p, {
    status: 'APPROVED',
    evidenceUrl: 'https://api.accesstrade.vn/v1/campaigns',
    reviewedBy: 'fixture',
    reviewedAt: at,
    expiresAt: new Date(now + 86400000).toISOString()
   }]))
  };
  assert.equal(buildFeedImageItems([lazRow], rights, {now}).length, 1);

  const hash = createHash('sha256').update(lazAff).digest('hex');
  const cachedResult = {
   source_url: lazUrl,
   start_url: lazAff,
   final_url: lazUrl + '?af_siteid=' + PUBLISHER_ID,
   http_status: 200,
   status: 'PASS',
   page_check: 'URL_REACHED',
   steps: [
    {url: lazAff, status: 302, location: lazUrl + '?af_siteid=' + PUBLISHER_ID},
    {url: lazUrl + '?af_siteid=' + PUBLISHER_ID, status: 200, location: null}
   ]
  };
  await mkdir(join(root, 'state/cloud'), {recursive: true});
  await mkdir(join(root, 'config'), {recursive: true});
  await writeFile(join(root, 'config/deal-image-rights.json'), JSON.stringify(rights));
  await writeFile(join(root, 'state/redirect-verified-local.json'), JSON.stringify({[hash]: {checked_at: at, result: cachedResult}}));
  await writeFile(join(root, 'state/cloud/snapshot-input.json'), JSON.stringify({catalog: {records: [lazRow], priceObservations: []}}));

  const cleanPng = await readFile(new URL('../fixtures/image-picker/clean-a.png', import.meta.url));
  let liveRedirectCalls = 0;
  const transport = async url => {
   if (url === lazImg) return new Response(cleanPng, {status: 200, headers: {'content-type': 'image/png'}});
   liveRedirectCalls++;
   return new Response('WAF blocked', {status: 403});
  };
  const out = await runDealImageJob({root, now, transport, decoder: null});
  assert.equal(out.status, 'READY');
  assert.equal(out.byPlatform.lazada, 1);
  assert.equal(liveRedirectCalls, 0, 'cached <24h redirectReport must be reused without hitting WAF');
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('P0-B2 books-feed-job: reads isbn13 from specifications and retains recent books when catalog Tiki rows drop', async () => {
 const now = Date.parse('2026-11-28T03:00:00.000Z');
 const obs = new Date(now - 2 * 3600000).toISOString();
 const srcUrl = 'https://tiki.vn/sach-ngoai-ngu-p345902.html?spid=37086';
 const affUrl = `https://go.isclix.com/deep_link/${PUBLISHER_ID}/4348614231480407268?url=${encodeURIComponent(srcUrl)}`;
 const retainedBooks = {
  fixtureOnly: false,
  candidates: [{
   id: 'book-tiki-37086',
   product_id: '345902',
   spid: '37086',
   source_url: srcUrl,
   affiliate_url: affUrl,
   image_url: 'https://salt.tikicdn.com/a.jpg',
   price_vnd: 95400,
   listing_price_vnd: 212000,
   status: 'AVAILABLE',
   observed_at: obs,
   confirmed_at: obs,
   fixtureOnly: false
  }]
 };
 const http = {
  async get() {
   return {
    status: 200,
    body: {
     name: 'Sách Complete TOEIC',
     breadcrumbs: [{name: 'Nhà Sách Tiki'}, {name: 'Sách Học Ngoại Ngữ'}],
     description: '<p>Giới thiệu sách</p>',
     specifications: [{name: 'Thông tin chung', attributes: [{code: 'isbn13', name: 'ISBN-13', value: '9786040000002'}]}],
     thumbnail_url: 'https://salt.tikicdn.com/t.jpg'
    }
   };
  }
 };
 const {inventory, affiliates} = await bookCandidates({records: [], priceObservations: []}, {http, now, paceMs: 0, retainedBooks});
 assert.equal(inventory.candidates.length, 1);
 assert.equal(inventory.stats.no_isbn, 0);
 assert.equal(inventory.candidates[0].book.isbn, '9786040000002');
 assert.equal(affiliates['37086'], affUrl);
});

test('P0-B2 source-health-report: succeeds without catalog_growth_daily column error', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-shr-cols-'));
 try {
  const now = Date.parse('2026-11-28T03:00:00.000Z');
  const queries = [];
  const queryNoCol = async (sql, params) => {
   queries.push({sql, params});
   assert.equal(sql.includes('catalog_growth_daily'), false, 'must not hardcode catalog_growth_daily in SELECT list');
   return {results: [{day: '2026-11-28', total_links: 20, unknown_links: 4, voucher_hits: 1}]};
  };
  const reportNoCol = await runSourceHealthReport({records: [], completePlatforms: [], query: queryNoCol, root, now});
  assert.equal(queries.length, 1);
  assert.equal(reportNoCol.metrics_status, 'UNAVAILABLE');
  assert.equal(reportNoCol.catalog_growth_daily, null);

  const queryWithCol = async (sql, params) => {
   queries.push({sql, params});
   return {results: [{day: '2026-11-28', total_links: 20, unknown_links: 4, voucher_hits: 1, catalog_growth_daily: 5}]};
  };
  const reportWithCol = await runSourceHealthReport({records: [], completePlatforms: [], query: queryWithCol, root, now});
  assert.equal(reportWithCol.metrics_status, 'AVAILABLE');
  assert.equal(reportWithCol.unknown_link_rate, 0.2);
  assert.equal(reportWithCol.catalog_growth_daily, 5);
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

test('P0-B1 & P1-A3: exportStudioBundle outputs 5-platform voucherHub + liveCouponsMulti + Lazada campaigns + same-platform non-book tip images', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-5plat-coupons-'));
 const outDir = join(root, 'out');
 try {
  const now = Date.parse('2026-11-28T03:00:00.000Z');
  await mkdir(join(root, 'src'), {recursive: true});
  await mkdir(join(root, 'state/inbox/lazada-affiliate'), {recursive: true});
  await mkdir(join(root, 'state/out'), {recursive: true});
  await mkdir(join(root, 'state/cloud/results'), {recursive: true});
  await mkdir(join(root, 'state/raw-feed-samples'), {recursive: true});

  const png = Buffer.alloc(1500, 0x42);
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
  const mkAff = (plat, url) => `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${permissions.channels[plat].campaignId}?url=${encodeURIComponent(url)}`;
  const mkRoute = (plat, url) => {
   const aff = mkAff(plat, url);
   return {goPath: `/go/snapshot-${createHash('sha256').update(aff).digest('hex').slice(0, 24)}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: url, platform: plat};
  };
  const ck = new Date(now - 3600000).toISOString();
  const exp = new Date(now + 72 * 3600000).toISOString();

  const shDealUrl = 'https://shopee.vn/product/1001/2001';
  const shRoute = mkRoute('shopee', shDealUrl);
  const tkDealUrl = 'https://tiki.vn/binh-giu-nhiet-p1002.html?spid=2002';
  const tkRoute = mkRoute('tiki', tkDealUrl);
  const cpsDealUrl = 'https://cellphones.com.vn/cap-sac-nhanh.html';
  const cpsRoute = mkRoute('cellphones', cpsDealUrl);
  const bookUrl = 'https://tiki.vn/sach-tieng-han-p9001.html?spid=9002';
  const bookRoute = mkRoute('tiki', bookUrl);
  const shVoucherRoute = mkRoute('shopee', 'https://shopee.vn/search?keyword=laceva');
  const tkVoucherRoute = mkRoute('tiki', 'https://tiki.vn/khuyen-mai/ma-giam-gia');

  const snapshot = {
   schema: 'site-snapshot-v1',
   generatedAt: ck,
   fixtureOnly: false,
   copy: {generatedAt: ck, tips: [], blockLeads: {}, hero: 'Chọn đáng tiền', leads: {}, cards: {}, states: {}, buttons: {open: 'Mở', save: 'Lưu', copy: 'Chép', retry: 'Thử lại', conditions: 'Điều kiện'}, tones: {neutral: {common: true}, warm: {common: true}, concise: {common: true}}},
   shelves: [
    {
     id: 'deals', title: 'Deal', status: 'READY', emptyReason: null,
     items: [
      {id: 'shopee:shopee:2001', rank: 1, title: 'Bộ chăn ga gối cotton phòng ngủ Laceva', category: 'Gia dụng', platform: 'shopee', image: 'https://cf.shopee.vn/file/sh2001', source: {label: 'shopee.vn', checkedAt: ck, goPath: shRoute.goPath}, expiresAt: exp, refresh_by: exp, reason: 'Giảm 25% · kiểm gần đây', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: shRoute.goPath, priceVnd: 189000, deal_tier: 'B', sale_pct_declared: 25, sale_source: 'Shopee', evidence_level: 'none', terms: null, code: null},
      {id: 'tiki:tiki.vn:1002', rank: 2, title: 'Bình giữ nhiệt inox Lock&Lock 500ml', category: 'Gia dụng', platform: 'tiki', image: 'https://salt.tikicdn.com/ts/product/tk1002.jpg', source: {label: 'tiki.vn', checkedAt: ck, goPath: tkRoute.goPath}, expiresAt: exp, refresh_by: exp, reason: 'Giá thấp nhất 30 ngày: 199.000đ.', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: tkRoute.goPath, priceVnd: 199000, price_original: 299000, saving_vnd: 100000, evidence_level: 'original', evidence_label: 'Giá thấp nhất 30 ngày: 199.000đ.', terms: null, code: null},
      {id: 'cellphones:cellphones.com.vn:3001', rank: 3, title: 'Cáp sạc nhanh Type-C Ugreen 60W 1m', category: 'Phụ kiện', platform: 'cellphones', image: 'https://cdn2.cellphones.com.vn/media/cps3001.png', source: {label: 'cellphones.com.vn', checkedAt: ck, goPath: cpsRoute.goPath}, expiresAt: exp, refresh_by: exp, reason: 'Giá thấp nhất 30 ngày: 129.000đ.', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: cpsRoute.goPath, priceVnd: 129000, price_original: 190000, saving_vnd: 61000, evidence_level: 'original', evidence_label: 'Giá thấp nhất 30 ngày: 129.000đ.', terms: null, code: null}
     ]
    },
    {
     id: 'books', title: 'Sách', status: 'READY', emptyReason: null,
     items: [
      {id: 'tiki:book-9001', rank: 1, title: 'Sách Tự Học Tiếng Hàn Cho Người Mới', platform: 'tiki', image: 'https://salt.tikicdn.com/ts/product/book9001.jpg', source: {label: 'tiki.vn', checkedAt: ck, goPath: bookRoute.goPath}, expiresAt: exp, reason: 'Sách học ngoại ngữ', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: bookRoute.goPath, priceVnd: 89000, terms: null, code: null}
     ]
    },
    {
     id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'READY', emptyReason: null,
     items: [
      {id: 'shopee:v-laceva', rank: 1, title: '[Laceva Official Store] Mã giảm 30K đơn từ 150K', platform: 'shopee', image: null, source: {label: 'shopee.vn', checkedAt: ck, goPath: shVoucherRoute.goPath}, expiresAt: exp, refresh_by: exp, expires_at: exp, reason: 'Đơn tối thiểu 150K', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: shVoucherRoute.goPath, priceVnd: null, terms: 'Chỉ áp cho shop này. Giảm 30.000đ cho đơn từ 150.000đ', code: 'LACEVA30K', scope: 'shop', shop_id: '888999', shop_name: 'Laceva Official Store', min_spend: 150000, value: 30000, discount_vnd: 30000}
     ]
    },
    {
     id: 'vouchers-tiki', title: 'Voucher Tiki', status: 'READY', emptyReason: null,
     items: [
      {id: 'tiki:v-tk20', rank: 1, title: 'Mã Tiki giảm 20K đơn từ 150K', platform: 'tiki', image: null, source: {label: 'tiki.vn', checkedAt: ck, goPath: tkVoucherRoute.goPath}, expiresAt: exp, refresh_by: exp, expires_at: exp, reason: 'Đơn từ 150K', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: tkVoucherRoute.goPath, priceVnd: null, terms: 'Giảm 20.000đ đơn từ 150.000đ', code: 'TIKI20K', scope: 'platform_wide', min_spend: 150000, value: 20000, discount_vnd: 20000}
     ]
    }
   ]
  };

  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(snapshot));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([shRoute, tkRoute, cpsRoute, bookRoute, shVoucherRoute, tkVoucherRoute]));
  await writeFile(join(root, 'state/inbox/lazada-affiliate/lazada-portal-offers-2026-11-27.json'), JSON.stringify({
   offers: [{product_id: '701', name_vi: 'Ấm siêu tốc Lazada chính hãng', price_vnd: 159000, sale_pct_declared: 25, product_url: 'https://www.lazada.vn/products/am-sieu-toc-i701-s1.html', image: 'https://filebroker-cdn.lazada.vn/kf/Slaz701.jpg', verified_at: ck}]
  }));
  await writeFile(join(root, 'state/inbox/lazada-affiliate/lazada-campaigns-2026-11-27.json'), JSON.stringify({
   schema: 'lazada-campaigns-v1',
   observed_at: ck,
   cards: [{
    offer_id: 'NCPVN4263001',
    title: 'BLACK FRIDAY 25/11- 01/12',
    expires_at: '2026-12-01T16:59:59.000Z',
    platform: 'lazada',
    kind: 'CAMPAIGN',
    browser_trace: {checked_at: ck, final_url: 'https://www.lazada.vn/'}
   }]
  }));
  await writeFile(join(root, 'state/out/tiktok-watch.json'), JSON.stringify({
   schema: 'jayt-tiktok-watch-v1',
   records: [{
    id: 'tiktokshop:1737592430146389501', platform: 'tiktokshop', priceKind: 'LISTING', dealEligible: false, listing_tier: 'C',
    name: 'Tai nghe Bluetooth TikTok chính hãng', listingPrice: 169000, units_sold: 220,
    product_url: 'https://shop.tiktok.com/view/product/1737592430146389501?region=VN&local=en',
    aff_link: mkAff('tiktokshop', 'https://shop.tiktok.com/view/product/1737592430146389501?region=VN&local=en'),
    image: 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/tt1.webp', checked_at: ck
   }]
  }));

  const summary = await exportStudioBundle({
   sourceRoot: root,
   outDir,
   now,
   fetchImpl: async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}})
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  assert.deepEqual(validateExportedBundle(bundle, {now}), []);

  for (const plat of ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS']) {
   assert.ok((summary.liveCouponCountsByPlatform[plat] ?? 0) > 0, `liveCouponsMulti missing ${plat}`);
   assert.ok(bundle.liveCouponsMulti.some(c => c.platform === plat), `bundle.liveCouponsMulti missing ${plat}`);
  }
  for (const platKey of ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones']) {
   assert.ok((bundle.snapshot.voucherHub.vouchersByPlat[platKey]?.length ?? 0) > 0, `vouchersByPlat missing ${platKey}`);
  }
  assert.ok(bundle.liveCouponsMulti.some(c => c.platform === 'Lazada' && /BLACK FRIDAY/i.test(c.title) && c.code === null && c.kind === 'AUTO_APPLY'));

  const tips = bundle.snapshot.copy.tips;
  assert.ok(tips.length > 0);
  for (const tip of tips) {
   assert.ok(tip.sources.some(s => String(s.image || '').startsWith('/assets/deals/')), `tip ${tip.id} missing local /assets/deals/ image`);
   if (/Laceva/i.test(tip.headline + ' ' + tip.text)) {
    assert.equal(tip.sources.some(s => /Tiếng Hàn/i.test(s.title_short || '')), false, 'must not pair Korean book cover onto Laceva shop voucher tip');
   }
  }
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
