// 09/12 Chủ tịch: "sân chơi live săn sale real time" — lịch phiên Shopee Live thật, vào phòng live qua link JayT.
// Hợp đồng: chỉ phiên có giờ thật từ API công khai live.shopee.vn, link bọc go.isclix deep_link JayT, hạn thật, cầu chì giữ bản cũ.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 SHOPEE_LIVE_AFF_PREFIX, wrapShopeeAffiliate, normalizeShopeeLive, guardLiveSchedule, liveScheduleBlock, liveScheduleErrors
} from '../lib/shopee-live-schedule.mjs';
import {runShopeeLiveScheduleJob} from '../scripts/shopee-live-schedule-job.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const NOW = Date.parse('2026-12-09T11:40:00.000Z');
const H = 3600000;
const plan = (over = {}) => ({title: 'VOUCHER 25% - SIÊU SALE', cover: 'vn-11134104-81ztc-mwfcfo4r4i6i32', start_time: NOW + 2 * H,
 uid: 1682245862, shop_id: 1681448687, plan_id: 276047, username: 'Lock&Lock Official', remind_count: 596, ...over});
const live = (over = {}) => ({session_id: 44198473, title: 'DEAL GIẢM 50% LIVE', username: 'Shopee VN', shop_id: 1754914, cover: 'vn-11134104-81ztc-mvo2d951smx4a0', ...over});

test('bọc link: chỉ https shopee.vn (cả live.shopee.vn) mới thành deep_link JayT, host lạ trả null', () => {
 assert.equal(wrapShopeeAffiliate('https://shopee.vn/shop/1681448687'), SHOPEE_LIVE_AFF_PREFIX + encodeURIComponent('https://shopee.vn/shop/1681448687'));
 assert.ok(wrapShopeeAffiliate('https://live.shopee.vn/p/share?from=live&session=1').startsWith(SHOPEE_LIVE_AFF_PREFIX));
 assert.match(SHOPEE_LIVE_AFF_PREFIX, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/4751584435713464237\?url=$/);
 for (const bad of ['http://shopee.vn/shop/1', 'https://evilshopee.vn/x', 'https://shopee.vn.evil.com/x', 'javascript:alert(1)', '', null]) assert.equal(wrapShopeeAffiliate(bad), null, String(bad));
});

test('chuẩn hóa: plan thiếu uid thì lùi về trang shop, ghi rõ link_kind=shop', () => {
 const [r] = normalizeShopeeLive({plans: [plan({uid: undefined})], lives: [], now: NOW});
 assert.equal(r.room_url, 'https://shopee.vn/shop/1681448687');
 assert.equal(r.link_kind, 'shop');
});

test('chuẩn hóa: phiên đặt lịch có giờ thật, hãng, link phòng qua JayT, hạn = giờ bắt đầu', () => {
 const rows = normalizeShopeeLive({plans: [plan()], lives: [], now: NOW});
 assert.equal(rows.length, 1);
 const r = rows[0];
 assert.equal(r.status, 'UPCOMING');
 assert.equal(r.brand, 'Lock&Lock Official');
 assert.equal(r.starts_at, new Date(NOW + 2 * H).toISOString());
 assert.equal(r.expires_at, r.starts_at);
 assert.equal(r.observed_at, new Date(NOW).toISOString());
 // M4 10/12: link phong cua nguoi phat (share_url Shopee tra trong /plan/<id>), shop la duong phu
 assert.equal(r.room_url, 'https://live.shopee.vn/share?from=plan&uid=1682245862');
 assert.equal(r.shop_url, 'https://shopee.vn/shop/1681448687');
 assert.equal(r.link_kind, 'streamer_room');
 assert.equal(r.aff_link, SHOPEE_LIVE_AFF_PREFIX + encodeURIComponent(r.room_url));
 assert.equal(r.remind_count, 596);
 assert.match(r.image, /^https:\/\/down-vn\.img\.susercontent\.com\/file\/vn-11134104-81ztc-mwfcfo4r4i6i32$/);
 assert.equal(r.platform, 'shopee');
 assert.match(r.source_url, /^https:\/\/live\.shopee\.vn\/api\/v1\/homepage\/plan/);
});

test('chuẩn hóa: phiên đang phát vào thẳng phòng live, hạn tin 90 phút sau lần đọc', () => {
 const [r] = normalizeShopeeLive({plans: [], lives: [live()], now: NOW});
 assert.equal(r.status, 'LIVE');
 assert.equal(r.room_url, 'https://live.shopee.vn/p/share?from=live&session=44198473');
 assert.equal(r.expires_at, new Date(NOW + 90 * 60000).toISOString());
 assert.equal(r.starts_at, undefined);
});

test('chuẩn hóa: loại phiên đã qua giờ, quá 7 ngày, thiếu giờ/tên/hãng/mã, giờ không phải số; bỏ trùng; LIVE lên trước rồi theo giờ', () => {
 const rows = normalizeShopeeLive({now: NOW, lives: [live({session_id: 0}), live({title: '  '}), live()], plans: [
  plan({plan_id: 1, start_time: NOW - 60000}),
  plan({plan_id: 2, start_time: NOW + 8 * 24 * H}),
  plan({plan_id: 3, start_time: 'abc'}),
  plan({plan_id: 4, title: ''}),
  plan({plan_id: 5, username: ''}),
  plan({plan_id: 6, shop_id: 'x'}),
  plan({plan_id: 7, start_time: NOW + 5 * H}),
  plan({plan_id: 8, start_time: NOW + 1 * H}),
  plan({plan_id: 8, start_time: NOW + 1 * H}),
  plan({plan_id: 9, remind_count: -3, cover: '../x'})
 ]});
 assert.deepEqual(rows.map(r => r.id), ['shopee-live:session:44198473', 'shopee-live:plan:8', 'shopee-live:plan:9', 'shopee-live:plan:7']);
 const p9 = rows.find(r => r.id === 'shopee-live:plan:9');
 assert.equal(p9.remind_count, undefined, 'số nhắc âm không phải số thật');
 assert.equal(p9.image, undefined, 'mã ảnh lạ thì không dựng link ảnh');
});

test('cầu chì: nguồn lỗi hoặc 0 dòng thì HELD giữ bản cũ còn hạn; không có bản cũ là ERROR', () => {
 const prev = normalizeShopeeLive({plans: [plan({plan_id: 1}), plan({plan_id: 2, start_time: NOW - H})], now: NOW - 3 * H});
 const held = guardLiveSchedule({rows: [], previous: {rows: prev}, now: NOW, fetchOk: false});
 assert.equal(held.status, 'HELD');
 assert.deepEqual(held.rows.map(r => r.id), ['shopee-live:plan:1'], 'chỉ giữ dòng cũ còn hạn');
 assert.equal(guardLiveSchedule({rows: [], previous: null, now: NOW, fetchOk: true}).status, 'ERROR');
});

test('cầu chì: số dòng tụt quá nửa thì HELD và gộp bản cũ còn hạn; đủ thì OK', () => {
 const many = normalizeShopeeLive({plans: [1, 2, 3, 4, 5, 6].map(i => plan({plan_id: i, start_time: NOW + i * H})), now: NOW});
 const few = many.slice(0, 2);
 const g = guardLiveSchedule({rows: few, previous: {rows: many}, now: NOW, fetchOk: true});
 assert.equal(g.status, 'HELD');
 assert.equal(g.rows.length, 6);
 assert.equal(guardLiveSchedule({rows: many, previous: {rows: few}, now: NOW, fetchOk: true}).status, 'OK');
});

test('khối snapshot: chỉ dòng còn hạn, đọc trong 3 giờ, tối đa 24; bản cũ hay hỏng thì không có khối', () => {
 const rows = normalizeShopeeLive({plans: Array.from({length: 30}, (_, i) => plan({plan_id: i + 1, start_time: NOW + (i + 1) * H})), now: NOW});
 const doc = {status: 'OK', generated_at: new Date(NOW).toISOString(), rows};
 const block = liveScheduleBlock(doc, NOW + 90 * 60000);
 assert.equal(block.length, 24);
 assert.ok(block.every(r => Date.parse(r.expires_at) > NOW + 90 * 60000));
 assert.equal(liveScheduleBlock(doc, NOW + 4 * H), undefined, 'đọc quá 3 giờ thì không hiện');
 assert.equal(liveScheduleBlock(null, NOW), undefined);
 assert.equal(liveScheduleBlock({rows: 'x'}, NOW), undefined);
});

test('schema + cổng hạn: khối hợp lệ qua schema; link không phải JayT hoặc quá hạn bị bắt', () => {
 const block = liveScheduleBlock({status: 'OK', rows: normalizeShopeeLive({plans: [plan()], lives: [live()], now: NOW})}, NOW);
 const sub = schema.properties.liveSchedule;
 assert.ok(sub, 'schema phải có trường liveSchedule');
 assert.deepEqual(schemaErrors(block, sub, schema, '$.liveSchedule'), []);
 assert.deepEqual(liveScheduleErrors(block, NOW), []);
 assert.deepEqual(liveScheduleErrors([{...block[0], aff_link: 'https://shopee.vn/shop/1'}], NOW), ['LIVE_SCHEDULE_AFFILIATE']);
 assert.deepEqual(liveScheduleErrors([block[1]], Date.parse(block[1].expires_at) + 1), ['LIVE_SCHEDULE_WINDOW']);
 assert.ok(schemaErrors([{...block[0], extra: 1}], sub, schema, '$.liveSchedule').length > 0, 'trường lạ bị chặn');
 assert.ok(schemaErrors([{...block[0], aff_link: 'http://x'}], sub, schema, '$.liveSchedule').length > 0, 'link không https bị chặn');
});

test('nối dây: build-snapshot đọc state/out/shopee-live-schedule.json thành trường liveSchedule', async () => {
 const {buildSnapshot} = await import('../scripts/build-snapshot.mjs');
 const now = Date.now();
 const rows = normalizeShopeeLive({plans: [plan({start_time: now + 2 * H})], lives: [live()], now});
 const snap = buildSnapshot({shopeeLive: {status: 'OK', rows}}, {now, allowFixtures: true});
 assert.deepEqual(snap.liveSchedule.map(r => r.status), ['LIVE', 'UPCOMING']);
 assert.equal(buildSnapshot({}, {now, allowFixtures: true}).liveSchedule, undefined, 'không có nguồn thì không có trường');
 const src = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
 assert.match(src, /paths\.shopeeLive = 'state\/out\/shopee-live-schedule\.json'/);
 const wf = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(wf, /node scripts\/shopee-live-schedule-job\.mjs/, 'feed-jobs.yml gọi job mỗi giờ');
 assert.ok(wf.indexOf('shopee-live-schedule-job.mjs') < wf.indexOf('node scripts/cloud-feed-jobs.mjs --live'), 'job chạy trước bước dựng snapshot');
 const vong = await readFile(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url), 'utf8');
 assert.ok(vong.includes('node scripts/shopee-live-schedule-job.mjs') && vong.indexOf('shopee-live-schedule-job.mjs') < vong.indexOf('node scripts/cloud-feed-jobs.mjs --live'),
  'vòng dữ liệu mây gọi job trước khi dựng snapshot');
});

test('job: lật hết trang theo has_more, ghi state/out, exit 0 khi có dòng; 0 dòng là lỗi (exit 2) và giữ bản cũ', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'shl-'));
 const out = join(dir, 'shopee-live-schedule.json');
 const calls = [];
 const pages = {plan: [[plan({plan_id: 1})], [plan({plan_id: 2, start_time: NOW + 3 * H})]], live: [[live()]]};
 const fetchJson = async url => {
  calls.push(url);
  const kind = url.includes('/homepage/plan') ? 'plan' : 'live';
  const offset = Number(new URL(url).searchParams.get('offset'));
  const i = kind === 'plan' ? (offset === 0 ? 0 : 1) : 0;
  return {err_code: 0, data: {list: pages[kind][i], has_more: kind === 'plan' && i === 0}};
 };
 const r = await runShopeeLiveScheduleJob({outFile: out, now: NOW, fetchJson});
 assert.equal(r.exitCode, 0);
 assert.equal(calls.filter(u => u.includes('/plan')).length, 2, 'lật trang 2 vì has_more');
 const doc = JSON.parse(await readFile(out, 'utf8'));
 assert.equal(doc.status, 'OK');
 assert.equal(doc.rows.length, 3);
 assert.deepEqual(doc.pages, {plan: 2, live: 1});
 assert.deepEqual(doc.counts, {plan_seen: 2, live_seen: 1, upcoming: 2, live: 1});

 const down = await runShopeeLiveScheduleJob({outFile: out, now: NOW + 60000, fetchJson: async () => { throw new Error('403'); }});
 assert.equal(down.exitCode, 2);
 const kept = JSON.parse(await readFile(out, 'utf8'));
 assert.equal(kept.status, 'HELD');
 assert.equal(kept.rows.length, 3);

 await writeFile(out, '{}');
 const empty = await runShopeeLiveScheduleJob({outFile: out, now: NOW, fetchJson: async () => ({err_code: 0, data: {list: [], has_more: false}})});
 assert.equal(empty.exitCode, 2);
 assert.equal(JSON.parse(await readFile(out, 'utf8')).status, 'ERROR');
});
