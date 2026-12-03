import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberRatings, applyRatingMemory} from '../lib/rating-memory.mjs';

const H = 3600000, t0 = Date.parse('2026-12-03T06:00:00Z');
const snap = items => ({shelves: [{id: 'deals', items}]});
const rated = (id, at, extra = {}) => ({id, goPath: '/go/' + id, rating_avg: 4.6, review_count: 120, ratingSource: {checkedAt: new Date(at).toISOString(), goPath: '/go/' + id}, ...extra});

test('dương: món có sao lượt trước, lượt mới thiếu sao -> gắn lại sao cũ kèm giờ nguồn cũ', () => {
  const mem = rememberRatings(null, snap([rated('a', t0 - H)]), t0);
  const next = snap([{id: 'a', goPath: '/go/a', sold: 50}]);
  assert.equal(applyRatingMemory(next, mem, t0 + 2 * H), 1);
  const [a] = next.shelves[0].items;
  assert.equal(a.rating_avg, 4.6); assert.equal(a.review_count, 120);
  assert.equal(a.ratingSource.checkedAt, new Date(t0 - H).toISOString(), 'không làm mới giờ nguồn');
  assert.equal(a.ratingSource.goPath, '/go/a');
  assert.ok(a.rating_line);
});

test('âm: không nguồn / sao sai / khác /go / món đã có sao -> không gắn', () => {
  const mem = rememberRatings(null, snap([
    {id: 'nosrc', goPath: '/go/nosrc', rating_avg: 4.5, review_count: 9},
    rated('bad', t0 - H, {rating_avg: 6}),
    rated('zero', t0 - H, {review_count: 0}),
    rated('moved', t0 - H),
    rated('has', t0 - H)]), t0);
  assert.deepEqual(Object.keys(mem.ratings).sort(), ['has', 'moved']);
  const next = snap([{id: 'nosrc', goPath: '/go/nosrc'}, {id: 'moved', goPath: '/go/khac'}, {id: 'has', goPath: '/go/has', rating_avg: 3.9, review_count: 4}]);
  assert.equal(applyRatingMemory(next, mem, t0), 0);
  assert.equal(next.shelves[0].items[2].rating_avg, 3.9, 'sao hiện có được giữ nguyên');
});

test('biên: đúng 72 giờ là hết hạn và bị xóa khỏi bộ nhớ; 71 giờ vẫn gắn', () => {
  const mem = rememberRatings(null, snap([rated('a', t0)]), t0);
  const s71 = snap([{id: 'a', goPath: '/go/a'}]);
  assert.equal(applyRatingMemory(s71, mem, t0 + 71 * H), 1);
  assert.equal(applyRatingMemory(snap([{id: 'a', goPath: '/go/a'}]), mem, t0 + 72 * H), 0);
  assert.deepEqual(rememberRatings(mem, snap([]), t0 + 72 * H).ratings, {});
});

test('sao gắn lại không làm mới hạn; sao mới hơn thay sao cũ', () => {
  let mem = rememberRatings(null, snap([rated('a', t0)]), t0);
  const carried = snap([{id: 'a', goPath: '/go/a'}]);
  applyRatingMemory(carried, mem, t0 + 10 * H);
  mem = rememberRatings(mem, carried, t0 + 10 * H);
  assert.equal(mem.ratings.a.observedAt, new Date(t0).toISOString());
  mem = rememberRatings(mem, snap([rated('a', t0 + 20 * H, {rating_avg: 4.8})]), t0 + 20 * H);
  assert.equal(mem.ratings.a.rating_avg, 4.8);
});

test('giờ nguồn ở tương lai không được nhớ', () => {
  assert.deepEqual(rememberRatings(null, snap([rated('a', t0 + H)]), t0).ratings, {});
});
