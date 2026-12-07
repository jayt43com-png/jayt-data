import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {applyDanangEventPhoto, createDanangEventPhotoMatcher} from '../scripts/build-snapshot.mjs';
import {DANANG_PHOTO_REASONS} from '../lib/danang-photo-block.mjs';

const fakeDeriveMedia = ({image} = {}) => ({
 src: image ?? null,
 srcset: '',
 width: null,
 height: null,
 fallback: {active: !image, excludeFromImageRow: !image}
});

describe('r4: giữ ảnh hợp lệ từ sổ ảnh phẳng trên kệ danang-events', () => {
 it('giữ nguyên media WebP từ sổ ảnh phẳng khi sổ sự kiện không khớp', () => {
  const approvedMedia = {
   src: '/media/fixture-1.webp',
   srcset: '/media/fixture-1.webp 1x, /media/fixture-2.webp 2x',
   width: 720,
   height: 720,
   fallback: {active: false, excludeFromImageRow: false}
  };
  const item = {
   id: 'ev-flat-ok',
   title: 'Sự kiện có ảnh từ sổ ảnh phẳng',
   image: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg',
   media: approvedMedia,
   photo_reason: DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED
  };
  const reason = applyDanangEventPhoto(item, {
   raw: {id: 'ev-flat-ok', source_url: 'https://danangfantasticity.com/su-kien-flat/'},
   eventPhoto: createDanangEventPhotoMatcher(null),
   usedSrc: new Set(),
   landmarkLedger: null,
   deriveMediaFn: fakeDeriveMedia,
   kind: 'poster'
  });
  assert.equal(reason, null);
  assert.equal(item.image, 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg');
  assert.equal(item.media.src, '/media/fixture-1.webp');
  assert.equal(item.media.srcset, '/media/fixture-1.webp 1x, /media/fixture-2.webp 2x');
  assert.equal(item.media.fallback.active, false);
  assert.equal(item.photo_reason, undefined);
 });

 it('vẫn fallback và gắn lý do khi sổ ảnh phẳng từ chối hoặc media chứa URL ngoài hay cờ AI', () => {
  const expiredItem = {
   id: 'ev-flat-expired',
   title: 'Sự kiện ảnh quá hạn 30 ngày',
   image: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg',
   media: {src: null, srcset: '', width: null, height: null, fallback: {active: true, excludeFromImageRow: true}}
  };
  const expiredReason = applyDanangEventPhoto(expiredItem, {
   raw: {id: 'ev-flat-expired', source_url: 'https://danangfantasticity.com/qua-han/'},
   eventPhoto: createDanangEventPhotoMatcher(null),
   usedSrc: new Set(),
   landmarkLedger: null,
   deriveMediaFn: fakeDeriveMedia
  });
  assert.equal(expiredItem.image, null);
  assert.equal(expiredItem.media.src, null);
  assert.equal(expiredItem.media.fallback.active, true);
  assert.equal(expiredReason, DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);

  const hotlinkItem = {
   id: 'ev-hotlink',
   title: 'Sự kiện có URL ngoài',
   image: 'https://evil.example/hotlink.jpg',
   media: {src: 'https://evil.example/hotlink.jpg', srcset: '', width: 720, height: 720, fallback: {active: false, excludeFromImageRow: false}}
  };
  applyDanangEventPhoto(hotlinkItem, {
   raw: {id: 'ev-hotlink', source_url: 'https://danangfantasticity.com/hotlink/', image_url: 'https://evil.example/hotlink.jpg'},
   eventPhoto: createDanangEventPhotoMatcher(null),
   usedSrc: new Set(),
   landmarkLedger: null,
   deriveMediaFn: fakeDeriveMedia
  });
  assert.equal(hotlinkItem.image, null);
  assert.equal(hotlinkItem.media.src, null);
  assert.equal(hotlinkItem.media.fallback.active, true);
  assert.equal(hotlinkItem.photo_reason, DANANG_PHOTO_REASONS.EVENT_UNVERIFIED);

  const protoRelItem = {
   id: 'ev-proto-rel',
   title: 'Sự kiện có URL hai gạch chéo',
   image: '//evil.example/hotlink.jpg',
   media: {src: '//evil.example/hotlink.jpg', srcset: '', width: 720, height: 720, fallback: {active: false, excludeFromImageRow: false}}
  };
  applyDanangEventPhoto(protoRelItem, {
   raw: {id: 'ev-proto-rel', source_url: 'https://danangfantasticity.com/proto-rel/', image_url: '//evil.example/hotlink.jpg'},
   eventPhoto: createDanangEventPhotoMatcher(null),
   usedSrc: new Set(),
   landmarkLedger: null,
   deriveMediaFn: fakeDeriveMedia
  });
  assert.equal(protoRelItem.image, null);
  assert.equal(protoRelItem.media.src, null);
  assert.equal(protoRelItem.media.fallback.active, true);
  assert.ok(protoRelItem.photo_reason);

  const aiItem = {
   id: 'ev-ai-raw',
   title: 'Sự kiện gắn cờ AI',
   image: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg',
   media: {src: '/media/fixture-1.webp', srcset: '/media/fixture-1.webp 1x', width: 720, height: 720, fallback: {active: false, excludeFromImageRow: false}}
  };
  applyDanangEventPhoto(aiItem, {
   raw: {id: 'ev-ai-raw', aiGenerated: true, source_url: 'https://danangfantasticity.com/ai/'},
   eventPhoto: createDanangEventPhotoMatcher(null),
   usedSrc: new Set(),
   landmarkLedger: null,
   deriveMediaFn: fakeDeriveMedia
  });
  assert.equal(aiItem.image, null);
  assert.equal(aiItem.media.src, null);
  assert.equal(aiItem.media.fallback.active, true);
 });

 it('vẫn gắn ảnh thật từ sổ sự kiện Đà Nẵng khi sổ có ảnh hợp lệ và an toàn khi dữ liệu thiếu', () => {
  const ledger = {
   schema: 'jayt-danang-landmark-ledger-v1',
   records: [],
   venues: [],
   brands: [],
   events: [
    {
     event_id: 'ev-dn-real',
     file: 'state/cloud/images/danang/f0e1d2c3b4.webp',
     width: 480,
     height: 320,
     source_width: 1920,
     source_height: 1280,
     source_image_url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/real.jpg',
     credit: 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)',
     license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
     source_url: 'https://danangfantasticity.com/le-hoi-that/',
     aiGenerated: false,
     status: 'ACTIVE'
    }
   ],
   misses: []
  };
  const item = {
   id: 'ev-dn-real',
   title: 'Lễ hội thật Đà Nẵng',
   media: {src: null, srcset: '', width: null, height: null, fallback: {active: true, excludeFromImageRow: true}}
  };
  const reason = applyDanangEventPhoto(item, {
   raw: {id: 'ev-dn-real', source_url: 'https://danangfantasticity.com/le-hoi-that/'},
   eventPhoto: createDanangEventPhotoMatcher(ledger),
   usedSrc: new Set(),
   landmarkLedger: ledger,
   deriveMediaFn: fakeDeriveMedia,
   kind: 'poster'
  });
  assert.equal(reason, null);
  assert.ok(item.image?.startsWith('/img/'));
  assert.ok(item.image?.endsWith('/f0e1d2c3b4.webp'));
  assert.equal(item.media.src, item.image);
  assert.equal(item.media.fallback.active, false);
  assert.equal(item.photo_credit?.source_url, 'https://danangfantasticity.com/le-hoi-that/');
  assert.equal(item.photo_reason, undefined);

  assert.equal(applyDanangEventPhoto(null), null);
  const missingMediaItem = {id: 'ev-empty', title: 'Sự kiện thiếu media', media: null};
  assert.equal(applyDanangEventPhoto(missingMediaItem, {deriveMediaFn: fakeDeriveMedia}), DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);
  assert.equal(missingMediaItem.media.src, null);
 });
});
