import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
 extractEventFromPost,
 extractEventImagesFromHtml,
 extractWindow,
 eventsFromPosts,
 isAllowedEventImageUrl,
 normalizeVenueEvents
} from '../lib/venue-events.mjs';
import {
 DANANG_PHOTO_REASONS,
 attachEventPhotos,
 danangEventPhotoReason,
 danangPhotoCoverage,
 danangPhotoReason,
 eventImages,
 eventPhotoMatcher
} from '../lib/danang-photo-block.mjs';
import {
 landmarkJobVerdict,
 runEventPhotoJob,
 syncEventPhotos
} from '../scripts/danang-landmark-photo-job.mjs';

const FIREWORKS_POST = {
 id: 103197,
 date: '2026-12-04T19:34:27',
 link: 'https://danangfantasticity.com/ban-phao-hoa-nghe-thuat-tai-khu-vuc-thanh-dien-hai-vao-toi-06-12/',
 title: 'Bắn pháo hoa nghệ thuật tại khu vực Thành Điện Hải vào tối 06-12',
 content: `\n<blockquote class="wp-block-quote is-layout-flow wp-block-quote-is-layout-flow">\n<p>Vào tối 06-12, không gian Di tích quốc gia đặc biệt Thành Điện Hải sẽ rực sáng với màn trình diễn pháo hoa nghệ thuật kéo dài 10 phút, gồm 400 quả pháo hoa tầm cao và 50 giàn pháo hoa tầm thấp. Hoạt động diễn ra trong chương trình chính luận nghệ thuật “Quảng Đà &#8211; Mạch nguồn bất khuất”.</p>\n</blockquote>\n\n\n\n<p>UBND thành phố ban hành Kế hoạch số 619/KH-UBND về tổ chức bắn pháo hoa tại chương trình nghệ thuật “Quảng Đà &#8211; Mạch nguồn bất khuất”.&nbsp;</p>\n\n\n\n<p>Hoạt động được tổ chức nhân kỷ niệm 80 năm Ngày Toàn quốc kháng chiến (19-12-1946 – 19-12-2026) và khánh thành Dự án tu bổ, phục hồi và tôn tạo (giai đoạn 2)&nbsp;Di tích quốc gia đặc biệt Thành Điện Hải. Đây là dịp bày tỏ lòng biết ơn, tri ân công lao các bậc tiền nhân, nghĩa sĩ, anh hùng liệt sĩ đã hy sinh vì độc lập, tự do của Tổ quốc; đồng thời góp phần giáo dục truyền thống yêu nước, khơi dậy niềm tự hào dân tộc và phát huy giá trị lịch sử, văn hóa của vùng đất Quảng Nam &#8211; Đà Nẵng.</p>\n\n\n\n<figure class="wp-block-image aligncenter size-full"><img loading="lazy" decoding="async" width="1000" height="563" src="https://danangfantasticity.com/wp-content/uploads/2026/12/ban-phao-hoa-nghe-thuat-tai-khu-vuc-thanh-dien-hai-vao-toi-06-12.jpg" alt="" class="wp-image-103198" srcset="https://danangfantasticity.com/wp-content/uploads/2026/12/ban-phao-hoa-nghe-thuat-tai-khu-vuc-thanh-dien-hai-vao-toi-06-12.jpg 1000w, https://danangfantasticity.com/wp-content/uploads/2026/12/ban-phao-hoa-nghe-thuat-tai-khu-vuc-thanh-dien-hai-vao-toi-06-12-300x169.jpg 300w, https://danangfantasticity.com/wp-content/uploads/2026/12/ban-phao-hoa-nghe-thuat-tai-khu-vuc-thanh-dien-hai-vao-toi-06-12-768x432.jpg 768w" sizes="(max-width: 1000px) 100vw, 1000px" /></figure>\n\n\n\n<p>Theo kế hoạch, pháo hoa được bắn tại khu vực Thành Điện Hải, đường Thành Điện Hải, phường Hải Châu, bắt đầu lúc 21 giờ 30 ngày 06-12. Chương trình sử dụng phương pháp trình diễn pháo hoa nghệ thuật có nhạc nền, vận hành bằng hệ thống tự động FireOne.</p>\n\n\n\n<p>Bộ Chỉ huy Quân sự thành phố chủ trì tổ chức bắn pháo hoa, phối hợp các đơn vị liên quan triển khai công tác vận chuyển, lắp đặt, bảo đảm an ninh, an toàn. Công an thành phố xây dựng phương án bảo vệ, phòng cháy, chữa cháy và cứu hộ, cứu nạn. Sở Y tế bố trí lực lượng, phương tiện cấp cứu tại khu vực bắn. Các sở, ngành, địa phương liên quan phối hợp bảo đảm mặt bằng, vệ sinh môi trường, giao thông và các điều kiện phục vụ chương trình.</p>\n\n\n\n<p>UBND thành phố yêu cầu các đơn vị liên quan phối hợp chặt chẽ trong công tác chuẩn bị và tổ chức, bảo đảm&nbsp;an toàn về người, phương tiện, trang thiết bị trước, trong và sau khi bắn pháo hoa.</p>\n\n\n\n<p class="has-text-align-right"><strong>THEO CỔNG THÔNG TIN ĐIỆN TỬ THÀNH PHỐ ĐÀ NẴNG</strong></p>\n\n\n\n<p class="has-text-align-right"><strong><em>https://danang.gov.vn/vi/web/dng/w/ban-phao-hoa-nghe-thuat-tai-khu-vuc-thanh-dien-hai-vao-toi-06-12</em></strong></p>\n`
};

const KINOFEST_POST = {
 id: 103066,
 date: '2026-12-03T09:04:11',
 link: 'https://danangfantasticity.com/tuan-phim-duc-kinofest-2026-diem-hen-dien-anh-thang-12-tai-da-nang/',
 title: 'Tuần phim Đức – KINOFEST 2026: Điểm hẹn điện ảnh tháng 12 tại Đà Nẵng',
 content: '<p>Với thời gian dự kiến từ ngày 16/12/2026 đến ngày 22/12/2026 tại Rạp chiếu phim Lê Độ, chương trình mang đến 8 bộ phim Đức miễn phí.</p>'
};

const DEC_ROUNDUP_POST = {
 id: 102792,
 date: '2026-11-30T11:54:36',
 link: 'https://danangfantasticity.com/nhung-le-hoi-va-su-kien-noi-bat-tai-da-nang-thang-12-nam-2026/',
 title: 'Những lễ hội và sự kiện nổi bật tại Đà Nẵng tháng 12 năm 2026',
 content: `<h2>1. Hoạt động kỷ niệm Ngày Di sản văn hóa Việt Nam tại Hội An</h2>
<p><strong>Thời gian: </strong>23/11–07/12/2026</p>
<figure class="wp-block-image size-large"><img width="1024" height="683" src="https://danangfantasticity.com/wp-content/uploads/2026/11/509186152_749395050777436_3641690427382409429_n-1024x683.jpg" alt="" srcset="https://danangfantasticity.com/wp-content/uploads/2026/11/509186152_749395050777436_3641690427382409429_n-1024x683.jpg 1024w, https://danangfantasticity.com/wp-content/uploads/2026/11/509186152_749395050777436_3641690427382409429_n-1536x1024.jpg 1536w, https://danangfantasticity.com/wp-content/uploads/2026/11/509186152_749395050777436_3641690427382409429_n.jpg 2048w" /></figure>
<p class="has-text-align-center"><em>Ảnh: Visit Hội An</em></p>
<figure class="wp-block-image size-large"><img width="1024" height="576" src="https://danangfantasticity.com/wp-content/uploads/2026/10/le-hoi-den-long-quoc-te-hoi-an-2026-1024x576.jpg" alt="" srcset="https://danangfantasticity.com/wp-content/uploads/2026/10/le-hoi-den-long-quoc-te-hoi-an-2026-1024x576.jpg 1024w, https://danangfantasticity.com/wp-content/uploads/2026/10/le-hoi-den-long-quoc-te-hoi-an-2026.jpg 1920w" /></figure>`
};

const CHANEL_POST = {
 id: 102068,
 date: '2026-11-10T17:19:59',
 link: 'https://danangfantasticity.com/khong-gian-trung-bay-chanel-san-bay-quoc-te-da-nang/',
 title: 'Không Gian Trưng Bày CHANEL – Chào Đón Mùa Lễ Hội Đầy Sắc Màu Tại Lotte Duty Free – Cửa Hàng Sân Bay Quốc Tế Đà Nẵng',
 content: `<p>Không gian trưng bày diễn ra từ ngày 05/11 đến 30/12/2026 tại sân bay quốc tế Đà Nẵng.</p>
<figure><img width="1024" height="576" src="https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-01-1024x576.jpg" alt="" srcset="https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-01-1024x576.jpg 1024w, https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-01.jpg 1920w" /></figure>
<figure><img width="1024" height="683" src="https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-03-1024x683.jpg" alt="" srcset="https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-03-1024x683.jpg 1024w, https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-03.jpg 1920w" /></figure>`
};

const HOIAN_POST = {
 id: 102024,
 date: '2026-11-09T10:03:21',
 link: 'https://danangfantasticity.com/hoi-an-cuoi-nam-2026-trai-nghiem-di-san-tu-bao-tang-den-pho-co/',
 title: 'Hội An cuối năm 2026 – Trải nghiệm di sản từ bảo tàng đến phố cổ',
 content: `<p>Từ ngày 23/11 đến 23/12/2026, trưng bày chuyên đề Không gian xưa tại Bảo tàng Văn hóa Dân gian.</p>
<figure><img width="1448" height="2048" src="https://danangfantasticity.com/wp-content/uploads/2026/11/1-1.jpg" alt="" /></figure>
<figure><img width="2048" height="1366" src="https://danangfantasticity.com/wp-content/uploads/2026/11/le-hoi-den-long-2.jpg" alt="" /></figure>`
};

function makeFakeMagick(dimByPayload) {
 return async (args, input) => {
  if (args.includes('info:')) {
   const dims = dimByPayload.get(input.toString('utf8'));
   if (!dims) throw Error('MAGICK_EXIT_1');
   return Buffer.from(`${dims[0]} ${dims[1]}\n`);
  }
  assert.ok(args.some(a => /480x320/.test(String(a))), 'đầu ra phải cắt theo khung 480x320');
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

describe('lib/venue-events.mjs giữ thuần không import tương đối khi nạp qua data: URL', () => {
 it('nạp được lib/venue-events.mjs bằng data: URL giống test đột biến hợp đồng', async () => {
  const source = await readFile(new URL('../lib/venue-events.mjs', import.meta.url), 'utf8');
  const mod = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  assert.equal(typeof mod.extractEventFromPost, 'function');
  assert.equal(typeof mod.isAllowedEventImageUrl, 'function');
  assert.equal(mod.extractEventFromPost(FIREWORKS_POST).row?.starts_at, '2026-12-06');
 });
});

describe('(a) ngày bài pháo hoa Thành Điện Hải 06-12 ra 2026-12-06, không ra 19-12', () => {
 it('dùng nội dung bài thật 103197 trích đúng 2026-12-06 và loại ở mốc 07-12', () => {
  const extracted = extractEventFromPost(FIREWORKS_POST);
  assert.equal(extracted.row?.starts_at, '2026-12-06');
  assert.equal(extracted.row?.ends_at, '2026-12-06');
  assert.notEqual(extracted.row?.starts_at, '2026-12-19');

  const at06 = eventsFromPosts([FIREWORKS_POST], {now: Date.parse('2026-12-06T10:00:00+07:00')});
  assert.equal(at06.kept, 1);
  assert.equal(at06.events[0].starts_at, '2026-12-05T17:00:00.000Z');
  assert.equal(at06.events[0].ends_at, '2026-12-06T16:59:00.000Z');

  const at07 = eventsFromPosts(
   [FIREWORKS_POST, KINOFEST_POST, DEC_ROUNDUP_POST, CHANEL_POST, HOIAN_POST],
   {now: Date.parse('2026-12-07T11:48:12.352Z')}
  );
  assert.equal(at07.kept, 1); // 13/12 TĐH: bài tổng hợp (tháng 12, Hội An cuối năm) không phải một sự kiện có ngày; CHANEL khu cách ly sân bay là NOT_FOR_LOCALS (Điều 0)
  assert.equal(at07.dropped.NOT_FOR_LOCALS, 1);
  assert.equal(at07.dropped.ROUNDUP_POST, 2);
  assert.equal(at07.dropped.ALREADY_ENDED, 1);
  assert.ok(!at07.events.some(e => e.source_url === FIREWORKS_POST.link));
 });

 it('chặn vế sau 19-12-2026 của khoảng kỷ niệm lịch sử và không nhầm khung giờ tối 7-9 giờ', () => {
  const afterAnniv = extractWindow(
   'Hoạt động kỷ niệm 80 năm Ngày Toàn quốc kháng chiến (19-12-1946 – 19-12-2026). Pháo hoa bắt đầu lúc 21 giờ 30 ngày 06-12.',
   '2026-12-04T19:34:27'
  );
  assert.deepEqual(afterAnniv, {start_date: '2026-12-06', end_date: '2026-12-06', basis: 'single'});

  const onlyAnniv = extractWindow(
   'Kỷ niệm 80 năm Ngày Toàn quốc kháng chiến (19-12-1946 – 19-12-2026) tại Đà Nẵng.',
   '2026-12-04T19:34:27'
  );
  assert.equal(onlyAnniv, null);

  const timeRange = extractWindow(
   'Đêm nhạc diễn ra vào tối 7-9 giờ ngày 18/12/2026 tại công viên.',
   '2026-12-04T10:00:00'
  );
  assert.deepEqual(timeRange, {start_date: '2026-12-18', end_date: '2026-12-18', basis: 'single'});

  assert.equal(extractWindow(null, '2026-12-04T10:00:00'), null);
  assert.equal(extractEventFromPost(null).reason, 'EMPTY_POST');
  assert.equal(eventsFromPosts(null).kept, 0);
 });
});

describe('(b) chỉ nhận ảnh https danangfantasticity.com/wp-content/uploads, từ chối host khác, http, user/port', () => {
 it('kiểm tra nghiêm ngặt allowlist URL ảnh sự kiện', () => {
  assert.equal(isAllowedEventImageUrl('https://danangfantasticity.com/wp-content/uploads/2026/12/ok.jpg'), true);
  assert.equal(isAllowedEventImageUrl('https://www.danangfantasticity.com/wp-content/uploads/2026/11/ok.webp'), true);
  assert.equal(isAllowedEventImageUrl('https://danangfantasticity.com/wp-content/uploads/2026/11/ok.png'), true);

  const rejected = [
   'https://other-host.example/wp-content/uploads/2026/12/a.jpg',
   'https://danangfantasticity.com.evil.example/wp-content/uploads/2026/12/a.jpg',
   'https://sub.danangfantasticity.com/wp-content/uploads/2026/12/a.jpg',
   'http://danangfantasticity.com/wp-content/uploads/2026/12/a.jpg',
   'https://user@danangfantasticity.com/wp-content/uploads/2026/12/a.jpg',
   'https://user:pass@danangfantasticity.com/wp-content/uploads/2026/12/a.jpg',
   'https://@danangfantasticity.com/wp-content/uploads/2026/12/a.jpg',
   'https://danangfantasticity.com:8443/wp-content/uploads/2026/12/a.jpg',
   'https://danangfantasticity.com:443/wp-content/uploads/2026/12/a.jpg',
   'https://danangfantasticity.com/wp-content/themes/logo.png',
   'https://danangfantasticity.com/wp-content/uploads/../themes/logo.jpg',
   'https://danangfantasticity.com/wp-content/uploads/%2e%2e/themes/logo.jpg',
   'https://danangfantasticity.com/wp-content/uploads/2026/12/icon.svg',
   null,
   undefined,
   ''
  ];
  for (const url of rejected) {
   assert.equal(isAllowedEventImageUrl(url), false, `phải từ chối ${String(url)}`);
  }

  const html = `
   <img src="http://danangfantasticity.com/wp-content/uploads/2026/12/http.jpg" width="1600" height="1067" />
   <img src="https://evil.example/wp-content/uploads/2026/12/evil.jpg" width="1600" height="1067" />
   <img src="https://user:pass@danangfantasticity.com/wp-content/uploads/2026/12/user.jpg" width="1600" height="1067" />
   <img src="https://danangfantasticity.com:8443/wp-content/uploads/2026/12/port.jpg" width="1600" height="1067" />
   <img src="https://danangfantasticity.com/wp-content/uploads/2026/12/valid-1024x683.jpg" width="1024" height="683" srcset="https://evil.example/wp-content/uploads/2026/12/huge.jpg 3000w, https://danangfantasticity.com/wp-content/uploads/2026/12/valid.jpg 1920w" />
  `;
  const extracted = extractEventImagesFromHtml(html);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].url, 'https://danangfantasticity.com/wp-content/uploads/2026/12/valid.jpg');
  assert.deepEqual(extractEventImagesFromHtml(null), []);
 });

 it('syncEventPhotos không tải ảnh có URL vi phạm host, http, user hoặc port', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dn-event-url-guard-'));
  try {
   const {fetchImpl, requested} = makeFakeFetch(new Map());
   const badRows = [
    {
     id: 'ev-bad-candidates',
     title: 'Sự kiện URL lỗi',
     source_url: 'https://danangfantasticity.com/su-kien-url-loi/',
     photo_candidates: [
      {url: 'http://danangfantasticity.com/wp-content/uploads/2026/12/a.jpg', width: 1920, height: 1080},
      {url: 'https://evil.example/wp-content/uploads/2026/12/b.jpg', width: 1920, height: 1080},
      {url: 'https://user@danangfantasticity.com/wp-content/uploads/2026/12/c.jpg', width: 1920, height: 1080},
      {url: 'https://danangfantasticity.com:443/wp-content/uploads/2026/12/d.jpg', width: 1920, height: 1080},
      {url: 'https://danangfantasticity.com:8443/wp-content/uploads/2026/12/e.jpg', width: 1920, height: 1080}
     ]
    },
    {
     id: 'ev-bad-source',
     title: 'Sự kiện nguồn lỗi',
     source_url: 'https://danangfantasticity.com:8443/su-kien-nguon-loi/',
     photo_candidates: [{url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/ok.jpg', width: 1920, height: 1080}]
    }
   ];
   const res = await syncEventPhotos({eventRows: badRows, root, fetchImpl, run: makeFakeMagick(new Map())});
   assert.equal(res.events.length, 0);
   assert.equal(requested.length, 0);
  } finally {
   await rm(root, {recursive: true, force: true});
  }
 });
});

describe('(c) cạnh ngắn dưới 720 thì sự kiện không ảnh', () => {
 it('từ chối ảnh có cạnh ngắn < 720 cả lúc tải lẫn lúc đọc sổ, chấp nhận đúng ngưỡng 720', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dn-event-720-'));
  try {
   const url719 = 'https://danangfantasticity.com/wp-content/uploads/2026/12/short-719.jpg';
   const url720 = 'https://danangfantasticity.com/wp-content/uploads/2026/12/exact-720.jpg';
   const payloads = new Map([
    [url719, {body: 'IMG_REAL_1280x719', dims: [1280, 719]}],
    [url720, {body: 'IMG_REAL_1280x720', dims: [1280, 720]}]
   ]);
   const dimByPayload = new Map([...payloads.values()].map(v => [v.body, v.dims]));
   const {fetchImpl} = makeFakeFetch(payloads);

   const eventRows = [
    {
     id: 'ev-attr-563',
     title: 'Ảnh khai báo 1000x563',
     source_url: 'https://danangfantasticity.com/ev-attr-563/',
     photo_candidates: [{url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/small.jpg', width: 1000, height: 563}]
    },
    {
     id: 'ev-probed-719',
     title: 'Ảnh đo thật 1280x719',
     source_url: 'https://danangfantasticity.com/ev-probed-719/',
     photo_candidates: [{url: url719, width: 1920, height: 1080}]
    },
    {
     id: 'ev-exact-720',
     title: 'Ảnh đạt đúng ngưỡng 1280x720',
     source_url: 'https://danangfantasticity.com/ev-exact-720/',
     photo_candidates: [{url: url720, width: 1280, height: 720}]
    }
   ];

   const {events, misses} = await syncEventPhotos({eventRows, root, fetchImpl, run: makeFakeMagick(dimByPayload)});
   assert.equal(events.length, 1);
   assert.equal(events[0].event_id, 'ev-exact-720');
   assert.equal(events[0].source_height, 720);

   const ledger = {events, misses};
   const wired = attachEventPhotos(eventRows, ledger);
   const byId = new Map(wired.map(e => [e.id, e]));
   assert.equal(byId.get('ev-attr-563').media, undefined);
   assert.equal(byId.get('ev-attr-563').photo_reason, DANANG_PHOTO_REASONS.EVENT_BELOW_MIN_EDGE);
   assert.equal(byId.get('ev-probed-719').media, undefined);
   assert.equal(byId.get('ev-probed-719').photo_reason, DANANG_PHOTO_REASONS.EVENT_BELOW_MIN_EDGE);
   assert.ok(byId.get('ev-exact-720').media?.src.startsWith('/img/'));

   const tamperedLedger = {
    events: [
     {
      event_id: 'ev-tampered',
      file: 'state/cloud/images/danang/abcdef0123.webp',
      width: 480,
      height: 320,
      source_width: 1000,
      source_height: 563,
      credit: 'Cổng thông tin Du lịch Đà Nẵng',
      license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
      source_url: 'https://danangfantasticity.com/ev-tampered/',
      aiGenerated: false,
      status: 'ACTIVE'
     },
     {
      event_id: 'ev-missing-dims',
      file: 'state/cloud/images/danang/1234567890.webp',
      width: 480,
      height: 320,
      credit: 'Cổng thông tin Du lịch Đà Nẵng',
      license: 'Cổng du lịch Đà Nẵng (Chủ tịch 17/11), ghi nguồn, gỡ khi yêu cầu',
      source_url: 'https://danangfantasticity.com/ev-missing-dims/',
      aiGenerated: false,
      status: 'ACTIVE'
     }
    ],
    misses: []
   };
   assert.equal(eventImages(tamperedLedger).size, 0);
   assert.equal(eventPhotoMatcher(tamperedLedger)({id: 'ev-tampered'}), null);
   assert.equal(eventPhotoMatcher(tamperedLedger)({id: 'ev-missing-dims'}), null);
   assert.equal(
    danangEventPhotoReason({id: 'ev-tampered', source_url: 'https://danangfantasticity.com/ev-tampered/'}, tamperedLedger),
    DANANG_PHOTO_REASONS.EVENT_BELOW_MIN_EDGE
   );
  } finally {
   await rm(root, {recursive: true, force: true});
  }
 });
});

describe('(d) hai sự kiện không dùng chung một ảnh', () => {
 it('chống trùng theo URL chuẩn hóa, SHA-256 ảnh gốc và cả ở lớp đọc sổ / normalizeVenueEvents', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dn-event-dedup-'));
  try {
   const sharedFull = 'https://danangfantasticity.com/wp-content/uploads/2026/12/shared.jpg';
   const sharedScaled = 'https://danangfantasticity.com/wp-content/uploads/2026/12/shared-1080x720.jpg';
   const uniqueSecond = 'https://danangfantasticity.com/wp-content/uploads/2026/12/unique-2.jpg';
   const sameBytesDiffUrl = 'https://danangfantasticity.com/wp-content/uploads/2026/12/copy-of-shared.jpg';

   const payloads = new Map([
    [sharedFull, {body: 'IMG_BYTES_ALPHA', dims: [1920, 1280]}],
    [sharedScaled, {body: 'IMG_BYTES_ALPHA_SCALED', dims: [1080, 720]}],
    [uniqueSecond, {body: 'IMG_BYTES_BETA', dims: [1920, 1280]}],
    [sameBytesDiffUrl, {body: 'IMG_BYTES_ALPHA', dims: [1920, 1280]}]
   ]);
   const dimByPayload = new Map([...payloads.values()].map(v => [v.body, v.dims]));
   const {fetchImpl} = makeFakeFetch(payloads);

   const eventRows = [
    {id: 'ev-1', title: 'Sự kiện 1', source_url: 'https://danangfantasticity.com/sk-1/', photo_candidates: [{url: sharedFull, width: 1920, height: 1280}]},
    {id: 'ev-2', title: 'Sự kiện 2', source_url: 'https://danangfantasticity.com/sk-2/', photo_candidates: [{url: sharedScaled, width: 1080, height: 720}, {url: uniqueSecond, width: 1920, height: 1280}]},
    {id: 'ev-3', title: 'Sự kiện 3', source_url: 'https://danangfantasticity.com/sk-3/', photo_candidates: [{url: sameBytesDiffUrl, width: 1920, height: 1280}]},
    {id: 'ev-4', title: 'Sự kiện 4', source_url: 'https://danangfantasticity.com/sk-4/', photo_candidates: [{url: sharedFull, width: 1920, height: 1280}]}
   ];

   const {events, misses} = await syncEventPhotos({eventRows, root, fetchImpl, run: makeFakeMagick(dimByPayload)});
   assert.equal(events.length, 2);
   assert.equal(events[0].event_id, 'ev-1');
   assert.equal(events[1].event_id, 'ev-2');
   assert.equal(events[1].source_image_url, uniqueSecond);
   assert.notEqual(events[0].file, events[1].file);

   const ledger = {events, misses};
   assert.equal(danangEventPhotoReason({id: 'ev-3', source_url: 'https://danangfantasticity.com/sk-3/'}, ledger), DANANG_PHOTO_REASONS.EVENT_DUPLICATE);
   assert.equal(danangEventPhotoReason({id: 'ev-4', source_url: 'https://danangfantasticity.com/sk-4/'}, ledger), DANANG_PHOTO_REASONS.EVENT_DUPLICATE);

   const dupFileLedger = {
    events: [
     {...events[0], event_id: 'dup-a', source_url: 'https://danangfantasticity.com/dup-a/'},
     {...events[0], event_id: 'dup-b', source_url: 'https://danangfantasticity.com/dup-b/'}
    ],
    misses: []
   };
   const attached = attachEventPhotos(
    [
     {id: 'dup-a', source_url: 'https://danangfantasticity.com/dup-a/'},
     {id: 'dup-b', source_url: 'https://danangfantasticity.com/dup-b/'}
    ],
    dupFileLedger
   );
   assert.ok(attached[0].media?.src.startsWith('/img/'));
   assert.equal(attached[1].media, undefined);
   assert.equal(attached[1].photo_reason, DANANG_PHOTO_REASONS.EVENT_DUPLICATE);

   const norm = normalizeVenueEvents(
    [
     {title: 'Sự kiện A Đà Nẵng', starts_at: '2026-12-10', ends_at: '2026-12-10', source_url: 'https://danangfantasticity.com/sk-1/'},
     {title: 'Sự kiện B Đà Nẵng', starts_at: '2026-12-11', ends_at: '2026-12-11', source_url: 'https://danangfantasticity.com/sk-1/'}
    ],
    {now: Date.parse('2026-12-07T10:00:00+07:00'), matchPhoto: eventPhotoMatcher(ledger)}
   );
   assert.equal(norm.kept, 2);
   assert.ok(norm.events[0].media?.src.startsWith('/img/'));
   assert.equal(norm.events[1].media, undefined);
  } finally {
   await rm(root, {recursive: true, force: true});
  }
 });
});

describe('(e) sổ ảnh ghi ACTIVE, aiGenerated false, credit, license, source_url là link bài và chặn AI/403', () => {
 it('chạy runEventPhotoJob ghi sổ đầy đủ trường, lưu file webp thật và đạt phủ 100%', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dn-event-ledger-'));
  try {
   const now = Date.parse('2026-12-06T10:00:00+07:00');
   // 13/12: bài CHANEL thật bị loại theo Điều 0; ở đây chỉ đổi tên để giữ ca ảnh của đường ống, nội dung và ảnh giữ nguyên
   const CHANEL_OPEN = {...CHANEL_POST, title: 'Mùa lễ hội cuối năm tại Đà Nẵng'};
   const parsed = eventsFromPosts([FIREWORKS_POST, KINOFEST_POST, DEC_ROUNDUP_POST, CHANEL_OPEN, HOIAN_POST], {now});
   assert.equal(parsed.kept, 3); // 13/12: 2 bài tổng hợp bị loại

   const payloads = new Map([
    ['https://danangfantasticity.com/wp-content/uploads/2026/11/509186152_749395050777436_3641690427382409429_n.jpg', {body: 'IMG_DEC_2048x1366', dims: [2048, 1366]}],
    ['https://danangfantasticity.com/wp-content/uploads/2026/11/chanel-03.jpg', {body: 'IMG_CHANEL_1920x1281', dims: [1920, 1281]}],
    ['https://danangfantasticity.com/wp-content/uploads/2026/11/le-hoi-den-long-2.jpg', {body: 'IMG_HOIAN_2048x1366', dims: [2048, 1366]}]
   ]);
   const dimByPayload = new Map([...payloads.values()].map(v => [v.body, v.dims]));
   const {fetchImpl} = makeFakeFetch(payloads);

   await mkdir(join(root, 'state/out'), {recursive: true});
   await mkdir(join(root, 'state/cloud/images'), {recursive: true});
   await writeFile(join(root, 'state/out/venue-events.json'), JSON.stringify({events: parsed.events}));
   await writeFile(
    join(root, 'state/cloud/images/danang-landmark-ledger.json'),
    JSON.stringify({
     schema: 'jayt-danang-landmark-ledger-v1',
     records: [{
      id: 'cau-rong',
      name: 'Cầu Rồng',
      file: 'state/cloud/images/danang/abcdef0123.webp',
      width: 480,
      height: 320,
      credit: 'Author',
      license: 'CC BY 4.0',
      source_url: 'https://commons.wikimedia.org/wiki/File:Cau_Rong.jpg',
      aiGenerated: false,
      status: 'ACTIVE'
     }],
     venues: [],
     brands: [],
     misses: [{id: 'ba-na', reason: 'NO_LICENSED_LANDSCAPE_FILE'}, {id: 'event:stale', reason: 'OLD_MISS'}]
    })
   );

   const res = await runEventPhotoJob({
    root,
    now,
    fetchImpl,
    run: makeFakeMagick(dimByPayload),
    eventPosts: [FIREWORKS_POST, KINOFEST_POST, DEC_ROUNDUP_POST, CHANEL_OPEN, HOIAN_POST]
   });
   assert.equal(res.event_photos, 1); // 13/12: chỉ CHANEL; 2 bài tổng hợp bị loại, KINOFEST bài gốc không có ảnh
   assert.equal(landmarkJobVerdict(res).tag, null);

   const ledger = JSON.parse(await readFile(join(root, 'state/cloud/images/danang-landmark-ledger.json'), 'utf8'));
   assert.equal(ledger.records.length, 1);
   assert.ok(ledger.misses.some(m => m.id === 'ba-na'));
   assert.ok(!ledger.misses.some(m => m.id === 'event:stale'));
   assert.equal(ledger.events.length, 1);
   assert.equal(new Set(ledger.events.map(e => e.file)).size, 1);

   const expectedLinks = new Set([DEC_ROUNDUP_POST.link, CHANEL_OPEN.link, HOIAN_POST.link]);
   for (const rec of ledger.events) {
    assert.equal(rec.status, 'ACTIVE');
    assert.equal(rec.aiGenerated, false);
    assert.ok(typeof rec.credit === 'string' && rec.credit.trim().length > 0);
    assert.ok(typeof rec.license === 'string' && rec.license.trim().length > 0);
    assert.ok(expectedLinks.has(rec.source_url), 'source_url phải là link bài viết gốc');
    assert.notEqual(rec.source_url, rec.source_image_url);
    assert.equal(rec.width, 480);
    assert.equal(rec.height, 320);
    assert.ok(Math.min(rec.source_width, rec.source_height) >= 720);
    assert.match(rec.file, /^state\/cloud\/images\/danang\/[a-f0-9]{10}\.webp$/);
    const saved = await readFile(join(root, rec.file));
    assert.equal(saved.subarray(0, 4).toString(), 'RIFF');
    assert.equal(saved.subarray(8, 12).toString(), 'WEBP');
   }

   const wired = attachEventPhotos(parsed.events, ledger);
   const byUrl = new Map(wired.map(e => [e.source_url, e]));
   assert.equal(byUrl.get(FIREWORKS_POST.link).media, undefined);
   assert.equal(byUrl.get(FIREWORKS_POST.link).photo_reason, DANANG_PHOTO_REASONS.EVENT_BELOW_MIN_EDGE);
   assert.equal(byUrl.get(KINOFEST_POST.link).media, undefined);
   assert.equal(byUrl.get(KINOFEST_POST.link).photo_reason, DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED);
   assert.equal(byUrl.has(DEC_ROUNDUP_POST.link), false); // 13/12 TĐH: bài tổng hợp không lên kệ
   assert.equal(byUrl.has(HOIAN_POST.link), false);
   assert.ok(byUrl.get(CHANEL_OPEN.link).media?.src.startsWith('/img/'));

   const cov = danangPhotoCoverage({shelves: [{id: 'danang-events', items: wired}]});
   assert.equal(cov.by_block['danang-events'].with_photo, 1);
   assert.equal(cov.by_block['danang-events'].with_reason, 2);
   assert.equal(cov.uncovered, 0);
   assert.equal(cov.coverage_pct, 100);

   const withMatcher = eventsFromPosts(
    [DEC_ROUNDUP_POST, CHANEL_OPEN, HOIAN_POST],
    {now, matchPhoto: eventPhotoMatcher(ledger)}
   );
   assert.equal(withMatcher.events.filter(e => e.media?.src.startsWith('/img/')).length, 1);

   const aiRes = await syncEventPhotos({
    eventRows: [{
     id: 'ev-ai',
     title: 'Sự kiện AI',
     source_url: 'https://danangfantasticity.com/sk-ai/',
     photo_candidates: [{url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/midjourney-banner.jpg', width: 1920, height: 1080}]
    }],
    root,
    fetchImpl,
    run: makeFakeMagick(dimByPayload)
   });
   assert.equal(aiRes.events.length, 0);
   assert.equal(
    danangPhotoReason({shelfId: 'danang-events', raw: {id: 'ev-ai', source_url: 'https://danangfantasticity.com/sk-ai/'}, landmarkLedger: aiRes}),
    DANANG_PHOTO_REASONS.AI_REJECTED
   );

   const res403 = await syncEventPhotos({
    eventRows: [{
     id: 'ev-403',
     title: 'Sự kiện 403',
     source_url: 'https://danangfantasticity.com/sk-403/',
     photo_candidates: [{url: 'https://danangfantasticity.com/wp-content/uploads/2026/12/ok.jpg', width: 1920, height: 1080}]
    }],
    root,
    fetchImpl: async () => ({status: 403, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0)}),
    run: makeFakeMagick(dimByPayload)
   });
   assert.equal(landmarkJobVerdict({photos: 1, event_photos: res403.events.length, misses: res403.misses}).tag, 'LANDMARK_PHOTO_HTTP_403');
   assert.deepEqual(attachEventPhotos(null, null), []);
  } finally {
   await rm(root, {recursive: true, force: true});
  }
 });
});
