import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {
 LAZADA_OFFER_SOURCES,
 LAZADA_OFFERS_SCHEMA,
 parseDealNgonLazadaHtml,
 parseDorabotLazadaHtml,
 parseIpriceLazadaDetailHtml,
 parseIpriceLazadaWpJson,
 runLazadaOffersJob,
 wrapLazadaAffiliateUrl
} from '../scripts/lazada-offers-job.mjs';
import {
 parseIpriceCellphonesDetail,
 parseMinSpendFromTerms,
 parseOfferPage,
 runCellphonesPartnerOffers
} from '../scripts/cellphones-partner-offers-job.mjs';
import {
 exportStudioBundle,
 liveCouponCompletenessTier,
 validateExportedBundle
} from '../scripts/export-studio-bundle.mjs';

const NOW = Date.parse('2026-12-02T14:00:00.000Z');

test('parseDorabotLazadaHtml extracts official bank offers with real min_spend & expiry and skips new-user-only', () => {
 const html = `
  <h2>Ưu đãi Lazada còn hạn (4)</h2>
  <div>Ưu đãi</div><div>MoMo Hoàn Tiền Mua Sắm: bạn mới hoàn ngẫu nhiên đến 1.111.111đ đơn đầu</div><div>Đến 25/12/2026</div><div>Nguồn: momo.vn</div><div>Không cần nhập mã</div>
  <div>Giảm 1 triệu</div><div>VIB trả góp 0%: giảm 1.000.000đ đơn từ 25.000.000đ</div><div>Đơn từ 25 triệu</div><div>Đến 31/12/2026</div><div>Nguồn: vib.com.vn</div><div>Không cần nhập mã</div>
  <div>Giảm 10% tối đa 500k</div><div>Techcombank thẻ ghi nợ: giảm 10% tối đa 500.000đ đơn từ 1.500.000đ</div><div>Đơn từ 1,5 triệu</div><div>Đến 31/01/2027</div><div>Nguồn: techcombank.com</div><div>Không cần nhập mã</div>
  <div>Giảm 18% tối đa 200k</div><div>VPBank cộng thêm: giảm 18% tối đa 200.000đ</div><div>Đơn từ 700k</div><div>Đến 28/02/2027</div><div>Nguồn: vpbank.com.vn</div><div>Không cần nhập mã</div>`;
 const res = parseDorabotLazadaHtml(html, LAZADA_OFFER_SOURCES.dorabotPage, {now: NOW});
 assert.equal(res.offers.length, 3);
 assert.equal(res.dropped.some(d => d.drop === 'NEW_USER_ONLY'), true);
 assert.equal(res.offers[0].source, 'vib.com.vn');
 assert.equal(res.offers[0].discount_vnd, 1000000);
 assert.equal(res.offers[0].min_spend_vnd, 25000000);
 assert.equal(res.offers[0].expires_at, '2026-12-31T16:59:59.000Z');
 assert.equal(res.offers[1].source, 'techcombank.com');
 assert.equal(res.offers[1].discount_pct, 10);
 assert.equal(res.offers[1].max_discount_vnd, 500000);
 assert.equal(res.offers[1].min_spend_vnd, 1500000);
 assert.equal(res.offers[2].source, 'vpbank.com.vn');
 assert.equal(res.offers[2].discount_pct, 18);
 assert.equal(res.offers[2].max_discount_vnd, 200000);
 assert.equal(res.offers[2].min_spend_vnd, 700000);
 for (const o of res.offers) {
  assert.match(o.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/5087153089503673507\?url=/);
  assert.equal(guardRecord({platform: 'lazada', product_url: o.destination_url, aff_link: o.affiliate_url, observed_at: o.observed_at, expires_at: o.expires_at}, {now: NOW}).status, 'AVAILABLE');
 }
});

test('parseIpriceLazadaWpJson + DetailHtml + DealNgon enforce real countdown expiry and reject expired/missing dates', () => {
 const wp = parseIpriceLazadaWpJson([
  {id: 1, link: 'https://iprice.vn/o-nha-mua-sam/lz-max-10/', title: {rendered: 'Voucher Lazada Max giảm 10% tối đa 75K đơn hàng từ 250K'}, offerexpiration: []},
  {id: 2, link: 'https://iprice.vn/o-nha-mua-sam/lz-expired/', title: {rendered: 'Voucher Lazada cũ'}, offerexpiration: [999]}
 ]);
 assert.equal(wp.length, 1);
 const detailHtml = '<h1>Voucher Lazada Max giảm 10% tối đa 75K đơn hàng từ 250K</h1><div data-day="31" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>';
 const ok = parseIpriceLazadaDetailHtml(detailHtml, wp[0], {now: NOW});
 assert.ok(ok.offer);
 assert.equal(ok.offer.discount_pct, 10);
 assert.equal(ok.offer.max_discount_vnd, 75000);
 assert.equal(ok.offer.min_spend_vnd, 250000);
 assert.equal(ok.offer.source, 'iprice.vn');

 const noExp = parseIpriceLazadaDetailHtml('<h1>Voucher Lazada Max giảm 10% tối đa 75K đơn hàng từ 250K</h1>', wp[0], {now: NOW});
 assert.equal(noExp.drop, 'NO_END_DATE');

 const dgHtml = `
  <h3>Giảm 2TR mua iPhone 18 Series đơn từ 25TR thẻ tín dụng VPBank tại Lazada</h3><p>Hạn sử dụng: 28/02/2027</p>
  <h3>Giảm 50K đơn Lazada cũ</h3><p>Hạn sử dụng: 01/12/2026</p>
  <h3>Hoàn tiền cho bạn mới chốt đơn Lazada</h3><p>Hạn sử dụng: 31/12/2026</p>`;
 const dg = parseDealNgonLazadaHtml(dgHtml, LAZADA_OFFER_SOURCES.dealngonPage, {now: NOW});
 assert.equal(dg.offers.length, 1);
 assert.equal(dg.offers[0].discount_vnd, 2000000);
 assert.equal(dg.offers[0].min_spend_vnd, 25000000);
 assert.equal(wrapLazadaAffiliateUrl('https://evil.example/x').destination_url, 'https://www.lazada.vn/voucher/');
});

test('runLazadaOffersJob deduplicates across sources, ranks complete first, and exits BELOW_MIN_OFFERS when <10', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-lz-job-'));
 try {
  const dorabotHtml = `
   <h2>Ưu đãi Lazada còn hạn (2)</h2>
   <div>Giảm 200k</div><div>VPBank Ngày đôi: giảm 200.000đ đơn từ 1.500.000đ</div><div>Đơn từ 1,5 triệu</div><div>Đến 28/02/2027</div><div>Nguồn: vpbank.com.vn</div><div>Không cần nhập mã</div>
   <div>Giảm 80k</div><div>VPBank hằng ngày: giảm 80.000đ đơn từ 800.000đ</div><div>Đơn từ 800k</div><div>Đến 28/02/2027</div><div>Nguồn: vpbank.com.vn</div><div>Không cần nhập mã</div>`;
  const wpJson = Array.from({length: 8}, (_, i) => ({
   id: 100 + i,
   link: `https://iprice.vn/o-nha-mua-sam/lz-offer-${i + 1}/`,
   title: {rendered: `Voucher Lazada giảm ${20 + i * 5}K cho đơn hàng từ ${100 + i * 50}K`},
   offerexpiration: []
  }));
  const dealngonHtml = `
   <h3>Giảm 80K mỗi ngày đơn Lazada từ 800K thẻ tín dụng VPBank</h3><p>Hạn sử dụng: 28/02/2027</p>
   <h3>Giảm 2TR mua iPhone 18 Series đơn từ 25TR thẻ tín dụng VPBank tại Lazada</h3><p>Hạn sử dụng: 28/02/2027</p>`;
  const fetchImpl = async url => {
   if (url === LAZADA_OFFER_SOURCES.dorabotPage) return new Response(dorabotHtml, {status: 200});
   if (url === LAZADA_OFFER_SOURCES.ipriceWpApi) return new Response(JSON.stringify(wpJson), {status: 200});
   if (url === LAZADA_OFFER_SOURCES.dealngonPage) return new Response(dealngonHtml, {status: 200});
   const m = /lz-offer-(\d+)/.exec(url);
   if (m) {
    const idx = Number(m[1]) - 1;
    return new Response(`<h1>Voucher Lazada giảm ${20 + idx * 5}K cho đơn hàng từ ${100 + idx * 50}K</h1><div data-day="31" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>`, {status: 200});
   }
   return new Response('not found', {status: 404});
  };
  const okRes = await runLazadaOffersJob({outDir: dir, now: NOW, fetchImpl, sleepImpl: async () => {}});
  assert.equal(okRes.ok, true);
  assert.equal(okRes.code, 'OK');
  assert.equal(okRes.count, 11);
  assert.equal(okRes.complete_count, 11);
  const saved = JSON.parse(await readFile(okRes.file, 'utf8'));
  assert.equal(saved.schema, LAZADA_OFFERS_SCHEMA);

  const zeroRes = await runLazadaOffersJob({
   outDir: dir,
   now: NOW,
   minOffers: 0,
   fetchImpl: async () => new Response('', {status: 500}),
   sleepImpl: async () => {},
   retries: 0
  });
  assert.equal(zeroRes.ok, false);
  assert.equal(zeroRes.code, 'ZERO_OFFERS');
  assert.equal(zeroRes.count, 0);
  // Existing valid file must NOT be overwritten by a 0-row failure.
  const preserved = JSON.parse(await readFile(okRes.file, 'utf8'));
  assert.equal(preserved.count, 11);

  const belowRes = await runLazadaOffersJob({
   outDir: dir,
   now: NOW,
   fetchImpl: async url => url === LAZADA_OFFER_SOURCES.dorabotPage
    ? new Response(dorabotHtml, {status: 200})
    : new Response('', {status: 500}),
   sleepImpl: async () => {},
   retries: 0
  });
  assert.equal(belowRes.ok, false);
  assert.equal(belowRes.code, 'BELOW_MIN_OFFERS');
  assert.equal(belowRes.count, 2);
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});

test('cloud-feed-jobs wires lazada-offers-job and reports HELD (ZERO_OFFERS) when 0 rows', async () => {
 const src = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 assert.ok(src.includes("import {runLazadaOffersJob} from './lazada-offers-job.mjs'"));
 assert.ok(src.includes('await runLazadaOffersJob('));
 assert.ok(src.includes("LAZADA_OFFERS_HELD"));
 const wf = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.ok(wf.includes('node scripts/lazada-offers-job.mjs'));
 const jobSrc = await readFile(new URL('../scripts/lazada-offers-job.mjs', import.meta.url), 'utf8');
 assert.ok(jobSrc.includes('total_rows: r.count'));
 assert.ok(jobSrc.includes('records: r.count'));
 assert.ok(jobSrc.includes('process.exit(r.ok && r.count > 0 ? 0 : 2)'));
});

test('cellphones-partner-offers-job parses official thanh toan sau cung & hoa don toi thieu, never invents missing min_spend, and parses iPrice complete offers', async () => {
 assert.equal(parseMinSpendFromTerms('Áp dụng giá trị thanh toán sau cùng từ 50 triệu đồng trở lên', 3000000), 50000000);
 assert.equal(parseMinSpendFromTerms('Áp dụng cho kỳ hạn trả góp 06/09/12 tháng, giá trị hóa đơn tối thiểu 30.000.000 VND', 1000000), 30000000);
 assert.equal(parseMinSpendFromTerms('Tổng ngân sách: 200.000.000 đồng.\nMức giảm tối đa 5.000.000 đồng', 5000000), null);

 const techHtml = `<title>GIẢM 3 TRIỆU KHI MUA IPHONE DUO THANH TOÁN BẰNG THẺ TECHCOMBANK</title><body><p>Thời gian chương trình: 12/09/2026 - 31/12/2026</p><p>Áp dụng giá trị thanh toán sau cùng từ 50 triệu đồng trở lên</p></body>`;
 const techRes = parseOfferPage('techcombank-iphone-duo', techHtml, {now: NOW});
 assert.equal(techRes.offer?.min_spend_vnd, 50000000);
 assert.equal(techRes.offer?.discount_vnd, 3000000);

 const noMinHtml = `<title>GIẢM 1 TRIỆU KHI THANH TOÁN IPHONE 18 BẰNG THẺ UOB</title><body><p>Thời gian chương trình: 12/09/2026 - 31/12/2026</p><p>Chỉ áp dụng cho khách hàng thanh toán 100% giá trị đơn hàng.</p></body>`;
 const noMinRes = parseOfferPage('uob-iphone-18', noMinHtml, {now: NOW});
 assert.equal(noMinRes.offer?.min_spend_vnd, null);

 const ipOk = parseIpriceCellphonesDetail(
  '<h1>[Nam Á Bank] Voucher CellphoneS giảm 5% tối đa 1 Triệu cho đơn hàng từ 10 Triệu</h1><div data-day="31" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>',
  {slug: 'nam-a-bank', link: 'https://iprice.vn/dien-may/nam-a-bank/'},
  {now: NOW}
 );
 assert.equal(ipOk.offer?.discount_pct, 5);
 assert.equal(ipOk.offer?.max_discount_vnd, 1000000);
 assert.equal(ipOk.offer?.min_spend_vnd, 10000000);
 assert.equal(ipOk.offer?.source, 'iprice.vn');

 const ipNewUser = parseIpriceCellphonesDetail(
  '<h1>[Kredivo] Voucher CellphoneS giảm 50% tối đa 250K cho lần đầu thanh toán</h1><div data-day="31" data-month="12" data-year="2026" data-hour="23" data-min="59"></div>',
  {slug: 'kredivo', link: 'https://iprice.vn/dien-may/kredivo/'},
  {now: NOW}
 );
 assert.equal(ipNewUser.drop, 'FILTERED_OR_NEW_USER');

 const dir = await mkdtemp(join(tmpdir(), 'jayt-cps-job-'));
 try {
  const r = await runCellphonesPartnerOffers({
   outDir: dir,
   now: NOW,
   slugs: ['techcombank-iphone-duo'],
   includeIprice: false,
   fetchImpl: async () => new Response(techHtml, {status: 200})
  });
  assert.equal(r.offers, 1);
  assert.equal(r.complete_count, 1);
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});

test('exportStudioBundle wires state/inbox/lazada/offers-*.json and CellphoneS pct+upto into liveCouponsMulti Tier 0', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-exp-lz-cps-'));
 const outDir = join(root, 'out');
 const ck = new Date(NOW - 30 * 60000).toISOString();
 const exp = '2026-12-31T16:59:59.000Z';
 const png = Buffer.alloc(1500, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
 const mkAff = (plat, url) => {
  const camp = plat === 'tiki' ? '4348614231480407268' : plat === 'lazada' ? '5087153089503673507' : '6259155740535091857';
  return `https://go.isclix.com/deep_link/7056405346456083290/${camp}?url=${encodeURIComponent(url)}`;
 };
 const mkRoute = (plat, url) => {
  const aff = mkAff(plat, url);
  return {goPath: `/go/snapshot-${createHash('sha256').update(aff).digest('hex').slice(0, 24)}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: url, platform: plat};
 };
 try {
  for (const d of ['src', 'state/inbox/lazada', 'state/inbox/cellphones']) await mkdir(join(root, d), {recursive: true});
  const baseRoute = mkRoute('tiki', 'https://tiki.vn/sp-p1.html');
  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify({
   schema: 'site-snapshot-v1',
   generatedAt: ck,
   fixtureOnly: false,
   shelves: [{
    id: 'deals',
    title: 'Deal đáng tiền',
    status: 'READY',
    emptyReason: null,
    items: [{
     id: 'tiki:tiki.vn:1', rank: 1, title: 'Đèn bàn học LED chống cận', platform: 'tiki',
     image: 'https://salt.tikicdn.com/ts/product/1.jpg',
     source: {label: 'tiki.vn', checkedAt: ck, goPath: baseRoute.goPath},
     expiresAt: exp, refresh_by: exp, reason: 'Giảm 20%', status: 'AVAILABLE', statusReason: 'AFFILIATE_CAPTURE_VERIFIED',
     goPath: baseRoute.goPath, priceVnd: 150000, terms: null, code: null
    }]
   }]
  }));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([baseRoute]));
  await writeFile(join(root, 'state/inbox/lazada/offers-2026-12-02.json'), JSON.stringify({
   schema: LAZADA_OFFERS_SCHEMA,
   observed_at: ck,
   fixtureOnly: false,
   offers: [
    {slug: 'iprice-lz-max-10', title: 'Voucher Lazada Max giảm 10% tối đa 75K đơn hàng từ 250K', discount_pct: 10, max_discount_vnd: 75000, min_spend_vnd: 250000, expires_at: exp, source: 'iprice.vn', source_url: 'https://iprice.vn/lz-max-10/', destination_url: 'https://www.lazada.vn/voucher/', affiliate_url: mkAff('lazada', 'https://www.lazada.vn/voucher/')},
    {slug: 'dorabot-vpbank-80k', title: 'VPBank hằng ngày: giảm 80.000đ đơn từ 800.000đ tại Lazada', discount_vnd: 80000, min_spend_vnd: 800000, expires_at: exp, source: 'vpbank.com.vn', source_url: 'https://dorabot.io/ma-giam-gia/lazada/', destination_url: 'https://www.lazada.vn/voucher/', affiliate_url: mkAff('lazada', 'https://www.lazada.vn/voucher/')}
   ]
  }));
  await writeFile(join(root, 'state/inbox/cellphones/partner-offers-2026-12-02.json'), JSON.stringify({
   schema: 'cellphones-partner-offers-v1',
   observed_at: ck,
   fixtureOnly: false,
   offers: [
    {slug: 'iprice-nam-a-bank', title: '[Nam Á Bank] Voucher CellphoneS giảm 5% tối đa 1 Triệu cho đơn hàng từ 10 Triệu', partner: 'Nam Á Bank', how: 'thanh toán', discount_pct: 5, max_discount_vnd: 1000000, min_spend_vnd: 10000000, expires_at: exp, url: 'https://cellphones.com.vn/danh-sach-khuyen-mai', source: 'iprice.vn', source_url: 'https://iprice.vn/nam-a-bank/'}
   ]
  }));
  const summary = await exportStudioBundle({
   sourceRoot: root,
   outDir,
   now: NOW,
   fetchImpl: async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}})
  });
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  assert.deepEqual(validateExportedBundle(bundle, {now: NOW}), []);
  const lzT0 = bundle.liveCouponsMulti.filter(c => c.platform === 'Lazada' && liveCouponCompletenessTier(c, NOW) === 0);
  assert.equal(lzT0.length, 2);
  const lzPct = lzT0.find(c => c.id.includes('iprice-lz-max-10'));
  assert.equal(lzPct?.pct, 10);
  assert.equal(lzPct?.upto, 75000);
  assert.equal(lzPct?.min_spend_vnd, 250000);
  const lzVnd = lzT0.find(c => c.id.includes('dorabot-vpbank-80k'));
  assert.equal(lzVnd?.benefit_vnd, 80000);
  assert.equal(lzVnd?.min_spend_vnd, 800000);
  assert.equal(lzVnd?.source?.label, 'vpbank.com.vn');
  const cpsT0 = bundle.liveCouponsMulti.filter(c => c.platform === 'CellphoneS' && liveCouponCompletenessTier(c, NOW) === 0);
  assert.equal(cpsT0.length, 1);
  assert.equal(cpsT0[0].pct, 5);
  assert.equal(cpsT0[0].upto, 1000000);
  assert.equal(cpsT0[0].min_spend_vnd, 10000000);
  assert.equal(cpsT0[0].source.label, 'iprice.vn');
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
