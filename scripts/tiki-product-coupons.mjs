#!/usr/bin/env node
// 08/12 TDH (Chu tich: "chay ma giam gia ap toan bo cao nhat"): kho ma Tiki chi co freeship + ma shop khac nen 0 deal Tiki co gia sau ma.
// Tiki co API ma theo tung mon (promotion/rules). Job nay goi API cho moi deal Tiki, chon ma AI CUNG DUNG DUOC bot nhieu nhat
// (bo ma "KH moi") khi gia mon >= don toi thieu, gan best_coupon + price_after_coupon + final_price_view (1 ma, khong cong don).
// Ma khach moi chi them vao coupons_applicable (new_user_only=true), khong tru vao gia.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSingleOfferFinalPriceView} from '../lib/deals-final-price-view.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export function tikiIds(sourceUrl) {
  const u = String(sourceUrl || ''); const mpid = (u.match(/-p(\d+)\.html/) || [])[1]; if (!mpid) return null;
  return {mpid, spid: (u.match(/[?&]spid=(\d+)/) || [])[1] || mpid};
}
const fmtK = (n) => String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';

// Doi 1 ma Tiki (API promotion/rules) sang dang coupons_applicable, tinh so tien bot cho gia mon.
export function toApplicable(c, priceVnd, nowMs = Date.now()) {
  if (!c || c.status !== 'active' || c.out_of_stock === true || !c.coupon_code) return null;
  const expMs = Number(c.expired_at) * 1000; if (!Number.isFinite(expMs) || expMs <= nowMs) return null;
  const min = Number(c.min_amount) || 0; const amt = Number(c.discount_amount) || 0;
  let save = 0;
  if (c.simple_action === 'by_percent') { save = Math.floor((priceVnd * amt) / 100); if (Number(c.discount_max) > 0) save = Math.min(save, Number(c.discount_max)); }
  else if (amt >= 1000) save = amt;
  if (save < 1) return null;
  const newUser = (Array.isArray(c.tags) ? c.tags : []).some((t) => /m[oớ]i/i.test(String(t)));
  const shop = Number(c.seller_id) > 0;
  return {
    voucher_id: `tiki:rule-${c.rule_id || c.coupon_id}`, code: String(c.coupon_code), platform: 'tiki',
    scope: shop ? 'shop' : 'platform_wide', auto_apply: false, offer_kind: 'COPY_CODE',
    label: String(c.short_title || '').trim() || (shop ? 'Mã cửa hàng Tiki' : 'Mã Tiki'),
    save_vnd: save, discount_vnd: save, min_spend: min, new_user_only: newUser,
    eligible: priceVnd >= min, needs_vnd: Math.max(0, min - priceVnd),
    expires_at: new Date(expMs).toISOString(), source: {label: 'tiki.vn'}, du_can_cu: true, // API mã theo món của chính tiki.vn (promotion/rules)
   
    checked_at: new Date(nowMs).toISOString(), ...(shop ? {shop_id: String(c.seller_id)} : {}), // 10/12 M2: the card hides a coupon without checked_at <= 24 h; a shop code needs its shop_id
    ...(newUser ? {condition_text: 'Chỉ cho tài khoản Tiki mới'} : {}),
    ...(min > priceVnd ? {condition_text: `Đơn từ ${fmtK(min)}`} : {}),
  };
}

// Gan ma tot nhat vao deal. Tra deal moi (khong doi neu deal da co final_price_view).
export function applyTikiCoupons(deal, rules, nowMs = Date.now()) {
  const price = Number(deal?.priceVnd); if (!Number.isFinite(price) || price < 1) return deal;
  const list = (Array.isArray(rules) ? rules : []).map((c) => toApplicable(c, price, nowMs)).filter(Boolean);
  if (!list.length) return deal;
  const prev = Array.isArray(deal.coupons_applicable) ? deal.coupons_applicable : [];
  const seen = new Set(prev.map((x) => x?.code).filter(Boolean));
  const out = {...deal, coupons_applicable: [...prev, ...list.filter((x) => !seen.has(x.code))]};
  if (deal.final_price_view) return out;
  const best = list.filter((x) => x.eligible && !x.new_user_only && x.save_vnd < price).sort((a, b) => b.save_vnd - a.save_vnd || a.min_spend - b.min_spend)[0];
  if (!best) return out;
  out.best_coupon = best; out.price_after_coupon = price - best.save_vnd;
  const fpv = buildSingleOfferFinalPriceView(out, nowMs);
  if (fpv) out.final_price_view = fpv; else { delete out.best_coupon; delete out.price_after_coupon; }
  return out;
}

async function getJson(url, timeoutMs) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { const r = await fetch(url, {headers: {'user-agent': UA, 'accept-language': 'vi-VN'}, signal: ctl.signal}); return r.ok ? await r.json() : {__status: r.status}; }
  catch { return null; } finally { clearTimeout(t); }
}
export async function fetchRules(deal, timeoutMs = 15000) {
  const ids = tikiIds(deal.sourceUrl); if (!ids) return null;
  const p = await getJson(`https://tiki.vn/api/v2/products/${ids.mpid}?spid=${ids.spid}`, timeoutMs);
  const seller = p?.current_seller?.id ?? 1;
  const r = await getJson(`https://tiki.vn/api/shopping/v2/promotion/rules?seller_id=${seller}&mpid=${ids.mpid}&spid=${ids.spid}&pid=${ids.spid}`, timeoutMs);
  return Array.isArray(r?.data) ? r.data : null;
}

export async function attachTikiCoupons(bundle, {fetcher = fetchRules, concurrency = 4, now = Date.now()} = {}) {
  const deals = Array.isArray(bundle?.liveDealsMulti) ? bundle.liveDealsMulti : [];
  const idx = deals.map((d, i) => (d?.platform === 'Tiki' ? i : -1)).filter((i) => i >= 0);
  const rep = {generatedAt: new Date(now).toISOString(), tiki: idx.length, read: 0, failed: 0, withCodes: 0, withPrice: 0, newUserOnly: 0};
  let k = 0;
  await Promise.all(Array.from({length: Math.min(concurrency, idx.length)}, async () => {
    while (k < idx.length) {
      const i = idx[k++]; const rules = await fetcher(deals[i]);
      if (!rules) { rep.failed++; continue; }
      rep.read++; if (rules.length) rep.withCodes++;
      const had = !!deals[i].final_price_view;
      deals[i] = applyTikiCoupons(deals[i], rules, now);
      if (!had && deals[i].final_price_view) rep.withPrice++;
      else if (!deals[i].final_price_view && (deals[i].coupons_applicable || []).some((x) => x.new_user_only)) rep.newUserOnly++;
    }
  }));
  return rep;
}

async function main() {
  const bundlePath = process.argv[2]; const reportPath = process.argv[3] || 'state/cloud/tiki-product-coupons.json';
  if (!bundlePath) { console.error('usage: tiki-product-coupons.mjs <bundle.json> [report.json]'); process.exit(2); }
  const bundle = JSON.parse(await readFile(bundlePath, 'utf8'));
  const rep = await attachTikiCoupons(bundle);
  await writeFile(bundlePath, JSON.stringify(bundle));
  await mkdir(dirname(reportPath), {recursive: true}); await writeFile(reportPath, JSON.stringify(rep, null, 2));
  console.log(`tiki-product-coupons: ${rep.tiki} deal Tiki, doc ${rep.read}, loi ${rep.failed}, co ma ${rep.withCodes}, co gia sau ma ${rep.withPrice}, chi ma khach moi ${rep.newUserOnly}`);
  if (rep.tiki > 0 && rep.read === 0) process.exit(1); // nguon chet = LOI (luat 3)
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(e); process.exit(1); });
