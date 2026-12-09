// 09/12 TĐH: chip Tiki chỉ hiện 31/157 món vì kho deal sâu Tiki 154/200 là sách, mà lưới deal trang chủ
// (studio ui/home-v3.js collectUnifiedDeals) loại món tên bắt đầu "Sách" (sách có kệ riêng).
// Khâu chọn phải giữ món không phải sách trước, sách tối đa 20% suất; thiếu món thì bù sách để tổng không rơi.
import test from 'node:test';
import assert from 'node:assert/strict';
import {isBookTitle, pickWithBookShare} from '../lib/at-scan-live-pool.mjs';
import {collectAtDeepDeals} from '../scripts/at-deep-deals-job.mjs';

test('isBookTitle khớp đúng luật lưới deal: tên bắt đầu "Sách" (có/không dấu, hoa/thường)', () => {
 assert.equal(isBookTitle('Sách Nhà Giả Kim'), true);
 assert.equal(isBookTitle('sach tu nha ra the gioi'), true);
 assert.equal(isBookTitle('  SÁCH - Đắc Nhân Tâm'), true);
 assert.equal(isBookTitle('Bình giữ nhiệt inox 500ml'), false);
 assert.equal(isBookTitle('Kệ sách gỗ 3 tầng'), false);
 assert.equal(isBookTitle('Sạc dự phòng 10000mAh'), false);
 assert.equal(isBookTitle(''), false);
 assert.equal(isBookTitle(null), false);
});

const mk = (n, book) => Array.from({length: n}, (_, i) => ({id: `${book ? 'b' : 'n'}${i}`, name: book ? `Sách số ${i}` : `Nồi chiên ${i}`}));

test('pickWithBookShare: đủ món thường thì sách chỉ chiếm tối đa 20% suất, giữ thứ tự gốc trong từng nhóm', () => {
 const sorted = [...mk(8, true), ...mk(6, false)];
 const kept = pickWithBookShare(sorted, 5, {titleOf: x => x.name});
 assert.equal(kept.length, 5);
 assert.deepEqual(kept.filter(x => isBookTitle(x.name)).map(x => x.id), ['b0']);
 assert.deepEqual(kept.filter(x => !isBookTitle(x.name)).map(x => x.id), ['n0', 'n1', 'n2', 'n3']);
});

test('pickWithBookShare: thiếu món thường thì bù sách, tổng không rơi', () => {
 const kept = pickWithBookShare([...mk(8, true), ...mk(2, false)], 5, {titleOf: x => x.name});
 assert.equal(kept.length, 5);
 assert.equal(kept.filter(x => !isBookTitle(x.name)).length, 2);
});

test('pickWithBookShare: kho nhỏ hơn suất thì giữ hết, không bịa', () => {
 assert.equal(pickWithBookShare([...mk(2, true), ...mk(1, false)], 10, {titleOf: x => x.name}).length, 3);
 assert.deepEqual(pickWithBookShare([], 5), []);
});

test('collectAtDeepDeals: Tiki 200 suất không bị sách chiếm (sách giảm sâu hơn vẫn không đẩy món thường ra)', () => {
 const at = '2026-12-09T10:00:00.000Z';
 const item = (pid, name, pct) => {
  const orig = 200000;
  const price = Math.round(orig * (100 - pct) / 100);
  const url = `https://tiki.vn/san-pham-p${pid}.html`;
  return {domain: 'tiki.vn', product_id: pid, name, price_original: orig, price_vnd: price, pct,
   image: `https://salt.tikicdn.com/cache/280x280/ts/product/aa/bb/${pid}.jpg`, url,
   aff_link: `https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=${encodeURIComponent(url)}`,
   cate: null, shop_name: 'Tiki Trading', update_time: at};
 };
 const items = [];
 for (let i = 0; i < 30; i++) items.push(item(String(1000000 + i), `Sách hay số ${i}`, 70));
 for (let i = 0; i < 30; i++) items.push(item(String(2000000 + i), `Bình giữ nhiệt số ${i}`, 40));
 const out = collectAtDeepDeals({'tiki.vn.json': {schema: 'jayt-at-scan-v1', at, domain: 'tiki.vn', items}}, {
  now: Date.parse('2026-12-09T11:00:00Z'), capPerPlatform: 10
 });
 const tiki = out.records.filter(r => r.platform === 'tiki');
 assert.equal(tiki.length, 10);
 assert.equal(tiki.filter(r => isBookTitle(r.title)).length, 2);
 assert.equal(out.counts.by_platform.tiki, 10);
});
