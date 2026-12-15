// deal-feed-strike-guard.mjs (09/12 TDH, Chu tich: SH781 Tiki "-61%" sai): Worker doc thang deal_feed (Tiki, CellphoneS) va tinh % tu listing_price_vnd.
// Chay ngay sau deal-feed-job: mon nao gia gach gap tu 2 lan dinh lich su JayT (deal_history 120 ngay) tro len (Chu tich 09/12 chot) thi ha listing_price_vnd = price_vnd,
// discount_rate = 0. Worker thay giam < 20% nen tu bo mon khoi luoi giam sau; dong van con cho /go. Khong doi bang, khong xoa dong.
// Dung: node scripts/deal-feed-strike-guard.mjs [--dry-run]. Env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID.
import {readFile} from 'node:fs/promises';
import {readHistory, judgeStrike, histKey, FEED_OVER} from '../lib/strike-history-guard.mjs';

export function pickStrikeFixes(rows, hist, now = Date.now()) {
  const fixes = [];
  for (const r of rows) {
    const v = judgeStrike(hist.get(histKey(r.domain, r.product_id)), Number(r.listing_price_vnd), Number(r.price_vnd), now, FEED_OVER);
    if (v) fixes.push({domain: r.domain, product_id: r.product_id, listing: Number(r.listing_price_vnd), price: Number(r.price_vnd), peak: v.peak});
  }
  return fixes;
}

// 15/12 M1 (TDH, cat doc D1): "domain IN" lam SQLite chon khoa chinh (domain, product_id) nen loc gio van doc het ~17.150 dong.
// Dau "+" truoc domain bo khoa chinh khoi lua chon, cau hoi di chi muc observed_at: do that 481 dong, cung dieu kien, cung ket qua.
export function cauHoiGiaGach(since) {
  return {sql: "SELECT domain, product_id, price_vnd, listing_price_vnd FROM deal_feed WHERE " + (since ? 'observed_at > ? AND +domain' : 'domain') + " IN ('tiki.vn', 'cellphones.com.vn') AND price_vnd > 0 AND listing_price_vnd > price_vnd * 2", args: since ? [since] : []};
}

async function main() {
  const dry = process.argv.includes('--dry-run');
  const {d1Client} = await import('./price-feed-job.mjs');
  const config = await readFile('wrangler.toml', 'utf8');
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1], CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  // 11/12 M1 (TĐH P0): --since-hours N chỉ xét dòng feed vừa ghi (chỉ mục idx_deal_feed_observed_at) thay vì quét ~16.700 dòng mỗi lần.
  const sinceArg = process.argv.indexOf('--since-hours'), sinceH = sinceArg > 0 ? Number(process.argv[sinceArg + 1]) : 0;
  const since = sinceH > 0 ? new Date(Date.now() - sinceH * 3600000).toISOString() : null;
  const cau = cauHoiGiaGach(since), doc = await query(cau.sql, cau.args), rows = doc.results || [];
  const now = Date.now();
  const fixes = pickStrikeFixes(rows, await readHistory(query, rows.map((r) => ({domain: r.domain, id: r.product_id})), now), now);
  let changed = 0;
  if (!dry) for (const f of fixes) {
    const res = await query('UPDATE deal_feed SET listing_price_vnd = price_vnd, discount_rate = 0 WHERE domain = ? AND product_id = ? AND listing_price_vnd = ? AND price_vnd = ?', [f.domain, f.product_id, f.listing, f.price]);
    changed += Number(res?.meta?.changes ?? 0);
  }
  const by = fixes.reduce((m, f) => (m[f.domain] = (m[f.domain] || 0) + 1, m), {});
  console.log(JSON.stringify({status: dry ? 'DRY_RUN' : 'DONE', candidates: rows.length, dongDoc: doc.meta?.rows_read ?? null, giaGachTreo: fixes.length, changed, byDomain: by, sample: fixes.slice(0, 3)}));
}
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/').replace(/^\/?/, '/')}` || process.argv[1]?.endsWith('deal-feed-strike-guard.mjs')) main().catch((e) => { console.error('deal-feed-strike-guard FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });
