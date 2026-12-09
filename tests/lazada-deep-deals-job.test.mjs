import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 LAZADA_AFF_PREFIX,
 LAZADA_CAMPAIGN_ID,
 LAZADA_DEALS_SCHEMA,
 buildAccessTradeUpdateRange,
 collectLazadaDeepDeals,
 evaluateDealPricing,
 fetchAccessTradePaged,
  probeAccessTradeUpdateTimes,
  summarizeUpdateTimeProbe,
 parseTimestampMs,
 parseCliArgs,
 normalizeLazadaDealRow,
 normalizeLazadaProductUrl,
 parseDeclaredDiscountPct,
 parseMoneyVnd,
 runLazadaDeepDealsJob
} from '../scripts/lazada-deep-deals-job.mjs';

const FIXED_NOW = Date.parse('2026-12-09T09:05:00Z');
const noopSleep = async () => {};
const passGuard = () => ({status: 'AVAILABLE'});

describe('AccessTrade update_time probe', () => {
 it('tỷ lệ thời gian: mẫu hợp lệ -> đếm đúng 72 giờ, 7 ngày, 30 ngày và tháng', () => {
  const rows = [
   {update_time: '08-12-2026T09:05:00'},
   {update_time: '05-12-2026T09:05:00'},
   {update_time: '20-11-2026T09:05:00'}
  ];
  const result = summarizeUpdateTimeProbe([{page: 201, rows}], {now: FIXED_NOW});
  assert.deepEqual([result.rows, result.with_update_time, result.within_72h, result.within_7d, result.within_30d], [3, 3, 1, 2, 3]);
  assert.deepEqual(result.percent_of_rows, {within_72h: 33.33, within_7d: 66.67, within_30d: 100});
  assert.deepEqual(result.by_year_month, {'2026-11': 1, '2026-12': 2});
  assert.deepEqual(result.fresh_sampled_page_ranges_30d, [[201, 201]]);
 });

 it('dữ liệu âm: update_time cũ, thiếu hoặc không hợp lệ -> không tính là mới', () => {
  const result = summarizeUpdateTimeProbe([{page: 1, rows: [
   {update_time: '15-09-2021T18:20:10'}, {}, {update_time: '31-02-2026T12:00:00'}
  ]}], {now: FIXED_NOW});
  assert.deepEqual([result.rows, result.with_update_time, result.missing_update_time, result.within_30d, result.invalid_update_time], [3, 1, 1, 0, 1]);
  assert.equal(result.percent_of_rows.within_72h, 0);
 });

 it('ranh giới: đúng 72 giờ và lệch tương lai trong sai số -> tính, vượt sai số -> loại', () => {
  const result = summarizeUpdateTimeProbe([{page: 401, rows: [
   {update_time: '06-12-2026T16:05:00'},
   {update_time: '09-12-2026T16:09:00'},
   {update_time: '09-12-2026T16:11:00'}
  ]}], {now: FIXED_NOW});
  assert.deepEqual([result.within_72h, result.within_7d, result.invalid_update_time], [2, 2, 1]);
 });

 it('phân trang và tải: lấy trang đầu, mỗi 200 trang, trang cuối; thử lại 429 và tiếp tục khi lỗi trang mẫu', async () => {
  const requested = [], sleeps = [];
  const fetchImpl = async url => {
   const page = Number(new URL(url).searchParams.get('page'));
   requested.push(page);
   if (page === 201 && requested.filter(p => p === 201).length === 1) return {status: 429, ok: false, headers: {get: () => '1'}, body: null};
   if (page === 401) throw Error('fixture timeout');
   const data = page === 1 ? [{update_time: '08-12-2026T09:05:00'}] : [];
   return {status: 200, headers: {get: () => 'application/json'}, text: async () => JSON.stringify({total: 40100, data})};
  };
  const result = await probeAccessTradeUpdateTimes({token: 'fixture', fetchImpl, limit: 100, stride: 200,
   retries: 1, delayMs: 0, now: FIXED_NOW, sleepImpl: async ms => sleeps.push(ms)});
  assert.deepEqual(requested, [1, 201, 201, 401, 401]);
  assert.deepEqual(result.sample_errors.map(row => row.page), [401]);
  assert.deepEqual(result.sampled_pages.map(row => row.page), [1, 201]);
  assert.deepEqual(sleeps, [1000, 500]);
  assert.equal(result.total_pages, 401);
 });

 it('workflow: probe chạy tay và không gọi bước ghi deal', () => {
  const workflow = readFileSync(new URL('../.github/workflows/lazada-deep-deals.yml', import.meta.url), 'utf8');
  assert.match(workflow, /default: probe/);
  assert.match(workflow, /--probe --probe-stride 200 --limit 100/);
  assert.match(workflow, /if: github\.event\.inputs\.mode != 'probe'/);
 });
});

function makeRawDeal(index, overrides = {}) {
 const itemId = String(1000000 + index);
 const skuId = String(2000000 + index);
 return {
  product_id: itemId,
  domain: 'lazada.vn',
  name: `Tai nghe không dây mẫu ${index}`,
  category: 'Phụ kiện điện tử',
  seller_name: `Cửa hàng chính hãng ${index}`,
  price: 500000,
  discount: 300000,
  currency: 'VND',
  url: `https://www.lazada.vn/products/tai-nghe-i${itemId}-s${skuId}.html?spm=abc`,
  image: `https://img.lazcdn.com/g/p/item-${index}.jpg`,
  update_time: '2026-12-09 14:00:00',
  ...overrides
 };
}

function jsonResponse(body, {status = 200, headers = {'content-type': 'application/json'}} = {}) {
 return {
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
 };
}

describe('parseMoneyVnd & parseDeclaredDiscountPct', () => {
 it('nhận đúng giá trị VND hợp lệ và từ chối giá trị lỗi', () => {
  assert.equal(parseMoneyVnd(250000), 250000);
  assert.equal(parseMoneyVnd('250000.0'), 250000);
  assert.equal(parseMoneyVnd('250000 VND'), 250000);
  assert.equal(parseMoneyVnd(0), null);
  assert.equal(parseMoneyVnd(-50000), null);
  assert.equal(parseMoneyVnd('100 USD'), null);
  assert.equal(parseMoneyVnd(''), null);
  assert.equal(parseMoneyVnd(null), null);
  assert.equal(parseMoneyVnd(undefined), null);
 });

 it('chuẩn hóa % sàn khai hợp lệ và gắn cờ lỗi với dữ liệu sai', () => {
  assert.deepEqual(parseDeclaredDiscountPct({discount_rate: 40}), {present: true, valid: true, value: 40});
  assert.deepEqual(parseDeclaredDiscountPct({discount_rate: 0.4}), {present: true, valid: true, value: 40});
  assert.deepEqual(parseDeclaredDiscountPct({discount_percent: '40%'}), {present: true, valid: true, value: 40});
  assert.deepEqual(parseDeclaredDiscountPct({discount_pct: '-35%'}), {present: true, valid: true, value: 35});
  assert.deepEqual(parseDeclaredDiscountPct({discount_rate: -35}), {present: true, valid: false, value: null});
  assert.deepEqual(parseDeclaredDiscountPct({discount_rate: 150}), {present: true, valid: false, value: null});
  assert.deepEqual(parseDeclaredDiscountPct({discount_rate: 'abc'}), {present: true, valid: false, value: null});
  assert.deepEqual(parseDeclaredDiscountPct({price: 500000, discount: 300000}), {present: false, valid: true, value: null});
 });
});

describe('evaluateDealPricing — dương, âm, biên và chống giá gạch giả', () => {
 it('ca dương: tính đúng % giảm từ cặp price/discount và cặp original_price/sale_price', () => {
  const r1 = evaluateDealPricing({price: 500000, discount: 300000});
  assert.equal(r1.ok, true);
  assert.equal(r1.listPrice, 500000);
  assert.equal(r1.salePrice, 300000);
  assert.equal(r1.discountVnd, 200000);
  assert.equal(r1.discountPct, 40);

  const r2 = evaluateDealPricing({original_price: '400000 VND', sale_price: '200000 VND', discount_rate: '50%'});
  assert.equal(r2.ok, true);
  assert.equal(r2.discountPct, 50);

  const r3 = evaluateDealPricing({price: 300000, discount: 200000, discount_rate: 33});
  assert.equal(r3.ok, true);
  assert.equal(r3.discountPct, 33);
 });

 it('ca âm: loại giá gạch giả (giá gốc = giá bán, giá bán > giá gốc, % sàn khai lệch, thiếu giá bán)', () => {
  assert.equal(evaluateDealPricing({price: 500000, discount: 500000}).reason, 'FAKE_STRIKETHROUGH_EQUAL_PRICE');
  assert.equal(evaluateDealPricing({price: 300000, discount: 500000}).reason, 'FAKE_STRIKETHROUGH_SALE_ABOVE_LIST');
  assert.equal(evaluateDealPricing({price: 500000, discount: 0}).reason, 'MISSING_PRICE_PAIR');
  assert.equal(evaluateDealPricing({price: 500000, discount: ''}).reason, 'MISSING_PRICE_PAIR');
  assert.equal(evaluateDealPricing({price: 500000, discount: 350000, discount_rate: 60}).reason, 'FAKE_DISCOUNT_RATE_MISMATCH');
  assert.equal(evaluateDealPricing({price: 500000, discount: 350000, discount_rate: 0}).reason, 'FAKE_DISCOUNT_RATE_MISMATCH');
  assert.equal(evaluateDealPricing({price: 500000, discount: 350000, discount_rate: 'abc'}).reason, 'FAKE_DISCOUNT_RATE_MISMATCH');
  assert.equal(evaluateDealPricing(null).reason, 'ROW_INVALID');
 });

 it('ca biên: ngưỡng chính xác 30%, trần 90% và dung sai % sàn khai đúng 2%', () => {
  const exact30 = evaluateDealPricing({price: 100000, discount: 70000});
  assert.equal(exact30.ok, true);
  assert.equal(exact30.discountPct, 30);

  const justBelow30 = evaluateDealPricing({price: 100000, discount: 70001});
  assert.equal(justBelow30.ok, false);
  assert.equal(justBelow30.reason, 'DISCOUNT_BELOW_THRESHOLD');

  const exact90 = evaluateDealPricing({price: 1000000, discount: 100000});
  assert.equal(exact90.ok, true);
  assert.equal(exact90.discountPct, 90);

  const justAbove90 = evaluateDealPricing({price: 1000000, discount: 99999});
  assert.equal(justAbove90.ok, false);
  assert.equal(justAbove90.reason, 'SUSPECT_EXTREME_DISCOUNT');

  assert.equal(evaluateDealPricing({price: 100000, discount: 60000, discount_rate: 42}).ok, true);
  assert.equal(evaluateDealPricing({price: 100000, discount: 60000, discount_rate: 42.1}).reason, 'FAKE_DISCOUNT_RATE_MISMATCH');
 });
});

describe('normalizeLazadaDealRow & collectLazadaDeepDeals', () => {
 it('chuẩn hóa URL m.lazada.vn, product_id dạng số, tự bọc link affiliate và xuất đúng định dạng record', () => {
  const parsedUrl = normalizeLazadaProductUrl('https://m.lazada.vn/products/ao-i123456-s789012.html?utm_source=test');
  assert.deepEqual(parsedUrl, {
   href: 'https://www.lazada.vn/products/ao-i123456-s789012.html',
   itemId: '123456',
   skuId: '789012'
  });

  const row = makeRawDeal(1, {
   product_id: 1000001,
   url: 'https://m.lazada.vn/products/tai-nghe-i1000001.html?spm=xyz'
  });
  const res = normalizeLazadaDealRow(row, {now: FIXED_NOW, guardRecordImpl: passGuard});
  assert.equal(res.held, undefined);
  assert.equal(res.record.id, 'lazada:1000001');
  assert.equal(res.record.platform, 'lazada');
  assert.equal(res.record.merchant, 'lazada');
  assert.equal(res.record.domain, 'lazada.vn');
  assert.equal(res.record.listPrice, 500000);
  assert.equal(res.record.salePrice, 300000);
  assert.equal(res.record.observedPrice, 300000);
  assert.equal(res.record.discountPct, 40);
  assert.equal(res.record.discount_pct, 40);
  assert.equal(res.record.aff_link, `${LAZADA_AFF_PREFIX}?url=${encodeURIComponent('https://www.lazada.vn/products/tai-nghe-i1000001.html')}`);
  assert.equal(res.record.affiliate_url, res.record.aff_link);
  assert.equal(res.record.publicLinks.source, res.record.aff_link);
 });

 it('từ chối dữ liệu vi phạm bảo vệ sự thật, từ cấm, sai thời gian, sai affiliate hoặc guard chặn', () => {
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {currency: 'USD'}), {now: FIXED_NOW}).held, 'NOT_VND');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {product_id: '9999999'}), {now: FIXED_NOW}).held, 'PRODUCT_IDENTITY_INVALID');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {name: 'Thuốc giảm cân'}), {now: FIXED_NOW}).held, 'EXCLUDED_PRODUCT');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {name: 'Ưu đãi hoa hồng cao'}), {now: FIXED_NOW}).held, 'EXCLUDED_PRODUCT');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {name: '<script>x</script>'}), {now: FIXED_NOW}).held, 'TITLE_OR_CATEGORY_INVALID');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {aff_link: 'https://evil.example/redirect'}), {now: FIXED_NOW}).held, 'AFFILIATE_LINK_INVALID');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {update_time: '2026-02-31 10:00:00'}), {now: FIXED_NOW}).held, 'SOURCE_TIME_INVALID');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {update_time: '2026-12-10T10:00:00Z'}), {now: FIXED_NOW}).held, 'SOURCE_TIME_FUTURE');
  assert.equal(normalizeLazadaDealRow(makeRawDeal(1, {update_time: '2026-12-01T00:00:00Z'}), {now: FIXED_NOW}).held, 'SOURCE_TIME_STALE');
  assert.equal(
   normalizeLazadaDealRow(makeRawDeal(1), {
    now: FIXED_NOW,
    guardRecordImpl: () => ({status: 'HELD', reasons: ['CAMPAIGN_PENDING']})
   }).held,
   'GUARD_CAMPAIGN_PENDING'
  );
 });

 it('an toàn với null/undefined/mảng rỗng, khử trùng lặp và sắp xếp giảm sâu trước', () => {
  assert.deepEqual(collectLazadaDeepDeals(null, {now: FIXED_NOW}).records, []);
  assert.deepEqual(collectLazadaDeepDeals(undefined, {now: FIXED_NOW}).records, []);
  assert.deepEqual(collectLazadaDeepDeals([], {now: FIXED_NOW}).records, []);

  const out = collectLazadaDeepDeals([
   null,
   makeRawDeal(1, {price: 500000, discount: 350000}), // 30%
   makeRawDeal(1, {price: 500000, discount: 250000}), // trung ID
   makeRawDeal(2, {price: 500000, discount: 200000})  // 60%
  ], {now: FIXED_NOW, guardRecordImpl: passGuard});
  assert.equal(out.records.length, 2);
  assert.equal(out.records[0].discountPct, 60);
  assert.equal(out.records[1].discountPct, 30);
  assert.equal(out.heldSummary.ROW_INVALID, 1);
  assert.equal(out.heldSummary.DUPLICATE_PRODUCT, 1);
 });
});

describe('fetchAccessTradePaged — luật 16 lật hết trang theo total', () => {
 it('lật đủ tất cả các trang theo total ngay cả khi server giới hạn kích thước trang nhỏ hơn limit', async () => {
  const seenPages = [];
  const fetchImpl = async (url, init) => {
   assert.equal(init.headers.Authorization, 'token test-secret-token');
   const u = new URL(url);
   const page = Number(u.searchParams.get('page'));
   seenPages.push(page);
   // Request limit=200 nhưng server chỉ trả tối đa 50 dòng/trang với total=120.
   const size = page === 1 ? 50 : (page === 2 ? 50 : (page === 3 ? 20 : 0));
   const start = (page - 1) * 50;
   const data = Array.from({length: size}, (_, i) => makeRawDeal(start + i + 1));
   return jsonResponse({total: 120, data});
  };
  const res = await fetchAccessTradePaged({
   token: 'test-secret-token',
   fetchImpl,
   limit: 200,
   delayMs: 0,
   sleepImpl: noopSleep
  });
  assert.deepEqual(seenPages, [1, 2, 3]);
  assert.equal(res.total, 120);
  assert.equal(res.fetched, 120);
  assert.equal(res.pagesFetched, 3);
  assert.deepEqual(res.warnings, []);
 });

 it('chống lặp vô hạn khi server bỏ qua page, xử lý total=0, retry 429 và fail ngay 401', async () => {
  const repeatRows = [makeRawDeal(1), makeRawDeal(2)];
  const stalled = await fetchAccessTradePaged({
   token: 'tok',
   fetchImpl: async () => jsonResponse({total: 100, data: repeatRows}),
   limit: 2,
   delayMs: 0,
   sleepImpl: noopSleep
  });
  assert.equal(stalled.pagesFetched, 2);
  assert.ok(stalled.warnings.includes('PAGINATION_STALLED'));

  const empty = await fetchAccessTradePaged({
   token: 'tok',
   fetchImpl: async () => jsonResponse({total: 0, data: []}),
   limit: 100,
   delayMs: 0,
   sleepImpl: noopSleep
  });
  assert.equal(empty.fetched, 0);
  assert.equal(empty.pagesFetched, 1);

  let attempts = 0;
  const retried = await fetchAccessTradePaged({
   token: 'tok',
   fetchImpl: async () => {
    attempts++;
    if (attempts === 1) return jsonResponse('rate limit', {status: 429, headers: {'retry-after': '1'}});
    return jsonResponse({total: 1, data: [makeRawDeal(1)]});
   },
   retries: 2,
   delayMs: 0,
   sleepImpl: noopSleep
  });
  assert.equal(attempts, 2);
  assert.equal(retried.fetched, 1);

  let authCalls = 0;
  await assert.rejects(
   () => fetchAccessTradePaged({
    token: 'secret-never-leak',
    fetchImpl: async () => {
     authCalls++;
     return jsonResponse({error: 'unauthorized'}, {status: 401});
    },
    retries: 2,
    delayMs: 0,
    sleepImpl: noopSleep
   }),
   err => {
    assert.equal(err.message, 'ACCESSTRADE_AUTH_FAILED_401');
    assert.ok(!err.message.includes('secret-never-leak'));
    return true;
   }
  );
  assert.equal(authCalls, 1);
 });
});

describe('runLazadaDeepDealsJob — kiểm tra hợp đồng đầu cuối offline', () => {
 it('báo lỗi rõ khi thiếu ACCESSTRADE_TOKEN', async () => {
  await assert.rejects(
   () => runLazadaDeepDealsJob({env: {}, fetchImpl: async () => { throw Error('SHOULD_NOT_FETCH'); }}),
   /ACCESSTRADE_TOKEN_REQUIRED/
  );
 });

 it('lật đủ trang, lọc giá gạch giả, đạt >= 100 deal và ghi atomic đúng định dạng', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lazada-deep-deals-'));
  try {
   const validDeals = Array.from({length: 105}, (_, i) => makeRawDeal(i + 1, {price: 500000, discount: 300000}));
   const fakeDeals = [
    makeRawDeal(501, {price: 500000, discount: 500000}),
    makeRawDeal(502, {price: 300000, discount: 400000}),
    makeRawDeal(503, {price: 500000, discount: 350000, discount_rate: 70}),
    makeRawDeal(504, {price: 500000, discount: 400000})
   ];
   const allRows = [...validDeals, ...fakeDeals];
   const fetchImpl = async url => {
    const u = new URL(url);
    assert.equal(u.searchParams.get('update_from'), '06-12-2026');
    assert.equal(u.searchParams.get('update_to'), '09-12-2026');
    const page = Number(u.searchParams.get('page'));
    const limit = Number(u.searchParams.get('limit'));
    const slice = allRows.slice((page - 1) * limit, page * limit);
    return jsonResponse({total: allRows.length, data: slice});
   };

   const res = await runLazadaDeepDealsJob({
    token: 'gh-secret-token',
    outDir: dir,
    limit: 50,
    minDeals: 100,
    delayMs: 0,
    now: FIXED_NOW,
    fetchImpl,
    sleepImpl: noopSleep,
    guardRecordImpl: passGuard,
    appendPriceHistoryImpl: null
   });

   assert.equal(res.ok, true);
   assert.equal(res.status, 'OK');
   assert.equal(res.pages_fetched, 3);
   assert.equal(res.api_total, 109);
   assert.equal(res.count, 105);
   assert.equal(res.held_summary.FAKE_STRIKETHROUGH_EQUAL_PRICE, 1);
   assert.equal(res.held_summary.FAKE_STRIKETHROUGH_SALE_ABOVE_LIST, 1);
   assert.equal(res.held_summary.FAKE_DISCOUNT_RATE_MISMATCH, 1);
   assert.equal(res.held_summary.DISCOUNT_BELOW_THRESHOLD, 1);

   const savedDaily = JSON.parse(await readFile(join(dir, 'deals-2026-12-09.json'), 'utf8'));
   const savedLatest = JSON.parse(await readFile(join(dir, 'deals-latest.json'), 'utf8'));
   assert.equal(savedDaily.schema, LAZADA_DEALS_SCHEMA);
   assert.equal(savedDaily.count, 105);
   assert.equal(savedDaily.update_from, '06-12-2026');
   assert.equal(savedDaily.update_to, '09-12-2026');
   assert.equal(savedLatest.count, 105);
   assert.ok(savedLatest.records.every(r => r.listPrice > r.salePrice && r.discountPct >= 30));
   assert.ok(!JSON.stringify(savedLatest).toLowerCase().includes('hoa hồng'));
  } finally {
   await rm(dir, {recursive: true, force: true});
  }
 });

 it('top_products: quét theo total với limit 16, tính giảm từ giá nguồn và loại bản ghi thiếu dữ liệu bắt buộc', async () => {
  const pages = [];
  const rows = Array.from({length: 18}, (_, i) => ({
   product_id: String(810000 + i),
   name: `Sản phẩm Lazada ${i}`,
   price: 500000,
   discount: 300000,
   link: `https://www.lazada.vn/products/mau-i${810000 + i}-s${910000 + i}.html`,
   image: `https://img.lazcdn.com/g/p/top-${i}.jpg`,
   aff_link: `https://go.isclix.com/top-${i}`
  }));
  rows[1].discount = 350000; // 30% chính xác, đạt biên.
  rows[2].discount = 350001; // thấp hơn 30%.
  rows[3].image = '';
  rows[4].aff_link = '';
  rows[5].price = null;
  const fetchImpl = async url => {
   const u = new URL(url);
   pages.push(Number(u.searchParams.get('page')));
   assert.equal(u.pathname, '/v1/top_products');
   assert.equal(u.searchParams.get('merchant'), 'lazada');
   assert.equal(u.searchParams.get('date_from'), '09-11-2026');
   assert.equal(u.searchParams.get('date_to'), '09-12-2026');
   assert.equal(u.searchParams.get('limit'), '16');
   const page = Number(u.searchParams.get('page'));
   return jsonResponse({total: rows.length, data: rows.slice((page - 1) * 16, page * 16)});
  };
  const res = await runLazadaDeepDealsJob({
   source: 'top_products', token: 'fixture-token', minDeals: 1, now: FIXED_NOW,
   delayMs: 0, dryRun: true, fetchImpl, sleepImpl: noopSleep,
   guardRecordImpl: passGuard, appendPriceHistoryImpl: null
  });
  assert.deepEqual(pages, [1, 2]);
  assert.equal(res.api_total, 18);
  assert.equal(res.pages_fetched, 2);
  assert.equal(res.count, 14);
  assert.ok(res.records.every(r => r.discountPct >= 30 && r.image && r.aff_link && r.priceSource.source_kind === 'ACCESSTRADE_TOP_PRODUCTS' && r.source_updated_at === null));
  assert.equal(res.records.find(r => r.product_id === '810001').discountPct, 30);
  assert.equal(res.held_summary.DISCOUNT_BELOW_THRESHOLD, 1);
  assert.equal(res.held_summary.IMAGE_REQUIRED, 1);
  assert.equal(res.held_summary.AFFILIATE_LINK_REQUIRED, 1);
  assert.equal(res.held_summary.MISSING_PRICE_PAIR, 1);
 });

 it('top_products: từ chối source lạ và không tạo affiliate khi thiếu aff_link', async () => {
  await assert.rejects(
   () => runLazadaDeepDealsJob({source: 'unknown', token: 'fixture-token', fetchImpl: async () => { throw Error('SHOULD_NOT_FETCH'); }}),
   /LAZADA_SOURCE_INVALID/
  );
  const noAffiliate = normalizeLazadaDealRow(makeRawDeal(77, {aff_link: undefined, affiliate_url: undefined}), {
   now: FIXED_NOW, requireAffiliateLink: true
  });
  assert.equal(noAffiliate.held, 'AFFILIATE_LINK_REQUIRED');
 });

 it('fallback sang /v1/product_feeds CSV mà không rò Authorization header và không ghi file khi 0 deal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lazada-deep-fb-'));
  try {
   let feedHostHadAuth = false;
   const csvText = [
    'product_id,name,original_price,sale_price,currency,url,image_url,updated_at',
    '888001,Chuột không dây Lazada,400000 VND,200000 VND,VND,https://www.lazada.vn/products/chuot-i888001-s999001.html,https://img.lazcdn.com/g/p/c.jpg,2026-12-09T08:00:00Z',
    '888002,Chuột giá gạch giả,400000 VND,400000 VND,VND,https://www.lazada.vn/products/chuot-i888002-s999002.html,https://img.lazcdn.com/g/p/c2.jpg,2026-12-09T08:00:00Z'
   ].join('\n');

   const fetchImpl = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/v1/datafeeds') return jsonResponse({total: 0, data: []});
    if (u.pathname === '/v1/product_feeds') {
     assert.equal(u.searchParams.get('campaign_id'), LAZADA_CAMPAIGN_ID);
     return jsonResponse({
      total: 1,
      data: [{campaign_id: LAZADA_CAMPAIGN_ID, status: 'IN USE', feed_url: 'https://feeds.example.com/lazada.csv'}]
     });
    }
    if (u.hostname === 'feeds.example.com') {
     feedHostHadAuth = Boolean(init?.headers?.Authorization);
     return jsonResponse(csvText, {headers: {'content-type': 'text/csv; charset=utf-8'}});
    }
    throw Error('UNEXPECTED_URL_' + url);
   };

   const res = await runLazadaDeepDealsJob({
    token: 'top-secret',
    outDir: dir,
    minDeals: 1,
    delayMs: 0,
    now: FIXED_NOW,
    fetchImpl,
    sleepImpl: noopSleep,
    guardRecordImpl: passGuard,
    appendPriceHistoryImpl: null
   });
   assert.equal(feedHostHadAuth, false);
   assert.equal(res.status, 'OK');
   assert.equal(res.count, 1);
   assert.equal(res.records[0].id, 'lazada:888001:999001');
   assert.equal(res.records[0].discountPct, 50);
   assert.equal(res.held_summary.FAKE_STRIKETHROUGH_EQUAL_PRICE, 1);

   const zero = await runLazadaDeepDealsJob({
    token: 'top-secret',
    outDir: dir,
    minDeals: 100,
    delayMs: 0,
    now: FIXED_NOW,
    enableProductFeedFallback: false,
    fetchImpl: async () => jsonResponse({total: 1, data: [makeRawDeal(9, {price: 200000, discount: 200000})]}),
    sleepImpl: noopSleep,
    guardRecordImpl: passGuard,
    appendPriceHistoryImpl: null
   });
   assert.equal(zero.ok, false);
   assert.equal(zero.status, 'ZERO_DEALS');
   assert.deepEqual(zero.writtenFiles, []);
  } finally {
   await rm(dir, {recursive: true, force: true});
  }
 });
});

describe('AccessTrade product_id dang <chien dich>_<sku>', () => {
 it('nhan product_id "476_<sku>" khi sku trung url, loai khi sku lech', () => {
  const ok = normalizeLazadaDealRow(makeRawDeal(7, {product_id: '476_2000007'}), {now: FIXED_NOW, guardRecordImpl: passGuard});
  assert.equal(ok.held, undefined);
  assert.ok(ok.record);
  const bad = normalizeLazadaDealRow(makeRawDeal(8, {product_id: '476_9999999'}), {now: FIXED_NOW, guardRecordImpl: passGuard});
  assert.equal(bad.held, 'PRODUCT_IDENTITY_INVALID');
 });
});
describe('AccessTrade Lazada: kho xep cu -> moi', () => {
 it('doc ngay dang dd-mm-yyyyThh:mm:ss theo gio Viet Nam, loai ngay sai', () => {
  assert.equal(parseTimestampMs('15-09-2021T18:20:10'), Date.parse('2021-09-15T18:20:10+07:00'));
  assert.ok(Number.isNaN(parseTimestampMs('31-02-2021T18:20:10')));
 });
 it('fromEnd: doc trang 1 lay total roi lat tu trang cuoi nguoc len trong so trang cho phep', async () => {
  const seen = [];
  const fetchImpl = async url => {
   const page = Number(new URL(url).searchParams.get('page'));
   seen.push(page);
   return jsonResponse({total: 1000, data: Array.from({length: 100}, (_, i) => makeRawDeal(page * 1000 + i))});
  };
  const res = await fetchAccessTradePaged({token: 't', fetchImpl, limit: 100, maxPages: 4, delayMs: 0, sleepImpl: noopSleep, fromEnd: true});
  assert.deepEqual(seen, [1, 10, 9, 8]);
  assert.ok(res.warnings.includes('MAX_PAGES_REACHED'));
 });

 it('khoảng update: mặc định 72 giờ và chuyển ngày theo dd-mm-yyyy, giờ Việt Nam', () => {
  const now = Date.parse('2026-12-10T01:00:00Z'); // 08:00 tại Việt Nam
  assert.deepEqual(buildAccessTradeUpdateRange(now), {update_from: '07-12-2026', update_to: '10-12-2026'});
  assert.deepEqual(buildAccessTradeUpdateRange(now, 2), {update_from: '10-12-2026', update_to: '10-12-2026'});
 });

 it('khoảng update: từ chối số giờ không hợp lệ và nhận CLI dương', () => {
  assert.deepEqual(parseCliArgs(['--updated-within-hours', '36', '--max-runtime-ms', '1200000']), {
   updatedWithinHours: 36, maxRuntimeMs: 1200000
  });
  assert.deepEqual(parseCliArgs(['--source', 'top_products']), {source: 'top_products'});
  for (const hours of ['0', '-1', '1.5', 'NaN']) {
   assert.throws(() => parseCliArgs(['--updated-within-hours', hours]), /LAZADA_DEALS_ARGUMENT_INVALID/);
  }
  assert.throws(() => parseCliArgs(['--max-runtime-ms', '0']), /LAZADA_DEALS_ARGUMENT_INVALID/);
  assert.throws(() => buildAccessTradeUpdateRange(FIXED_NOW, 0), /LAZADA_UPDATE_RANGE_INVALID/);
 });

 it('khoảng update: gửi bộ lọc cho API và lật mọi trang theo total đã lọc', async () => {
  const seen = [];
  const res = await fetchAccessTradePaged({
   token: 't', query: {domain: 'lazada.vn', update_from: '08-12-2026', update_to: '10-12-2026'},
   limit: 2, fromEnd: true, maxPages: 10, delayMs: 0, sleepImpl: noopSleep,
   fetchImpl: async url => {
    const u = new URL(url), page = Number(u.searchParams.get('page'));
    seen.push(page);
    assert.equal(u.searchParams.get('update_from'), '08-12-2026');
    assert.equal(u.searchParams.get('update_to'), '10-12-2026');
    return jsonResponse({total: 5, data: Array.from({length: page < 3 ? 2 : 1}, (_, i) => makeRawDeal(page * 10 + i))});
   }
  });
  assert.deepEqual(seen, [1, 3, 2]);
  assert.equal(res.total, 5);
  assert.equal(res.fetched, 5);
  assert.equal(res.pagesFetched, 3);
 });
});

describe('AccessTrade runtime limit', () => {
 it('dừng giữa các trang, ghi warning và vẫn xuất kết quả đã lấy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lazada-runtime-'));
  try {
   const started = Date.now();
   const res = await runLazadaDeepDealsJob({
    token: 't', outDir: dir, minDeals: 1, limit: 1, maxRuntimeMs: 100, delayMs: 0,
    now: FIXED_NOW, enableProductFeedFallback: false, sleepImpl: noopSleep,
    guardRecordImpl: passGuard, appendPriceHistoryImpl: null,
    fetchImpl: async url => {
     const page = Number(new URL(url).searchParams.get('page'));
     await new Promise(resolve => setTimeout(resolve, 125));
     return jsonResponse({total: 2, data: [makeRawDeal(page)]});
    }
   });
   assert.ok(Date.now() >= started);
   assert.equal(res.pages_fetched, 1);
   assert.ok(res.warnings.includes('MAX_RUNTIME_REACHED'));
   assert.equal(res.writtenFiles.length, 2);
   const saved = JSON.parse(await readFile(res.latestFile, 'utf8'));
   assert.equal(saved.count, 1);
   assert.equal(saved.pages_fetched, 1);
  } finally {
   await rm(dir, {recursive: true, force: true});
  }
 });
});
