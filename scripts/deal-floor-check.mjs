import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, writeFile} from 'node:fs/promises';

const run = promisify(execFile);
import {pathToFileURL} from 'node:url';

// 08/12 TĐH (Chủ tịch "đêm là rớt deal", "lúc nào cũng phải dồi dào deal"): mỗi giờ GitHub Actions đo đúng thứ khách
// thấy trên jayt43.com (worker đã lọc hạn và giờ kiểm) và đếm deal theo sàn. Sàn nào dưới DEAL_FLOOR thì lần chạy đỏ,
// alert-failures mở Issue sau hai lần đỏ liên tiếp. Chỉ đọc một URL công khai, không cần máy nhà, không cần khóa.
// 08/12 03:45 Chủ tịch: "Ít nhất 10 là quá ít, phải trên 100 deal giảm sâu và sốc" -> mỗi sàn >= 100 deal giảm >= 30%;
// mã >= 10 mỗi sàn.
export const DEAL_FLOOR = 100;
export const DEEP_PCT = 30;
export const CODE_FLOOR = 10;
export const PLATFORMS = ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'];
export const SNAPSHOT_URL = 'https://jayt43.com/studio-api/snapshot';

const norm = value => {
 const p = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
 return p === 'tiktok' ? 'tiktokshop' : p;
};

// Giống worker currentSnapshotForWeb: món chưa tới giờ kiểm hoặc đã hết hạn thì khách không thấy.
export function visibleNow(item, now = Date.now()) {
 const checked = Date.parse(item?.source?.checkedAt ?? item?.checked_at ?? '');
 const expires = Date.parse(item?.expiresAt ?? '');
 return !(Number.isFinite(checked) && checked > now) && !(Number.isFinite(expires) && expires <= now);
}

// Mức giảm thật lớn nhất có trên thẻ: % sàn tự khai, giá gạch, tiền bớt, hoặc "Giảm N%" trong lý do.
export function discountPct(item) {
 const price = Number(item?.priceVnd ?? item?.price_vnd);
 const cands = [Number(item?.sale_pct_declared)];
 const orig = Number(item?.price_original);
 if (price > 0 && orig > price) cands.push((orig - price) / orig * 100);
 const saving = Number(item?.saving_vnd);
 if (price > 0 && saving > 0) cands.push(saving / (price + saving) * 100);
 const m = /Giảm (\d{1,2})%/.exec(String(item?.reason ?? ''));
 if (m) cands.push(Number(m[1]));
 const best = Math.max(0, ...cands.filter(v => Number.isFinite(v) && v < 100));
 return Math.round(best);
}

export function countDeals(snapshot, now = Date.now(), {minPct = 0} = {}) {
 const counts = Object.fromEntries(PLATFORMS.map(p => [p, 0]));
 const seen = new Set();
 const shelf = Array.isArray(snapshot?.shelves) ? snapshot.shelves.find(s => s?.id === 'deals') : null;
 for (const item of [...(shelf?.items ?? []), ...(Array.isArray(snapshot?.listingOffers) ? snapshot.listingOffers : [])]) {
  const platform = norm(item?.platform);
  if (!(platform in counts) || !item?.id || seen.has(item.id) || !visibleNow(item, now)) continue;
  if (minPct > 0 && discountPct(item) < minPct) continue;
  seen.add(item.id);
  counts[platform]++;
 }
 return counts;
}

// Mã khách thấy: kệ vouchers-<sàn>.
export function countCodes(snapshot, now = Date.now()) {
 const counts = Object.fromEntries(PLATFORMS.map(p => [p, 0]));
 for (const shelf of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
  const m = /^vouchers-(.+)$/.exec(String(shelf?.id ?? ''));
  const platform = m && norm(m[1]);
  if (platform in counts) counts[platform] += (shelf.items ?? []).filter(item => visibleNow(item, now)).length;
 }
 return counts;
}

export function judgeFloor(counts, floor = DEAL_FLOOR) {
 const low = PLATFORMS.filter(p => (counts?.[p] ?? 0) < floor);
 return {status: low.length ? 'FAIL' : 'PASS', code: low.length ? 'DEAL_FLOOR_LOW' : 'DEAL_FLOOR_OK', low, counts, floor};
}

export function judgeAll(snapshot, now = Date.now()) {
 const deep = countDeals(snapshot, now, {minPct: DEEP_PCT}), all = countDeals(snapshot, now), codes = countCodes(snapshot, now);
 const low = [...PLATFORMS.filter(p => deep[p] < DEAL_FLOOR).map(p => p + ':deal'), ...PLATFORMS.filter(p => codes[p] < CODE_FLOOR).map(p => p + ':ma')];
 return {status: low.length ? 'FAIL' : 'PASS', code: low.length ? 'DEAL_FLOOR_LOW' : 'DEAL_FLOOR_OK', low, counts: deep, all, codes,
  floor: {deal: DEAL_FLOOR, deep_pct: DEEP_PCT, ma: CODE_FLOOR}};
}

// GitHub Actions bị jayt43.com trả 403 (lần chạy 47891931234), nên trên Actions đọc thẳng bản D1 mà worker phục vụ
// (một SELECT, chỉ đọc). Máy có mạng tới jayt43.com thì dùng --live-url.
async function fromD1() {
 const {stdout} = await run('npx', ['--yes', 'wrangler@' + (process.env.WRANGLER_VERSION || '4.20.0'), 'd1', 'execute', 'jayt-data', '--remote', '--json',
  '--config', 'wrangler.toml', '--command', 'SELECT payload FROM site_snapshot_current WHERE id = 1'], {maxBuffer: 128e6});
 const payload = JSON.parse(stdout)?.[0]?.results?.[0]?.payload;
 if (!payload) throw Error('SNAPSHOT_ROW_MISSING');
 return unwrapSnapshot(JSON.parse(payload));
}

// Dòng D1 có thể bọc bản web trong một khóa (snapshot/site/data); lấy lớp có shelves.
export function unwrapSnapshot(value) {
 for (let v = value, depth = 0; v && typeof v === 'object' && depth < 3; depth++) {
  if (Array.isArray(v.shelves)) return v;
  v = v.snapshot ?? v.site ?? v.data ?? v.web ?? null;
 }
 throw Error('SNAPSHOT_SHAPE_' + Object.keys(value ?? {}).slice(0, 12).join('|'));
}

async function fromUrl() {
 const response = await fetch(SNAPSHOT_URL, {headers: {Origin: 'https://jayt43.com', 'User-Agent': 'jayt-deal-floor/1', Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
 if (!response.ok) throw Error('HTTP_' + response.status);
 return response.json();
}

async function live(source) {
 const snapshot = source === 'url' ? await fromUrl() : await fromD1();
 return {...judgeAll(snapshot), source, generated_at: snapshot?.generatedAt ?? null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try { result = process.argv[2] === '--live' ? await live('d1') : process.argv[2] === '--live-url' ? await live('url') : (() => { throw Error('MODE_REQUIRED'); })(); }
 catch (error) { result = {status: 'FAIL', code: 'DEAL_FLOOR_CHECK_ERROR', error: String(error?.message ?? error).split('\n')[0].slice(0, 160)}; }
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/deal-floor.json', JSON.stringify({schema: 'jayt-deal-floor-v1', at: new Date().toISOString(), ...result}, null, 1) + '\n');
 console.log('DealFloor', result.status, result.code, 'giam>=' + DEEP_PCT + '%', JSON.stringify(result.counts ?? {}), 'tat_ca', JSON.stringify(result.all ?? {}),
  'ma', JSON.stringify(result.codes ?? {}), (result.low ?? []).join(','), result.error ?? '');
 // 08/12 Chủ tịch ("workflow báo lỗi miết vậy?"): thiếu deal là SỐ ĐO, ghi vào một Issue; workflow chỉ đỏ khi bộ đo hỏng.
 process.exitCode = result.status === 'PASS' || (process.argv.includes('--report') && result.code === 'DEAL_FLOOR_LOW') ? 0 : 1;
}
