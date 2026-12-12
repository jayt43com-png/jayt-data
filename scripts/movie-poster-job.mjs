// V2-11080: official film posters for the showtimes block. Metiz posters come with the showtime page (poster_url); Lotte posters from the same public movie list the Lotte site reads.
// Each poster is downloaded once, cropped to 2:3, re-encoded as WebP <= 20 KB under state/cloud/images/danang/ (served as /img/<first 10 hex of SHA-256 of the content>.webp, the site's content-hash image convention) and written to a ledger with its source.
// Only the two cinema hosts are fetched; nothing is generated. Run after scripts/movie-showtimes-job.mjs.
import {readFile, writeFile, mkdir, rename, access, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const SHOWTIMES = 'state/out/movie-showtimes.json', LEDGER = 'state/cloud/images/movie-poster-ledger.json', DIR = 'state/cloud/images/danang';
const HOSTS = {'admin.metiz.vn': 'Metiz Cinemas', 'media.lottecinemavn.com': 'Lotte Cinema Việt Nam'};
const UA = 'JayT-data-job (+https://jayt43.com)', MAX_BYTES = 20 * 1024, W = 320, H = 480;
const LOTTE_MOVIES = 'https://www.lottecinemavn.com/LCWS/Movie/MovieData.aspx';
const LOTTE_PARAM = {MethodName: 'GetMovies', channelType: 'HO', osType: 'Chrome', osVersion: 'Chrome/120', multiLanguageID: 'vi', division: 1, moviePlayYN: 'Y', orderType: '1', blockSize: 100, pageNo: 1};
export const fold = text => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const exists = file => access(file).then(() => true, () => false);

export function posterHost(value) {
 try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.port && HOSTS[url.hostname] ? url : null; } catch { return null; }
}

export async function lottePosters(fetchImpl = globalThis.fetch) {
 const response = await fetchImpl(LOTTE_MOVIES, {method: 'POST', headers: {'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded'}, body: 'paramList=' + encodeURIComponent(JSON.stringify(LOTTE_PARAM)), signal: AbortSignal.timeout(20000)});
 if (response.status !== 200) throw Error('LOTTE_MOVIES_HTTP_' + response.status);
 const body = JSON.parse(await response.text()), map = new Map();
 for (const row of Array.isArray(body?.Movies?.Items) ? body.Movies.Items : []) if (typeof row?.MovieName === 'string' && posterHost(row.PosterURL)) map.set(fold(row.MovieName), row.PosterURL);
 return map;
}

// 12/12 M5: rap khong dang anh (Starlight) dung anh cung phim cua rap khac. Trung ten, hoac ten ngan la phan dau cua ten dai ("Me Min" / "Me Min: Giao keo voi quy").
export function posterByTitle(map, title) {
 const key = fold(title); if (map.has(key)) return map.get(key);
 if (key.length < 6) return undefined;
 const hits = new Set([...map].filter(([name]) => name.length >= 6 && (name.startsWith(key + ' ') || key.startsWith(name + ' '))).map(([, url]) => url));
 return hits.size === 1 ? [...hits][0] : undefined;
}
// 12/12 M5: chi dua anh vao snapshot khi tep DA CO tren nhanh anh-phim (noi Worker doc). Chua co thi bo truong poster.
// Khong hoi jayt43.com: trang tra 403 cho may GitHub nen truoc day moi poster deu bi bo (do 12/12: 0/18 phim co anh).
export const NHANH_ANH = 'https://raw.githubusercontent.com/jayt43com-png/jayt-data/anh-phim';
export async function dropUnservedPosters(data, {site = NHANH_ANH, fetchImpl = globalThis.fetch} = {}) {
 const ok = new Map(), stats = {served: 0, dropped: 0};
 for (const cinema of data?.cinemas ?? []) for (const day of cinema.days ?? []) for (const movie of day.movies ?? []) {
  const src = movie.poster?.src; if (!src) continue;
  if (!ok.has(src)) ok.set(src, await fetchImpl(site + src, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(15000)}).then(async r => { await r.body?.cancel?.(); return r.status === 200 && /^image\//.test(r.headers.get('content-type') ?? ''); }, () => false));
  if (!ok.get(src)) delete movie.poster;
 }
 for (const good of ok.values()) stats[good ? 'served' : 'dropped']++;
 return stats;
}

function magick(args, input) {
 return new Promise((resolve, reject) => {
  const child = spawn(process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'win32' ? 'magick' : 'convert'), args, {windowsHide: true}), chunks = [];
  child.stdout.on('data', chunk => chunks.push(chunk)); child.on('error', reject);
  child.on('close', code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(Error('MAGICK_EXIT_' + code)));
  child.stdin.on('error', () => {}); child.stdin.end(input);
 });
}
// Crop to fill 2:3, then lower WebP quality until the file fits 20 KB.
export async function toPoster(bytes, run = magick) {
 for (const quality of [78, 70, 62, 54, 46, 38, 30]) {
  const out = await run(['-', '-auto-orient', '-strip', '-resize', `${W}x${H}^`, '-gravity', 'center', '-extent', `${W}x${H}`, '-quality', String(quality), '-define', 'webp:method=6', 'webp:-'], bytes);
  if (out.length <= MAX_BYTES && out.subarray(0, 4).toString() === 'RIFF') return out;
 }
 throw Error('POSTER_TOO_LARGE');
}

export async function runMoviePosterJob({root = '.', now = Date.now(), fetchImpl = globalThis.fetch, run = magick, lotte} = {}) {
 const path = file => `${root}/${file}`, data = await json(path(SHOWTIMES));
 const byName = lotte ?? await lottePosters(fetchImpl).catch(() => new Map());
 const ledger = await json(path(LEDGER)).catch(() => ({schema: 'jayt-movie-poster-ledger-v1', records: []}));
 const records = new Map(ledger.records.map(row => [row.source_image, row]));
 const own = new Map();
 for (const cinema of data.cinemas ?? []) for (const day of cinema.days ?? []) for (const movie of day.movies ?? []) if (posterHost(movie.poster_url) && !own.has(fold(movie.title))) own.set(fold(movie.title), movie.poster_url);
 const stats = {movies: 0, with_poster: 0, downloaded: 0, cached: 0, failed: 0, no_source: 0}, seen = new Set();
 await mkdir(path(DIR), {recursive: true});
 for (const cinema of data.cinemas ?? []) for (const day of cinema.days ?? []) for (const movie of day.movies ?? []) {
  stats.movies++;
  const source = [movie.poster_url, byName.get(fold(movie.title)), posterByTitle(own, movie.title)].find(value => posterHost(value));
  if (!source) { stats.no_source++; delete movie.poster; continue; }
  let record = records.get(source);
  // 01/12: poster hien 96-170px; ban cu 400x600 (toi 54 KB) tu tai lai mot lan. Tai lai hong thi giu ban cu.
  if (!record || !await exists(path(record.file)) || record.bytes > MAX_BYTES) {
   try {
    const response = await fetchImpl(source, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(20000)});
    if (response.status !== 200 || !/^image\//.test(response.headers.get('content-type') ?? '')) throw Error('POSTER_HTTP_' + response.status);
    const raw = Buffer.from(await response.arrayBuffer());
    if (raw.length > 8 * 1048576) throw Error('POSTER_SOURCE_TOO_LARGE');
    const webp = await toPoster(raw, run), name = createHash('sha256').update(webp).digest('hex').slice(0, 10) + '.webp', file = `${DIR}/${name}`;
    await writeFile(path(file) + '.tmp', webp); await rename(path(file) + '.tmp', path(file));
    record = {source_image: source, file, width: W, height: H, bytes: webp.length, credit: HOSTS[new URL(source).hostname], source_url: movie.poster_url === source ? cinema.source_url : new URL(source).hostname === 'admin.metiz.vn' ? 'https://metiz.vn/lich-chieu-phim.html' : 'https://www.lottecinemavn.com/vi-vn/movies/now-showing',
     license: 'Poster phim do rạp đăng công khai trên trang chính thức; ghi nguồn, gỡ khi chủ sở hữu yêu cầu', fetched_at: new Date(now).toISOString(), aiGenerated: false, status: 'ACTIVE'};
    records.set(source, record); stats.downloaded++;
   } catch { stats.failed++; if (!record || !await exists(path(record.file))) { delete movie.poster; continue; } }
  } else if (!seen.has(source)) stats.cached++;
  seen.add(source);
  movie.poster = {src: '/img/' + record.file.split('/').pop(), width: record.width, height: record.height, credit: record.credit};
  stats.with_poster++;
 }
 const out = {schema: 'jayt-movie-poster-ledger-v1', records: [...records.values()]};
 await writeFile(path(LEDGER) + '.tmp', JSON.stringify(out, null, 1) + '\n'); await rename(path(LEDGER) + '.tmp', path(LEDGER));
 await writeFile(path(SHOWTIMES) + '.tmp', JSON.stringify(data, null, 1) + '\n'); await rename(path(SHOWTIMES) + '.tmp', path(SHOWTIMES));
 return {...stats, unique_posters: seen.size};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { console.log('MOVIE_POSTERS ' + JSON.stringify(await runMoviePosterJob())); } catch (error) { console.error('MOVIE_POSTER_JOB_FAILED', error.message); process.exitCode = 1; }
}
