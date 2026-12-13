// 13/12 M5 (TĐH): đọc bài sự kiện của cổng du lịch Đà Nẵng trên MÂY (luật 21), thay máy nhà đọc tay (hộp thư cũ đứng ở 08/12).
// WordPress REST, danh mục 167 (Sự kiện), cửa sổ 45 ngày, lật HẾT trang theo X-WP-TotalPages (luật 16), 1 lần gọi mỗi 2 giây.
// robots.txt của nguồn không chặn. 403/429/captcha = DỪNG, giữ hộp thư cũ, thoát mã 3 (LỖI), không vượt.
// Ghi state/inbox/events/su-kien-YYYY-MM-DD.json + latest.json đúng khuôn danang-portal-posts-raw-v1 mà scripts/venue-events-job.mjs đọc.
import {readdir, rm, writeFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const SOURCE = 'https://danangfantasticity.com/';
export const CATEGORY = '167';
const FIELDS = 'id,date,modified,slug,link,title,content,excerpt,featured_media,jetpack_featured_media_url,yoast_head_json.og_image';
const RIGHTS = 'Chua co tuyen bo giay phep tren trang; cong thong tin du lich chinh thuc, robots.txt khong han che. Chi luu tho de doi chieu; hien thi cho khach chi dung ten + ngay + anh co ghi nguon + link nguon, khong chep nguyen van dai.';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function postsUrl({page, after, perPage = 50}) {
 return SOURCE + 'wp-json/wp/v2/posts?' + new URLSearchParams({categories: CATEGORY, per_page: String(perPage), page: String(page), after, orderby: 'date', order: 'desc', _fields: FIELDS});
}

// fetchFn(url) -> {status, headers: {get(name)}, json()}; trả về {posts, requests, totalPages} hoặc ném lỗi có .code
export async function readPortalPosts({now = Date.now(), windowDays = 45, fetchFn = fetch, delayMs = 2000, maxPages = 20} = {}) {
 const after = new Date(now - windowDays * 86400000).toISOString().slice(0, 19);
 const posts = [];
 let page = 1, totalPages = 1, requests = 0;
 do {
  if (requests) await sleep(delayMs);
  const res = await fetchFn(postsUrl({page, after}), {headers: {'user-agent': 'Mozilla/5.0 (compatible; JayT-events/1.0; +https://jayt43.com)'}});
  requests++;
  if (res.status === 403 || res.status === 429 || res.status === 503) { const e = Error('SOURCE_BLOCKED_' + res.status); e.code = 'BLOCKED'; throw e; }
  if (res.status === 400 && page > 1) break; // WordPress trả 400 khi page vượt tổng
  if (res.status !== 200) { const e = Error('SOURCE_HTTP_' + res.status); e.code = 'HTTP'; throw e; }
  const body = await res.json();
  if (!Array.isArray(body)) { const e = Error('SOURCE_NOT_LIST'); e.code = 'SHAPE'; throw e; }
  totalPages = Math.max(1, Math.min(maxPages, +(res.headers.get('x-wp-totalpages') || 1) || 1));
  posts.push(...body);
  page++;
 } while (page <= totalPages);
 return {posts, requests, totalPages, after};
}

export async function runVenueEventsFetch({inboxDir = 'state/inbox/events', now = Date.now(), ...opt} = {}) {
 const readAt = new Date(now).toISOString();
 const {posts, requests, totalPages} = await readPortalPosts({now, ...opt});
 const week = now - 7 * 86400000;
 const file = 'su-kien-' + new Date(now + 7 * 3600000).toISOString().slice(0, 10) + '.json';
 const raw = {schema: 'danang-portal-posts-raw-v1', source: SOURCE, via: 'wp-json/wp/v2/posts', categories: CATEGORY, readAt, windowDays: opt.windowDays ?? 45, rights: RIGHTS,
  requests, pages: totalPages, total: posts.length, count: posts.length, lastWeekCount: posts.filter(p => Date.parse(p.date + '+07:00') >= week).length, posts};
 if (!posts.length) { const e = Error('SOURCE_ZERO_POSTS'); e.code = 'EMPTY'; throw e; } // 0 bài = LỖI (luật 3), giữ hộp thư cũ
 await mkdir(inboxDir, {recursive: true});
 await writeFile(join(inboxDir, file), JSON.stringify(raw) + '\n');
 for (const f of await readdir(inboxDir)) if (/^su-kien-\d{4}-\d{2}-\d{2}\.json$/.test(f) && f !== file) await rm(join(inboxDir, f));
 await writeFile(join(inboxDir, 'latest.json'), JSON.stringify({file, readAt, count: raw.count, lastWeekCount: raw.lastWeekCount, pages: totalPages, requests}) + '\n');
 return {file, count: raw.count, pages: totalPages, requests, lastWeekCount: raw.lastWeekCount};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const r = await runVenueEventsFetch();
  console.log(JSON.stringify({status: 'READ', ...r}));
 } catch (e) {
  console.log(JSON.stringify({status: 'LOI', reason: e.message}));
  process.exitCode = 3;
 }
}
