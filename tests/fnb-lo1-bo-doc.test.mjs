// 11/12 M5 lo 1: bo doc RSC (Next App Router), WP REST, ngay loai tru khong phai han, doc thua
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOffersFromEmbeddedJson, parseExpiry, crawlSource, detectBlocked } from '../scripts/fnb-offers-cloud.mjs';

const rscItem = { name: 'Tiết kiệm 50% khi mua pizza thứ 2', slug: 'tiet-kiem-50', shortDescription: 'Mua 1 Pizza size M và 1 nước được giảm ngay 50% khi mua Pizza thứ 2.', description: '<p>Giảm ngay 50% khi mua Pizza thứ 2. Áp dụng tất cả các ngày trong tuần</p>' };
const line = `3f:${JSON.stringify(['$', 'div', null, { initialData: { clientArticleCampaignGetPagination: { total: 1, items: [rscItem] } } }])}\n`;
const rscHtml = `<html><body><script>self.__next_f.push([1,${JSON.stringify(line)}])</script></body></html>`;

test('doc uu dai trong RSC flight (self.__next_f)', () => {
  const r = extractOffersFromEmbeddedJson(rscHtml, 'https://thepizzacompany.vn/');
  assert.ok(r.some((c) => c.title === rscItem.name));
});

test('doc WP REST posts (title.rendered)', () => {
  const json = JSON.stringify([{ date: '2026-12-01T10:00:00', link: 'https://gongcha.com.vn/uu-dai-x/', title: { rendered: 'Ưu đãi mua 1 tặng 1 trà sữa' }, excerpt: { rendered: '<p>Giảm 50% ly thứ 2 đến hết 31/12/2026</p>' } }]);
  const r = extractOffersFromEmbeddedJson(json, 'https://gongcha.com.vn/wp-json/wp/v2/posts');
  assert.equal(r.length, 1);
  assert.equal(r[0].url, 'https://gongcha.com.vn/uu-dai-x/');
});

test('ngay trong "khong ap dung ngay Le (..)" khong thanh han', () => {
  const e = parseExpiry('Giảm 50%. Không áp dụng ngày Lễ, Tết (01/01, 30/4, 24/12 - 25/12)', { now: new Date('2026-12-11T00:00:00Z') });
  assert.equal(e.valid_until, null);
  const e2 = parseExpiry('Giảm 50% đến hết 31/12/2026', { now: new Date('2026-12-11T00:00:00Z') });
  assert.equal(e2.valid_until, '2026-12-31');
});

test('every_hours: ngoai gio doc thi bo qua, khong goi mang', async () => {
  let goi = 0;
  const r = await crawlSource({ id: 'x', url: 'https://example.com/', every_hours: 24, trang_thai_doc: 'khong_co' }, { now: new Date('2026-12-11T05:00:00Z'), fetchImpl: async () => { goi += 1; return new Response(''); } });
  assert.equal(r.report.via, 'skipped_low_freq');
  assert.equal(goi, 0);
});

test('trang kiem tra may "One moment, please" la chan', () => {
  assert.equal(detectBlocked(200, '<html><head><title>One moment, please...</title></head><body></body></html>'), true);
});
