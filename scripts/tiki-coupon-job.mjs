import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

// Tiki coupons by product URL (V2-10305/10306): AT /v1/offers_informations/coupon?domain=tiki.vn&url=<product>. 50 URLs per run batch, <= 2 requests/second, answers cached 24 h per URL.
// Output state/out/tiki-coupons.json: only real codes with min_spend and expiry; zero codes -> status NEEDS_DATA with the measured reason, nothing invented.
const DAY = 86400000, ENDPOINT = 'https://api.accesstrade.vn/v1/offers_informations/coupon';
const int = value => { if (value == null || typeof value === 'string' && !value.trim() || typeof value === 'boolean') return null; const n = Number(value); return Number.isSafeInteger(n) && n >= 0 ? n : null; };

export function couponRows(data, productUrl, observedAt) {
 const out = [];
 for (const row of Array.isArray(data) ? data : []) {
  const coupon = row?.coupons?.[0], code = typeof coupon?.coupon_code === 'string' ? coupon.coupon_code.trim() : '', end = Date.parse(row?.end_time);
  const min = int(row?.min_spend);
  if (!code || !Number.isFinite(end) || end <= Date.parse(observedAt) || min === null) continue;
  out.push({voucher_id: coupon.voucher_id ?? coupon.id ?? row.voucher_id ?? row.id,
   title: row.name, terms: coupon.coupon_desc ?? row.content, new_customer_only: row.new_customer_only, categories: row.categories,
   code, scope: row.shop_id && String(row.shop_id) !== '0' ? 'shop' : 'platform', shop_id: row.shop_id ? String(row.shop_id) : null, min_spend: min,
   cap: int(row.max_value), discount_value: int(row.discount_value), discount_percentage: int(row.discount_percentage), end: new Date(end).toISOString(), source: 'AT_COUPON_BY_URL', product_url: productUrl, observed_at: observedAt});
 }
 return out;
}

export async function runTikiCoupons({urls, cache = {}, fetchImpl = globalThis.fetch, token, now = Date.now(), wait = ms => new Promise(r => setTimeout(r, ms)), limit = 50} = {}) {
 const observedAt = new Date(now).toISOString(), next = {...cache}, rows = [], stats = {asked: 0, cached: 0, empty: 0, http_errors: 0};
 for (const url of [...new Set(urls ?? [])].slice(0, limit)) {
  const hit = next[url];
  if (hit && now - Date.parse(hit.at) < DAY) { stats.cached++; rows.push(...hit.rows); continue; }
  const response = await fetchImpl(`${ENDPOINT}?limit=50&page=1&is_next_day_coupon=false&domain=tiki.vn&url=${encodeURIComponent(url)}`, {headers: {Authorization: 'token ' + token}, signal: AbortSignal.timeout(20000)});
  stats.asked++;
  if (response.status !== 200) { stats.http_errors++; await wait(500); continue; }
  const found = couponRows((await response.json()).data, url, observedAt);
  next[url] = {at: observedAt, rows: found}; rows.push(...found); if (!found.length) stats.empty++;
  await wait(500);
 }
 const unique = [...new Map(rows.map(row => [JSON.stringify([row.voucher_id ?? null, row.code, row.shop_id, row.product_url]), row])).values()];
 return {cache: next, stats, output: unique.length ? {status: 'READY', observed_at: observedAt, codes: unique} :
  {status: 'NEEDS_DATA', observed_at: observedAt, reason: stats.http_errors && !stats.asked - stats.http_errors ? 'AT_HTTP_ERRORS' : 'AT_RETURNED_NO_TIKI_CODES', stats, codes: []}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const line = (await readFile(process.env.ACCESSTRADE_ENV_FILE, 'utf8')).split(/\r?\n/).find(row => row.startsWith('ACCESSTRADE_API_TOKEN='));
  const token = line.slice(line.indexOf('=') + 1).trim();
  const input = JSON.parse((await readFile('state/cloud/snapshot-input.json', 'utf8')).replace(/^\uFEFF/, ''));
  const urls = input.catalog.records.filter(r => r.platform === 'tiki').map(r => { try { return decodeURIComponent(/url=([^&]+)/.exec(r.affiliate_url)[1]); } catch { return null; } }).filter(Boolean);
  let cache = {}; try { cache = JSON.parse(await readFile('state/out/tiki-coupons-cache.json', 'utf8')); } catch {}
  const result = await runTikiCoupons({urls, cache, token});
  await mkdir(dirname('state/out/tiki-coupons.json'), {recursive: true});
  await writeFile('state/out/tiki-coupons-cache.json', JSON.stringify(result.cache)); await writeFile('state/out/tiki-coupons.json', JSON.stringify(result.output, null, 1) + '\n');
  console.log(JSON.stringify({status: result.output.status, stats: result.stats, codes: result.output.codes.length}));
 } catch (error) { console.error('TIKI_COUPONS_FAILED', error.message); process.exitCode = 1; }
}
