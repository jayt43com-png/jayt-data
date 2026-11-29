// deal-gallery-job.mjs (29/11, TĐH): up to 5 official product pictures per live deal for the PDP gallery (spec: '≥ 3 ảnh thật, phóng to được').
// Sources (the platform's own data, same pictures the customer sees on the product page):
//   Tiki: public product API  api.tiki.vn/product-detail/api/v1/products/<product id>?spid=<spid>  -> images[].large_url (salt.tikicdn.com, CSP allowed), served at w750.
//   CellphoneS: the product page HTML -> cdn2.cellphones.com.vn pictures whose file name carries the product slug (excludes logos / banners).
// Output: state/cloud/images/deal-gallery.json {schema, generatedAt, items: {<deal id>: {urls, source_url, fetched_at}}}. The export attaches `gallery` (>= 2 urls) to the live deal rows.
// Usage: node scripts/deal-gallery-job.mjs --bundle <site-snapshot-bundle.json> [--max 160]
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'state', 'cloud', 'images', 'deal-gallery.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };

export function cellphonesGallery(html, pageUrl) {
 const slug = new URL(pageUrl).pathname.replace(/^\//, '').replace(/\.html$/, '');
 if (!slug) return [];
 const all = [...new Set(String(html).match(/https:\/\/cdn2\.cellphones\.com\.vn\/[^"' )\\]+\.(?:jpe?g|png|webp)/gi) || [])];
 return all.filter(u => u.toLowerCase().includes(slug.toLowerCase())).slice(0, 5);
}
export function tikiIds(productUrl) {
 const u = new URL(productUrl), m = /-p(\d+)\.html$/.exec(u.pathname);
 return m ? {pid: m[1], spid: u.searchParams.get('spid')} : null;
}

async function main() {
 const bundle = JSON.parse(await readFile(arg('--bundle'), 'utf8'));
 const max = Number(arg('--max', 160));
 const rows = (bundle.snapshot?.liveDealsMulti || bundle.liveDealsMulti || []).filter(r => r.platform === 'Tiki' || r.platform === 'CellphoneS').slice(0, max);
 let prev = {items: {}}; try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* first run */ }
 const items = {...(prev.items || {})}, stats = {checked: 0, ok: 0, empty: 0, err: 0, reused: 0};
 const now = Date.now();
 for (const r of rows) {
  if (stats.tikiBlocked && r.platform === 'Tiki') continue;
  const old = items[r.id];
  if (old && now - Date.parse(old.fetched_at) < 72 * 3600000) { stats.reused++; continue; }
  let target; try { target = new URL(r.affiliateUrl).searchParams.get('url'); } catch { continue; }
  if (!target) continue;
  stats.checked++;
  try {
   let urls = [];
   if (r.platform === 'Tiki') {
    const ids = tikiIds(target); if (!ids) { stats.empty++; continue; }
    const res = await fetch(`https://api.tiki.vn/product-detail/api/v1/products/${ids.pid}${ids.spid ? '?spid=' + ids.spid : ''}`, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
    // Tiki answers an HTML challenge page once it throttles (29/11: after ~60 calls): stop asking Tiki this run, the next run continues (results are kept 72 h).
    if (!/json/i.test(res.headers.get('content-type') || '')) { stats.tikiBlocked = true; stats.err++; continue; }
    const j = res.status === 200 ? await res.json() : null;
    urls = (j?.images || []).map(i => String(i.large_url || i.base_url || '')).filter(u => /^https:\/\/salt\.tikicdn\.com\//.test(u)).map(u => u.replace('/cache/w1200/', '/cache/w750/')).slice(0, 5);
   } else {
    const res = await fetch(target, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
    if (res.status === 200) urls = cellphonesGallery(await res.text(), target);
   }
   if (urls.length) { items[r.id] = {urls, source_url: target, fetched_at: new Date().toISOString()}; stats.ok++; } else stats.empty++;
  } catch { stats.err++; }
  await new Promise(x => setTimeout(x, r.platform === 'Tiki' ? 1200 : 400));
 }
 await mkdir(dirname(OUT), {recursive: true});
 await writeFile(OUT, JSON.stringify({schema: 'deal-gallery-v1', generatedAt: new Date().toISOString(), items}, null, 1) + '\n');
 const withThree = Object.values(items).filter(v => v.urls.length >= 3).length;
 console.log(`deal-gallery: ${JSON.stringify(stats)} total ${Object.keys(items).length}, >=3 pictures ${withThree}`);
 process.exit(stats.ok + stats.reused ? 0 : 2);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) await main();
