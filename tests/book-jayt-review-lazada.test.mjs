import test from 'node:test'; import assert from 'node:assert/strict';
import { attachBookJaytReviews } from '../lib/book-jayt-review.mjs';
const rv = (id) => ({ product_id: id, title: 'Sách thử', whyChoose: 'JayT chọn vì dễ đọc.', basis: ['300 trang'], quote: null });
test('gắn review sách Lazada theo id lazada:lazada:<số>', () => {
  const out = attachBookJaytReviews([{ id: 'lazada:lazada:2014882406' }, { id: 'lazada:lazada:1' }], { items: [rv('lazada:lazada:2014882406')] });
  assert.equal(out[0].jaytReview.product_id, 'lazada:lazada:2014882406');
  assert.equal(out[1].jaytReview, undefined);
});
test('sách Tiki vẫn gắn theo spid như cũ, id lạ bị bỏ', () => {
  const out = attachBookJaytReviews([{ id: 'tiki:book-tiki-555' }, { id: 'lazada:lazada:9' }], { items: [rv('tiki:555:555'), rv('lazada:9'), rv('shopee:lazada:9')] });
  assert.ok(out[0].jaytReview);
  assert.equal(out[1].jaytReview, undefined);
});