// 08/12 TĐH (Chủ tịch: "review sách chưa nối?"): review JayT phải vào snapshot D1 trang thật đọc, không chỉ gói tĩnh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachSnapshotBookReviews, snapshotBookReview } from '../lib/book-jayt-review.mjs';
import { copyGate } from '../lib/copy-gate.mjs';
import { schemaErrors } from '../lib/site-snapshot.mjs';

const doc = JSON.parse(readFileSync(new URL('../data/review-jayt/sach.json', import.meta.url), 'utf8'));
const schema = JSON.parse(readFileSync(new URL('../config/site-snapshot-v1.schema.json', import.meta.url), 'utf8'));
const tiki = doc.items.find(row => /^tiki:\d+:\d+$/.test(row.product_id) && row.whyChoose && row.basis?.length);
const spid = tiki.product_id.split(':')[2];
const ALLOWED = new Set(['verdict', 'whenToRead', 'whyChoose', 'future', 'forWho', 'notFor', 'value', 'basis', 'quote']);
const reviewSchema = schema.$defs.item.properties.jaytReview;

test('sách trên kệ (tiki:book-tiki-<spid>) nhận bản review gọn, chỉ trường khối JayT đánh giá dùng, hợp schema', () => {
  const items = [{ id: `tiki:book-tiki-${spid}`, title: tiki.title }, { id: 'tiki:book-tiki-1', title: 'Sách khác' }];
  const out = attachSnapshotBookReviews(items, doc, copyGate);
  assert.equal(out.length, 2);
  const rv = out[0].jaytReview;
  assert.ok(rv, 'sách có bài phải mang jaytReview');
  assert.equal(rv.whyChoose, tiki.whyChoose.trim());
  assert.ok(rv.basis.length >= 1 && rv.basis.length <= 6);
  for (const key of Object.keys(rv)) assert.ok(ALLOWED.has(key), `trường thừa ${key}`);
  assert.deepEqual(schemaErrors(rv, reviewSchema, schema), []);
  assert.equal(Object.hasOwn(out[1], 'jaytReview'), false, 'sách không có bài thì không vẽ khối');
  assert.equal(Object.hasOwn(items[0], 'jaytReview'), false, 'không đột biến đầu vào');
});

test('whyChoose trượt cổng chữ hoặc mọi dòng căn cứ trượt thì bỏ cả bài', () => {
  const badWhy = { ...tiki, whyChoose: 'Hợp người mê hoa hồng và tiếp thị' };
  assert.equal(snapshotBookReview(badWhy, copyGate), null);
  const badBasis = { ...tiki, basis: ['Xem https://tiki.vn để biết thêm', 'Bản cập nhật mới'] };
  assert.equal(snapshotBookReview(badBasis, copyGate), null);
  const out = attachSnapshotBookReviews([{ id: `tiki:book-tiki-${spid}` }], { items: [badWhy] }, copyGate);
  assert.equal(Object.hasOwn(out[0], 'jaytReview'), false);
});

test('dòng phụ trượt cổng chữ thì bỏ riêng dòng đó, bài vẫn lên; không câu cấm nào lọt', () => {
  const rv = snapshotBookReview({ ...tiki, forWho: 'Hợp người mê hoa hồng', value: ['Biết chọn khung giờ cố định', 'Đọc chậm từng chương'], basis: [...tiki.basis, 'Xem https://tiki.vn'] }, copyGate);
  assert.ok(rv, 'bài vẫn lên');
  assert.equal(Object.hasOwn(rv, 'forWho'), false);
  assert.deepEqual(rv.value, ['Đọc chậm từng chương']);
  assert.equal(rv.basis.some(line => line.includes('https')), false);
  for (const line of [rv.verdict, rv.whenToRead, rv.whyChoose, rv.future, rv.notFor, ...rv.basis, ...rv.value].filter(Boolean)) assert.ok(copyGate(line), line);
});

test('biên: thiếu whyChoose hoặc basis, thiếu tài liệu, thiếu cổng đều không gắn', () => {
  assert.equal(snapshotBookReview({ ...tiki, whyChoose: '' }, copyGate), null);
  assert.equal(snapshotBookReview({ ...tiki, basis: [] }, copyGate), null);
  assert.equal(snapshotBookReview(tiki, null), null);
  const items = [{ id: `tiki:book-tiki-${spid}` }];
  assert.deepEqual(attachSnapshotBookReviews(items, null, copyGate), [{ id: `tiki:book-tiki-${spid}` }]);
  assert.deepEqual(attachSnapshotBookReviews(null, doc, copyGate), []);
});

test('trích dẫn chỉ đi kèm khi đã xác minh và link https', () => {
  const withQuote = { ...tiki, quote: { verified: true, text: 'Một câu ngắn đáng nhớ', url: 'https://tiki.vn/sach' } };
  assert.deepEqual(snapshotBookReview(withQuote, copyGate).quote, { verified: true, text: 'Một câu ngắn đáng nhớ', url: 'https://tiki.vn/sach' });
  const unverified = { ...tiki, quote: { verified: false, text: 'Câu chưa xác minh', url: 'https://tiki.vn/sach' } };
  assert.equal(Object.hasOwn(snapshotBookReview(unverified, copyGate), 'quote'), false);
});

test('schema chặn trường lạ và câu chứa link trong jaytReview', () => {
  const ok = snapshotBookReview(tiki, copyGate);
  assert.ok(schemaErrors({ ...ok, extra: 'x' }, reviewSchema, schema).length > 0);
  assert.ok(schemaErrors({ ...ok, forWho: 'xem https://a.b' }, reviewSchema, schema).length > 0);
  assert.ok(schemaErrors({ whyChoose: ok.whyChoose }, reviewSchema, schema).length > 0, 'thiếu basis');
});

test('nối dây: build-snapshot đọc sách.json, cloud-feed-jobs đưa vào đầu vào gộp', () => {
  const build = readFileSync(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
  assert.match(build, /paths\.bookJaytReviews = 'data\/review-jayt\/sach\.json'/);
  assert.match(build, /attachSnapshotBookReviews\(target\.items, input\.bookJaytReviews, copyGate\)/);
  assert.match(build, /const slimInput = \{[^\n]*bookJaytReviews: undefined/, 'dòng D1 không chở cả sách.json (trần ~9 MB)');
  const cloud = readFileSync(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
  assert.match(cloud, /merged\.bookJaytReviews = await optional\('data\/review-jayt\/sach\.json'\)/);
});
