import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 applyDanangEventPhoto,
 createDanangEventPhotoMatcher,
 trustedEventPhotoLedger
} from '../scripts/build-snapshot.mjs';
import {DANANG_PHOTO_REASONS, danangPhotoCoverage} from '../lib/danang-photo-block.mjs';
import {eventsFromPosts} from '../lib/venue-events.mjs';
import {runEventPhotoJob} from '../scripts/danang-landmark-photo-job.mjs';

const fakeDeriveMedia = ({image} = {}) => ({
 src: image ?? null,
 srcset: '',
 width: null,
 height: null,
 fallback: {active: !image, excludeFromImageRow: !image}
});

function makeFakeMagick(dimByPayload) {
 return async (args, input) => {
  if (args.includes('info:')) {
   const dims = dimByPayload.get(input.toString('utf8'));
   if (!dims) throw Error('MAGICK_EXIT_1');
   return Buffer.from(`${dims[0]} ${dims[1]}\n`);
  }
  return Buffer.concat([Buffer.from('RIFF\x20\x00\x00\x00WEBP'), input]);
 };
}

function makeFakeFetch(payloads) {
 const requested = [];
 const fetchImpl = async url => {
  requested.push(url);
  const item = payloads.get(url);
  if (!item) return {status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0)};
  const buf = Buffer.from(item.body);
  return {
   status: item.status ?? 200,
   url: item.finalUrl ?? url,
   headers: new Headers({'content-type': item.contentType ?? 'image/jpeg'}),
   arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  };
 };
 return {fetchImpl, requested};
}

describe('nối kệ danang-events với sổ ảnh trong build-snapshot.mjs', () => {
 it('gắn ảnh khi sổ có ảnh hợp lệ, từ chối ảnh < 720, host lạ, ảnh ngoài sổ và chống trùng ảnh nhưng vẫn giữ sự kiện', () => {
  const ledger = {
   schema: 'jayt-danang-landmark-ledger-v1',
   records: [],
   venues: [],
   brands: [],
   events: [
    {
     event_id: 'ev-valid',
     file: 'state/cloud/images/danang/a1b2c3d4e5.webp',
     width: 480,
     height: 320,
     source_width: 1920,
     source_height: 1280,
     source_image_url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/valid.jpg',
     credit: 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)',
     license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
     source_url: 'https://danangfantasticity.com/su-kien-hop-le/',
     aiGenerated: false,
     status: 'ACTIVE'
    },
    {
     event_id: 'ev-below-720',
     file: 'state/cloud/images/danang/b1b2c3d4e5.webp',
     width: 480,
     height: 320,
     source_width: 1000,
     source_height: 563,
     source_image_url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/small.jpg',
     credit: 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)',
     license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
     source_url: 'https://danangfantasticity.com/su-kien-anh-nho/',
     aiGenerated: false,
     status: 'ACTIVE'
    },
    {
     event_id: 'ev-foreign-img-host',
     file: 'state/cloud/images/danang/c1b2c3d4e5.webp',
     width: 480,
     height: 320,
     source_width: 1920,
     source_height: 1280,
     source_image_url: 'https://evil.example/wp-content/uploads/2026/12/foreign.jpg',
     credit: 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)',
     license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
     source_url: 'https://danangfantasticity.com/su-kien-anh-host-la/',
     aiGenerated: false,
     status: 'ACTIVE'
    },
    {
     event_id: 'ev-foreign-page-host',
     file: 'state/cloud/images/danang/d1b2c3d4e5.webp',
     width: 480,
     height: 320,
     source_width: 1920,
     source_height: 1280,
     source_image_url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/ok2.jpg',
     credit: 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)',
     license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
     source_url: 'https://evil.example/su-kien-trang-host-la/',
     aiGenerated: false,
     status: 'ACTIVE'
    },
    {
     event_id: 'ev-http-img',
     file: 'state/cloud/images/danang/e1b2c3d4e5.webp',
     width: 480,
     height: 320,
     source_width: 1920,
     source_height: 1280,
     source_image_url: 'http://danangfantasticity.com/wp-content/uploads/2026/12/http.jpg',
     credit: 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)',
     license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
     source_url: 'https://danangfantasticity.com/su-kien-http/',
     aiGenerated: false,
     status: 'ACTIVE'
    }
   ],
   misses: [
    {
     id: 'event:ev-no-photo',
     event_id: 'ev-no-photo',
     source_url: 'https://danangfantasticity.com/kinofest/',
     reason: 'EVENT_PHOTO_NOT_PROVIDED'
    }
   ]
  };

  const filtered = trustedEventPhotoLedger(ledger);
  assert.deepEqual(filtered.events.map(e => e.event_id), ['ev-valid', 'ev-below-720']);

  const eventPhoto = createDanangEventPhotoMatcher(ledger);
  const usedSrc = new Set();
  const cases = [
   {item: {id: 'ev-valid', title: 'Sự kiện hợp lệ'}, raw: {id: 'ev-valid', source_url: 'https://danangfantasticity.com/su-kien-hop-le/'}},
   {item: {id: 'ev-valid-dup', title: 'Sự kiện trùng nguồn'}, raw: {id: 'ev-valid-dup', source_url: 'https://danangfantasticity.com/su-kien-hop-le/'}},
   {item: {id: 'ev-below-720', title: 'Sự kiện ảnh dưới 720'}, raw: {id: 'ev-below-720', source_url: 'https://danangfantasticity.com/su-kien-anh-nho/'}},
   {item: {id: 'ev-foreign-img-host', title: 'Sự kiện ảnh host lạ'}, raw: {id: 'ev-foreign-img-host', source_url: 'https://danangfantasticity.com/su-kien-anh-host-la/'}},
   {item: {id: 'ev-foreign-page-host', title: 'Sự kiện trang host lạ'}, raw: {id: 'ev-foreign-page-host', source_url: 'https://evil.example/su-kien-trang-host-la/'}},
   {item: {id: 'ev-http-img', title: 'Sự kiện ảnh http'}, raw: {id: 'ev-http-img', source_url: 'https://danangfantasticity.com/su-kien-http/'}},
   {item: {id: 'ev-raw-hotlink', title: 'Sự kiện ảnh ngoài sổ', image: 'https://evil.example/hotlink.jpg'}, raw: {id: 'ev-raw-hotlink', source_url: 'https://danangfantasticity.com/su-kien-ngoai-so/', image_url: 'https://evil.example/hotlink.jpg'}},
   {item: {id: 'ev-no-photo', title: 'Tuần phim không ảnh'}, raw: {id: 'ev-no-photo', source_url: 'https://danangfantasticity.com/kinofest/'}}
  ];

  const items = cases.map(({item, raw}) => {
   applyDanangEventPhoto(item, {raw, eventPhoto, usedSrc, landmarkLedger: ledger, deriveMediaFn: fakeDeriveMedia, kind: 'poster'});
   return item;
  });
  const byId = new Map(items.map(i => [i.id, i]));

  assert.equal(items.length, 8);
  assert.ok(byId.get('ev-valid').image?.startsWith('/img/'));
  assert.ok(byId.get('ev-valid').image?.endsWith('/a1b2c3d4e5.webp'));
  assert.equal(byId.get('ev-valid').media?.src, byId.get('ev-valid').image);
  assert.equal(byId.get('ev-valid').media?.width, 480);
  assert.equal(byId.get('ev-valid').media?.height, 320);
  assert.equal(byId.get('ev-valid').media?.fallback?.active, false);
  assert.equal(byId.get('ev-valid').photo_credit?.source_url, 'https://danangfantasticity.com/su-kien-hop-le/');
  assert.equal(byId.get('ev-valid').photo_reason, undefined);

  assert.equal(byId.get('ev-valid-dup').image, null);
  assert.equal(byId.get('ev-valid-dup').media?.src, null);
  assert.equal(byId.get('ev-valid-dup').photo_reason, DANANG_PHOTO_REASONS.EVENT_DUPLICATE);

  assert.equal(byId.get('ev-below-720').image, null);
  assert.equal(byId.get('ev-below-720').media?.src, null);
  assert.equal(byId.get('ev-below-720').photo_credit, undefined);
  assert.equal(byId.get('ev-below-720').photo_reason, DANANG_PHOTO_REASONS.EVENT_BELOW_MIN_EDGE);

  for (const badId of ['ev-foreign-img-host', 'ev-foreign-page-host', 'ev-http-img', 'ev-raw-hotlink']) {
   assert.equal(byId.get(badId).image, null, `${badId} không được có ảnh`);
   assert.equal(byId.get(badId).media?.src, null, `${badId} không được có media.src`);
   assert.equal(byId.get(badId).photo_credit, undefined);
   assert.equal(byId.get(badId).photo_reason, DANANG_PHOTO_REASONS.EVENT_UNVERIFIED);
  }

  assert.equal(byId.get('ev-no-photo').image, null);
  assert.equal(byId.get('ev-no-photo').media?.src, null);
  assert.equal(byId.get('ev-no-photo').photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);

  const cov = danangPhotoCoverage({shelves: [{id: 'danang-events', items}]});
  assert.equal(cov.by_block['danang-events'].with_photo, 1);
  assert.equal(cov.by_block['danang-events'].with_reason, 7);
  assert.equal(cov.uncovered, 0);
  assert.equal(cov.coverage_pct, 100);
 });

 it('chạy khép kín không mạng từ eventsFromPosts -> runEventPhotoJob -> phần nối kệ danang-events', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dn-event-wiring-'));
  try {
   const now = Date.parse('2026-12-07T10:00:00+07:00');
   const postValid = {
    id: 200001,
    date: '2026-12-04T10:00:00',
    link: 'https://danangfantasticity.com/le-hoi-am-nhac-da-nang-2026/',
    title: 'Lễ hội âm nhạc Đà Nẵng tháng 12 năm 2026',
    content: '<p>Sự kiện diễn ra từ ngày 10/12/2026 đến ngày 15/12/2026 tại công viên Biển Đông.</p><figure><img width="1920" height="1280" src="https://danangfantasticity.com/wp-content/uploads/2026/12/festival.jpg" alt="" /></figure>'
   };
   const postSmall = {
    id: 200002,
    date: '2026-12-04T10:00:00',
    link: 'https://danangfantasticity.com/trien-lam-nghe-thuat-da-nang-2026/',
    title: 'Triển lãm nghệ thuật Đà Nẵng tháng 12 năm 2026',
    content: '<p>Chương trình diễn ra từ ngày 12/12/2026 đến ngày 18/12/2026 tại Bảo tàng Mỹ thuật.</p><figure><img width="1000" height="563" src="https://danangfantasticity.com/wp-content/uploads/2026/12/small.jpg" alt="" /></figure>'
   };
   const postForeign = {
    id: 200003,
    date: '2026-12-04T10:00:00',
    link: 'https://danangfantasticity.com/dem-nhac-duong-pho-da-nang-2026/',
    title: 'Đêm nhạc đường phố Đà Nẵng tháng 12 năm 2026',
    content: '<p>Sự kiện diễn ra vào ngày 20/12/2026 tại phố đi bộ Bạch Đằng.</p><figure><img width="1920" height="1280" src="https://evil.example/wp-content/uploads/2026/12/foreign.jpg" alt="" /></figure>'
   };

   const posts = [postValid, postSmall, postForeign];
   const parsed = eventsFromPosts(posts, {now});
   assert.equal(parsed.kept, 3);

   await mkdir(join(root, 'state/out'), {recursive: true});
   await mkdir(join(root, 'state/cloud/images'), {recursive: true});
   await writeFile(join(root, 'state/out/venue-events.json'), JSON.stringify({events: parsed.events}));

   const payloads = new Map([
    ['https://danangfantasticity.com/wp-content/uploads/2026/12/festival.jpg', {body: 'IMG_FESTIVAL_1920x1280', dims: [1920, 1280]}]
   ]);
   const dimByPayload = new Map([...payloads.values()].map(v => [v.body, v.dims]));
   const {fetchImpl, requested} = makeFakeFetch(payloads);

   const jobRes = await runEventPhotoJob({
    root,
    now,
    fetchImpl,
    run: makeFakeMagick(dimByPayload),
    eventPosts: posts
   });
   assert.equal(jobRes.event_photos, 1);
   assert.deepEqual(requested, ['https://danangfantasticity.com/wp-content/uploads/2026/12/festival.jpg']);

   const ledger = JSON.parse(await readFile(join(root, 'state/cloud/images/danang-landmark-ledger.json'), 'utf8'));
   const eventPhoto = createDanangEventPhotoMatcher(ledger);
   const usedSrc = new Set();
   const items = parsed.events.map(raw => {
    const item = {id: raw.id, title: raw.title};
    applyDanangEventPhoto(item, {raw, eventPhoto, usedSrc, landmarkLedger: ledger, deriveMediaFn: fakeDeriveMedia, kind: 'poster'});
    return {raw, item};
   });

   const byUrl = new Map(items.map(({raw, item}) => [raw.source_url, item]));
   assert.ok(byUrl.get(postValid.link).image?.startsWith('/img/'));
   assert.equal(byUrl.get(postValid.link).media?.src, byUrl.get(postValid.link).image);
   assert.equal(byUrl.get(postValid.link).photo_reason, undefined);

   assert.equal(byUrl.get(postSmall.link).image, null);
   assert.equal(byUrl.get(postSmall.link).media?.src, null);
   assert.equal(byUrl.get(postSmall.link).photo_reason, DANANG_PHOTO_REASONS.EVENT_BELOW_MIN_EDGE);

   assert.equal(byUrl.get(postForeign.link).image, null);
   assert.equal(byUrl.get(postForeign.link).media?.src, null);
   assert.equal(byUrl.get(postForeign.link).photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);

   const cov = danangPhotoCoverage({shelves: [{id: 'danang-events', items: items.map(x => x.item)}]});
   assert.equal(cov.by_block['danang-events'].with_photo, 1);
   assert.equal(cov.by_block['danang-events'].with_reason, 2);
   assert.equal(cov.uncovered, 0);
   assert.equal(cov.coverage_pct, 100);
  } finally {
   await rm(root, {recursive: true, force: true});
  }
 });

 it('xử lý an toàn khi thiếu sổ ảnh và khớp hợp đồng nối trong build-snapshot.mjs cùng runLandmarkPhotoJob', async () => {
  assert.equal(createDanangEventPhotoMatcher(null)({id: 'ev-x'}), null);
  assert.equal(applyDanangEventPhoto(null), null);
  const emptyItem = {id: 'ev-missing-ledger', title: 'Sự kiện thiếu sổ'};
  assert.equal(applyDanangEventPhoto(emptyItem, {deriveMediaFn: fakeDeriveMedia}), DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);
  assert.equal(emptyItem.image, null);
  assert.equal(emptyItem.media?.src, null);

  const buildSrc = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /createDanangEventPhotoMatcher\(input\.danangLandmarks\)/);
  assert.match(buildSrc, /s\.id === 'danang-events' \? applyDanangEventPhoto\(/);
  assert.match(buildSrc, /danangPhotoReason\(\{shelfId: s\.id, venueId, ledgerReasons, raw, landmarkLedger: input\.danangLandmarks\}\)/);

  const jobSrc = await readFile(new URL('../scripts/danang-landmark-photo-job.mjs', import.meta.url), 'utf8');
  const start = jobSrc.indexOf('export async function runLandmarkPhotoJob');
  const end = jobSrc.indexOf('export function landmarkJobVerdict', start);
  assert.ok(start >= 0 && end > start);
  const runBody = jobSrc.slice(start, end);
  assert.match(runBody, /const prevEventLedger = await json\(`\$\{root\}\/\$\{LEDGER\}`\)\.catch\(\(\) => null\);/);
  assert.match(runBody, /prevEvents: prevEventLedger\?\.events \?\? \[\]/);
  assert.doesNotMatch(runBody, /prevEvents: prevLedger\?\.events/);
 });
});
