// 12/12 M4 (TĐH P0 TikTok): dò nguồn chính thức AccessTrade có giá gốc/giảm giá cho TikTok Shop. Chỉ in tên trường + số đếm, không in khóa.
// Gặp 403/429 thì ghi lại và dừng endpoint đó, không thử vượt.
const token = process.env.ACCESSTRADE_API_TOKEN || '';
if (!token) { console.log('M4_TT no token'); process.exit(0); }
const H = {Authorization: 'Token ' + token, Accept: 'application/json'};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => { if (v && typeof v === 'object') v = v.amount ?? v.minimum_amount ?? v.min ?? v.value; const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
function flatKeys(o, p = '', out = new Set(), d = 0) { if (!o || typeof o !== 'object' || d > 3) return out; for (const [k, v] of Object.entries(o)) { const kk = p ? p + '.' + k : k; out.add(kk); if (v && typeof v === 'object' && !Array.isArray(v)) flatKeys(v, kk, out, d + 1); } return out; }
const PRICE = /price|discount|sale|original|list/i;
function stats(items) {
  let withOrig = 0, deep30 = 0; const pctHist = {};
  for (const x of items) {
    const sale = num(x.sale_price ?? x.sales_price ?? x.price ?? x.discount ?? x.sale_price_info ?? x.price_info);
    const orig = num(x.original_price ?? x.list_price ?? x.price_original ?? x.original_price_info);
    const declared = num(x.discount_rate ?? x.discount_percentage ?? x.discount_percent);
    let pct = null;
    if (sale && orig && orig > sale) pct = Math.round(100 * (orig - sale) / orig);
    else if (declared) pct = declared <= 1 ? Math.round(declared * 100) : Math.round(declared);
    if (orig && sale && orig > sale) withOrig++;
    if (pct >= 30 && pct <= 90) deep30++;
    if (pct) { const b = Math.floor(pct / 10) * 10; pctHist[b] = (pctHist[b] || 0) + 1; }
  }
  return {withOrig, deep30, pctHist};
}
async function probe(name, url, pick) {
  let r; try { r = await fetch(url, {headers: H, signal: AbortSignal.timeout(25000)}); } catch (e) { console.log('M4_TT', name, 'ERR', String(e.message).slice(0, 80)); return null; }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  if (!r.ok || !j) { console.log('M4_TT', name, 'status', r.status, text.slice(0, 160).replace(/\s+/g, ' ')); return null; }
  const items = pick(j) || [];
  const keys = [...flatKeys(items[0] || {})].filter((k) => PRICE.test(k) || /^(name|title|product_id|id|url|domain|merchant|campaign)$/.test(k));
  const sample = items[0] ? Object.fromEntries(keys.filter((k) => PRICE.test(k)).map((k) => [k, k.split('.').reduce((o, p) => o?.[p], items[0])])) : {};
  console.log('M4_TT', name, 'status', r.status, 'items', items.length, 'total', j.total ?? j.data?.total_count ?? j.data?.total ?? '-', 'keys', keys.join(','), 'sample', JSON.stringify(sample).slice(0, 400), 'stats', JSON.stringify(stats(items)));
  return j;
}
const arr = (j) => Array.isArray(j?.data) ? j.data : Array.isArray(j?.data?.products) ? j.data.products : Array.isArray(j?.data?.items) ? j.data.items : Array.isArray(j?.items) ? j.items : [];
const tests = [
  ['v1_tiktokshop_feeds', 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds?page=1&limit=100'],
  ['v1_tiktokshop_feeds_p5', 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds?page=5&limit=100'],
  ['v2_tiktok_best', 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds?sort_field=BEST_SELLERS&limit=20'],
  ['v2_tiktok_kw', 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds?sort_field=RECOMMENDED&limit=20&title_keywords=' + encodeURIComponent('giảm giá')],
  ['v1_top_products_tiktok', 'https://api.accesstrade.vn/v1/top_products?merchant=tiktok_cps&limit=100'],
  ['v1_datafeeds_tiktok_domain', 'https://api.accesstrade.vn/v1/datafeeds?domain=tiktok.com&limit=100'],
  ['v1_datafeeds_tiktok_campaign', 'https://api.accesstrade.vn/v1/datafeeds?campaign=6648523843406889655&limit=100'],
  ['v1_offers_tiktok', 'https://api.accesstrade.vn/v1/offers_informations?merchant=tiktok_cps&limit=100'],
];
for (const [n, u] of tests) { await probe(n, u, arr); await sleep(1500); }
