// 11/12 M4 (TĐH): khóa nhỏ "san-live-now" do Worker cron jayt-san-live ghi 10 phút/lần. Test viết trước mã.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSanLive, isStale, STALE_MS} from '../workers/san-live/worker.mjs';

const NOW = Date.UTC(2026, 11, 11, 13, 0, 0);
const plan = (over = {}) => ({plan_id: '261768', uid: '1756170', shop_id: '1754914', username: 'Shopee VN', title: 'SAO LIVE 11.12', start_time: String(NOW + 3600e3), cover: 'vn-11134104-81ztc-mwa014e15hc1c5', avatar: 'vn-11134004-81ztc-monrj0p7p3bh08', remind_count: '42269', ...over});
const live = (over = {}) => ({item: {session_id: '9001', uid: '1756170', shop_id: '1754914', username: 'Shopee VN', title: 'Đang phát', start_time: String(NOW - 600e3), cover: 'https://cf.shopee.vn/file/vn-abcdefgh12345678', ...over}});

test('phiên đang phát: is_live true, link phòng p/share qua link JayT, observed_at', () => {
  const o = buildSanLive({live: [live()], plan: []}, NOW);
  assert.equal(o.observed_at, new Date(NOW).toISOString());
  assert.equal(o.counts.live, 1);
  const s = o.sessions[0];
  assert.equal(s.is_live, true);
  assert.equal(s.room_url, 'https://live.shopee.vn/p/share?from=live&session=9001');
  assert.match(s.go_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/\d+\?url=/);
  assert.equal(decodeURIComponent(s.go_url.split('url=')[1]), s.room_url);
  assert.equal(s.image, 'https://down-vn.img.susercontent.com/file/vn-abcdefgh12345678');
  assert.equal(s.image_source, 'live.shopee.vn');
  assert.equal(s.shop_name, 'Shopee VN');
});

test('phiên sắp tới: is_live false, link share theo uid, không có trường nguồn không trả', () => {
  const o = buildSanLive({live: [], plan: [plan()]}, NOW);
  const s = o.sessions[0];
  assert.equal(s.is_live, false);
  assert.equal(s.start_time, new Date(NOW + 3600e3).toISOString());
  assert.equal(s.room_url, 'https://live.shopee.vn/share?from=plan&uid=1756170');
  for (const k of ['end_time', 'viewers', 'official']) assert.equal(k in s, false, k);
  assert.equal(s.remind_count, 42269);
});

test('số người xem chỉ khi nguồn trả số thật; cờ chính hãng chỉ khi nguồn có', () => {
  const a = buildSanLive({live: [live({ccu: '1234', is_official_shop: true})], plan: []}, NOW).sessions[0];
  assert.equal(a.viewers, 1234);
  assert.equal(a.official, true);
  const b = buildSanLive({live: [live({ccu: ''})], plan: []}, NOW).sessions[0];
  assert.equal('viewers' in b, false);
});

test('quá giờ kết thúc thì không tính đang phát; kế hoạch đã tới giờ giữ 3 giờ dạng "bắt đầu lúc", quá 3 giờ thì bỏ (TĐH 11/12 19:40)', () => {
  const ended = buildSanLive({live: [live({end_time: String(NOW - 1000)})], plan: []}, NOW);
  assert.equal(ended.counts.live, 0);
  const o = buildSanLive({live: [], plan: [plan({start_time: String(NOW - 7200e3)})]}, NOW);
  assert.equal(o.sessions.length, 1);
  assert.equal(o.sessions[0].is_live, false);
  assert.equal(o.sessions[0].started, true);
  assert.equal(buildSanLive({live: [], plan: [plan({start_time: String(NOW - 4 * 3600e3)})]}, NOW).sessions.length, 0);
});

test('trùng uid: phiên đang phát thắng kế hoạch sát giờ; kế hoạch sau của cùng kênh vẫn giữ; xếp đang phát trước rồi theo giờ', () => {
  const o = buildSanLive({live: [live()], plan: [plan({start_time: String(NOW + 30 * 60e3)}), plan({plan_id: '5', start_time: String(NOW + 5 * 3600e3)}), plan({plan_id: '2', uid: '9', start_time: String(NOW + 60e3)})]}, NOW);
  assert.deepEqual(o.sessions.map(s => s.id), ['shopee-live:session:9001', 'shopee-live:plan:2', 'shopee-live:plan:5']);
  assert.equal(o.counts.upcoming, 2);
});

test('một kênh nhiều kế hoạch trong ngày: giữ đủ, không gộp theo uid', () => {
  const o = buildSanLive({live: [], plan: [plan(), plan({plan_id: '7', start_time: String(NOW + 7200e3)})]}, NOW);
  assert.equal(o.sessions.length, 2);
});

test('không bịa: thiếu uid/session hoặc ảnh sai dạng thì bỏ dòng/ảnh', () => {
  const o = buildSanLive({live: [live({session_id: ''})], plan: [plan({uid: ''}), plan({plan_id: '3', uid: '77', cover: 'x', avatar: ''})]}, NOW);
  assert.equal(o.sessions.length, 1);
  assert.equal(o.sessions[0].image, null);
});

test('Điều 0: ưu đãi lấy nguyên từ phụ đề nguồn (xu/voucher/mã/giảm), phiên có ưu đãi lên trước trong nhóm sắp tới; giờ VN', () => {
  const o = buildSanLive({live: [], plan: [
    plan({plan_id: '1', uid: '1', start_time: String(NOW + 60e3), subtitle: 'Giao lưu cùng KOL'}),
    plan({plan_id: '2', uid: '2', start_time: String(NOW + 7200e3), subtitle: 'Xem ngay Nhận xu'}),
  ]}, NOW);
  assert.deepEqual(o.sessions.map(s => s.id), ['shopee-live:plan:2', 'shopee-live:plan:1']);
  assert.equal(o.sessions[0].perk, 'Xem ngay Nhận xu');
  assert.equal('perk' in o.sessions[1], false);
  assert.equal(o.sessions[0].start_vn, '22:00'); // NOW = 13:00Z -> 20:00 VN, +2 giờ
  assert.equal(o.counts.perk, 1);
  assert.equal(o.sessions[0].day_vn, '2026-12-11');
});

test('ưu đãi chỉ ưu tiên trong cùng ngày VN: phiên tối nay không ưu đãi vẫn đứng trước phiên có ưu đãi ngày mai', () => {
  const o = buildSanLive({live: [], plan: [
    plan({plan_id: '3', uid: '3', start_time: String(NOW + 20 * 3600e3), subtitle: 'Voucher hấp dẫn'}),
    plan({plan_id: '4', uid: '4', start_time: String(NOW + 3600e3), subtitle: ''}),
  ]}, NOW);
  assert.deepEqual(o.sessions.map(s => s.id), ['shopee-live:plan:4', 'shopee-live:plan:3']);
});

test('bộ dò: observed_at cũ hơn 20 phút là cũ', () => {
  assert.equal(STALE_MS, 20 * 60e3);
  assert.equal(isStale({observed_at: new Date(NOW - 21 * 60e3).toISOString()}, NOW), true);
  assert.equal(isStale({observed_at: new Date(NOW - 5 * 60e3).toISOString()}, NOW), false);
  assert.equal(isStale(null, NOW), true);
});
