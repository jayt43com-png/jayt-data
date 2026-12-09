// 09/12 Chủ tịch duyệt "làm Bước 0 và Bước 1 hai mục săn" (KE_HOACH_HAI_MUC_SAN_0912.md).
// Bước 1, tích giá: cổng Săn live cần giá trung vị 30 ngày của chính món đó. D1 deal_history mới có Tiki và
// CellphoneS (đo 09/12: 0 dòng Shopee, Lazada, TikTok). Máy này đọc bản D1 khách đang thấy (1 dòng), lấy món
// Shopee, Lazada, TikTok rồi ghi vào deal_history. Chỉ ghi khi giá đổi, hoặc khi dòng cuối cùng giá đã cũ quá 20 giờ
// (để biết món còn được thấy). Kiểm trùng đi qua chỉ mục deal_history_product, không quét bảng. Không tạo bảng mới.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {visibleNow, discountPct, unwrapSnapshot} from './deal-floor-check.mjs';
import {sqlQuote} from './publish-snapshot-d1.mjs';

const run = promisify(execFile);
export const DOMAIN = {shopee: 'shopee.vn', lazada: 'lazada.vn', tiktokshop: 'shop.tiktok.com'};
export const HEARTBEAT_HOURS = 20;
const norm = v => { const p = String(v ?? '').toLowerCase().replace(/[^a-z]/g, ''); return p === 'tiktok' ? 'tiktokshop' : p; };

// Món khách thấy của 3 sàn: kệ deals + listingOffers (cùng nguồn với bộ đo deal-floor), mỗi id một lần, giá nguyên dương.
export function pickItems(snapshot, now = Date.now()) {
 const shelf = Array.isArray(snapshot?.shelves) ? snapshot.shelves.find(s => s?.id === 'deals') : null;
 const out = [], seen = new Set();
 for (const item of [...(shelf?.items ?? []), ...(Array.isArray(snapshot?.listingOffers) ? snapshot.listingOffers : [])]) {
  const domain = DOMAIN[norm(item?.platform)];
  const price = Number(item?.priceVnd ?? item?.price_vnd);
  const id = String(item?.id ?? '');
  if (!domain || !id || seen.has(id) || !Number.isSafeInteger(price) || price <= 0 || !visibleNow(item, now)) continue;
  seen.add(id);
  out.push({domain, product_id: id, price_vnd: price, discount_rate: discountPct(item)});
 }
 return out;
}

// Một câu INSERT cho mỗi món; điều kiện đọc đúng 1 dòng cuối theo chỉ mục (domain, product_id, id DESC).
export function insertSql(items, {observedAt, runId, heartbeatHours = HEARTBEAT_HOURS}) {
 const cutoff = new Date(Date.parse(observedAt) - heartbeatHours * 3600e3).toISOString();
 return items.map(r => `INSERT INTO deal_history (domain, product_id, price_vnd, discount_rate, observed_at, run_id) SELECT ${sqlQuote(r.domain)}, ${sqlQuote(r.product_id)}, ${r.price_vnd}, ${Number.isFinite(r.discount_rate) ? r.discount_rate : 'NULL'}, ${sqlQuote(observedAt)}, ${sqlQuote(runId)} WHERE NOT EXISTS (SELECT 1 FROM (SELECT price_vnd, observed_at FROM deal_history WHERE domain = ${sqlQuote(r.domain)} AND product_id = ${sqlQuote(r.product_id)} ORDER BY id DESC LIMIT 1) last WHERE last.price_vnd = ${r.price_vnd} AND last.observed_at > ${sqlQuote(cutoff)});`).join('\n') + '\n';
}

export function countBy(items) {
 const c = Object.fromEntries(Object.values(DOMAIN).map(d => [d, 0]));
 for (const r of items) c[r.domain]++;
 return c;
}

// Trên Windows (máy nhà) npx là .cmd nên cần shell; khi đó bọc nháy đối số có khoảng trắng. Trên Actions chạy thẳng.
const WIN = process.platform === 'win32';
const wrangler = args => run('npx', ['--yes', 'wrangler@' + (process.env.WRANGLER_VERSION || '4.20.0'), 'd1', 'execute', 'jayt-data', '--remote', '--config', 'wrangler.toml', ...args]
 .map(a => WIN && /\s/.test(a) ? `"${a}"` : a), {maxBuffer: 128e6, shell: WIN});

async function readSnapshot(file) {
 if (file) return unwrapSnapshot(JSON.parse(await readFile(file, 'utf8')));
 const {stdout} = await wrangler(['--json', '--command', 'SELECT payload FROM site_snapshot_current WHERE id = 1']);
 const payload = JSON.parse(stdout)?.[0]?.results?.[0]?.payload;
 if (!payload) throw Error('SNAPSHOT_ROW_MISSING');
 return unwrapSnapshot(JSON.parse(payload));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const args = process.argv.slice(2), dry = args.includes('--dry-run');
 const fileArg = args.includes('--snapshot-file') ? args[args.indexOf('--snapshot-file') + 1] : '';
 const observedAt = new Date().toISOString(), runId = 'san-tich-gia-' + (process.env.GITHUB_RUN_ID || observedAt.replace(/\D/g, '').slice(0, 12));
 let result;
 try {
  const items = pickItems(await readSnapshot(fileArg));
  const thay = countBy(items);
  if (!items.length) throw Error('SAN_TICH_GIA_0_MON');
  let written = null;
  if (!dry) {
   const dir = await mkdtemp(join(tmpdir(), 'san-tich-gia-'));
   try {
    const f = join(dir, 'ghi.sql');
    await writeFile(f, insertSql(items, {observedAt, runId}), 'utf8');
    const {stdout} = await wrangler(['--yes', '--json', '--file', f]);
    // Với --file, wrangler in dòng tiến độ trước khối JSON.
    const at = stdout.search(/^\s*[[{]/m);
    const parsed = JSON.parse(at >= 0 ? stdout.slice(at) : stdout);
    written = (Array.isArray(parsed) ? parsed : [parsed]).reduce((s, b) => s + Number(b?.meta?.changes ?? 0), 0);
   } finally { await rm(dir, {recursive: true, force: true}); }
  }
  const thieu = Object.entries(thay).filter(([, n]) => n === 0).map(([d]) => d);
  result = {status: thieu.length ? 'THIEU' : 'PASS', at: observedAt, run_id: runId, dry, mon_thay: thay, tong: items.length, dong_ghi: written, thieu};
 } catch (error) {
  result = {status: 'FAIL', at: observedAt, error: String(error?.message ?? error).split('\n')[0].slice(0, 200)};
  process.exitCode = 1;
 }
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/san-tich-gia.json', JSON.stringify(result, null, 1) + '\n');
 console.log(JSON.stringify(result));
}
