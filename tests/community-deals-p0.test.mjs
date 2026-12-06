import test from 'node:test';
import assert from 'node:assert/strict';
import {
 COMMUNITY_SOURCES,
 DEFAULT_MAX_TELEGRAM_REQUESTS,
 DEFAULT_TELEGRAM_DELAY_MS,
 parseVndPrices,
 parseTelegramPublicHtml,
 isFollowableRedirectUrl,
 extractRedirectUrlFromHtml,
 resolveOneProductShortUrl,
 collectCommunitySources
} from '../lib/community-deals.mjs';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const FRESH_ISO = '2026-12-06T11:00:00+00:00';
const STALE_ISO = '2026-12-01T11:00:00+00:00';

function makeTelegramHtml({channel, postId, isoTime = FRESH_ISO, text}) {
 return `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="${channel}/${postId}"><div class="tgme_widget_message_text">${text}</div><a class="tgme_widget_message_date" href="https://t.me/${channel}/${postId}"><time datetime="${isoTime}"></time></a></div></div>`;
}

function makeRssXml({title, link = 'https://voz.vn/t/12345/', pubDate = 'Sun, 06 Dec 2026 11:00:00 GMT'}) {
 return `<?xml version="1.0" encoding="UTF-8"?><rss><channel><item><title>${title}</title><link>${link}</link><pubDate>${pubDate}</pubDate><description>${title}</description></item></channel></rss>`;
}

// --- Nhóm 1: parseVndPrices & arrowLine ---

test('Ca 1 [Dương]: parseVndPrices xóa giá gốc nghìn có dấu chấm và không lọt mảnh 290000', () => {
 assert.deepEqual(parseVndPrices('Giá gốc 1.290.000đ → 590.000đ'), [590000]);
});

test('Ca 2 [Dương]: parseVndPrices xóa giá gốc dạng k mà không ăn qua mũi tên', () => {
 assert.deepEqual(parseVndPrices('Giá gốc 350k → 199k'), [199000]);
});

test('Ca 3 [Biên]: parseVndPrices xử lý -> và => và không coi dải giá 200k-350k là mũi tên', () => {
 assert.deepEqual(parseVndPrices('Giá: 1.290.000đ -> 590.000đ (-54%)'), [590000]);
 assert.deepEqual(parseVndPrices('Giá niêm yết 1,29tr => 590k'), [590000]);
 const rangePrices = parseVndPrices('200k-350k');
 assert.equal(rangePrices[0], 200000);
 assert.ok(rangePrices.includes(200000));
 assert.notDeepEqual(rangePrices, [350000]);
});

test('Ca 4 [Âm]: parseVndPrices chỉ có giá hãng hoặc đầu vào rỗng/null/undefined trả mảng rỗng', () => {
 assert.deepEqual(parseVndPrices('Giá hãng 1.290.000đ, sắp mở bán'), []);
 assert.deepEqual(parseVndPrices(null), []);
 assert.deepEqual(parseVndPrices(undefined), []);
 assert.deepEqual(parseVndPrices(''), []);
});

test('Ca biên soát [parseVndPrices]: từ đệm còn/chỉ còn/giảm còn, số trơn 590000đ, triệu 3 số lẻ và tổ hợp Giá gốc: khoảng', () => {
 assert.deepEqual(parseVndPrices('1.290.000đ → còn 590.000đ'), [590000]);
 assert.deepEqual(parseVndPrices('1.290.000đ → chỉ còn 590.000đ'), [590000]);
 assert.deepEqual(parseVndPrices('1.290.000đ → giảm còn 590k'), [590000]);
 assert.deepEqual(parseVndPrices('Giá gốc 590000đ → 299000đ'), [299000]);
 assert.deepEqual(parseVndPrices('590000đ → 299000đ'), [299000]);
 assert.deepEqual(parseVndPrices('Giá gốc: khoảng 1tr290 → 590k'), [590000]);
 assert.deepEqual(parseVndPrices('Giá niêm yết: tầm 1.290tr => 590k'), [590000]);
});

test('Ca biên soát [arrowLine]: giữ giá trước mũi tên làm original_price_vnd, vế sau làm price_vnd và loại nếu thiếu giá bán', () => {
 const html1 = makeTelegramHtml({
  channel: 'hoisanma1',
  postId: 101,
  text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 1.290.000đ → 590.000đ (-54%)'
 });
 const m1 = parseTelegramPublicHtml(html1, 'https://t.me/s/hoisanma1', {now: NOW});
 assert.equal(m1.length, 1);
 assert.equal(m1[0].price_vnd, 590000);
 assert.equal(m1[0].original_price_vnd, 1290000);

 const html2 = makeTelegramHtml({
  channel: 'hoisanma1',
  postId: 102,
  text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá gốc: 1.290.000đ → chỉ còn 590.000đ'
 });
 const m2 = parseTelegramPublicHtml(html2, 'https://t.me/s/hoisanma1', {now: NOW});
 assert.equal(m2.length, 1);
 assert.equal(m2[0].price_vnd, 590000);
 assert.equal(m2[0].original_price_vnd, 1290000);

 const html3 = makeTelegramHtml({
  channel: 'hoisanma1',
  postId: 103,
  text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 590000đ -> giảm còn 299000đ'
 });
 const m3 = parseTelegramPublicHtml(html3, 'https://t.me/s/hoisanma1', {now: NOW});
 assert.equal(m3.length, 1);
 assert.equal(m3[0].price_vnd, 299000);
 assert.equal(m3[0].original_price_vnd, 590000);

 const htmlNoSale = makeTelegramHtml({
  channel: 'hoisanma1',
  postId: 104,
  text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 1.290.000đ → sắp mở bán'
 });
 const mNoSale = parseTelegramPublicHtml(htmlNoSale, 'https://t.me/s/hoisanma1', {now: NOW});
 assert.equal(mNoSale.length, 0);
});

// --- Nhóm 2: Redirect HTML 200 & resolveOneProductShortUrl ---

test('Ca 5 [Dương]: bỏ qua canonical trang chủ, theo script window.location.replace qua isFollowableRedirectUrl ra shopee:1_2', async () => {
 const html = '<html><head><link rel="canonical" href="https://nghien.co/"><script>window.location.replace(\'https://shopee.vn/universal-link/product/1/2\')</script></head><body></body></html>';
 const extracted = extractRedirectUrlFromHtml(html, 'https://nghien.co/abc');
 assert.equal(extracted, 'https://shopee.vn/universal-link/product/1/2');
 assert.equal(isFollowableRedirectUrl(extracted), true);

 const calls = [];
 const resolved = await resolveOneProductShortUrl('https://nghien.co/abc', {
  fetchImpl: async url => {
   calls.push(url);
   if (url === 'https://nghien.co/abc') {
    return {status: 200, headers: {'content-type': 'text/html; charset=utf-8'}, text: async () => html};
   }
   if (url === 'https://shopee.vn/universal-link/product/1/2') {
    return {status: 302, headers: {location: 'https://shopee.vn/product/1/2'}};
   }
   throw new Error(`Unexpected fetch: ${url}`);
  }
 });
 assert.equal(resolved?.canonical_key, 'shopee:1_2');
 assert.equal(calls.length, 2);
});

test('Ca 6 [Âm]: HTML 200 chỉ có thẻ a trong body và JSON-LD link Lazada phải trả null', async () => {
 const html = '<html><head><script type="application/ld+json">{"url":"https://www.lazada.vn/products/demo-i12345.html"}</script></head><body><a href="https://shopee.vn/product/99/88">Mua ngay</a></body></html>';
 assert.equal(extractRedirectUrlFromHtml(html, 'https://nghien.co/only-body'), null);
 const resolved = await resolveOneProductShortUrl('https://nghien.co/only-body', {
  fetchImpl: async () => ({status: 200, headers: {'content-type': 'text/html'}, text: async () => html})
 });
 assert.equal(resolved, null);
});

test('Ca 7 [Biên]: link canonical 2 thứ tự thuộc tính ra shopee:10_20 và dừng ngay; chặn trang chủ, javascript: và vòng lặp A->B->A', async () => {
 const html1 = '<html><head><link rel="canonical" href="https://shopee.vn/product/10/20"></head></html>';
 let fetchCount = 0;
 const res1 = await resolveOneProductShortUrl('https://nghien.co/p10', {
  fetchImpl: async () => {
   fetchCount += 1;
   return {status: 200, text: async () => html1};
  }
 });
 assert.equal(res1?.canonical_key, 'shopee:10_20');
 assert.equal(fetchCount, 1);

 const htmlReversed = '<html><head><link href="https://shopee.vn/product/10/20" rel="canonical"></head></html>';
 assert.equal(extractRedirectUrlFromHtml(htmlReversed, 'https://nghien.co/p10'), 'https://shopee.vn/product/10/20');

 assert.equal(extractRedirectUrlFromHtml('<link rel="canonical" href="https://nghien.co/">', 'https://nghien.co/p10'), null);
 assert.equal(extractRedirectUrlFromHtml('<script>location.href = "javascript:alert(1)"</script>', 'https://nghien.co/p10'), null);

 let loopCalls = 0;
 const loopRes = await resolveOneProductShortUrl('https://nghien.co/a', {
  maxHops: 4,
  fetchImpl: async url => {
   loopCalls += 1;
   if (url === 'https://nghien.co/a') return {status: 302, headers: {location: 'https://nghien.co/b'}};
   if (url === 'https://nghien.co/b') return {status: 302, headers: {location: 'https://nghien.co/a'}};
   return {status: 404};
  }
 });
 assert.equal(loopRes, null);
 assert.equal(loopCalls, 2);

 let chainCalls = 0;
 const chainRes = await resolveOneProductShortUrl('https://nghien.co/h0', {
  maxHops: 10,
  fetchImpl: async () => {
   chainCalls += 1;
   return {status: 302, headers: {location: `https://nghien.co/h${chainCalls}`}};
  }
 });
 assert.equal(chainRes, null);
 assert.equal(chainCalls, 4);
});

test('Ca biên soát [redirect]: meta refresh có ngoặc/đảo thuộc tính/chặn trang chủ/ngoài allowlist; location = nội tuyến vs script src và comment JS', async () => {
 const metaQuoted = '<meta http-equiv="refresh" content="0; url=\'https://shopee.vn/product/10/20\'">';
 assert.equal(extractRedirectUrlFromHtml(metaQuoted, 'https://nghien.co/m1'), 'https://shopee.vn/product/10/20');

 const metaReversed = '<meta content="0; url=&quot;https://shopee.vn/product/10/20&quot;" http-equiv="Refresh">';
 assert.equal(extractRedirectUrlFromHtml(metaReversed, 'https://nghien.co/m2'), 'https://shopee.vn/product/10/20');

 const metaHome = '<meta http-equiv="refresh" content="0; url=https://nghien.co/">';
 assert.equal(extractRedirectUrlFromHtml(metaHome, 'https://nghien.co/m3'), null);

 const metaEvil = '<meta http-equiv="refresh" content="0; url=https://evil.example/shopee.vn/product/10/20">';
 assert.equal(extractRedirectUrlFromHtml(metaEvil, 'https://nghien.co/m4'), null);

 const inlineAssign = '<script>location = \'https://shopee.vn/product/10/20\';</script>';
 assert.equal(extractRedirectUrlFromHtml(inlineAssign, 'https://nghien.co/j1'), 'https://shopee.vn/product/10/20');

 const externalScript = '<script src="https://cdn.example/redir.js">location = \'https://shopee.vn/product/10/20\';</script>';
 assert.equal(extractRedirectUrlFromHtml(externalScript, 'https://nghien.co/j2'), null);

 const commentedJs = '<script>/* location = "https://shopee.vn/product/99/99"; */\n// location.href = "https://shopee.vn/product/88/88"\nlocation = "https://shopee.vn/product/10/20";</script>';
 assert.equal(extractRedirectUrlFromHtml(commentedJs, 'https://nghien.co/j3'), 'https://shopee.vn/product/10/20');

 const onlyCommentJs = '<script>/* location = "https://shopee.vn/product/99/99"; */</script>';
 assert.equal(extractRedirectUrlFromHtml(onlyCommentJs, 'https://nghien.co/j4'), null);

 const nonHtmlRes = await resolveOneProductShortUrl('https://nghien.co/json', {
  fetchImpl: async () => ({
   status: 200,
   headers: {'content-type': 'application/json'},
   text: async () => '<script>location = "https://shopee.vn/product/10/20"</script>'
  })
 });
 assert.equal(nonHtmlRes, null);
});

// --- Nhóm 3: Telegram budget, sequential execution, circuit breaker & pacing ---

test('Ca 8 [Dương]: COMMUNITY_SOURCES giữ tổng maxPages <= 50; maxTelegramRequests = 5 chặn đúng 5 request tuần tự, không gắn blocked và chuẩn hóa <= 0', async () => {
 const tgBuiltIn = COMMUNITY_SOURCES.filter(s => s.kind === 'telegram');
 assert.equal(tgBuiltIn.length, 10);
 for (const s of tgBuiltIn) {
  assert.ok(s.maxPages <= 6, `${s.id} vượt trần 6 trang`);
 }
 const builtInTotal = tgBuiltIn.reduce((sum, s) => sum + s.maxPages, 0);
 assert.ok(builtInTotal <= DEFAULT_MAX_TELEGRAM_REQUESTS, `Tổng maxPages ${builtInTotal} > 50`);

 const tenChannelsTotal84 = Array.from({length: 10}, (_, i) => ({
  id: `tg-${i + 1}`,
  host: `t.me/ch${i + 1}`,
  source_kind: 'telegram',
  kind: 'telegram',
  url: `https://t.me/s/ch${i + 1}`,
  maxPages: i < 4 ? 9 : 8
 }));
 assert.equal(tenChannelsTotal84.reduce((a, b) => a + b.maxPages, 0), 84);

 let tgCalls = 0;
 let inFlight = 0;
 let maxConcurrent = 0;
 const sleeps = [];
 const result = await collectCommunitySources(tenChannelsTotal84, {
  now: NOW,
  maxTelegramRequests: 5,
  telegramDelayMs: DEFAULT_TELEGRAM_DELAY_MS,
  sleepImpl: async ms => { sleeps.push(ms); },
  fetchImpl: async url => {
   tgCalls += 1;
   inFlight += 1;
   maxConcurrent = Math.max(maxConcurrent, inFlight);
   await Promise.resolve();
   inFlight -= 1;
   const chM = url.match(/t\.me\/s\/([^?]+)/);
   const beforeM = url.match(/before=(\d+)/);
   const nextId = beforeM ? Number(beforeM[1]) - 10 : 100;
   return {
    status: 200,
    text: async () => makeTelegramHtml({
     channel: chM[1],
     postId: nextId,
     text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 1.290.000đ → 590.000đ'
    })
   };
  }
 });

 assert.equal(tgCalls, 5);
 assert.equal(result.telegramRequestsUsed, 5);
 assert.equal(result.telegramBudgetExhausted, true);
 assert.equal(result.blockedSources.length, 0);
 assert.equal(result.mentions.length, 5);
 assert.equal(sleeps.length, 4);
 assert.equal(maxConcurrent, 1);

 // maxTelegramRequests <= 0 phải coi như mặc định 50 (không tắt về 0)
 let callsZero = 0;
 const resZero = await collectCommunitySources(tenChannelsTotal84, {
  now: NOW,
  maxTelegramRequests: 0,
  telegramDelayMs: 0,
  fetchImpl: async url => {
   callsZero += 1;
   const chM = url.match(/t\.me\/s\/([^?]+)/);
   const beforeM = url.match(/before=(\d+)/);
   const nextId = beforeM ? Number(beforeM[1]) - 1 : 200;
   return {
    status: 200,
    text: async () => makeTelegramHtml({channel: chM[1], postId: nextId, text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 590k → 299k'})
   };
  }
 });
 assert.equal(callsZero, DEFAULT_MAX_TELEGRAM_REQUESTS);
 assert.equal(resZero.telegramRequestsUsed, DEFAULT_MAX_TELEGRAM_REQUESTS);

 let callsNeg = 0;
 await collectCommunitySources(tenChannelsTotal84.slice(0, 1), {
  now: NOW,
  maxTelegramRequests: -3,
  telegramDelayMs: 0,
  fetchImpl: async () => {
   callsNeg += 1;
   return {
    status: 200,
    text: async () => makeTelegramHtml({channel: 'ch1', postId: 10, isoTime: STALE_ISO, text: 'old'})
   };
  }
 });
 assert.equal(callsNeg, 1);
});

test('Ca 9 [Âm]: Telegram 429/403 bật cầu dao, cắt toàn bộ kênh còn lại, không gọi sleepImpl thừa và vẫn chạy nguồn RSS/forum', async () => {
 const sources = [
  ...Array.from({length: 10}, (_, i) => ({
   id: `tg-${i + 1}`,
   host: `t.me/ch${i + 1}`,
   source_kind: 'telegram',
   kind: 'telegram',
   url: `https://t.me/s/ch${i + 1}`,
   maxPages: 3
  })),
  {id: 'voz-rss', host: 'voz.vn', source_kind: 'forum', kind: 'rss', url: 'https://voz.vn/forums/-/index.rss'}
 ];

 const tgFetched = [];
 const rssFetched = [];
 const sleeps = [];
 const res429 = await collectCommunitySources(sources, {
  now: NOW,
  maxTelegramRequests: 50,
  telegramDelayMs: 350,
  sleepImpl: async ms => { sleeps.push(ms); },
  fetchImpl: async url => {
   if (url.includes('t.me/s/')) {
    tgFetched.push(url);
    if (url === 'https://t.me/s/ch1') {
     return {
      status: 200,
      text: async () => makeTelegramHtml({
       channel: 'ch1',
       postId: 50,
       text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 1.290.000đ → 590.000đ'
      })
     };
    }
    if (url === 'https://t.me/s/ch1?before=50') {
     return {status: 429, text: async () => 'Too Many Requests'};
    }
    throw new Error(`Không được gọi thêm kênh Telegram sau 429: ${url}`);
   }
   rssFetched.push(url);
   return {
    status: 200,
    text: async () => makeRssXml({title: 'Baseus Hub Portaljoy 13 cổng giá 590.000đ'})
   };
  }
 });

 assert.deepEqual(tgFetched, ['https://t.me/s/ch1', 'https://t.me/s/ch1?before=50']);
 assert.equal(sleeps.length, 1);
 assert.equal(res429.telegramCircuitOpen, true);
 assert.equal(res429.blockedSources.length, 1);
 assert.equal(res429.blockedSources[0].status, 429);
 assert.equal(rssFetched.length, 1);
 assert.equal(res429.mentions.length, 2);

 // Kiểm thêm cầu dao 403 ngay ở request đầu tiên: 0 lần gọi sleepImpl
 const sleeps403 = [];
 let tgCalls403 = 0;
 const res403 = await collectCommunitySources(sources.slice(0, 3), {
  now: NOW,
  telegramDelayMs: 350,
  sleepImpl: async ms => { sleeps403.push(ms); },
  fetchImpl: async () => {
   tgCalls403 += 1;
   return {status: 403, text: async () => 'Forbidden'};
  }
 });
 assert.equal(tgCalls403, 1);
 assert.equal(sleeps403.length, 0);
 assert.equal(res403.telegramCircuitOpen, true);
 assert.equal(res403.blockedSources[0].status, 403);
});

test('Ca 10 [Biên]: pacing Telegram gọi sleepImpl cả lúc chuyển kênh #1->#2 lẫn giữa trang 1->2 kênh #2', async () => {
 const sources = [
  {id: 'tg-1', host: 't.me/ch1', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/ch1', maxPages: 3},
  {id: 'tg-2', host: 't.me/ch2', source_kind: 'telegram', kind: 'telegram', url: 'https://t.me/s/ch2', maxPages: 2}
 ];

 const trace = [];
 const res = await collectCommunitySources(sources, {
  now: NOW,
  telegramDelayMs: 350,
  sleepImpl: async ms => { trace.push(`sleep:${ms}`); },
  fetchImpl: async url => {
   trace.push(`fetch:${url}`);
   if (url === 'https://t.me/s/ch1') {
    return {
     status: 200,
     text: async () => makeTelegramHtml({channel: 'ch1', postId: 90, isoTime: STALE_ISO, text: 'Tin cũ'})
    };
   }
   if (url === 'https://t.me/s/ch2') {
    return {
     status: 200,
     text: async () => makeTelegramHtml({channel: 'ch2', postId: 80, isoTime: FRESH_ISO, text: '🔥 Hub Baseus Portaljoy 13 cổng<br>Giá: 1.290.000đ → 590.000đ'})
    };
   }
   return {
    status: 200,
    text: async () => makeTelegramHtml({channel: 'ch2', postId: 70, isoTime: STALE_ISO, text: 'Trang 2 cũ'})
   };
  }
 });

 assert.equal(res.telegramRequestsUsed, 3);
 assert.deepEqual(trace, [
  'fetch:https://t.me/s/ch1',
  'sleep:350',
  'fetch:https://t.me/s/ch2',
  'sleep:350',
  'fetch:https://t.me/s/ch2?before=80'
 ]);
});
