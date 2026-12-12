// shopee-coupon-shop-deals-job.mjs (11/12 M2, TĐH (B)): add deep Shopee deals (>= 30%) from shops that have a live
// shop code the item price can use, so "Chép mã và mua" has real pairs. 4998 codes / 1175 shops vs 102 deals / 20 shops.
// Source: AccessTrade datafeeds domain=shopee.vn (GET only, answers the GitHub runner; probe run 48708307474: 12,558 rows).
// Codes: state/cloud/results/coupon-shopee-gates.json acceptedRecords (coupon-shopee, cached from the previous loop).
// Output: merged into state/out/shopee-history-candidates.json (records are only added, never removed: luat 22),
// which export-studio-bundle already reads as Shopee extra candidates. Freeship (FSV-) never counts as a price cut.
// Luat 16: every page via a cursor in state/cloud/shopee-coupon-shop-scan.json, at most capMs per loop.
// Usage: node scripts/shopee-coupon-shop-deals-job.mjs   (token: ACCESSTRADE_API_TOKEN)
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export const AT_DATAFEED_API = 'https://api.accesstrade.vn/v1/datafeeds';
const LIMIT = 50;
const DAY_MS = 864e5;
export const PATHS = Object.freeze({
 gates: 'state/cloud/results/coupon-shopee-gates.json',
 lastgood: 'state/cloud/results/coupon-shopee-gates.lastgood.json',
 candidates: 'state/out/shopee-history-candidates.json',
 state: 'state/cloud/shopee-coupon-shop-scan.json'
});

const int = v => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);

/** Best usable shop code for one sale price: min spend met, unexpired for > 1 day, not freeship. */
export function bestShopCode(codes, salePrice, now = Date.now()) {
 let best = null;
 for (const c of Array.isArray(codes) ? codes : []) {
  const code = String(c?.code || '').trim();
  if (!code || /^FSV-/i.test(code)) continue;
  const exp = Date.parse(c?.expires_at);
  if (!(exp > now + DAY_MS)) continue;
  const min = int(c?.minimum_spend);
  if (min > salePrice) continue;
  const pct = int(c?.discount_percentage);
  let save = int(c?.discount_value);
  if (!(save > 0) && pct > 0 && pct < 100) {
   save = Math.floor(salePrice * pct / 100);
   const cap = int(c?.max_value);
   if (cap > 0) save = Math.min(save, cap);
  }
  if (!(save > 0) || save >= salePrice) continue;
  if (!best || save > best.save_vnd) best = {code, voucher_id: c.id ?? null, save_vnd: save, min_spend: min, expires_at: c.expires_at};
 }
 return best;
}

// 12/12 TĐH luật 19 (gốc 9e4af96e): hợp đồng trường datafeed Shopee — price = giá bán (đồng, >= 1.000), discount = % (0–100).
// Trung vị giá bán < 1.000đ hoặc % ngoài 0–100 ở quá nửa dòng = đọc sai trường: job HELD, không ghi ứng viên.
export const MIN_MEDIAN_SALE_VND = 1000;
export function datafeedContract(rows) {
 const list = (Array.isArray(rows) ? rows : []).filter(x => x && typeof x === 'object');
 if (!list.length) return {ok: true, rows: 0};
 const prices = list.map(x => int(x.price)).filter(v => v > 0).sort((a, b) => a - b);
 const median = prices.length ? prices[prices.length >> 1] : 0;
 const pctBad = list.filter(x => { const d = Number(x.discount); return !(Number.isFinite(d) && d >= 0 && d <= 100); }).length;
 const why = median < MIN_MEDIAN_SALE_VND ? 'MEDIAN_SALE_LT_1000' : pctBad * 2 > list.length ? 'DISCOUNT_NOT_PERCENT' : null;
 return {ok: !why, why, rows: list.length, median_sale_vnd: median, discount_not_pct: pctBad,
  samples: list.slice(0, 3).map(x => ({product_id: x.product_id ?? null, url: x.url ?? null, price: x.price, discount: x.discount, name: String(x.name || '').slice(0, 60)}))};
}

// 12/12 M1: vì sao một món qua url_ok mà không có mã (log funnel.miss): lý do "gần nhất" trên cả danh sách mã của shop.
export function shopCodeMiss(codes, salePrice, now = Date.now()) {
 const list = (Array.isArray(codes) ? codes : []).filter(c => String(c?.code || '').trim());
 if (!list.length) return 'no_code';
 const notFs = list.filter(c => !/^FSV-/i.test(String(c.code).trim()));
 if (!notFs.length) return 'freeship_only';
 const live = notFs.filter(c => Date.parse(c?.expires_at) > now + DAY_MS);
 if (!live.length) return 'expires_lt_1d';
 const spendOk = live.filter(c => int(c?.minimum_spend) <= salePrice);
 if (!spendOk.length) return 'min_spend_gt_price';
 return 'no_saving';
}

// 12/12 M1 (TĐH luật 19): lượt coupon-shopee hỏng (502 trang 30/138) để gates rỗng -> NO_SHOP_CODES -> kệ Shopee 100 -> 0.
// Gates lượt này không có mã shop thì dùng bộ mã tốt gần nhất (coupon-shopee-gates.lastgood.json), chỉ mã còn hạn, tuổi <= 48 giờ, đánh dấu stale.
export const LASTGOOD_MAX_MS = 48 * 3600000;
export function pickGates(gates, lastgood, now = Date.now()) {
 if (codesByShop(gates).size) return {gates, stale: null};
 const saved = Date.parse(lastgood?.savedAt);
 if (!Number.isFinite(saved) || now - saved > LASTGOOD_MAX_MS) return {gates, stale: null};
 const live = (Array.isArray(lastgood.acceptedRecords) ? lastgood.acceptedRecords : []).filter(c => !c?.expires_at || Date.parse(c.expires_at) > now);
 if (!codesByShop({acceptedRecords: live}).size) return {gates, stale: null};
 return {gates: {...lastgood, acceptedRecords: live}, stale: {since: lastgood.savedAt, codes: live.length}};
}

export function codesByShop(gates) {
 const m = new Map();
 for (const c of Array.isArray(gates?.acceptedRecords) ? gates.acceptedRecords : []) {
  const sid = String(c?.shop_id ?? '').trim();
  if (!sid || sid === '0' || !c?.code) continue;
  if (!m.has(sid)) m.set(sid, []);
  m.get(sid).push(c);
 }
 return m;
}

export function shopItemFromRow(x) {
 for (const raw of [x?.url, x?.aff_link]) {
  let s = String(raw || '');
  try { s = decodeURIComponent(s); } catch {}
  const m = /shopee\.vn\/product\/(\d+)\/(\d+)/.exec(s) || /shopee\.vn\/[^?#\s]*-i\.(\d+)\.(\d+)/.exec(s);
  if (m) return {shop: m[1], item: m[2]};
 }
 return null;
}

export function selectCouponShopDeals(rows, byShop, {now = Date.now(), minRate = 30, funnel = {}} = {}) {
 for (const k of ['in_code_shop', 'price_ok', 'rate_ok', 'url_ok', 'code_ok']) funnel[k] = funnel[k] || 0;
 const nowIso = new Date(now).toISOString();
 const out = [];
 const seen = new Set();
 for (const x of Array.isArray(rows) ? rows : []) {
  // 11/12: datafeed AT trả shop_id rỗng cho cả kho (row_shops = 1) -> lấy shop/item từ link sản phẩm
  // (dạng /product/<shop>/<item> hoặc -i.<shop>.<item>), kể cả link nằm trong aff_link đã mã hóa.
  const ids = shopItemFromRow(x);
  const sid = String(x?.shop_id ?? '').trim() || ids?.shop || '';
  const list = byShop.get(sid);
  if (!list) continue;
  funnel.in_code_shop++;
  // 12/12 M2 (code_ok 0/320): datafeed Shopee ghi price = giá bán, discount = % sàn khai (như src/gom-deal.js), không có giá gốc.
  // Trước đọc discount là giá bán -> sale = 45 (đồng), không mã shop nào đủ đơn tối thiểu. Không tự dựng giá gốc từ %.
  const sale = int(x?.price), rate = int(x?.discount);
  if (!(sale > 0 && rate > 0 && rate < 100)) continue;
  funnel.price_ok++;
  if (rate < minRate) continue;
  funnel.rate_ok++;
  if (!ids || ids.shop !== sid) continue;
  funnel.url_ok++;
  const itemId = ids.item;
  if (seen.has(itemId)) continue;
  const best = bestShopCode(list, sale, now);
  if (!best) { const why = shopCodeMiss(list, sale, now); funnel.miss = funnel.miss || {}; funnel.miss[why] = (funnel.miss[why] || 0) + 1; continue; }
  funnel.code_ok++;
  seen.add(itemId);
  const productUrl = `https://shopee.vn/product/${sid}/${itemId}`;
  out.push({
   domain: 'shopee.vn', product_id: String(x.product_id ?? itemId), product_url: productUrl,
   name: String(x.name || '').trim(), category: x.cate || null,
   price_vnd: sale, listing_price_vnd: null, discount_rate: rate, sale_pct_declared: rate, declaredSalePct: rate,
   campaign: 'shopee', promotion: x.promotion ?? null, image: x.image || null,
   affiliate_url: x.aff_link || null, shop_name: x.shop_name || null, shop_id: sid,
   source_updated_at: x.update_time ? new Date(x.update_time).toISOString() : nowIso,
   observed_at: nowIso, salePrice: sale,
   discountEvidence: {basis: 'SOURCE_DECLARED', source_kind: 'ACCESSTRADE_DATAFEED', source_url: productUrl, price_vnd: sale, declared_pct: rate, observedAt: nowIso},
   discountEvidenceState: {status: 'AVAILABLE', reason: null},
   coupon_hint: {...best, price_after_coupon: sale - best.save_vnd},
   id: 'shopee:' + itemId, platform: 'shopee', fixtureOnly: false, source_job: 'shopee-coupon-shop-deals'
  });
 }
 // Luat 19f: deepest first in 10-point bands (50%, 40%, 30%), then the lowest price after the code.
 out.sort((a, b) => (Math.floor(b.discount_rate / 10) - Math.floor(a.discount_rate / 10)) || (a.coupon_hint.price_after_coupon - b.coupon_hint.price_after_coupon));
 return out;
}

export function mergeCandidates(prev, added) {
 const byId = new Map();
 for (const r of Array.isArray(prev?.records) ? prev.records : []) if (r?.id) byId.set(r.id, r);
 for (const r of added) {
  const old = byId.get(r.id);
  if (!old || !(Date.parse(old.observed_at) > Date.parse(r.observed_at))) byId.set(r.id, r);
 }
 return {...(prev && typeof prev === 'object' ? prev : {}), schema: prev?.schema || 'jayt-shopee-history-deals-v1', generatedAt: new Date().toISOString(), records: [...byId.values()]};
}

export async function runShopeeCouponShopDeals({token, fetchImpl = fetch, pauseMs = 300, capMs = 240000, maxPages = 400, now = Date.now, gates, readState, writeState, readPrev, write} = {}) {
 const t0 = now();
 const byShop = codesByShop(gates);
 if (!byShop.size) return {job: 'shopee-coupon-shop-deals', status: 'HELD', why: 'NO_SHOP_CODES', added: 0};
 const state = (readState ? await readState() : null) || {};
 const startPage = Number.isSafeInteger(state.next_page) && state.next_page > 0 ? state.next_page : 1;
 const rows = [];
 let pages = 0, errors = 0, stop = 'END', total = state.total ?? null, lapDone = false, p = startPage;
 for (; p < startPage + maxPages; p++) {
  if (now() - t0 >= capMs) { stop = 'CAP'; break; }
  let data = null;
  for (let attempt = 0; attempt < 4 && data === null; attempt++) {
   if (attempt && pauseMs) await new Promise(res => setTimeout(res, 2000 * attempt));
   try {
    const r = await fetchImpl(`${AT_DATAFEED_API}?domain=shopee.vn&limit=${LIMIT}&page=${p}`, {headers: {Authorization: 'token ' + token, Accept: 'application/json'}, signal: AbortSignal.timeout(30000)});
    if (!r.ok) throw new Error('HTTP_' + r.status);
    const j = await r.json();
    data = Array.isArray(j?.data) ? j.data : [];
    if (Number(j?.total) > 0) total = Number(j.total);
   } catch { errors++; }
  }
  if (data === null) { stop = 'ERROR'; break; }
  pages++;
  rows.push(...data);
  if (data.length < LIMIT) { lapDone = true; break; }
  if (pauseMs) await new Promise(res => setTimeout(res, pauseMs));
 }
 const nextPage = lapDone ? 1 : p;
 const funnel = {};
 const contract = datafeedContract(rows);
 if (!contract.ok) {
  if (writeState) await writeState({next_page: nextPage, total, updated_at: new Date(now()).toISOString(), last_lap_done_at: state.last_lap_done_at ?? null});
  return {job: 'shopee-coupon-shop-deals', status: 'HELD', why: 'DATAFEED_CONTRACT_' + contract.why, contract, added: 0, pages, scanned: rows.length};
 }
 const picked = selectCouponShopDeals(rows, byShop, {now: now(), funnel});
 const prev = readPrev ? await readPrev() : null;
 const prevCount = Array.isArray(prev?.records) ? prev.records.length : 0;
 const merged = mergeCandidates(prev, picked);
 if (picked.length && write) await write(merged);
 if (writeState) await writeState({next_page: nextPage, total, updated_at: new Date(now()).toISOString(), last_lap_done_at: lapDone ? new Date(now()).toISOString() : (state.last_lap_done_at ?? null)});
 return {job: 'shopee-coupon-shop-deals', status: picked.length ? 'OK' : 'NO_NEW', start_page: startPage, pages, next_page: nextPage, lap_done: lapDone, total, total_pages: total ? Math.ceil(total / LIMIT) : null, scanned: rows.length, code_shops: byShop.size, row_shops: new Set(rows.map(r => String(r?.shop_id || shopItemFromRow(r)?.shop || ''))).size, funnel, added: picked.length, shops_added: new Set(picked.map(r => r.shop_id)).size, median_sale_vnd: contract.median_sale_vnd, samples: contract.samples, candidates_before: prevCount, candidates_after: merged.records.length, errors, stop, secs: Math.round((now() - t0) / 1000)};
}

async function readJson(path) {
 try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

async function writeAtomic(path, body) {
 await mkdir(dirname(path), {recursive: true});
 await writeFile(path + '.tmp', JSON.stringify(body) + '\n');
 await rename(path + '.tmp', path);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const token = String(process.env.ACCESSTRADE_API_TOKEN || '').trim();
 if (!token) { console.log('SHOPEE_CODE_DEALS ' + JSON.stringify({status: 'NO_TOKEN'})); process.exit(1); }
 const picked = pickGates(await readJson(PATHS.gates), await readJson(PATHS.lastgood));
 if (picked.stale) console.log('SHOPEE_CODE_DEALS_STALE_CODES ' + JSON.stringify(picked.stale));
 const r = await runShopeeCouponShopDeals({
  token, gates: picked.gates,
  readState: () => readJson(PATHS.state), writeState: s => writeAtomic(PATHS.state, s),
  readPrev: () => readJson(PATHS.candidates), write: b => writeAtomic(PATHS.candidates, b)
 });
 console.log('SHOPEE_CODE_DEALS ' + JSON.stringify(picked.stale ? {...r, codes_stale: true, codes_stale_since: picked.stale.since} : r));
 process.exit(r.status === 'HELD' || r.stop === 'ERROR' && !r.added ? 1 : 0);
}
