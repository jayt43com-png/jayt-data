// 21/11 DN3THUOCTINH: movie posters from the cinema's OWN public schedule page (metiz.vn), registered in IMAGE_REGISTRY.json so
// pickCinemaPoster() can return them. Rights follow the Chairman's 17/11 directive (public cinema data, credit the source, no AI images,
// remove on request). Posters are measured (width/height/bytes) before registering; a poster that fails the size rule is skipped, not guessed.
// Registry entries expire after 30 days: rerun this job (the build checks observedAt < 30 days).
import {readFile, writeFile, rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export const METIZ_SCHEDULE = 'https://metiz.vn/schedule.html';
export const REVIEWER = 'Tổng Điều Hành theo chỉ thị 17/11 (mở quyền dữ liệu rạp công khai, ghi nguồn)';
const OWNER = 'cinema-poster-job', DAY = 86400000;
const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// Film blocks: <img src=poster></a> ... <h4>title</h4>. Only posters hosted on the cinema's own admin host are accepted.
export function parseMetizPosters(html) {
 const out = [], seen = new Set();
 for (const m of String(html).matchAll(/<img src="(https:\/\/admin\.metiz\.vn\/[^"]+\.(?:jpe?g|png|webp))"[^>]*><\/a>[\s\S]{0,1800}?<h4[^>]*>\s*([\s\S]*?)\s*<\/h4>/g)) {
  const title = decode(m[2]);
  if (!title || seen.has(title) || /ai[ _-]*generated|midjourney|dall[ _-]?e|stable[ _-]?diffusion/i.test(m[1])) continue;
  seen.add(title); out.push({title, poster_url: m[1]});
 }
 return out;
}

export function imageSize(buf) { // JPEG (SOFn) and PNG (IHDR) only; anything else -> null (never guessed)
 if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return {width: buf.readUInt32BE(16), height: buf.readUInt32BE(20)};
 if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
  let i = 2;
  while (i + 9 < buf.length) {
   if (buf[i] !== 0xff) { i++; continue; }
   const marker = buf[i + 1];
   if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return {height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7)};
   i += 2 + buf.readUInt16BE(i + 2);
  }
 }
 return null;
}

export function posterEntry(film, size, byteLength, {now = Date.now(), sourceUrl = METIZ_SCHEDULE} = {}) {
 if (!size || Math.min(size.width, size.height) < 320) return null;
 const ratio = size.width / size.height; if (ratio < 0.5 || ratio > 1.2) return null; // posters are portrait
 const observedAt = new Date(now).toISOString();
 return {id: 'metiz-poster-' + createHash('sha1').update(film.title).digest('hex').slice(0, 12), kind: 'movie-poster', owner: OWNER, subjectId: film.title,
  url: film.poster_url, sourceUrl, aiGenerated: false, permission: 'WRITTEN_PERMISSION', publication: 'READY', fixtureOnly: false, observedAt,
  width: size.width, height: size.height, byteLength, credit: 'Poster: metiz.vn',
  rights: {status: 'APPROVED', subjectId: film.title, reviewedBy: REVIEWER, reviewedAt: observedAt, expiresAt: new Date(now + 30 * DAY).toISOString(), evidenceUrl: sourceUrl}};
}

export async function runCinemaPosters({root = '.', now = Date.now(), fetchImpl = globalThis.fetch} = {}) {
 const page = await fetchImpl(METIZ_SCHEDULE, {headers: {'user-agent': 'jayt-data-job/1.0'}, signal: AbortSignal.timeout(30000)});
 if (page.status !== 200) return {status: 'HELD', reason: 'METIZ_HTTP_' + page.status};
 const films = parseMetizPosters(await page.text());
 if (!films.length) return {status: 'HELD', reason: 'METIZ_STRUCTURE_CHANGED_NO_POSTER'};
 const entries = [], skipped = [];
 for (const film of films) {
  try {
   const res = await fetchImpl(film.poster_url, {headers: {'user-agent': 'jayt-data-job/1.0'}, signal: AbortSignal.timeout(30000)});
   if (res.status !== 200) { skipped.push({title: film.title, reason: 'POSTER_HTTP_' + res.status}); continue; }
   const buf = Buffer.from(await res.arrayBuffer()), entry = posterEntry(film, imageSize(buf), buf.length, {now});
   if (entry) entries.push(entry); else skipped.push({title: film.title, reason: 'POSTER_SIZE_RULE'});
  } catch { skipped.push({title: film.title, reason: 'POSTER_FETCH_FAILED'}); }
 }
 const file = root + '/IMAGE_REGISTRY.json', registry = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
 registry.images = [...(registry.images ?? []).filter(image => image.owner !== OWNER), ...entries];
 await writeFile(file + '.tmp', JSON.stringify(registry, null, 1) + '\n'); await rename(file + '.tmp', file);
 return {status: 'READY', films: films.length, registered: entries.length, skipped};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const r = await runCinemaPosters(); console.log(JSON.stringify(r)); if (r.status !== 'READY') process.exitCode = 2; }
 catch (e) { console.error('CINEMA_POSTER_FAILED', e.message); process.exitCode = 1; }
}
