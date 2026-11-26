import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import permissions from '../../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord, affiliateTracking, affiliateHopAllowed, redirectResultPass, campaignBrowserPass} from '../../lib/truth-and-affiliate-guard.mjs';
import {affiliateRedirect} from '../../lib/affiliate-routes.mjs';
import {DEEPLINK_CHANNELS} from '../../lib/deeplink-factory.mjs';
import {traceAffiliate} from '../../scripts/redirect-evidence.mjs';

const require = createRequire(import.meta.url);
const {measurePath, measurePurchase, summarize} = require('../../scripts/do-duong-mua.cjs');

// Chặn mọi gọi mạng thật trong bài test hợp đồng ngoại tuyến.
globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };

const PUB = permissions.publisherId;
const PLATFORMS = ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'];

function buildPlatformSpec(channel) {
 const ch = permissions.channels[channel];
 if (channel === 'shopee') {
  const sourceUrl = 'https://shopee.vn/product/18358096/27318977111';
  const startUrl = `https://go.isclix.com/deep_link/${PUB}/${ch.campaignId}?url=${encodeURIComponent(sourceUrl)}`;
  const v2Url = `https://go.isclix.com/deep_link/v2/322/${PUB}?url=${encodeURIComponent(sourceUrl)}`;
  const clickUrl = 'https://click.accesstrade.vn/adv.php?url=fixture';
  const shortUrl = 'https://s.shopee.vn/an_redir?sub_id=fixture';
  const finalUrl = `https://shopee.vn/opaanlp/18358096/27318977111?__mobile__=1&mmp_pid=${ch.clickPid}&uls_trackid=af02fixture576q`;
  return {
   channel,
   domain: ch.domain,
   allowedHosts: ['shopee.vn'],
   sourceUrl,
   startUrl,
   finalMerchantUrl: finalUrl,
   hopUrls: [startUrl, v2Url, clickUrl, shortUrl, finalUrl],
   destinationUrl: null,
   hopMs: [20, 40, 80, 70, 120]
  };
 }
 if (channel === 'lazada') {
  const sourceUrl = 'https://www.lazada.vn/products/san-pham-fixture-i123456789-s987654321.html';
  const startUrl = `https://go.isclix.com/deep_link/${PUB}/${ch.campaignId}?url=${encodeURIComponent(sourceUrl)}`;
  const clickUrl = 'https://click.accesstrade.vn/adv.php?url=fixture';
  const finalUrl = `${sourceUrl}?af_siteid=${PUB}`;
  return {
   channel,
   domain: ch.domain,
   allowedHosts: ['lazada.vn', 'www.lazada.vn'],
   sourceUrl,
   startUrl,
   finalMerchantUrl: finalUrl,
   hopUrls: [startUrl, clickUrl, finalUrl],
   destinationUrl: null,
   hopMs: [20, 90, 140]
  };
 }
 if (channel === 'tiktokshop') {
  const sourceUrl = 'https://shop.tiktok.com/view/product/1735575053963528024?region=VN&local=vi';
  const startUrl = `https://go.isclix.com/deep_link/${PUB}/${ch.campaignId}?url=${encodeURIComponent(sourceUrl)}`;
  const v2Url = `https://go.isclix.com/deep_link/v2/3501/${PUB}?url=${encodeURIComponent(sourceUrl)}`;
  const clickUrl = 'https://click.accesstrade.vn/adv.php?url=fixture';
  const destinationUrl = `${sourceUrl}&utm_source=accesstrade&aff_sid=Af02FixtureTikTokSid1234567890abcd`;
  return {
   channel,
   domain: ch.domain,
   allowedHosts: ['shop.tiktok.com'],
   sourceUrl,
   startUrl,
   finalMerchantUrl: destinationUrl,
   hopUrls: [startUrl, v2Url, clickUrl],
   destinationUrl,
   hopMs: [20, 60, 110]
  };
 }
 if (channel === 'tiki') {
  const sourceUrl = 'https://tiki.vn/sach-fixture-p415822.html?spid=118954';
  const startUrl = `https://go.isclix.com/deep_link/${PUB}/${ch.campaignId}?url=${encodeURIComponent(sourceUrl)}`;
  const clickUrl = 'https://click.accesstrade.vn/adv.php?url=fixture';
  const shortUrl = 'https://ti.ki/add/AF02FIX';
  const finalUrl = `${sourceUrl}&af_siteid=${PUB}`;
  return {
   channel,
   domain: ch.domain,
   allowedHosts: ['tiki.vn', 'www.tiki.vn'],
   sourceUrl,
   startUrl,
   finalMerchantUrl: finalUrl,
   hopUrls: [startUrl, clickUrl, shortUrl, finalUrl],
   destinationUrl: null,
   hopMs: [20, 70, 60, 120]
  };
 }
 const sourceUrl = 'https://cellphones.com.vn/dien-thoai-fixture.html';
 const startUrl = `https://go.isclix.com/deep_link/${PUB}/${ch.campaignId}?url=${encodeURIComponent(sourceUrl)}`;
 const clickUrl = 'https://click.accesstrade.vn/adv.php?url=fixture';
 const finalUrl = `${sourceUrl}?af_siteid=${PUB}`;
 return {
  channel,
  domain: ch.domain,
  allowedHosts: ['cellphones.com.vn', 'www.cellphones.com.vn'],
  sourceUrl,
  startUrl,
  finalMerchantUrl: finalUrl,
  hopUrls: [startUrl, clickUrl, finalUrl],
  destinationUrl: null,
  hopMs: [20, 80, 120]
 };
}

function createChainTransport(spec, {hopMs = spec.hopMs, overrides = new Map(), defaultFinal = {}} = {}) {
 let totalMs = 0;
 const requested = [];
 const map = new Map();
 for (let i = 0; i < spec.hopUrls.length; i++) {
  const url = spec.hopUrls[i];
  const isLast = i === spec.hopUrls.length - 1;
  const baseResponse = isLast
   ? {
      status: 200,
      headers: {location: null, 'content-type': 'text/html; charset=utf-8'},
      page_check: 'URL_REACHED',
      ...(spec.destinationUrl ? {destination_url: spec.destinationUrl} : {}),
      ...defaultFinal
     }
   : {
      status: 302,
      headers: {location: spec.hopUrls[i + 1]}
     };
  map.set(url, {response: overrides.has(url) ? overrides.get(url) : baseResponse, ms: hopMs[i] ?? 50});
 }
 const http = {
  async get(url) {
   requested.push(url);
   const entry = map.get(url);
   if (!entry) throw Error('UNEXPECTED_URL:' + url);
   totalMs += entry.ms;
   return typeof entry.response === 'function' ? entry.response(url) : structuredClone(entry.response);
  }
 };
 return {http, requested, getTotalMs: () => totalMs};
}

function hasAffiliateEvidenceOnLanding(spec, traced) {
 const landing = traced.destination_url ?? traced.final_url;
 if (!landing) return false;
 if (spec.channel === 'tiktokshop') {
  const parsed = new URL(landing);
  return parsed.searchParams.get('utm_source') === 'accesstrade' &&
   /^[A-Za-z0-9]{20,100}$/.test(parsed.searchParams.get('aff_sid') ?? '');
 }
 if (spec.channel === 'shopee') {
  const parsed = new URL(landing);
  return parsed.searchParams.get('mmp_pid') === permissions.channels.shopee.clickPid &&
   Boolean(parsed.searchParams.get('uls_trackid')?.trim()) &&
   affiliateTracking(landing, permissions).found;
 }
 if (traced.destination_url) {
  const parsed = new URL(landing);
  if (spec.channel === 'cellphones' &&
      parsed.searchParams.get('utm_source') === 'accesstrade' &&
      parsed.searchParams.get('utm_medium') === 'aff') return true;
  if (spec.channel === 'tiki' &&
      parsed.searchParams.get('utm_source') === 'accesstrade' &&
      parsed.searchParams.get('utm_medium') === 'tiki-aff') return true;
 }
 return affiliateTracking(landing, permissions).found;
}

async function runAf02Chain(spec, {goMs = 25, goOverride, hopMs, overrides, defaultFinal} = {}) {
 const goHop = goOverride ?? affiliateRedirect(spec.startUrl);
 const transport = createChainTransport(spec, {hopMs, overrides, defaultFinal});
 const record = {platform: spec.channel, product_url: spec.sourceUrl, aff_link: spec.startUrl};
 const traced = await traceAffiliate(record, {http: transport.http});
 const totalMs = goMs + transport.getTotalMs();
 return {spec, goHop, traced, totalMs, requested: transport.requested};
}

function assertAf02Contract(outcome) {
 const {spec, goHop, traced, totalMs} = outcome;
 if (!goHop || goHop.status !== 302 || goHop.headers?.Location !== spec.startUrl) {
  throw Error('AF02_GO_STATUS_NOT_302');
 }
 if (!traced || traced.status !== 'PASS' ||
     !redirectResultPass(traced, spec.channel, permissions, {product_url: spec.sourceUrl, aff_link: spec.startUrl})) {
  throw Error('AF02_REDIRECT_PASS_REQUIRED:' + (traced?.reason ?? 'UNKNOWN'));
 }
 if (traced.http_status !== 200 || traced.page_check !== 'URL_REACHED') {
  throw Error('AF02_FINAL_HTTP_NOT_200');
 }
 const landingUrl = traced.destination_url ?? traced.final_url;
 let landingHost = null;
 try { landingHost = new URL(landingUrl).hostname; } catch { landingHost = null; }
 if (!landingHost || !spec.allowedHosts.includes(landingHost)) {
  throw Error('AF02_MERCHANT_HOST_MISMATCH');
 }
 if (!hasAffiliateEvidenceOnLanding(spec, traced)) {
  throw Error('AF02_AFFILIATE_PARAM_MISSING');
 }
 if (!Number.isFinite(totalMs) || totalMs < 0 || totalMs >= 3000) {
  throw Error('AF02_LATENCY_EXCEEDED');
 }
 return true;
}

function createDoDuongMuaGet(spec, {hopMs = [0.02, 0.08, 0.06, 0.12], finalHtml = '<title>Sản phẩm mẫu</title>', finalStatus = 200, contentType = 'text/html', overrides = new Map()} = {}) {
 const map = new Map();
 const goUrl = `https://jayt43.com/go/snapshot-af02-${spec.channel}`;
 const allUrls = [goUrl, ...spec.hopUrls];
 for (let i = 0; i < allUrls.length; i++) {
  const url = allUrls[i];
  const isLast = i === allUrls.length - 1;
  if (overrides.has(url)) {
   map.set(url, overrides.get(url));
  } else if (isLast) {
   map.set(url, {status: finalStatus, seconds: hopMs[i] ?? 0.12, location: null, content_type: contentType, html: finalHtml});
  } else {
   map.set(url, {status: 302, seconds: hopMs[i] ?? 0.05, location: allUrls[i + 1], content_type: 'text/html', html: ''});
  }
 }
 return {goUrl, map, get: async url => {
  const entry = map.get(url);
  if (!entry) throw Error('UNEXPECTED_PATH_URL:' + url);
  return structuredClone(entry);
 }};
}

test('AF-02 dương: đủ 5 sàn qua /go/ -> 302 -> đích host sàn giữ tham số affiliate <3000ms', async () => {
 assert.deepEqual(new Set(PLATFORMS), new Set(DEEPLINK_CHANNELS));
 for (const channel of PLATFORMS) {
  const spec = buildPlatformSpec(channel);
  const outcome = await runAf02Chain(spec);
  assert.equal(redirectResultPass(outcome.traced, channel, permissions, {product_url: spec.sourceUrl, aff_link: spec.startUrl}), true, channel);
  assert.deepEqual(outcome.requested, spec.hopUrls, channel);
  assert.equal(assertAf02Contract(outcome), true, channel);
  assert.equal(outcome.goHop.status, 302, channel);
  assert.equal(outcome.goHop.headers['Cache-Control'], 'no-store', channel);
  assert.equal(outcome.goHop.headers['Referrer-Policy'], 'no-referrer', channel);
  assert.equal(outcome.traced.steps[0].status, 302, channel);
  assert.equal(outcome.traced.http_status, 200, channel);
  assert.ok(outcome.totalMs < 3000, `${channel} totalMs=${outcome.totalMs}`);
 }

 // Kiểm thêm nhánh đặc thù: CellphoneS meta-refresh tại click.accesstrade.vn/internal_cl.php và LazAffiliate campaignBrowserPass.
 const cpSpec = buildPlatformSpec('cellphones');
 const cpClick = 'https://click.accesstrade.vn/internal_cl.php?at_source=deep_link';
 const cpDest = `${cpSpec.sourceUrl}?utm_source=accesstrade&utm_medium=aff&atnct1=af02`;
 const cpOutcome = await runAf02Chain({...cpSpec, hopUrls: [cpSpec.startUrl, cpClick], destinationUrl: cpDest, hopMs: [20, 90]});
 assert.equal(assertAf02Contract(cpOutcome), true);

 const lazNow = Date.parse('2026-11-24T10:00:00Z');
 const lazStart = 'https://s.lazada.vn/s.Af02Fix';
 const lazFinal = 'https://pages.lazada.vn/wow/gcp/route/lazada/vn/upr_1000345_lazada/channel/vn?hybrid=1&exlaz=e_af02FixtureToken123';
 const lazTrace = {mode: 'BROWSER', fixtureOnly: false, start_url: lazStart, steps: [lazStart, lazFinal], final_url: lazFinal, checked_at: '2026-11-24T09:45:00Z'};
 const lazCard = {affiliate_url: lazStart, affiliateEvidence: {provider: 'LAZAFFILIATE', memberId: permissions.channels.lazaffiliate.memberId, issuedLink: lazStart}};
 assert.deepEqual(
  campaignBrowserPass(lazCard, {now: lazNow, issuedLinks: new Set([lazStart]), traces: new Map([[lazStart, lazTrace]])}),
  {status: 'PASS', reason: null, link: lazStart}
 );
});

for (const channel of PLATFORMS) {
 test(`AF-02 redirectResultPass ${channel}: bằng chứng PASS bị sửa 404 hoặc mất tracking -> false`, async () => {
  const spec = buildPlatformSpec(channel);
  const {traced} = await runAf02Chain(spec);
  const expected = {product_url: spec.sourceUrl, aff_link: spec.startUrl};
  assert.equal(redirectResultPass(traced, channel, permissions, expected), true);

  const notFound = structuredClone(traced);
  notFound.http_status = 404;
  notFound.steps.at(-1).status = 404;
  assert.equal(redirectResultPass(notFound, channel, permissions, expected), false);

  const noTracking = structuredClone(traced);
  const landingField = noTracking.destination_url ? 'destination_url' : 'final_url';
  const landing = new URL(noTracking[landingField]);
  for (const key of ['af_siteid', 'aff_sid', 'utm_source', 'mmp_pid', 'uls_trackid']) landing.searchParams.delete(key);
  noTracking[landingField] = landing.href;
  if (landingField === 'final_url') {
   noTracking.steps.at(-1).url = landing.href;
   noTracking.steps.at(-2).location = landing.href;
  }
  assert.equal(redirectResultPass(noTracking, channel, permissions, expected), false);
 });
}

test('AF-02 dương: do-duong-mua.cjs (measurePath, measurePurchase, summarize) đo chuỗi <3s cho tiki/cellphones và từ chối đóng chặt sàn ngoài danh sách', async () => {
 const samples = [];
 for (const channel of ['tiki', 'cellphones']) {
  const spec = buildPlatformSpec(channel);
  const {goUrl, get} = createDoDuongMuaGet(spec);
  const pathResult = await measurePath({platform: channel, go_url: goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get});
  assert.equal(pathResult.status, 'HTTP_PASS', `${channel}:${pathResult.reason}`);
  assert.ok(pathResult.total_seconds < 3, channel);
  assert.ok(pathResult.accesstrade_seconds < 0.5, channel);
  assert.equal(pathResult.steps[0].layer, 'jayt', channel);
  assert.equal(pathResult.steps.at(-1).layer, 'merchant', channel);

  const purchaseGet = async url => {
   const r = await get(url);
   return {status: r.status, headers: new Headers(r.location ? {location: r.location} : {'content-type': r.content_type}),
    body: r.html, timing: {time_total: r.seconds}};
  };
  const purchase = await measurePurchase('https://jayt43.com', '/go/snapshot-af02-' + channel, channel, {get: purchaseGet});
  assert.equal(purchase.status, 'PASS', `${channel}:${purchase.reason}`);
  assert.equal(purchase.affiliateVerified, true, channel);
  assert.ok(purchase.totalSeconds < 3, channel);
  for (let i = 0; i < 20; i++) samples.push({...purchase});
 }
 const summary = summarize(samples);
 assert.equal(summary.length, 2);
 assert.ok(summary.every(row => row.status === 'PASS' && row.count === 20));

 for (const unsupported of ['shopee', 'lazada', 'tiktokshop']) {
  const spec = buildPlatformSpec(unsupported);
  await assert.rejects(
   measurePath({platform: unsupported, go_url: `https://jayt43.com/go/snapshot-${unsupported}`, product_url: spec.sourceUrl},
    {guardRecord, affiliateTracking, get: async () => assert.fail('MUST_NOT_FETCH')}),
   /INVALID_PURCHASE_PATH/
  );
 }
});

test('AF-02 âm: mất tham số affiliate hoặc sai publisherId trên đủ 5 sàn -> HELD và bị chặn', async () => {
 for (const channel of PLATFORMS) {
  const spec = buildPlatformSpec(channel);
  let outcome;
  if (channel === 'tiktokshop') {
   const noAffDest = `${spec.sourceUrl}&utm_source=other`;
   outcome = await runAf02Chain(spec, {defaultFinal: {destination_url: noAffDest}});
  } else {
   const bareFinal = spec.sourceUrl;
   const patchedUrls = [...spec.hopUrls.slice(0, -1), bareFinal];
   const patchedSpec = {...spec, hopUrls: patchedUrls, finalMerchantUrl: bareFinal};
   outcome = await runAf02Chain(patchedSpec);
  }
  assert.equal(outcome.traced.status, 'HELD', channel);
  assert.equal(redirectResultPass(outcome.traced, channel, permissions, {product_url: spec.sourceUrl, aff_link: spec.startUrl}), false, channel);
  assert.throws(() => assertAf02Contract(outcome), /AF02_REDIRECT_PASS_REQUIRED/, channel);

  const wrongPubStart = spec.startUrl.replace(PUB, '9999999999999999999');
  const wrongPubSpec = {...spec, startUrl: wrongPubStart, hopUrls: [wrongPubStart, ...spec.hopUrls.slice(1)]};
  const wrongOutcome = await runAf02Chain(wrongPubSpec);
  assert.equal(wrongOutcome.traced.status, 'HELD', channel);
  assert.equal(wrongOutcome.traced.reason, 'UNVERIFIED_START_LINK', channel);
  assert.throws(() => assertAf02Contract(wrongOutcome), /AF02_REDIRECT_PASS_REQUIRED/, channel);
 }

 for (const channel of ['tiki', 'cellphones']) {
  const spec = buildPlatformSpec(channel);
  const stripped = spec.sourceUrl;
  const {goUrl, get} = createDoDuongMuaGet({...spec, hopUrls: [...spec.hopUrls.slice(0, -1), stripped]}, {finalHtml: '<title>Sản phẩm</title>'});
  const missingTrack = await measurePath({platform: channel, go_url: goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get});
  assert.equal(missingTrack.status, 'FAIL', channel);
  assert.equal(missingTrack.reason, 'FINAL_AFFILIATE_UNCONFIRMED', channel);
 }
});

test('AF-02 âm: chặn trang đăng nhập (/login, /signin, /oauth) và BLOCKED_OR_LOGIN trên đủ 5 sàn', async () => {
 for (const channel of PLATFORMS) {
  const spec = buildPlatformSpec(channel);
  const loginUrl = `https://${spec.allowedHosts[0]}/login?next=${encodeURIComponent(spec.sourceUrl)}`;
  assert.equal(affiliateHopAllowed(loginUrl, channel, permissions), false, channel);

  const loginRedirectOverrides = new Map([
   [spec.hopUrls[1], {status: 302, headers: {location: loginUrl}}]
  ]);
  const loginOutcome = await runAf02Chain(spec, {overrides: loginRedirectOverrides});
  assert.equal(loginOutcome.traced.status, 'HELD', channel);
  assert.equal(loginOutcome.traced.reason, 'UNSAFE_REDIRECT', channel);
  assert.throws(() => assertAf02Contract(loginOutcome), /AF02_REDIRECT_PASS_REQUIRED/, channel);

  const blockedOutcome = await runAf02Chain(spec, {defaultFinal: {page_check: 'BLOCKED_OR_LOGIN'}});
  assert.equal(blockedOutcome.traced.status, 'HELD', channel);
  assert.equal(blockedOutcome.traced.reason, 'BLOCKED_OR_LOGIN', channel);
  assert.equal(redirectResultPass(blockedOutcome.traced, channel, permissions, {product_url: spec.sourceUrl, aff_link: spec.startUrl}), false, channel);
  assert.throws(() => assertAf02Contract(blockedOutcome), /AF02_REDIRECT_PASS_REQUIRED/, channel);
 }

 for (const channel of ['tiki', 'cellphones']) {
  const spec = buildPlatformSpec(channel);
  const {goUrl, get} = createDoDuongMuaGet(spec, {finalHtml: '<title>Đăng nhập để tiếp tục</title><p>Sign in to continue</p>'});
  const res = await measurePath({platform: channel, go_url: goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get});
  assert.equal(res.status, 'FAIL', channel);
  assert.equal(res.reason, 'BLOCKED_OR_LOGIN', channel);

  const loginGet = createDoDuongMuaGet(spec, {
   overrides: new Map([[spec.hopUrls[1], {status: 302, seconds: 0.05, location: `https://${spec.allowedHosts[0]}/signin`, content_type: 'text/html', html: ''}]])
  }).get;
  const resLoginHop = await measurePath({platform: channel, go_url: goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get: loginGet});
  assert.equal(resLoginHop.status, 'FAIL', channel);
  assert.equal(resLoginHop.reason, 'UNSAFE_REDIRECT', channel);
 }
});

test('AF-02 âm: chặn 404, 403, host giả mạo và vòng lặp redirect trên đủ 5 sàn', async () => {
 for (const channel of PLATFORMS) {
  const spec = buildPlatformSpec(channel);
  const notFoundOutcome = await runAf02Chain(spec, {defaultFinal: {status: 404, page_check: 'URL_REACHED'}});
  assert.equal(notFoundOutcome.traced.status, 'HELD', channel);
  assert.equal(notFoundOutcome.traced.reason, 'FINAL_HTTP_ERROR', channel);
  assert.equal(redirectResultPass(notFoundOutcome.traced, channel, permissions, {product_url: spec.sourceUrl, aff_link: spec.startUrl}), false, channel);
  assert.throws(() => assertAf02Contract(notFoundOutcome), /AF02_REDIRECT_PASS_REQUIRED/, channel);

  const forbiddenOutcome = await runAf02Chain(spec, {overrides: new Map([[spec.hopUrls[1], {status: 403, headers: {}}]])});
  assert.equal(forbiddenOutcome.traced.status, 'HELD', channel);
  assert.equal(forbiddenOutcome.traced.reason, 'HTTP_403', channel);

  const evilOverrides = new Map([[spec.hopUrls[1], {status: 302, headers: {location: `https://${spec.domain}.evil.invalid/item`}}]]);
  const evilOutcome = await runAf02Chain(spec, {overrides: evilOverrides});
  assert.equal(evilOutcome.traced.status, 'HELD', channel);
  assert.equal(evilOutcome.traced.reason, 'UNSAFE_REDIRECT', channel);

  const loopOverrides = new Map([[spec.hopUrls[1], {status: 302, headers: {location: spec.startUrl}}]]);
  const loopOutcome = await runAf02Chain(spec, {overrides: loopOverrides});
  assert.equal(loopOutcome.traced.status, 'HELD', channel);
  assert.equal(loopOutcome.traced.reason, 'REDIRECT_LOOP', channel);
 }

 for (const channel of ['tiki', 'cellphones']) {
  const spec = buildPlatformSpec(channel);
  const {goUrl, get} = createDoDuongMuaGet(spec, {finalStatus: 404});
  const res404 = await measurePath({platform: channel, go_url: goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get});
  assert.equal(res404.status, 'FAIL', channel);
  assert.equal(res404.reason, 'FINAL_AFFILIATE_UNCONFIRMED', channel);
 }
});

test('AF-02 biên thời gian: <3000ms PASS, >=3000ms FAIL trên đủ 5 sàn và ngưỡng 3s/0.5s của do-duong-mua.cjs', async () => {
 for (const channel of PLATFORMS) {
  const spec = buildPlatformSpec(channel);
  const lastIdx = spec.hopUrls.length - 1;
  const prefixMs = spec.hopMs.slice(0, lastIdx);
  const sumPrefix = prefixMs.reduce((a, b) => a + b, 0);
  const goMs = 25;

  const fastEdge = await runAf02Chain(spec, {goMs, hopMs: [...prefixMs, 2999 - goMs - sumPrefix]});
  assert.equal(fastEdge.totalMs, 2999, channel);
  assert.equal(assertAf02Contract(fastEdge), true, channel);

  const exact3000 = await runAf02Chain(spec, {goMs, hopMs: [...prefixMs, 3000 - goMs - sumPrefix]});
  assert.equal(exact3000.totalMs, 3000, channel);
  assert.throws(() => assertAf02Contract(exact3000), /AF02_LATENCY_EXCEEDED/, channel);

  const over3050 = await runAf02Chain(spec, {goMs, hopMs: [...prefixMs, 3050 - goMs - sumPrefix]});
  assert.equal(over3050.totalMs, 3050, channel);
  assert.throws(() => assertAf02Contract(over3050), /AF02_LATENCY_EXCEEDED/, channel);
 }

 for (const channel of ['tiki', 'cellphones']) {
  const spec = buildPlatformSpec(channel);
  const baseHop = channel === 'tiki' ? [0.02, 0.08, 0.06, 0.05, 2.78] : [0.02, 0.08, 0.06, 2.83];
  const under3s = createDoDuongMuaGet(spec, {hopMs: baseHop});
  const resPass = await measurePath({platform: channel, go_url: under3s.goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get: under3s.get});
  assert.equal(resPass.status, 'HTTP_PASS', channel);

  const over3sHop = [...baseHop.slice(0, -1), baseHop.at(-1) + 0.02];
  const over3s = createDoDuongMuaGet(spec, {hopMs: over3sHop});
  const resSlow = await measurePath({platform: channel, go_url: over3s.goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get: over3s.get});
  assert.equal(resSlow.status, 'SLOW', channel);
  assert.equal(resSlow.reason, 'HTTP_PATH_OVER_3_SECONDS', channel);

  const atSlowHop = channel === 'tiki' ? [0.02, 0.25, 0.25, 0.05, 0.1] : [0.02, 0.25, 0.25, 0.1];
  const atSlow = createDoDuongMuaGet(spec, {hopMs: atSlowHop});
  const resAtSlow = await measurePath({platform: channel, go_url: atSlow.goUrl, product_url: spec.sourceUrl}, {guardRecord, affiliateTracking, get: atSlow.get});
  assert.equal(resAtSlow.status, 'SLOW', channel);
  assert.equal(resAtSlow.reason, 'ACCESSTRADE_OVER_0_5_SECONDS', channel);

  const purchaseSlow = await measurePurchase('https://jayt43.com', '/go/snapshot-af02-' + channel, channel, {
   get: async url => {
    const r = await over3s.get(url);
    return {status: r.status, headers: new Headers(r.location ? {location: r.location} : {'content-type': r.content_type}),
     body: r.html, timing: {time_total: r.seconds}};
   }
  });
  assert.equal(purchaseSlow.status, 'SLOW', channel);
  assert.equal(summarize(Array.from({length: 20}, () => ({...purchaseSlow}))).find(row => row.channel === channel).status, 'HELD', channel);
 }
});

test('AF-02 biên chuỗi 302 và ràng buộc expected trên đủ 5 sàn', async () => {
 for (const channel of PLATFORMS) {
  const spec = buildPlatformSpec(channel);
  const good = await runAf02Chain(spec);
  assert.equal(
   redirectResultPass(good.traced, channel, permissions, {product_url: spec.sourceUrl + '-other', aff_link: spec.startUrl}),
   false,
   channel
  );

  const noLocOverrides = new Map([[spec.hopUrls[1], {status: 302, headers: {}}]]);
  const noLoc = await runAf02Chain(spec, {overrides: noLocOverrides});
  assert.equal(noLoc.traced.status, 'HELD', channel);
  assert.equal(noLoc.traced.reason, 'MISSING_LOCATION', channel);

  const brokenChain = structuredClone(good.traced);
  brokenChain.steps[0].location = 'https://click.accesstrade.vn/unconnected';
  assert.equal(redirectResultPass(brokenChain, channel, permissions, {product_url: spec.sourceUrl, aff_link: spec.startUrl}), false, channel);
 }

 for (const badGo of ['http://go.isclix.com/x', 'https://user:pass@go.isclix.com/x', 'https://go.isclix.com:8443/x']) {
  assert.throws(() => affiliateRedirect(badGo), /INVALID_AFFILIATE_REDIRECT/);
 }
 await assert.rejects(
  measurePurchase('https://jayt43.com', '/studio-api/snapshot', 'tiki', {get: async () => assert.fail('MUST_NOT_FETCH')}),
  /GO_PATH_REQUIRED/
 );
});

test('AF-02 chứng minh tự bắt lỗi: làm hỏng điều kiện trên fixture và đột biến mã trong bộ nhớ -> phép thử FAIL', async () => {
 const sampleSpec = buildPlatformSpec('shopee');
 const good = await runAf02Chain(sampleSpec);
 assert.equal(assertAf02Contract(good), true);

 // 1) Làm hỏng từng điều kiện trên đầu ra hợp đồng -> assertAf02Contract phải từ chối.
 const badGo = {...good, goHop: {status: 200, headers: {Location: sampleSpec.startUrl}}};
 assert.throws(() => assertAf02Contract(badGo), /AF02_GO_STATUS_NOT_302/);

 const badHttp404 = {...good, traced: {...good.traced, http_status: 404}};
 assert.throws(() => assertAf02Contract(badHttp404), /AF02_REDIRECT_PASS_REQUIRED/);

 const badLogin = {...good, traced: {...good.traced, page_check: 'BLOCKED_OR_LOGIN'}};
 assert.throws(() => assertAf02Contract(badLogin), /AF02_REDIRECT_PASS_REQUIRED/);

 const badSlow = {...good, totalMs: 3000};
 assert.throws(() => assertAf02Contract(badSlow), /AF02_LATENCY_EXCEEDED/);

 const badHost = {...good, traced: {...good.traced, final_url: good.traced.final_url.replace('shopee.vn', 'evil.invalid')}};
 assert.throws(() => assertAf02Contract(badHost), /AF02_REDIRECT_PASS_REQUIRED/);

 // 2) Đột biến trong bộ nhớ truth-and-affiliate-guard.mjs (cho lọt HTTP 404) -> kiểm định 404 phải bắt được lỗi.
 const guardUrl = new URL('../../lib/truth-and-affiliate-guard.mjs', import.meta.url);
 const guardSource = await readFile(guardUrl, 'utf8');
 assert.equal(guardSource.split('result.http_status < 300').length, 2);
 const mutatedGuardSource = guardSource
  .replace('result.http_status < 300', 'result.http_status < 500')
  .replace(/from '([^']+)'/g, (match, rel) => rel.startsWith('.') ? `from '${new URL(rel, guardUrl).href}'` : match);
 const mutatedGuard = await import('data:text/javascript;base64,' + Buffer.from(mutatedGuardSource).toString('base64'));

 const lazSpec = buildPlatformSpec('lazada');
 const lazGood = await runAf02Chain(lazSpec);
 const laz404 = structuredClone(lazGood.traced);
 laz404.http_status = 404;
 laz404.steps.at(-1).status = 404;
 const check404Rejected = api => assert.equal(
  api.redirectResultPass(laz404, 'lazada', permissions, {product_url: lazSpec.sourceUrl, aff_link: lazSpec.startUrl}),
  false
 );
 check404Rejected({redirectResultPass});
 assert.throws(() => check404Rejected(mutatedGuard), {code: 'ERR_ASSERTION'});

 // 3) Đột biến trong bộ nhớ do-duong-mua.cjs (nới ngưỡng 3s lên 30s) -> kiểm định >3s phải bắt được lỗi.
 const cjsUrl = new URL('../../scripts/do-duong-mua.cjs', import.meta.url);
 const cjsSource = await readFile(cjsUrl, 'utf8');
 assert.equal(cjsSource.split('result.total_seconds <= 3').length, 2);
 const mutatedCjsSource = cjsSource.replace('result.total_seconds <= 3', 'result.total_seconds <= 30');
 const sandbox = {
  require: createRequire(cjsUrl),
  module: {exports: {}},
  exports: {},
  process,
  performance,
  Headers,
  URL,
  setTimeout,
  clearTimeout,
  Buffer,
  console
 };
 sandbox.exports = sandbox.module.exports;
 runInNewContext(mutatedCjsSource, sandbox, {filename: cjsUrl.href});
 const mutatedMeasurePath = sandbox.module.exports.measurePath;

 const tikiSpec = buildPlatformSpec('tiki');
 const tikiSlow = createDoDuongMuaGet(tikiSpec, {hopMs: [0.02, 0.08, 0.06, 0.05, 3.2]});
 const checkSlowRejected = async fn => {
  const res = await fn({platform: 'tiki', go_url: tikiSlow.goUrl, product_url: tikiSpec.sourceUrl}, {guardRecord, affiliateTracking, get: tikiSlow.get});
  assert.equal(res.status, 'SLOW');
 };
 await checkSlowRejected(measurePath);
 await assert.rejects(() => checkSlowRejected(mutatedMeasurePath), {code: 'ERR_ASSERTION'});
});
