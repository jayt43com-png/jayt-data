// 11/12 19:40 TĐH P0: phiên tới giờ phải ra "đang live" khi phòng xác nhận; quá 3 giờ thì bỏ; nguồn chặn thì không bịa.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSanLive, checkOngoing, uidsToCheck, STARTED_KEEP_MS} from '../workers/san-live/worker.mjs';

const NOW = Date.UTC(2026, 11, 11, 12, 30, 0); // 19:30 giờ VN
const plan = (over = {}) => ({plan_id: '261700', uid: '1756170', shop_id: '1754914', username: 'Shopee VN', title: 'LẮC SIÊU XU', start_time: String(NOW - 1800e3), cover: 'vn-11134104-81ztc-mwa014e15hc1c5', ...over});
const ongoing = {session_id: 45387103, start_time: NOW - 2700e3, cover: 'vn-11134104-81ztc-mwldh0rl5ypya3', title: 'LẮC SIÊU XU | SAO LIVE', view_count: 194754, subtitle: 'Voucher hấp dẫn'};
const res = (body, status = 200) => ({ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body)});

test('phiên tới giờ + phòng xác nhận: đang live, link phòng theo session, giờ JayT xem, lượt xem không thành người đang xem', () => {
  const o = buildSanLive({plan: [plan()], ongoing: {'1756170': ongoing}}, NOW);
  assert.equal(o.counts.live, 1);
  const s = o.sessions[0];
  assert.equal(s.is_live, true);
  assert.equal(s.shop_name, 'Shopee VN');
  assert.equal(s.room_url, 'https://live.shopee.vn/p/share?from=live&session=45387103');
  assert.equal(s.live_checked_at, new Date(NOW).toISOString());
  assert.equal(s.view_count, 194754);
  assert.equal(s.viewers, undefined);
  assert.equal(s.perk, 'Voucher hấp dẫn');
  assert.equal(o.sessions.filter((x) => x.uid === '1756170').length, 1, 'kế hoạch cùng kênh bị gộp vào phiên đang live');
  assert.equal(o.no_live_since, null);
});

test('phiên tới giờ nhưng phòng không xác nhận: giữ, started, không chấm đỏ', () => {
  const o = buildSanLive({plan: [plan()], ongoing: {'1756170': null}}, NOW);
  const s = o.sessions[0];
  assert.equal(s.is_live, false);
  assert.equal(s.started, true);
  assert.equal(s.start_vn, '19:00');
  assert.equal(o.counts.started, 1);
  assert.equal(o.no_live_since, new Date(NOW).toISOString());
  const o2 = buildSanLive({plan: [plan()], ongoing: {}, prev: o}, NOW + 600e3);
  assert.equal(o2.no_live_since, o.no_live_since, 'mốc 0 live giữ từ lượt trước');
});

test('phiên rời lịch nguồn vẫn giữ tới 3 giờ từ bản trước; quá 3 giờ thì bỏ', () => {
  const first = buildSanLive({plan: [plan()], ongoing: {}}, NOW);
  const later = buildSanLive({plan: [], ongoing: {}, prev: first}, NOW + 3600e3);
  assert.equal(later.sessions.length, 1);
  assert.equal(later.sessions[0].started, true);
  const gone = buildSanLive({plan: [], ongoing: {}, prev: later}, NOW - 1800e3 + STARTED_KEEP_MS + 60e3);
  assert.equal(gone.sessions.length, 0);
  const old = buildSanLive({plan: [plan({start_time: String(NOW - STARTED_KEEP_MS - 60e3)})], ongoing: {}}, NOW);
  assert.equal(old.sessions.length, 0);
});

test('phiên đang live lượt trước không mang cờ live sang khi lượt này không xác nhận được', () => {
  const first = buildSanLive({plan: [plan()], ongoing: {'1756170': ongoing}}, NOW);
  const next = buildSanLive({plan: [], ongoing: {}, prev: first}, NOW + 600e3);
  assert.equal(next.counts.live, 0);
  assert.ok(next.sessions.every((s) => !s.is_live));
});

test('nguồn chặn 403/90309999: dừng dò, blocked, không bịa phiên live', async () => {
  let calls = 0;
  const f = async (u) => { calls++; return u.includes('uid=1') ? res({error: 90309999, is_login: false}, 403) : res({err_code: 0, data: {ongoing_live: ongoing}}); };
  const {ongoing: og, check} = await checkOngoing(['1756170', '2222'], f, NOW);
  assert.equal(calls, 1);
  assert.equal(check.blocked, true);
  assert.match(check.error, /ONGOING_403_90309999/);
  assert.deepEqual(og, {});
  const o = buildSanLive({plan: [plan()], ongoing: og, check}, NOW);
  assert.equal(o.counts.live, 0);
  assert.equal(o.live_check.blocked, true);
});

test('thứ tự dò: kênh có phiên đã tới giờ trước, tối đa 35', () => {
  const many = Array.from({length: 50}, (_, i) => plan({plan_id: String(i), uid: String(5000 + i), start_time: String(NOW + 86400e3)}));
  const u = uidsToCheck({plan: [...many, plan()]}, NOW);
  assert.equal(u[0], '1756170');
  assert.equal(u.length, 35);
});

test('tách % voucher từ tên phiên hãng ghi; không có số thì không bịa', async () => {
  const {voucherPct} = await import('../workers/san-live/worker.mjs');
  assert.deepEqual(voucherPct('VOUCHER 23% - MEGA IDOL LIVE'), {min: null, max: 23});
  assert.deepEqual(voucherPct('[VOUCHER 20% - 25%] SIÊU SALE'), {min: 20, max: 25});
  assert.deepEqual(voucherPct('Voucher đến 35% | sàn chiến'), {min: null, max: 35});
  assert.equal(voucherPct('LẮC SIÊU XU | SAO LIVE'), null);
  const o = buildSanLive({plan: [plan({title: 'VOUCHER 40%| SHOPEE LIVE 12.12'})], ongoing: {}}, NOW);
  assert.equal(o.sessions[0].voucher_pct, 40);
  assert.equal(o.sessions[0].voucher_label, 'Voucher 40%');
  const n = buildSanLive({plan: [plan({cover: '', avatar: ''})], ongoing: {}}, NOW);
  assert.equal(n.sessions[0].image, null);
  assert.equal(n.sessions[0].image_fallback, 'platform_logo');
});
