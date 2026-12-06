import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  attachBookJaytReviews,
  isValidTikiProductId,
  isValidReviewQuote
} from '../lib/book-jayt-review.mjs';

const DATA_URL = new URL('../data/review-jayt/sach.json', import.meta.url);

test('isValidTikiProductId chi nhan dang tiki:<so>:<so>', () => {
  assert.equal(isValidTikiProductId('tiki:273819808:75953558'), true);
  assert.equal(isValidTikiProductId('tiki:273819808'), false);
  assert.equal(isValidTikiProductId('273819808:75953558'), false);
  assert.equal(isValidTikiProductId('tiki:abc:123'), false);
  assert.equal(isValidTikiProductId(null), false);
  assert.equal(isValidTikiProductId(undefined), false);
});

test('attachBookJaytReviews noi dung 5 sach co product_id, bo qua alchemist null va khong dot bien dau vao', () => {
  const doc = JSON.parse(readFileSync(DATA_URL, 'utf8'));
  const books = [
    { product_id: 'tiki:273819808:75953558', title: 'Tâm lý học về tiền' },
    { product_id: 'tiki:271118010:271118013', title: 'Giao tiếp bất bạo động' },
    { product_id: 'tiki:214186191:214186193', title: 'Những kẻ xuất chúng' },
    { product_id: 'tiki:274363543:274363544', title: 'Con đường chẳng mấy ai đi' },
    { product_id: 'tiki:278856619:278856628', title: 'Cô bé hàng xóm và bốn viên kẹo' },
    { product_id: null, title: 'Nhà giả kim' },
    { product_id: 'tiki:999999999:111111111', title: 'Sách khác' }
  ];

  const out = attachBookJaytReviews(books, doc);
  assert.equal(out.length, books.length);
  assert.equal(out[0].jaytReview.id, 'money');
  assert.equal(out[1].jaytReview.id, 'communication');
  assert.equal(out[2].jaytReview.id, 'outliers');
  assert.equal(out[3].jaytReview.id, 'less-travelled');
  assert.equal(out[4].jaytReview.id, 'neighbour');
  assert.equal(Object.prototype.hasOwnProperty.call(out[5], 'jaytReview'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(out[6], 'jaytReview'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(books[0], 'jaytReview'), false);
});

test('attachBookJaytReviews loc quote chua verified, giu quote verified hop le va chiu duoc du lieu thieu', () => {
  const doc = {
    schema: 'jayt-review-v1',
    type: 'sach',
    items: [
      {
        id: 'money',
        product_id: 'tiki:273819808:75953558',
        whyChoose: 'Lý do chọn sách rõ ràng.',
        basis: ['384 trang'],
        quote: { text: 'Trích dẫn chưa xác minh', verified: false, url: 'https://tiki.vn/a' }
      },
      {
        id: 'communication',
        product_id: 'tiki:271118010:271118013',
        whyChoose: 'Khung bốn bước dễ áp dụng.',
        basis: ['268 trang'],
        quote: { text: 'Trích dẫn đã xác minh từ trang bán', verified: true, url: 'https://tiki.vn/b' }
      },
      {
        id: 'broken',
        product_id: 'tiki:111:222',
        whyChoose: '',
        basis: []
      }
    ]
  };

  assert.equal(isValidReviewQuote(null), true);
  assert.equal(isValidReviewQuote({ text: 'Hay!', verified: true, url: 'https://tiki.vn/x' }), false);
  assert.equal(isValidReviewQuote({ text: 'Hay', verified: true, url: 'http://tiki.vn/x' }), false);

  const out = attachBookJaytReviews([
    { product_id: 'tiki:273819808:75953558' },
    { product_id: 'tiki:271118010:271118013' },
    { product_id: 'tiki:111:222' }
  ], doc);

  assert.equal(out[0].jaytReview.quote, null);
  assert.equal(out[1].jaytReview.quote.verified, true);
  assert.equal(out[1].jaytReview.quote.text, 'Trích dẫn đã xác minh từ trang bán');
  assert.equal(Object.prototype.hasOwnProperty.call(out[2], 'jaytReview'), false);

  assert.deepEqual(attachBookJaytReviews(null, doc), []);
  assert.deepEqual(attachBookJaytReviews([{ product_id: 'tiki:273819808:75953558' }], null), [
    { product_id: 'tiki:273819808:75953558' }
  ]);
});

test('kệ books dùng id tiki:book-tiki-<spid> vẫn khớp review theo spid (06/12 TĐH)', async () => {
  const {attachBookJaytReviews: attach} = await import('../lib/book-jayt-review.mjs');
  const doc = {items: [{id: 'money', product_id: 'tiki:273819808:75953558', whyChoose: 'Một lý do đủ rõ.', basis: ['mô tả sách'], quote: null}]};
  const out = attach([{id: 'tiki:book-tiki-75953558'}, {id: 'tiki:book-tiki-1'}], doc);
  assert.equal(out[0].jaytReview.id, 'money');
  assert.equal(out[1].jaytReview, undefined);
});