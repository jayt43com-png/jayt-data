// 12/12 M5 lo 2: robots.txt cho buoc trinh duyet, render khi khong co PW_ROOT thi bao loi ro, khong goi mang
import test from 'node:test';
import assert from 'node:assert/strict';
import { robotsChoPhep, safeFetchText } from '../scripts/fnb-offers-cloud.mjs';

test('robots: Disallow cho * thi cam, Allow dai hon thi cho', () => {
  const r = 'User-agent: *\nDisallow: /khuyen-mai\nAllow: /khuyen-mai/an-uong\n\nUser-agent: Googlebot\nDisallow: /';
  assert.equal(robotsChoPhep(r, '/khuyen-mai/abc'), false);
  assert.equal(robotsChoPhep(r, '/khuyen-mai/an-uong'), true);
  assert.equal(robotsChoPhep(r, '/'), true);
  assert.equal(robotsChoPhep('', '/x'), true);
});

test('render khong co PW_ROOT: tra loi, khong ok', async () => {
  const cu = process.env.PW_ROOT;
  delete process.env.PW_ROOT;
  const r = await safeFetchText('https://example.com/', { render: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /PW_ROOT/);
  if (cu) process.env.PW_ROOT = cu;
});

test('tieu de dieu huong / the meta bi loai', async () => {
  const { normalizeCandidateToOffer } = await import('../scripts/fnb-offers-cloud.mjs');
  for (const title of ['Trang chủ', 'Tin tức sự kiện', 'twitter:description']) {
    const r = normalizeCandidateToOffer({ title, text: 'Giảm 20.000đ khi thanh toán' }, { id: 'x' });
    assert.equal(r.ok, false);
  }
});

test('title_must_match: menu gia thuong bi loai, keo mua 1 tang 1 giu, dieu kien lay tu hint', async () => {
  const { normalizeCandidateToOffer } = await import('../scripts/fnb-offers-cloud.mjs');
  const src = { id: 'pizzahut', url: 'https://pizzahut.vn/', brand: 'Pizza Hut', category: 'an_uong', scope: 'has_da_nang', title_must_match: 'mua\\s*\\d+\\s*tặng\\s*\\d+|giảm\\s*\\d+' };
  assert.equal(normalizeCandidateToOffer({ title: 'COMBO ÁNH SAO', text: 'Chỉ từ 469.000đ' }, src).ok, false);
  const r = normalizeCandidateToOffer({ title: 'MUA 1 TẶNG 1 PIZZA (CỠ VỪA)', text: 'Mua 01 Pizza cỡ Vừa, Tặng 01 Pizza cùng cỡ', conditionHint: 'Chỉ áp dụng cuối tuần.', url: 'https://pizzahut.vn/' }, src);
  assert.equal(r.ok, true);
  assert.match(r.offer.condition, /cuối tuần/);
});

test('"Da ket thuc 31 thang ..." la het han', async () => {
  const { parseExpiry } = await import('../scripts/fnb-offers-cloud.mjs');
  assert.equal(parseExpiry('Giảm 20.000đ. Đã kết thúc 31 tháng mười hai 2024').is_expired, true);
});

test('henGio: promise treo thi tra gia tri khi het gio', async () => {
  const { henGio } = await import('../scripts/fnb-offers-cloud.mjs');
  const r = await henGio(new Promise(() => {}), 20, 'het');
  assert.equal(r, 'het');
  assert.equal(await henGio(Promise.resolve('ok'), 1000, 'het'), 'ok');
});
