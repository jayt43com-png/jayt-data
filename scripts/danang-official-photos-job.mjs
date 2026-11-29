// danang-official-photos-job.mjs (29/11, TĐH): real photos for Đà Nẵng venue cards from the venue's OWN website (og:image), recorded in data/danang/landmark-photos.json official_venues.
// Rule (Chủ tịch 17/11): a venue's own public promotion may be used, with credit, never altered to mislead, removed on request; no AI images.
// Only venues whose source_url host is the venue/brand's own domain (not foody, grab, booking sites, tourism portals) are used. The og:image must answer 200 with an image content-type and >= 8 KB.
// Usage: node scripts/danang-official-photos-job.mjs --bundle <site-snapshot-bundle.json> [--dry]
import {readFile, writeFile} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = join(ROOT, 'data', 'danang', 'landmark-photos.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
export const THIRD_PARTY = /(^|\.)(foody\.vn|grab\.com|vietnambooking\.com|mia\.vn|danangfantasticity\.com|tripadvisor\.|google\.|facebook\.com|shopeefood\.vn|agoda\.com|booking\.com|traveloka\.com|klook\.com|sunparadiseland\.com|vinpearl\.com)$/i;
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };

export function ogImage(html, pageUrl) {
 const m = /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image)["'][^>]+content=["']([^"']+)["']/i.exec(html) || /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html);
 if (!m) return null;
 try { const u = new URL(m[1].replace(/&amp;/g, '&'), pageUrl); return u.protocol === 'https:' ? u.href : null; } catch { return null; }
}

async function main() {
 const bundle = JSON.parse(await readFile(arg('--bundle'), 'utf8'));
 const ledger = JSON.parse(await readFile(LEDGER, 'utf8'));
 ledger.official_venues = Array.isArray(ledger.official_venues) ? ledger.official_venues : [];
 const have = new Set(ledger.official_venues.map(v => v.menu_id));
 const items = ['danang-places', 'danang-coffee'].flatMap(id => (bundle.snapshot.shelves.find(s => s.id === id)?.items) || []).filter(x => !x.image && x.source_url);
 const out = {checked: 0, added: [], skipped: []};
 for (const x of items) {
  let page; try { page = new URL(x.source_url); } catch { out.skipped.push([x.id, 'BAD_URL']); continue; }
  if (THIRD_PARTY.test(page.hostname)) { out.skipped.push([x.id, 'THIRD_PARTY ' + page.hostname]); continue; }
  if (have.has(x.id)) { out.skipped.push([x.id, 'ALREADY']); continue; }
  out.checked++;
  try {
   const r = await fetch(page.href, {headers: {'user-agent': UA, 'accept-language': 'vi-VN'}, signal: AbortSignal.timeout(25000)});
   if (r.status !== 200) { out.skipped.push([x.id, 'PAGE_' + r.status]); continue; }
   const img = ogImage(await r.text(), r.url || page.href);
   if (!img) { out.skipped.push([x.id, 'NO_OG_IMAGE']); continue; }
   const ir = await fetch(img, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(25000)});
   const ct = ir.headers.get('content-type') || '', buf = Buffer.from(await ir.arrayBuffer());
   if (ir.status !== 200 || !/^image\/(jpe?g|png|webp)/i.test(ct) || buf.length < 8192) { out.skipped.push([x.id, `IMG_${ir.status}_${ct}_${buf.length}`]); continue; }
   const name = x.name_vi || x.title;
   const entry = {menu_id: x.id, slug: String(x.venueId || x.id).replace(/^menu:/, '').slice(0, 60), image_url: img, page_url: page.origin + '/', credit: `${name} (${page.hostname.replace(/^www\./, '')})`,
    license: 'Ảnh trên trang chính thức của quán; ghi nguồn, gỡ khi chủ quán yêu cầu', added_at: new Date().toISOString(), added_by: 'danang-official-photos-job'};
   out.added.push(entry);
  } catch (e) { out.skipped.push([x.id, 'ERR ' + String(e.message).slice(0, 40)]); }
 }
 if (!process.argv.includes('--dry') && out.added.length) { ledger.official_venues.push(...out.added); await writeFile(LEDGER, JSON.stringify(ledger, null, 1) + '\n'); }
 console.log(JSON.stringify({checked: out.checked, added: out.added.map(a => a.credit + ' -> ' + a.image_url.slice(0, 80)), skipped: out.skipped}, null, 1));
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) await main();
