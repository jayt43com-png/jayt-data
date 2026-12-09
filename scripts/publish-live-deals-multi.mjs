// publish-live-deals-multi.mjs (30/11 TDH) - dua deal da san (liveDealsMulti cua goi tinh) len bang D1 live_deals_multi.
// Ly do: Worker chi dung liveDealsMulti cua goi tinh khi goi <= 6 gio; goi tinh chi doi khi deploy -> web that mat deal Shopee/Lazada/TikTok
// 6 gio sau moi lan deploy. Bang D1 nay duoc vong du lieu lam moi moi lan export; Worker doc khi goi tinh da cu.
// Anh: dung imageRemote (CDN chinh thuc trong CSP), vi anh cuc bo /assets/deals/* cua deal moi khong co trong goi da deploy.
// Dung: node scripts/publish-live-deals-multi.mjs <duong-dan-site-snapshot-bundle.json> [--dry-run]
// Can env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID; database_id doc tu wrangler.toml. Khong in khoa.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {d1Client} from './price-feed-job.mjs';
import {extractLiveDealsRoutes} from '../lib/d1-fill-from-bundle.mjs';

const LIVE_DEALS_ROUTES_FILE = 'state/cloud/live-deals-routes.json';

const MIN_PER_PLATFORM_KEEP = 0.5; // chot "khong bao gio te hon": san nao roi > 1/2 so voi lan dang co tren D1 thi KHONG ghi de san do
export function toD1Rows(bundle, now = Date.now()) {
  const rows = [];
  // 08/12 TDH: link mua di kem tung deal (payload.route). Snapshot D1 da cham tran (9,1 MB bi D1 tu choi, ma 7500)
  // nen 631 link moi khong vao duoc bang tra -> /go/snapshot-* 404. Worker tra tiep route trong bang nay.
  const routeByGo = new Map(extractLiveDealsRoutes(bundle).map((r) => [r.goPath, r]));
  for (const d of Array.isArray(bundle?.liveDealsMulti) ? bundle.liveDealsMulti : []) {
    if (!d || typeof d.id !== 'string' || !d.id || typeof d.platform !== 'string' || !d.imageRemote) continue;
    const obs = Date.parse(d.observedAt); if (!Number.isFinite(obs) || obs > now) continue;
    if (!/^\/go\/[A-Za-z0-9_-]{1,180}$/.test(String(d.goPath || ''))) continue;
    const route = routeByGo.get(d.goPath);
    const payload = {...d, image: d.imageRemote, media: undefined, ...(route ? {route: {aff_link: route.aff_link, destination_url: route.destination_url}} : {})};
    delete payload.imageRemote; delete payload.media;
    rows.push({id: d.id, platform: d.platform, observed_at: new Date(obs).toISOString(), payload: JSON.stringify(payload)});
  }
  return rows;
}
// 09/12 TDH (Chu tich: "quet deal moi thi khach dang xem co bi anh huong khi mat deal cu?"): KHONG xoa roi ghi lai.
// Ghi de mon moi truoc, roi an mon da roi (observed_at = HIDDEN_AT: Worker chi hien dong moi nen tu bo qua), dong van con de /go mo dung san.
// Mon an giu toi da 7 ngay va HIDDEN_MAX dong, vi moi luot bam link cu quet ca bang (han muc doc D1).
export const HIDDEN_AT = '1970-01-01T00:00:00.000Z';
const HIDDEN_CUT = '2000-01-01T00:00:00.000Z', HIDDEN_DAYS = 7, HIDDEN_MAX = 900;
export async function publishRows(query, rows, publishedAt) {
  const by = rows.reduce((m, r) => (m[r.platform] = (m[r.platform] || 0) + 1, m), {});
  const cur = (await query('SELECT platform, COUNT(*) AS n FROM live_deals_multi WHERE observed_at > ? GROUP BY platform', [HIDDEN_CUT])).results || [];
  const curBy = Object.fromEntries(cur.map(r => [r.platform, Number(r.n)]));
  const skip = new Set(Object.entries(curBy).filter(([p, n]) => n >= 10 && (by[p] || 0) < n * MIN_PER_PLATFORM_KEEP).map(([p]) => p));
  let written = 0;
  for (const p of Object.keys(by)) {
    if (skip.has(p)) continue;
    const mine = rows.filter(r => r.platform === p);
    for (let i = 0; i < mine.length; i += 20) {
      const chunk = mine.slice(i, i + 20);
      const sql = 'INSERT OR REPLACE INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + chunk.map(() => '(?, ?, ?, ?, ?)').join(', ');
      await query(sql, chunk.flatMap(r => [r.id, r.platform, r.observed_at, r.payload, publishedAt]));
      written += chunk.length;
    }
    await query('UPDATE live_deals_multi SET observed_at = ? WHERE platform = ? AND published_at <> ? AND observed_at > ? AND payload NOT LIKE \'%"nguon":"gom-deal"%\'', [HIDDEN_AT, p, publishedAt, HIDDEN_CUT]);
  }
  await query('DELETE FROM live_deals_multi WHERE observed_at < ? AND published_at < ?', [HIDDEN_CUT, new Date(Date.parse(publishedAt) - HIDDEN_DAYS * 86400000).toISOString()]);
  await query('DELETE FROM live_deals_multi WHERE id IN (SELECT id FROM live_deals_multi WHERE observed_at < ? ORDER BY published_at DESC LIMIT -1 OFFSET ?)', [HIDDEN_CUT, HIDDEN_MAX]);
  // Doi moc phien ban SAU CUNG: Worker bo ban nho dem da luu giua luc dang ghi.
  if (written) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [new Date(Date.parse(publishedAt) + 1).toISOString()]);
  const hidden = Number((await query('SELECT COUNT(*) AS n FROM live_deals_multi WHERE observed_at < ?', [HIDDEN_CUT])).results?.[0]?.n || 0);
  return {written, skip, curBy, hidden};
}
async function main() {
  const file = process.argv[2]; const dry = process.argv.includes('--dry-run');
  if (!file) { console.error('usage: node scripts/publish-live-deals-multi.mjs <bundle.json> [--dry-run]'); process.exit(64); }
  const bundle = JSON.parse(await readFile(file, 'utf8'));
  const rows = toD1Rows(bundle);
  const by = rows.reduce((m, r) => (m[r.platform] = (m[r.platform] || 0) + 1, m), {});
  if (dry) { console.log(JSON.stringify({status: 'DRY_RUN', rows: rows.length, byPlatform: by})); return; }
  const config = await readFile('wrangler.toml', 'utf8');
  const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  await query('CREATE TABLE IF NOT EXISTS live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL)');
  await query('CREATE INDEX IF NOT EXISTS live_deals_multi_observed ON live_deals_multi (observed_at)');
  const publishedAt = new Date().toISOString();
  const {written, skip, curBy, hidden} = await publishRows(query, rows, publishedAt);
  const liveRoutes = extractLiveDealsRoutes(bundle);
  if (liveRoutes.length) {
    await mkdir(dirname(LIVE_DEALS_ROUTES_FILE), {recursive: true});
    await writeFile(LIVE_DEALS_ROUTES_FILE + '.tmp', JSON.stringify({generatedAt: bundle.generatedAt || publishedAt, routes: liveRoutes}) + '\n');
    await rename(LIVE_DEALS_ROUTES_FILE + '.tmp', LIVE_DEALS_ROUTES_FILE);
  }
  console.log(JSON.stringify({status: skip.size ? 'PARTIAL_HELD' : 'PUBLISHED', written, liveRoutes: liveRoutes.length, byPlatform: by, heldPlatforms: [...skip], previous: curBy, hiddenKept: hidden}));
  if (skip.size) process.exitCode = 2;
}
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('publish-live-deals-multi.mjs')) main().catch(e => { console.error('publish-live-deals-multi FAIL', e?.message || e); process.exit(1); });
