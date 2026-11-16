import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {performance} from 'node:perf_hooks';
import {cleanUnknownURL, expandUnknownLink, unknownQueueRow, claimUnknownRequest, enqueueUnknownLinks,
 recordUnknownMetrics, suggestedCouponIds, issueUnknownDeeplink} from '../lib/unknown-link-ingest.mjs';
import {runUnknownPriceQueue} from '../scripts/unknown-link-price-job.mjs';
import {resolveCoupons, productIdentity} from '../lib/link-resolver.mjs';
import {resolverFetch} from '../src/resolver.js';
import {resolverMainSample, mainNow as now} from '../fixtures/link-resolver.sample.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {links, source, observed_at} from './fixtures/V2-10556/links.mjs';

const day = observed_at.slice(0, 10), target = {url: links[0][1]};
function database() {
 const sql = new DatabaseSync(':memory:');
 sql.exec(readFileSync(new URL('../migrations/v2-10556-unknown-link.sql', import.meta.url), 'utf8'));
 sql.exec(readFileSync(new URL('../migrations/0278_resolver_links.sql', import.meta.url), 'utf8'));
 sql.prepare('INSERT INTO unknown_link_budget(day, rows_read, expires_at) VALUES(?, 0, ?)').run(day, now + 3 * 86400000);
 const db = {sql, prepare(query) {
  const statement = sql.prepare(query); let params = [];
  return {bind(...values) { params = values; return this; },
   async first() { return statement.get(...params) ?? null; },
   async run() { statement.run(...params); return {success: true}; },
   async all() { return {success: true, results: statement.all(...params)}; }};
 }, async batch(statements) {
  sql.exec('BEGIN');
  try { const results = []; for (const s of statements) results.push(await s.all()); sql.exec('COMMIT'); return results; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
 }};
 db.query = async (q, params = []) => ({success: true, results: sql.prepare(q).all(...params)});
 return db;
}
const request = (ip = '192.0.2.1', url = target.url) => new Request('https://jayt.test/resolve?url=' + encodeURIComponent(url), {headers: {'cf-connecting-ip': ip}});
const environment = db => ({JAYT_DATA_DB: db, UNKNOWN_LINK_INGEST_ENABLED: 'true', UNKNOWN_LINK_IP_SALT: 'fixture-secret'});
const response = location => new Response(null, {status: 302, headers: {location}});

for (const [platform, url, item, shop] of links) test(`URL ${platform}: đủ dữ liệu -> giữ danh tính, bỏ định danh cá nhân`, async () => {
 const result = await expandUnknownLink(url + (url.includes('?') ? '&' : '?') + 'utm_source=private&userid=person&share_token=secret&email=a&fbclid=x&gclid=y#person');
 assert.deepEqual([result.platform, result.itemId, result.shopId], [platform, item, shop]);
 assert.doesNotMatch(result.url, /private|person|secret|email|fbclid|gclid|utm_/);
});
test('URL: host lạ, mật khẩu, cổng, giao thức -> loại trước fetch', async () => {
 for (const url of ['http://shopee.vn/product/1/2', 'https://shopee.vn.evil.test/a', 'https://u:p@shopee.vn/product/1/2', 'https://shopee.vn:42/a', 'https://shopee.vn/cart'])
  await assert.rejects(expandUnknownLink(url, {fetchImpl: () => assert.fail('network')}));
});
test('URL: tham số danh tính trùng hoặc phi số -> loại', () => {
 for (const suffix of ['?shop_id=a', '?shop_id=1&shop_id=2', '?product_id=1,2']) assert.throws(() => cleanUnknownURL(target.url + suffix));
});
test('hop: đúng 3 bước -> món; 4 bước -> chặn', async () => {
 for (const count of [3, 4]) {
  let calls = 0;
  const expand = expandUnknownLink('https://s.shopee.vn/0?userid=secret', {fetchImpl: async url => {
   assert.doesNotMatch(url, /secret|userid/);
   return response(++calls === count ? target.url : 'https://s.shopee.vn/' + calls + '?share_token=secret');
  }});
  if (count === 3) assert.equal((await expand).itemId, '999');
  else await assert.rejects(expand, {message: 'REDIRECT_LIMIT'});
  assert.equal(calls, 3);
 }
});
test('hop: vòng lặp, thiếu location, host nội bộ, khác sàn -> chặn', async () => {
 for (const location of ['https://s.shopee.vn/0', 'https://127.0.0.1/x', links[2][1]])
  await assert.rejects(expandUnknownLink('https://s.shopee.vn/0', {fetchImpl: async () => response(location)}));
 await assert.rejects(expandUnknownLink('https://s.shopee.vn/0', {fetchImpl: async () => new Response(null, {status: 302})}));
});
test('timeout: transport không tôn trọng abort -> vẫn kết thúc trong ngân sách', async () => {
 const start = performance.now();
 await assert.rejects(expandUnknownLink('https://s.shopee.vn/0', {timeoutMs: 25, fetchImpl: () => new Promise(() => {})}), {message: 'RESOLVER_TIMEOUT'});
 assert.ok(performance.now() - start < 2500);
});
test('queue: URL có PII và object có IP -> chỉ lưu các cột cho phép', async () => {
 const db = database();
 await enqueueUnknownLinks(db, [{url: target.url + '?utm_campaign=person&userid=raw&share_token=token', ip: '192.0.2.1', email: 'a@b.test'}], now);
 const row = db.sql.prepare('SELECT * FROM unknown_link_queue').get();
 assert.equal(row.product_url, target.url);
 assert.doesNotMatch(JSON.stringify(row), /192\.0\.2|person|userid|token|@b|utm_/);
 assert.deepEqual(Object.keys(row).sort(), ['platform','item_id','shop_id','product_url','status','source','observed_at','last_queued_at','last_checked_at'].sort());
 assert.equal(row.status, 'QUEUED_FOR_PRICE_TRACKING');
 db.sql.close();
});
test('queue: thiếu sản phẩm -> không ghi; mảng rỗng -> 0', async () => {
 const db = database();
 await assert.rejects(enqueueUnknownLinks(db, [{url: 'https://shopee.vn/'}], now));
 assert.equal(await enqueueUnknownLinks(db, [], now), 0);
 db.sql.close();
});
test('dedup: 100 link trùng và biên 24 giờ -> chỉ nhận lại đúng hạn', async () => {
 const db = database();
 assert.equal(await enqueueUnknownLinks(db, Array.from({length: 100}, () => target), now), 1);
 db.sql.prepare('INSERT INTO unknown_link_budget(day, rows_read, expires_at) VALUES(?, 0, ?)').run(new Date(now + 86400000).toISOString().slice(0, 10), now + 2 * 86400000);
 assert.equal(await enqueueUnknownLinks(db, [target], now + 86400000 - 1), 0);
 assert.equal(await enqueueUnknownLinks(db, [target], now + 86400000), 1);
 assert.equal(db.sql.prepare('SELECT catalog_growth_daily FROM unknown_link_metrics').get().catalog_growth_daily, 1);
 db.sql.close();
});
test('trần ngày: 499 + 100 SKU khác -> dừng đúng 500, ngày sau nhận tiếp', async () => {
 const db = database();
 db.sql.prepare('INSERT INTO unknown_link_metrics(day, catalog_growth_daily) VALUES(?, 499)').run(day);
 const targets = Array.from({length: 100}, (_, i) => ({url: 'https://shopee.vn/product/123/' + (1000 + i)}));
 assert.equal(await enqueueUnknownLinks(db, targets, now), 1);
 assert.equal(db.sql.prepare('SELECT catalog_growth_daily FROM unknown_link_metrics').get().catalog_growth_daily, 500);
 const tomorrow = now + 86400000;
 db.sql.prepare('INSERT INTO unknown_link_budget(day, rows_read, expires_at) VALUES(?, 0, ?)').run(new Date(tomorrow).toISOString().slice(0,10), tomorrow + 86400000);
 assert.equal(await enqueueUnknownLinks(db, targets.slice(1), tomorrow), 99);
 db.sql.close();
});
test('rate phút: 100 yêu cầu đồng thời -> 10 nhận, 90 chặn, không lưu IP thô', async () => {
 const db = database(), env = environment(db);
 const results = await Promise.allSettled(Array.from({length: 100}, () => claimUnknownRequest(request(), env, now)));
 assert.equal(results.filter(r => r.status === 'fulfilled').length, 10);
 assert.equal(results.filter(r => r.status === 'rejected' && r.reason.message === 'RATE_LIMITED').length, 90);
 assert.doesNotMatch(JSON.stringify(db.sql.prepare('SELECT * FROM unknown_link_rate').all()), /192\.0\.2\.1/);
 db.sql.close();
});
test('rate giờ: 6 phút đủ 60 -> chặn tới đúng ranh giới một giờ', async () => {
 const db = database(), env = environment(db);
 for (let minute = 0; minute < 6; minute++) for (let i = 0; i < 10; i++) await claimUnknownRequest(request(), env, now + minute * 60000);
 await assert.rejects(claimUnknownRequest(request(), env, now + 3599999), {message: 'RATE_LIMITED'});
 await claimUnknownRequest(request(), env, now + 3600000);
 db.sql.close();
});
test('rate: thiếu IP hoặc salt -> đóng; IP khác có hạn mức riêng', async () => {
 const db = database(), env = environment(db);
 await assert.rejects(claimUnknownRequest(new Request('https://jayt.test/resolve'), env, now));
 await assert.rejects(claimUnknownRequest(request(), {...env, UNKNOWN_LINK_IP_SALT: ''}, now));
 for (let i = 0; i < 10; i++) await claimUnknownRequest(request(), env, now);
 await claimUnknownRequest(request('192.0.2.2'), env, now);
 db.sql.close();
});
test('gac-d1: đúng 3 triệu còn nhận; vượt, hết hạn, thiếu số đo -> đóng', async () => {
 for (const [read, expires, allowed] of [[3000000 - 256, now + 1, true], [3000000 - 255, now + 1, false], [0, now, false]]) {
  const db = database();
  db.sql.prepare('UPDATE unknown_link_budget SET rows_read = ?, expires_at = ?').run(read, expires);
  if (allowed) await claimUnknownRequest(request(), environment(db), now);
  else await assert.rejects(claimUnknownRequest(request(), environment(db), now), {message: 'D1_BUDGET_HELD'});
  db.sql.close();
 }
 const db = database(); db.sql.exec('DELETE FROM unknown_link_budget');
 assert.equal(await enqueueUnknownLinks(db, [target], now), 0);
 db.sql.close();
});
test('metrics: tỉ lệ và tăng kho -> lưu đúng giá trị, không có trường IP', async () => {
 const db = database();
 await enqueueUnknownLinks(db, [target], now);
 for (const [unknown, voucherHit] of [[true,true], [true,false], [false,true], [false,false]]) await recordUnknownMetrics(db, {unknown, voucherHit, now});
 const metrics = db.sql.prepare('SELECT * FROM unknown_link_rates').get();
 assert.equal(metrics.unknown_link_rate, 0.5); assert.equal(metrics.unknown_voucher_hit_rate, 0.5); assert.equal(metrics.catalog_growth_daily, 1);
 db.sql.close();
});
test('coupon URL API: URL sạch, lỗi nguồn -> giữ mã cục bộ', async () => {
 const ids = await suggestedCouponIds({url: target.url + '?share_token=secret'}, {env: {ACCESSTRADE_API_TOKEN: 'fixture'}, fetchImpl: async url => {
  assert.equal(new URL(url).searchParams.get('url'), target.url);
  return Response.json({data: [{id: 12}]});
 }});
 assert.deepEqual(ids, ['12']);
 assert.equal(await suggestedCouponIds(target, {env: {}}), null);
 assert.equal(await suggestedCouponIds(target, {env: {ACCESSTRADE_API_TOKEN: 'fixture'}, fetchImpl: async () => Response.json({}, {status: 503})}), null);
 assert.equal(await suggestedCouponIds(target, {env: {ACCESSTRADE_API_TOKEN: 'fixture'}, fetchImpl: () => new Promise(() => {})}), null);
});
test('issuer: production, thiếu token, thiếu campaign -> không tạo link', async () => {
 const fetchImpl = () => assert.fail('production must not mint');
 for (const env of [{ENVIRONMENT:'production', ACCESSTRADE_API_TOKEN:'fixture'}, {ENVIRONMENT:'preview'}])
  assert.equal((await issueUnknownDeeplink(target, {env, fetchImpl})).status, 'HELD');
 assert.equal((await issueUnknownDeeplink({platform:'other', url:target.url}, {env:{ENVIRONMENT:'preview', ACCESSTRADE_API_TOKEN:'fixture'}, fetchImpl})).reason, 'NO_CAMPAIGN');
});
test('coupon URL: chỉ ưu tiên mã đã kiểm; mã sai shop, hết hạn và ID lạ -> loại', () => {
 const sample = resolverMainSample(), target = productIdentity(links[0][1]);
 const options = {coupons:sample.bundle.resolver.coupons,links:sample.bundle.routes,now,fixtureOnly:true};
 assert.equal(resolveCoupons(target,{...options,suggestedIds:['TESTONLY-shopee2']}).primaryCoupon.id,'TESTONLY-shopee2');
 const shop = options.coupons.find(c=>c.id==='TESTONLY-shopee1'); shop.scope='shop';shop.shop_id='123';
 assert.equal(resolveCoupons(target,{...options,suggestedIds:['TESTONLY-shopee2']}).primaryCoupon.id,shop.id);
 shop.shop_id='456'; options.coupons.find(c=>c.id==='TESTONLY-shopee2').expires_at=new Date(now).toISOString();
 const selected=resolveCoupons(target,{...options,suggestedIds:[shop.id,'TESTONLY-shopee2','missing']});
 assert.equal(selected.primaryCoupon.id,'TESTONLY-shopee3');
});
test('Worker rate: hết hạn mức -> 429 trước khi tải snapshot hoặc gọi mạng', async () => {
 const db=database(),env=environment(db);
 for(let i=0;i<10;i++)await claimUnknownRequest(request(),env,now);
 const result=await resolverFetch(request(),env,{now,fetchImpl:()=>assert.fail('network')});
 assert.equal(result.status,429);assert.equal((await result.json()).error,'RATE_LIMITED');db.sql.close();
});
test('issuer: preview API nhận URL sạch; response sai hoặc 503 -> giữ lại', async () => {
 const t = {platform:'shopee', url:target.url + '?userid=secret'}, env = {ENVIRONMENT:'preview', ACCESSTRADE_API_TOKEN:'fixture'};
 const result = await issueUnknownDeeplink(t, {env, fetchImpl: async (url, options) => {
  assert.equal(url, 'https://api.accesstrade.vn/v1/product_link/create');
  assert.deepEqual(JSON.parse(options.body).urls, [target.url]);
  return Response.json({data:[{url:target.url, aff_link:'fixture-candidate'}]});
 }});
 assert.equal(result.aff_link, 'fixture-candidate');
 for (const reply of [Response.json({}), Response.json({}, {status:503})])
  assert.equal((await issueUnknownDeeplink(t, {env, fetchImpl:async()=>reply})).status, 'HELD');
});

async function resolved({tracked = true, production = false, wrongShop = false, link = target.url, shortLinkDelayMs} = {}) {
 const target = {url:link}, platform = productIdentity(link).platform;
 const preview = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').match(/^ENVIRONMENT = "([^"]+)"/m)?.[1];
 const db = database(), sample = resolverMainSample(), env = {...environment(db), ENVIRONMENT: production ? 'production' : preview};
 const shopCoupon = sample.bundle.resolver.coupons.find(c=>c.platform==='shopee');
 shopCoupon.scope = 'shop'; shopCoupon.shop_id = wrongShop ? '456' : '123';
 const aff = 'https://go.isclix.com/deep_link/' + permissions.publisherId + '/' + permissions.channels[platform].campaignId + '?url=' + encodeURIComponent(target.url);
 env.UNKNOWN_LINK_ISSUER = {fetch:async()=>Response.json({aff_link:aff})};
 const fetchImpl = async url => {
  if (url === 'https://s.shopee.vn/slow') {
   await new Promise(resolve => setTimeout(resolve, shortLinkDelayMs));
   return response(target.url);
  }
  return url === aff ? response(target.url + (tracked ? (target.url.includes('?') ? '&' : '?') + 'af_siteid=' + permissions.publisherId : '')) :
   new Response('<html>fixture product</html>', {headers:{'content-type':'text/html'}});
 };
 const start = performance.now();
 const result = await resolverFetch(request('192.0.2.1', shortLinkDelayMs === undefined ? target.url + (target.url.includes('?') ? '&' : '?') + 'userid=secret' : 'https://s.shopee.vn/slow'), env,
  {now, bundle:sample.bundle, fixtureOnly:true, fetchImpl});
 return {db, env, body:await result.json(), status:result.status, elapsed:performance.now()-start, snapshot:sample.bundle.snapshot};
}
test('fixer preview deployment: configured environment issues unknown product /go and shop coupon', async () => {
 const r = await resolved();
 try {
  assert.equal(r.env.ENVIRONMENT, 'preview');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.goPath, /^\/go\?b=.+&p=shopee$/);
  assert.equal(r.body.shopId, '123');
  assert.equal(r.body.primaryCoupon.id, 'TESTONLY-shopee1');
  assert.ok(r.elapsed < 2000);
 } finally { r.db.sql.close(); }
});
test('fixer request budget: 1400ms short link resolves with /go and shop coupon under 2 seconds', async () => {
 const r = await resolved({shortLinkDelayMs: 1400});
 try {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.goPath, /^\/go\?b=.+&p=shopee$/);
  assert.equal(r.body.shopId, '123');
  assert.equal(r.body.primaryCoupon.id, 'TESTONLY-shopee1');
  assert.ok(r.elapsed >= 1400 && r.elapsed < 2000, String(r.elapsed));
 } finally { r.db.sql.close(); }
});
for (const [platform, link] of links) test(`preview ${platform}: món mới -> đường mua và mã dưới 2 giây`, async () => {
 const r=await resolved({link});
 try {
  assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.platform,platform);
  assert.match(r.body.goPath,new RegExp('^/go\\?b=.+&p='+platform+'$'));
  assert.ok(r.body.primaryCoupon);assert.ok(r.elapsed<2000);
  assert.equal(r.db.sql.prepare('SELECT status FROM unknown_link_queue').get().status,'QUEUED_FOR_PRICE_TRACKING');
 } finally {r.db.sql.close();}
});
test('resolve: SKU lạ -> /go et mã đúng shop dưới 2 giây, không thêm lên kệ', async () => {
 const r = await resolved();
 try {
  assert.equal(r.status, 200); assert.match(r.body.goPath, /^\/go\?b=[a-f0-9-]{36}&p=shopee$/);
  assert.equal(r.body.primaryCoupon.id, 'TESTONLY-shopee1');
  assert.ok(r.elapsed < 2000);
  const go = await resolverFetch(new Request(new URL(r.body.goPath, 'https://jayt.test')), r.env, {now,fixtureOnly:true});
  assert.equal(go.status,302); assert.match(go.headers.get('location'), /^https:\/\/go.isclix.com\//);
  assert.equal(r.db.sql.prepare('SELECT count(*) AS n FROM unknown_link_queue').get().n,1);
  assert.equal(r.snapshot.shelves.some(s=>s.items.some(i=>i.id==='shopee:999')),false);
 } finally { r.db.sql.close(); }
});
test('resolve: mã sai shop -> mã toàn sàn còn nguyên', async () => {
 const r = await resolved({wrongShop:true});
 assert.equal(r.status,200); assert.notEqual(r.body.primaryCoupon?.id,'TESTONLY-shopee1'); r.db.sql.close();
});
test('resolve: mất tracking cuối chuỗi -> không phát đường mua', async () => {
 const r = await resolved({tracked:false});
 assert.equal(r.status,422); assert.equal(r.body.goPath,undefined); r.db.sql.close();
});
test('resolve: production chưa cho phép -> giữ mã và hàng đợi, không mint', async () => {
 const r = await resolved({production:true});
 assert.equal(r.status,422); assert.equal(r.body.goPath,null); assert.ok(r.body.primaryCoupon);
 assert.equal(r.db.sql.prepare('SELECT count(*) AS n FROM unknown_link_queue').get().n,1); r.db.sql.close();
});
test('price queue: ưu tiên, có nguồn/giờ -> lịch sử thật; không tự xuất catalog', async () => {
 const db = database(), dir = await mkdtemp(join(tmpdir(),'unknown-price-'));
 try {
  await enqueueUnknownLinks(db, [target], now);
  const result = await runUnknownPriceQueue({query:db.query, env:{JAYT_CLOUD_FEED_ENABLED:'true'}, rowsToday:0, now, historyDir:dir,
   observe:async row=>({price_vnd:10000, observed_at, source_url:row.product_url, source_kind:source})});
  assert.equal(result.observed,1);
  const point = JSON.parse((await readFile(join(dir,'shopee.jsonl'),'utf8')).trim());
  assert.equal(point.price_vnd,10000); assert.equal(point.observed_at,observed_at);
  assert.equal(db.sql.prepare('SELECT status FROM unknown_link_queue').get().status,'QUEUED_FOR_PRICE_TRACKING');
  const next = await runUnknownPriceQueue({query:db.query,env:{JAYT_CLOUD_FEED_ENABLED:'true'},rowsToday:0,now,historyDir:dir,observe:()=>assert.fail('same day')});
  assert.equal(next.scanned,0);
 } finally { db.sql.close(); await rm(dir,{recursive:true,force:true}); }
});
test('price queue: nguồn thiếu, giá 0, sai SKU, quá hạn -> không ghi', async () => {
 const db = database(); await enqueueUnknownLinks(db,[target],now);
 for(const captured of [{price_vnd:0,observed_at,source_url:target.url,source_kind:source},
  {price_vnd:1,observed_at,source_url:target.url}, {price_vnd:1,observed_at,source_url:links[2][1],source_kind:source},
  {price_vnd:1,observed_at:new Date(now-86400000).toISOString(),source_url:target.url,source_kind:source}]) {
  db.sql.exec('UPDATE unknown_link_queue SET last_checked_at=0');
  const r=await runUnknownPriceQueue({query:db.query,env:{JAYT_CLOUD_FEED_ENABLED:'true'},rowsToday:0,now,historyDir:false,observe:async()=>captured});
  assert.equal(r.observed,0);
 }
 db.sql.close();
});
test('price queue: 100 SKU lỗi -> vẫn thử toàn bộ; cầu chì đóng -> không đụng D1', async () => {
 const db=database();
 await enqueueUnknownLinks(db,Array.from({length:100},(_,i)=>({url:'https://shopee.vn/product/123/'+(2000+i)})),now);
 let tried=0;
 const r=await runUnknownPriceQueue({query:db.query,env:{JAYT_CLOUD_FEED_ENABLED:'true'},rowsToday:0,now,historyDir:false,observe:async()=>{tried++;throw Error('503');}});
 assert.equal(tried,100);assert.equal(r.observed,0);
 for(const rowsToday of [null,3000000]) {
  const held=await runUnknownPriceQueue({query:()=>assert.fail('budget'),env:{},rowsToday,now}); assert.equal(held.status,'HELD');
 }
 db.sql.close();
});
test('wiring: worker, giờ chạy, nơi ghi/đọc -> đường gọi thật', () => {
 const read = path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 assert.match(read('src/index.js'), /resolverFetch\(request/);
 assert.match(read('scripts/cloud-feed-jobs.mjs'), /await runUnknownPriceQueue\(/);
 assert.match(read('.github/workflows/feed-jobs.yml'), /UNKNOWN_LINK_INGEST_ENABLED: 'true'/);
 assert.match(read('.github/workflows/deploy-workers.yml'), /--file migrations\/v2-10556-unknown-link.sql/);
 assert.doesNotMatch(read('scripts/build-snapshot.mjs'), /unknown_link_queue/);
});
