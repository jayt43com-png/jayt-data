import test from 'node:test';
import assert from 'node:assert/strict';
import {
 orderGallery,
 selectLazadaQueue,
 isLazadaBlocked,
 isLazadaEmptyCached,
 isLazadaChallengeUrl,
 updateLazadaState,
 classifyGallery,
 buildGalleryItem,
 defaultClassifyUrl,
 LAZADA_BLOCK_MS,
 LAZADA_EMPTY_TTL_MS,
 GALLERY_FRESH_MS,
} from '../scripts/deal-gallery-job.mjs';

test('orderGallery: flags thieu, null, sai do dai hoac khong phai boolean -> giu nguyen thu tu va tra mang moi', () => {
 const src = ['https://lzd-img-global.slatic.net/g/p/1.jpg', 'https://lzd-img-global.slatic.net/g/p/2.jpg', 'https://lzd-img-global.slatic.net/g/p/3.jpg'];
 const outNoFlags = orderGallery(src);
 assert.deepEqual(outNoFlags, src);
 assert.notEqual(outNoFlags, src);
 assert.deepEqual(orderGallery(src, null), src);
 assert.deepEqual(orderGallery(src, [true]), src);
 assert.deepEqual(orderGallery(src, [true, null, false]), src);
 assert.deepEqual(orderGallery(null), []);
 assert.deepEqual(orderGallery(undefined), []);
 assert.deepEqual(orderGallery([]), []);
});

test('orderGallery: co flags hai chieu (banner truoc/sau, toan banner, toan sach) va giu thu tu trong tung nhom', () => {
 const urls1 = ['b1', 'b2', 'c1', 'c2'];
 const flags1 = [true, true, false, false];
 assert.deepEqual(orderGallery(urls1, flags1), ['c1', 'c2', 'b1', 'b2']);
 assert.deepEqual(urls1, ['b1', 'b2', 'c1', 'c2']);
 assert.deepEqual(flags1, [true, true, false, false]);

 const urls2 = ['c1', 'b1', 'c2', 'b2'];
 const flags2 = [false, true, false, true];
 assert.deepEqual(orderGallery(urls2, flags2), ['c1', 'c2', 'b1', 'b2']);

 assert.deepEqual(orderGallery(['b1', 'b2', 'b3'], [true, true, true]), ['b1', 'b2', 'b3']);
 assert.deepEqual(orderGallery(['c1', 'c2', 'c3'], [false, false, false]), ['c1', 'c2', 'c3']);
});

test('orderGallery: loai trung va cat toi da 5 anh (xep sach len dau truoc khi cat)', () => {
 assert.deepEqual(
  orderGallery(['b1', 'c1', 'b1', 'c2', 'c1', 'b2'], [true, false, true, false, false, true]),
  ['c1', 'c2', 'b1', 'b2']
 );
 assert.deepEqual(orderGallery(['u1', 'u2', 'u1', 'u3', 'u2']), ['u1', 'u2', 'u3']);

 const seven = ['b1', 'b2', 'b3', 'b4', 'b5', 'c1', 'c2'];
 const sevenFlags = [true, true, true, true, true, false, false];
 assert.deepEqual(orderGallery(seven, sevenFlags), ['c1', 'c2', 'b1', 'b2', 'b3']);
 assert.deepEqual(orderGallery(['1', '2', '3', '4', '5', '6', '7']), ['1', '2', '3', '4', '5']);
});

test('selectLazadaQueue: uu tien Lazada banner + chua gallery truoc, bo qua muc tuoi va khong vuot max', () => {
 const now = Date.parse('2026-12-01T12:00:00.000Z');
 const freshIso = new Date(now - GALLERY_FRESH_MS + 3600000).toISOString();
 const staleIso = new Date(now - GALLERY_FRESH_MS - 3600000).toISOString();
 const rows = [
  {id: 'tiki-1', platform: 'Tiki', imageKind: 'banner'},
  {id: 'lz-normal-no', platform: 'Lazada'},
  {id: 'lz-banner-fresh', platform: 'Lazada', imageKind: 'banner'},
  {id: 'lz-banner-stale-gal', platform: 'Lazada', imageKind: 'banner', gallery: ['u1', 'u2']},
  {id: 'lz-banner-no-1', platform: 'Lazada', imageKind: 'banner'},
  {id: 'lz-normal-stale-gal', platform: 'Lazada', gallery: ['u1', 'u2']},
  {id: 'lz-banner-no-2', platform: 'Lazada', image_kind: 'banner'},
  {id: 'lz-banner-no-1', platform: 'Lazada', imageKind: 'banner'},
  null,
 ];
 const items = {
  'lz-banner-fresh': {urls: ['u1', 'u2'], fetched_at: freshIso},
  'lz-banner-stale-gal': {urls: ['u1', 'u2'], fetched_at: staleIso},
  'lz-normal-stale-gal': {urls: ['u1', 'u2'], fetched_at: staleIso},
 };

 const full = selectLazadaQueue(rows, items, {}, {now, max: 10});
 assert.deepEqual(full.map(r => r.id), [
  'lz-banner-no-1',
  'lz-banner-no-2',
  'lz-banner-stale-gal',
  'lz-normal-no',
  'lz-normal-stale-gal',
 ]);

 const capped = selectLazadaQueue(rows, items, {}, {now, max: 2});
 assert.deepEqual(capped.map(r => r.id), ['lz-banner-no-1', 'lz-banner-no-2']);
 assert.deepEqual(selectLazadaQueue(rows, items, {}, {now, max: 0}), []);
 assert.deepEqual(selectLazadaQueue(null, null, null, null), []);
});

test('trang thai cho Lazada: gap captcha/punish/x5secdata -> cho 12h, chua het han -> bo qua, het han -> thu lai', () => {
 assert.equal(LAZADA_BLOCK_MS, 12 * 3600000);
 assert.equal(isLazadaChallengeUrl('https://www.lazada.vn/punish?x5secdata=abc'), true);
 assert.equal(isLazadaChallengeUrl('https://www.lazada.vn/captcha/verify'), true);
 assert.equal(isLazadaChallengeUrl('https://www.lazada.vn/products/san-pham-i123.html'), false);
 assert.equal(isLazadaChallengeUrl(null), false);

 const t0 = Date.parse('2026-12-01T12:00:00.000Z');
 const rows = [{id: 'lz-1', platform: 'Lazada', imageKind: 'banner'}];
 const blockedState = updateLazadaState(null, {blocked: true}, t0);
 assert.equal(blockedState.schema, 'deal-gallery-lazada-state-v1');
 assert.equal(blockedState.lazadaBlockedUntil, new Date(t0 + LAZADA_BLOCK_MS).toISOString());

 const tDuring = t0 + 11 * 3600000 + 59 * 60000;
 assert.equal(isLazadaBlocked(blockedState, tDuring), true);
 assert.deepEqual(selectLazadaQueue(rows, {}, blockedState, {now: tDuring, max: 30}), []);

 const tAfter = t0 + LAZADA_BLOCK_MS;
 assert.equal(isLazadaBlocked(blockedState, tAfter), false);
 assert.deepEqual(selectLazadaQueue(rows, {}, blockedState, {now: tAfter, max: 30}).map(r => r.id), ['lz-1']);

 const clearedState = updateLazadaState(blockedState, {blocked: false, okIds: ['lz-1']}, tAfter + 1000);
 assert.equal(clearedState.lazadaBlockedUntil, null);
});

test('cache empty 24h: bo qua trang rong trong 24h, het 24h tu thu lai va don muc het han', () => {
 assert.equal(LAZADA_EMPTY_TTL_MS, 24 * 3600000);
 const t0 = Date.parse('2026-12-01T12:00:00.000Z');
 const rows = [
  {id: 'lz-empty-1', platform: 'Lazada', imageKind: 'banner'},
  {id: 'lz-other-2', platform: 'Lazada'},
 ];

 const state = updateLazadaState(null, {blocked: true, emptyIds: ['lz-empty-1']}, t0);
 assert.equal(state.empty['lz-empty-1'].status, 'empty');
 assert.equal(state.empty['lz-empty-1'].until, new Date(t0 + LAZADA_EMPTY_TTL_MS).toISOString());

 const t13h = t0 + 13 * 3600000;
 assert.equal(isLazadaBlocked(state, t13h), false);
 assert.equal(isLazadaEmptyCached(state, 'lz-empty-1', t13h), true);
 assert.deepEqual(selectLazadaQueue(rows, {}, state, {now: t13h, max: 10}).map(r => r.id), ['lz-other-2']);

 const t24h = t0 + LAZADA_EMPTY_TTL_MS;
 assert.equal(isLazadaEmptyCached(state, 'lz-empty-1', t24h), false);
 assert.deepEqual(selectLazadaQueue(rows, {}, state, {now: t24h, max: 10}).map(r => r.id), ['lz-empty-1', 'lz-other-2']);

 const pruned = updateLazadaState(state, {}, t24h + 1000);
 assert.equal(pruned.empty['lz-empty-1'], undefined);

 const recovered = updateLazadaState(state, {okIds: ['lz-empty-1']}, t0 + 1000);
 assert.equal(recovered.empty['lz-empty-1'], undefined);
});

test('classifyGallery va buildGalleryItem: khong goi mang/OCR, khong bia flags, dem anh chua phan loai', () => {
 const t0 = Date.parse('2026-12-01T12:00:00.000Z');
 const hashUrls = [
  'https://lzd-img-global.slatic.net/g/p/a1b2c3.jpg_720x720q80.jpg_.webp',
  'https://lzd-img-global.slatic.net/g/p/d4e5f6.jpg_720x720q80.jpg_.webp',
 ];
 const resHash = buildGalleryItem(hashUrls, 'https://www.lazada.vn/products/a-i1.html', {now: t0, classify: defaultClassifyUrl});
 assert.equal(resHash.item.flags, undefined);
 assert.equal(resHash.unclassified, 2);
 assert.deepEqual(resHash.item.urls, hashUrls);

 const hintUrls = [
  'https://cdn2.cellphones.com.vn/media/phone-banner.jpg',
  'https://cdn2.cellphones.com.vn/media/phone-1.jpg',
 ];
 const resHint = buildGalleryItem(hintUrls, 'https://cellphones.com.vn/phone.html', {now: t0, classify: defaultClassifyUrl});
 assert.deepEqual(resHint.item.urls, [
  'https://cdn2.cellphones.com.vn/media/phone-1.jpg',
  'https://cdn2.cellphones.com.vn/media/phone-banner.jpg',
 ]);
 assert.deepEqual(resHint.item.flags, [false, true]);
 assert.equal(resHint.unclassified, 1);

 const customUrls = [
  'https://lzd-img-global.slatic.net/g/p/1.jpg',
  'https://lzd-img-global.slatic.net/g/p/2.jpg',
  'https://lzd-img-global.slatic.net/g/p/3.jpg',
 ];
 const resCustom = buildGalleryItem(customUrls, 'https://www.lazada.vn/products/b-i2.html', {
  now: t0,
  classify: u => u.endsWith('/1.jpg'),
 });
 assert.deepEqual(resCustom.item.urls, [
  'https://lzd-img-global.slatic.net/g/p/2.jpg',
  'https://lzd-img-global.slatic.net/g/p/3.jpg',
  'https://lzd-img-global.slatic.net/g/p/1.jpg',
 ]);
 assert.deepEqual(resCustom.item.flags, [false, false, true]);
 assert.equal(resCustom.unclassified, 0);

 assert.deepEqual(classifyGallery(['u1', 'u2'], () => false), {flags: [false, false], unclassified: 0});
 assert.deepEqual(classifyGallery(['u1', 'u2']), {flags: null, unclassified: 2});
});
