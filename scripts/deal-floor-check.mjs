import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// 08/12 TĐH (Chủ tịch "đêm là rớt deal", "lúc nào cũng phải dồi dào deal"): mỗi giờ GitHub Actions đo đúng thứ khách
// thấy trên jayt43.com (worker đã lọc hạn và giờ kiểm) và đếm deal theo sàn. Sàn nào dưới DEAL_FLOOR thì lần chạy đỏ,
// alert-failures mở Issue sau hai lần đỏ liên tiếp. Chỉ đọc một URL công khai, không cần máy nhà, không cần khóa.
export const DEAL_FLOOR = 10;
export const PLATFORMS = ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'];
export const SNAPSHOT_URL = 'https://jayt43.com/studio-api/snapshot';

const norm = value => {
 const p = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
 return p === 'tiktok' ? 'tiktokshop' : p;
};

export function countDeals(snapshot) {
 const counts = Object.fromEntries(PLATFORMS.map(p => [p, 0]));
 const seen = new Set();
 const shelf = Array.isArray(snapshot?.shelves) ? snapshot.shelves.find(s => s?.id === 'deals') : null;
 for (const item of [...(shelf?.items ?? []), ...(Array.isArray(snapshot?.listingOffers) ? snapshot.listingOffers : [])]) {
  const platform = norm(item?.platform);
  if (!(platform in counts) || !item?.id || seen.has(item.id)) continue;
  seen.add(item.id);
  counts[platform]++;
 }
 return counts;
}

export function judgeFloor(counts, floor = DEAL_FLOOR) {
 const low = PLATFORMS.filter(p => (counts?.[p] ?? 0) < floor);
 return {status: low.length ? 'FAIL' : 'PASS', code: low.length ? 'DEAL_FLOOR_LOW' : 'DEAL_FLOOR_OK', low, counts, floor};
}

async function live() {
 const response = await fetch(SNAPSHOT_URL, {headers: {Origin: 'https://jayt43.com', 'User-Agent': 'jayt-deal-floor/1', Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
 if (!response.ok) throw Error('HTTP_' + response.status);
 const snapshot = await response.json();
 return {...judgeFloor(countDeals(snapshot)), generated_at: snapshot?.generatedAt ?? null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try { result = process.argv[2] === '--live' ? await live() : (() => { throw Error('MODE_REQUIRED'); })(); }
 catch (error) { result = {status: 'FAIL', code: 'DEAL_FLOOR_CHECK_ERROR', error: String(error?.message ?? error).split('\n')[0].slice(0, 160)}; }
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/deal-floor.json', JSON.stringify({schema: 'jayt-deal-floor-v1', at: new Date().toISOString(), ...result}, null, 1) + '\n');
 console.log('DealFloor', result.status, result.code, JSON.stringify(result.counts ?? {}), (result.low ?? []).join(','), result.error ?? '');
 process.exitCode = result.status === 'PASS' ? 0 : 1;
}
