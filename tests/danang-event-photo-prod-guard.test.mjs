import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectLocalImgPaths,
  probeLiveLocalImages,
  stripUndeployedEventImages,
} from '../lib/d1-fill-from-bundle.mjs';
import {
  DANANG_PHOTO_REASONS,
  danangPhotoCoverage,
} from '../lib/danang-photo-block.mjs';

test('collectLocalImgPaths chỉ lấy đường dẫn /img/*.webp của kệ danang-events', () => {
  const snap = {
    shelves: [
      {
        id: 'danang-events',
        items: [
          {id: 'ev1', image: '/img/5c55e18738.webp', media: {src: '/img/5c55e18738.webp'}},
          {id: 'ev2', image: '/img/11e9bf0ffb.webp', media: {src: '/img/11e9bf0ffb.webp'}},
          {id: 'ev3', image: null, media: {src: null}},
          {id: 'ev4', image: 'https://salt.tikicdn.com/pic.jpg', media: {src: 'https://salt.tikicdn.com/pic.jpg'}},
        ],
      },
      {
        id: 'danang-places',
        items: [{id: 'pl1', image: '/img/14f5462865.webp', media: {src: '/img/14f5462865.webp'}}],
      },
    ],
  };
  assert.deepEqual(collectLocalImgPaths(snap), ['/img/5c55e18738.webp', '/img/11e9bf0ffb.webp']);
});

test('probeLiveLocalImages chỉ giữ HTTP 200 image/* và loại 404/text/lỗi mạng', async () => {
  const fetchMock = async (url) => {
    if (url.endsWith('/img/live123456.webp')) {
      return {status: 200, headers: {get: (k) => (k === 'content-type' ? 'image/webp' : null)}};
    }
    if (url.endsWith('/img/html200000.webp')) {
      return {status: 200, headers: {get: (k) => (k === 'content-type' ? 'text/html; charset=utf-8' : null)}};
    }
    if (url.endsWith('/img/timeout000.webp')) {
      throw new Error('timeout');
    }
    return {status: 404, headers: {get: () => 'text/html'}};
  };

  const res = await probeLiveLocalImages(
    ['/img/live123456.webp', '/img/11e9bf0ffb.webp', '/img/html200000.webp', '/img/timeout000.webp'],
    {baseUrl: 'https://jayt43.com/', fetchImpl: fetchMock}
  );
  assert.equal(res.checked, 4);
  assert.equal(res.live.has('/img/live123456.webp'), true);
  assert.equal(res.live.has('/img/11e9bf0ffb.webp'), false);
  assert.equal(res.live.has('/img/html200000.webp'), false);
  assert.equal(res.live.has('/img/timeout000.webp'), false);
  assert.equal(res.missing.length, 3);
});

test('stripUndeployedEventImages gỡ ảnh /img/ chưa deploy, giữ ảnh 200 và giữ nguyên kệ khác + phủ danangPhotoCoverage 100%', () => {
  const snap = {
    shelves: [
      {
        id: 'danang-events',
        items: [
          {
            id: 'danang-events:dn-event-chanel',
            title: 'Không Gian Trưng Bày CHANEL',
            image: '/img/5c55e18738.webp',
            photo_credit: {source_url: 'https://danangfantasticity.com/chanel', page_url: 'https://danangfantasticity.com/chanel'},
            media: {src: '/img/5c55e18738.webp', srcset: '', width: 480, height: 320, fallback: {type: 'text', active: false, excludeFromImageRow: false}},
          },
          {
            id: 'danang-events:dn-event-hoian',
            title: 'Hội An cuối năm 2026',
            image: '/img/11e9bf0ffb.webp',
            photo_credit: {source_url: 'https://danangfantasticity.com/hoian', page_url: 'https://danangfantasticity.com/hoian'},
            media: {src: '/img/11e9bf0ffb.webp', srcset: '', width: 480, height: 320, fallback: {type: 'text', active: false, excludeFromImageRow: false}},
          },
          {
            id: 'danang-events:dn-event-deployed',
            title: 'Sự kiện đã deploy ảnh',
            image: '/img/14f5462865.webp',
            photo_credit: {source_url: 'https://danangfantasticity.com/ok', page_url: 'https://danangfantasticity.com/ok'},
            media: {src: '/img/14f5462865.webp', srcset: '', width: 480, height: 320, fallback: {type: 'text', active: false, excludeFromImageRow: false}},
          },
          {
            id: 'danang-events:dn-event-kinofest',
            title: 'Tuần phim Đức KINOFEST 2026',
            image: null,
            photo_reason: DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED,
            media: {src: null, srcset: '', fallback: {type: 'text', active: true, excludeFromImageRow: true}},
          },
        ],
      },
      {
        id: 'danang-places',
        items: [
          {id: 'pl1', image: '/img/5c55e18738.webp', media: {src: '/img/5c55e18738.webp'}},
        ],
      },
    ],
  };

  const out = stripUndeployedEventImages(snap, new Set(['/img/14f5462865.webp']));
  assert.equal(out.checked, 3);
  assert.equal(out.stripped, 2);
  assert.equal(out.kept, 1);
  assert.deepEqual(out.removedPaths, ['/img/5c55e18738.webp', '/img/11e9bf0ffb.webp']);

  const [chanel, hoian, deployed, kinofest] = snap.shelves[0].items;
  assert.equal(chanel.image, null);
  assert.equal(chanel.media.src, null);
  assert.equal(chanel.media.fallback.active, true);
  assert.equal(chanel.photo_credit, undefined);
  assert.deepEqual(chanel.anh_may, {src: '/anh-may/5c55e18738.webp'}); // 16/12: bản web mới đọc ảnh qua /anh-may
  assert.equal(deployed.anh_may, undefined);
  assert.equal(kinofest.anh_may, undefined);
  assert.equal(chanel.photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_DEPLOYED);

  assert.equal(hoian.image, null);
  assert.equal(hoian.media.src, null);
  assert.equal(hoian.photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_DEPLOYED);

  assert.equal(deployed.image, '/img/14f5462865.webp');
  assert.equal(deployed.media.src, '/img/14f5462865.webp');
  assert.equal(deployed.photo_reason, undefined);

  assert.equal(kinofest.photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);

  // Không chạm kệ danang-places
  assert.equal(snap.shelves[1].items[0].image, '/img/5c55e18738.webp');

  // Độ phủ ảnh + lý do đạt 100%, không bị uncovered
  const cov = danangPhotoCoverage(snap);
  assert.equal(cov.coverage_pct, 100);
  assert.equal(cov.uncovered, 0);
});
