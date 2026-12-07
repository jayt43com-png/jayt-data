// 08/12 TĐH: vá 2 P1 của soát b0-soat-community-deals-r2-2310 (gộp 368b7af8). Máy không gọi host bọc affiliate; regex TikTok đúng.
import test from 'node:test';
import assert from 'node:assert/strict';
import {isFollowableRedirectUrl} from '../lib/community-deals.mjs';
import {isTrackerRedirectUrl, resolveOneProductShortUrl} from '../scripts/community-deals-job.mjs';

test('P1-1: www.tiktok.com và m.tiktok.com được đi tiếp, host lạ thì không', () => {
  assert.equal(isFollowableRedirectUrl('https://www.tiktok.com/view/product/1729384'), true);
  assert.equal(isFollowableRedirectUrl('https://m.tiktok.com/view/product/1729384'), true);
  assert.equal(isFollowableRedirectUrl('https://vt.tiktok.com/ZSabc/'), true);
  assert.equal(isFollowableRedirectUrl('https://www..tiktok.com/x'), false);
  assert.equal(isFollowableRedirectUrl('https://evil.example/tiktok.com'), false);
});

test('isTrackerRedirectUrl nhận host bọc affiliate', () => {
  assert.equal(isTrackerRedirectUrl('https://go.isclix.com/deep_link/1/2?url=x'), true);
  assert.equal(isTrackerRedirectUrl('https://click.accesstrade.vn/x'), true);
  assert.equal(isTrackerRedirectUrl('https://shopee.vn/an_redir?origin_link=x'), true);
  assert.equal(isTrackerRedirectUrl('https://s.shopee.vn/abc'), false);
  assert.equal(isTrackerRedirectUrl('không phải link'), true);
});

const html = url => ({status: 200, headers: new Headers({'content-type': 'text/html'}), body: null,
  text: async () => `<html><head><meta http-equiv="refresh" content="0;url=${url}"></head></html>`});

test('P1-2: chuyển hướng (302 hoặc HTML) tới host bọc thì dừng, không gọi tới đó', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(new URL(url).hostname);
    if (url.startsWith('https://s.shopee.vn/')) return {status: 302, headers: new Headers({location: 'https://go.isclix.com/deep_link/1/2?k=v'})};
    return {status: 404, headers: new Headers()};
  };
  const out = await resolveOneProductShortUrl('https://s.shopee.vn/AbCd123', {fetchImpl});
  assert.equal(out, null);
  assert.equal(calls.includes('go.isclix.com'), false, 'không gọi isclix');
});

test('P1-2: trang HTML chuyển tới host lạ không sàn thì dừng, không gọi host đó', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(new URL(url).hostname);
    if (url.startsWith('https://s.shopee.vn/')) return html('https://tracker.example.com/r?id=1');
    return {status: 404, headers: new Headers()};
  };
  await resolveOneProductShortUrl('https://s.shopee.vn/AbCd123', {fetchImpl});
  assert.equal(calls.includes('tracker.example.com'), false);
});

test('đối chứng: trang HTML chuyển tới trang sản phẩm sàn vẫn giải được (nhánh HTML thật sự chạy)', async () => {
  const fetchImpl = async () => html('https://shopee.vn/product/123456/7891011');
  const out = await resolveOneProductShortUrl('https://s.shopee.vn/AbCd123', {fetchImpl});
  assert.ok(out, 'phải ra link sản phẩm');
});
