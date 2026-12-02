// V2-326 weekly job (local files only, no network, no D1): joins real price history points with the catalog category and writes
// state/out/best-hours.json. Usage: node scripts/best-hours-job.mjs [--catalog state/cloud/snapshot-input.json] [--history state/price-history]
import {readFile, readdir, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {bestHours} from '../lib/best-hours.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };

export function inferBestHoursCategory(row) {
 if (!row || typeof row !== 'object') return null;
 if (typeof row.category === 'string' && row.category.trim() && !/[<>]|https?:\/\//i.test(row.category)) {
  return row.category.trim();
 }
 const title = String(row.name ?? row.title ?? '').trim();
 if (!title) return null;
 const t = title.toLowerCase();
 if (/\b(sách|sach|truyện|truyen|toeic|ielts|toefl|collins|ngữ pháp|từ điển|tiểu thuyết|nhà sách)\b/iu.test(t)) return 'Sách';
 if (/\b(tủ lạnh|máy giặt|máy sấy|điều hòa|máy lạnh|máy lọc không khí|robot hút bụi|máy hút bụi|nồi chiên|lò vi sóng|nồi cơm|bình giữ nhiệt|ấm siêu tốc|quạt)\b/iu.test(t)) return 'Gia dụng';
 if (/\b(iphone|samsung galaxy|xiaomi|redmi|poco|oppo|vivo|realme|điện thoại)\b/iu.test(t)) return 'Điện thoại';
 if (/\b(laptop|macbook|ipad|máy tính bảng|tablet|màn hình|monitor|tivi|smart tv)\b/iu.test(t)) return 'Laptop & Màn hình';
 if (/\b(tai nghe|loa|sạc|cáp|pin dự phòng|chuột|bàn phím|đồng hồ|smartwatch|camera|usb|thẻ nhớ|ổ cứng|ốp lưng|giá đỡ|củ sạc)\b/iu.test(t)) return 'Phụ kiện';
 if (/\b(kem chống nắng|sữa rửa mặt|toner|serum|son|nước tẩy trang|dầu gội|sữa tắm|mặt nạ|kem dưỡng|nước hoa|mỹ phẩm)\b/iu.test(t)) return 'Làm đẹp';
 if (/\b(áo|quần|giày|dép|túi xách|balo|ba lô|ví|mũ|kính)\b/iu.test(t)) return 'Thời trang';
 if (/\b(cà phê|trà|bánh|kẹo|socola|hạt|sữa|mì|thực phẩm|đồ ăn)\b/iu.test(t)) return 'Thực phẩm';
 return 'Tiêu dùng';
}

const registerCategoryRow = (categoryMap, row, fallbackPlat = '') => {
 if (!row || typeof row !== 'object') return;
 const cat = inferBestHoursCategory(row);
 if (!cat) return;
 const keys = [];
 const rawId = row.id != null ? String(row.id).trim() : '';
 const rawPid = row.product_id != null ? String(row.product_id).trim() : '';
 const plat = String(row.platform ?? fallbackPlat ?? '').trim().toLowerCase();
 const domain = String(row.domain ?? '').trim().toLowerCase();
 if (rawId) {
  keys.push(rawId);
  const parts = rawId.split(':');
  if (parts.length > 1) keys.push(parts.slice(1).join(':'), parts[parts.length - 1]);
 }
 if (rawPid) {
  keys.push(rawPid);
  if (plat) keys.push(`${plat}:${rawPid}`);
  if (plat && domain) keys.push(`${plat}:${domain}:${rawPid}`);
 }
 for (const k of keys) {
  if (k && !categoryMap.has(k)) categoryMap.set(k, cat);
 }
};

export async function computeBestHoursReport({
 sourceRoot = '.',
 catalogFile = null,
 historyDir = null,
 extraCatalogFiles = null,
 now = Date.now()
} = {}) {
 const resolvedCatalog = catalogFile ?? join(sourceRoot, 'state/cloud/snapshot-input.json');
 const resolvedHistory = historyDir ?? join(sourceRoot, 'state/price-history');
 const category = new Map();
 const loadJson = async filePath => {
  try { return JSON.parse(await readFile(filePath, 'utf8')); } catch { return null; }
 };

 const input = await loadJson(resolvedCatalog);
 const catalog = input?.catalog?.records ?? input?.catalog?.items ?? (Array.isArray(input?.catalog) ? input.catalog : []);
 for (const row of catalog) registerCategoryRow(category, row);

 const extras = Array.isArray(extraCatalogFiles) ? extraCatalogFiles : [
  {path: join(sourceRoot, 'state/cloud/site-snapshot.json'), kind: 'snapshot'},
  {path: join(sourceRoot, 'state/cloud/results/deal-tiki-gates.json'), kind: 'accepted', plat: 'tiki'},
  {path: join(sourceRoot, 'state/cloud/results/deal-cellphones-gates.json'), kind: 'accepted', plat: 'cellphones'},
  {path: join(sourceRoot, 'state/out/shopee-history-candidates.json'), kind: 'items', plat: 'shopee'},
  {path: join(sourceRoot, 'state/out/tiki-history-candidates.json'), kind: 'items', plat: 'tiki'},
  {path: join(sourceRoot, 'state/out/tiktok-watch.json'), kind: 'items', plat: 'tiktokshop'}
 ];
 for (const src of extras) {
  const filePath = typeof src === 'string' ? src : src?.path;
  if (!filePath) continue;
  const data = await loadJson(filePath);
  if (!data) continue;
  if (src?.kind === 'snapshot') {
   for (const sh of data.shelves ?? []) {
    if (!['deals', 'books'].includes(sh?.id)) continue;
    for (const row of sh.items ?? []) registerCategoryRow(category, row);
   }
  } else {
   const rows = Array.isArray(data) ? data : (data.acceptedRecords ?? data.items ?? data.records ?? []);
   for (const row of rows) registerCategoryRow(category, row, src?.plat ?? '');
  }
 }

 const points = [];
 let files = [];
 try { files = (await readdir(resolvedHistory)).filter(name => /^[a-z][a-z0-9_-]*\.jsonl$/.test(name) && !name.includes('.fixture')); } catch { /* No history yet. */ }
 for (const name of files) {
  for (const line of (await readFile(join(resolvedHistory, name), 'utf8')).split(/\r?\n/)) {
   if (!line.trim()) continue;
   let point; try { point = JSON.parse(line); } catch { continue; }
   const itemId = String(point.item_id ?? '');
   const parts = itemId.split(':');
   const bare = parts.slice(1).join(':');
   const tail = parts[parts.length - 1];
   const cat = category.get(itemId) ?? category.get(bare) ?? category.get(tail) ?? inferBestHoursCategory(point);
   if (cat) points.push({item_id: point.item_id, platform: point.platform, category: cat, price_vnd: point.price_vnd, observed_at: point.observed_at, fixtureOnly: point.fixtureOnly === true});
  }
 }
 const result = bestHours(points, {now});
 return {schema: 'jayt-best-hours-v1', as_of: new Date(now).toISOString(), points: points.length, ...result};
}

export async function runBestHoursJob({catalogFile = 'state/cloud/snapshot-input.json', historyDir = 'state/price-history', outFile = 'state/out/best-hours.json', extraCatalogFiles = null, sourceRoot = '.', now = Date.now()} = {}) {
 const report = await computeBestHoursReport({sourceRoot, catalogFile, historyDir, extraCatalogFiles, now});
 await mkdir(dirname(outFile), {recursive: true});
 await writeFile(outFile, JSON.stringify(report, null, 1) + '\n');
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const report = await runBestHoursJob({catalogFile: arg('--catalog', undefined), historyDir: arg('--history', undefined)});
 console.log(JSON.stringify({points: report.points, history_days: report.history_days, subsections: report.subsections, eligible_from: report.eligible_from}));
}
