#!/usr/bin/env node
// 10/12 M3 (Chu tich: kiem gia + so luong la long tin cua khach). Lop (b): kiem lai deal DANG HIEN tren D1 theo do nong.
// - Mon nong (top theo % giam, nhom o lon/top) duoc soat MOI luot (30 phut/lan).
// - Mon con lai chia lat, moi luot soat 1 lat: ROTATE_SLICES lat x 30 phut = moi mon <= 4 gio soat lai (dich 3-6 gio).
// - Het hang / het ban / gia tang / gia goc doi => AN ngay (observed_at = HIDDEN_AT, dong van con de /go mo dung san), ghi ly do.
// - San chan may doc (> 50% luot soat bi chan) => khong an mon nao cua san do (khong doan).
// - Tiki doc duoc stock_item.qty, quantity_sold => ghi stock_left/sold + gio doc vao payload (giao dien chi hien khi <= 2 gio).
import {writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {CHECKERS, judge, fetchObs, BLOCK_SHARE_LIMIT} from './live-deal-verify.mjs';
import {readTikiOffer, currentTikiOffer} from '../lib/radar-tiki.mjs';
import {HIDDEN_AT} from './publish-live-deals-multi.mjs';
import {d1Client} from './price-feed-job.mjs';
import {partnerPath, judgePartner, fetchPartnerRow, PARTNER_PER_RUN} from '../lib/partner-price-check.mjs';

// 16/12 M1 (TĐH P0, trần ghi D1): món nóng soát mỗi 30 phút; kết quả y như lần trước thì chỉ đóng giờ soát lại sau 75 phút (nhãn còn hàng sống 2 giờ).
export const GIU_GIO_SOAT_MS = 75 * 60000;
export function canGhiSoat(s, deal, nowMs) {
  if (s.radarTiki && (!currentTikiOffer(deal,nowMs)||s.radarTiki!==deal.radarTiki))return true;
  if (!deal || !(nowMs - Date.parse(deal.verifiedAt) < GIU_GIO_SOAT_MS)) return true;
  return ['verifiedBasis', 'stock_left', 'sold'].some((k) => k in s && s[k] !== deal[k]);
}
export const HOT_COUNT = 60, ROTATE_SLICES = 8, SLOT_MS = 30 * 60000;
// 17/12 M3 (TĐH B2, ngân sách đọc D1): trước đây đọc mọi dòng chưa ẩn (observed_at > 2000, ~4.500 dòng x 48 lượt/ngày).
// Khách chỉ thấy món quan sát trong 24 giờ (kv-deals-refresh FRESH_HOURS) hoặc 6 giờ (Worker quét bảng); dư 2 giờ cho cron lệch.
export const CUA_SO_SOAT_GIO = 26;
export const moc_soat = (now) => new Date(now.getTime() - CUA_SO_SOAT_GIO * 3600000).toISOString();
const DROP = new Set(['het-ban', 'het-hang', 'gia-tang', 'gia-goc-doi']);

// Chon mon can soat luot nay: tat ca mon nong + mot lat mon con lai (xoay theo khung 30 phut).
export function pickBatch(rows, nowMs, {hot = HOT_COUNT, slices = ROTATE_SLICES} = {}) {
  const checkable = rows.filter((r) => CHECKERS[r.deal.platform]);
  const ranked = [...checkable].sort((a, b) => (Number(b.deal.discountRate) || 0) - (Number(a.deal.discountRate) || 0) || String(a.id).localeCompare(String(b.id)));
  const hotRows = ranked.slice(0, hot);
  const rest = ranked.slice(hot).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const slot = Math.floor(nowMs / SLOT_MS) % slices;
  return {hot: hotRows, slice: rest.filter((_, i) => i % slices === slot), slot, restTotal: rest.length};
}

// Ket luan luot soat => cac lenh D1 (an mon / cap nhat so luong). Thuan, de test.
export function planUpdates(results, nowIso) {
  const byPlatform = {};
  for (const x of results) (byPlatform[x.platform] ??= []).push(x);
  const hide = [], stock = [], fix = [], report = {};
  for (const [p, list] of Object.entries(byPlatform)) {
    const blocked = list.filter((x) => x.j.verdict === 'khong-soat-duoc').length / list.length;
    const s = report[p] = {soat: list.length, dung: 0, an: 0, khongSoatDuoc: 0, lyDo: {}, sanBiChan: blocked > BLOCK_SHARE_LIMIT, canCu: {}};
    for (const x of list) {
      const v = x.j.verdict, basis = x.j.basis || 'trang-san';
      if (v !== 'khong-soat-duoc') s.canCu[basis] = (s.canCu[basis] || 0) + 1;
      if (DROP.has(v) && !s.sanBiChan) { s.an++; s.lyDo[v] = (s.lyDo[v] || 0) + 1; hide.push({id: x.id, reason: v, basis}); continue; }
      if (v === 'dung') {
        s.dung++;
        // 10/12 M3 tu sua (luat 19e: gia lon tren the = gia khach thay khi mo san). Mau 30 mon: CellphoneS 2/30 san re hon gia JayT ghi.
        // Gia trang lech > 0,5% => gia the = gia trang; bo gia sau ma cu (tinh tren gia cu), luot dang sau ghep ma lai.
        const page = Number(x.j.pagePrice), ours = Number(x.priceVnd), list = Number(x.listingPriceVnd);
        if (page > 0 && ours > 0 && Math.abs(page - ours) / ours > 0.005) {
          s.suaGia = (s.suaGia || 0) + 1;
          fix.push({id: x.id, priceVnd: page, from: ours, basis, ...(list > page ? {discountRate: Math.round((list - page) / list * 100)} : {})});
        }
        const at=x.j.offerKey ? x.j.at : nowIso;
        stock.push({id: x.id, verifiedAt: at, verifiedBasis: basis,
          ...(x.j.offerKey && page===ours ? {radarTiki:x.j.offerKey} : {}), ...(Number.isSafeInteger(x.j.stockLeft) ? {stock_left: x.j.stockLeft, stock_read_at: at, stock_source: x.sourceUrl||x.url} : {}),
          ...(Number.isSafeInteger(x.j.sold) ? {sold: x.j.sold, sold_read_at: at} : {})});
        continue;
      }
      s.khongSoatDuoc++;
    }
  }
  return {hide, stock, fix, report};
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({length: Math.min(n, items.length)}, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// 10/12 M3 (TDH): mon Shopee (+ mon Lazada trang bi chan) doi chieu nguon doi tac. Nong truoc, roi xoay lat; <= PARTNER_PER_RUN/luot.
// 10/12 TDH "lam het": phu DU mon dang hien. Moi mon Shopee + Lazada dang hien (chua an) xep theo lan doi chieu doi tac CU NHAT truoc
// (chua tung soat = 0), hoa thi giam sau truoc; Lazada vua bi chan trang o luot nay len dau. <= cap/luot (1,5 giay/lan goi).
export function pickPartner(rows, pageResults, nowMs, {cap = PARTNER_PER_RUN} = {}) {
  const blockedLazada = new Set(pageResults.filter((x) => x.platform === 'Lazada' && x.j.verdict === 'khong-soat-duoc').map((x) => x.id));
  const lastPartner = (d) => (d.verifiedBasis === 'nguon-doi-tac' || d.priceFixedBasis === 'nguon-doi-tac') ? (Date.parse(d.verifiedAt || d.priceFixedAt) || 0) : 0;
  return rows.filter((r) => ['Shopee', 'Lazada'].includes(r.deal.platform) && !r.deal.hiddenReason && partnerPath(r.deal))
    .sort((a, b) => (blockedLazada.has(b.id) - blockedLazada.has(a.id)) || (lastPartner(a.deal) - lastPartner(b.deal))
      || (Number(b.deal.discountRate) || 0) - (Number(a.deal.discountRate) || 0) || String(a.id).localeCompare(String(b.id)))
    .slice(0, cap);
}

export async function runHeatRecheck({query, fetcher = fetchObs, now = new Date(), clock = Date.now, concurrency = 4, timeoutMs = 15000, dryRun = false, partnerToken = null, partnerFetch = fetchPartnerRow} = {}) {
  const res = await query('SELECT id, payload FROM live_deals_multi WHERE observed_at > ?', [moc_soat(now)]);
  const rows = [];
  for (const r of res.results || []) { try { rows.push({id: r.id, deal: JSON.parse(r.payload), prior:r.payload}); } catch {} }
  const {hot, slice, slot, restTotal} = pickBatch(rows, now.getTime());
  const batch = [...hot, ...slice];
  const nowIso = now.toISOString();
  const results = await pool(batch, concurrency, async (r) => {
    const c = CHECKERS[r.deal.platform]; const url = c.url(r.deal);
    const parse=r.deal.platform==='Tiki' ? text=>readTikiOffer(r.deal.sourceUrl,text,c.parse) : c.parse;
    const obs=await fetcher(url,parse,timeoutMs);
    let j = judge(r.deal,obs);
    if (j.verdict==='dung'&&obs?.offerKey) j={...j,offerKey:obs.offerKey,at:new Date(clock()).toISOString()};
    // 10/12: Lazada tra 404 chap chon (1/3 mon "het ban" doc lai ra 200). Het ban phai doc lai lan 2 van 404 moi an.
    if (j.verdict === 'het-ban' && judge(r.deal, await fetcher(url, parse, timeoutMs)).verdict !== 'het-ban') j = {verdict: 'khong-soat-duoc', note: '404-chap-chon'};
    return {id: r.id, platform: r.deal.platform, url, sourceUrl:r.deal.sourceUrl, j, priceVnd: r.deal.priceVnd, listingPriceVnd: r.deal.listingPriceVnd};
  });
  let partner = {checked: 0, khongThay: 0, loi: 0};
  if (partnerToken) {
    const picks = pickPartner(rows, results, now.getTime());
    for (const r of picks) {
      const got = await partnerFetch(partnerPath(r.deal), {token: partnerToken});
      if (got.error) {
        partner.loi++;
        if ([401,403,429].includes(Number(got.error))) { partner.stopped = Number(got.error); break; }
        continue;
      }
      partner.checked++;
      const j = judgePartner(r.deal, got.row, nowIso);
      if (j.note === 'khong-thay') partner.khongThay++;
      const x = {id: r.id, platform: r.deal.platform, url: r.deal.sourceUrl, j, priceVnd: r.deal.priceVnd, listingPriceVnd: r.deal.listingPriceVnd};
      const at = results.findIndex((y) => y.id === r.id);
      if (at >= 0) results[at] = x; else results.push(x);
    }
  }
  const {hide, stock, fix, report} = planUpdates(results, nowIso);
  const before=new Map(rows.map(r=>[r.id,r.prior])), fixes=new Map(fix.map(f=>[f.id,f]));
  let confirmed=0,changedDuringRead=0;
  if (!dryRun) {
    for (const h of hide) await query('UPDATE live_deals_multi SET observed_at = ?, payload = json_set(payload, \'$.hiddenReason\', ?, \'$.hiddenAt\', ?, \'$.hiddenBasis\', ?) WHERE id = ? AND payload = ?', [HIDDEN_AT, h.reason, nowIso, h.basis || 'trang-san', h.id,before.get(h.id)]);
    const dealTheoId = new Map(rows.map((r) => [r.id, r.deal]));
    for (const s of stock) {
      if(fixes.has(s.id)||!canGhiSoat(s, dealTheoId.get(s.id), now.getTime()))continue;
      const pairs = Object.entries(s).filter(([k]) => k !== 'id');
      const saved=await query(`UPDATE live_deals_multi SET payload = json_set(payload, ${pairs.map(() => '?, ?').join(', ')}) WHERE id = ? AND payload = ?`, [...pairs.flatMap(([k, v]) => ['$.' + k, v]), s.id,before.get(s.id)]);
      if(saved?.meta?.changes===0)changedDuringRead++;
      if(s.radarTiki&&saved?.meta?.changes===1)confirmed++;
    }
    for (const f of fix) {
      const pairs=Object.entries(stock.find(s=>s.id===f.id)||{}).filter(([k])=>k!=='id' && k!=='radarTiki');
      const saved=await query(`UPDATE live_deals_multi SET payload = json_remove(json_set(payload, '$.priceVnd', ?, '$.verifiedPriceVnd', ?, '$.priceFixedFrom', ?, '$.priceFixedAt', ?, '$.priceFixedBasis', ?${f.discountRate != null ? ", '$.discountRate', ?" : ''}${pairs.map(()=>', ?, ?').join('')}), '$.final_price_view', '$.price_after_coupon', '$.best_coupon', '$.radarTiki', '$.discountEvidence', '$.cross_compare') WHERE id = ? AND payload = ?`, [f.priceVnd, f.priceVnd, f.from, nowIso, f.basis || 'trang-san', ...(f.discountRate != null ? [f.discountRate] : []), ...pairs.flatMap(([k,v])=>['$.'+k,v]),f.id,before.get(f.id)]);
      if(saved?.meta?.changes===0)changedDuringRead++;
    }
    // Doi moc phien ban de Worker bo ban nho dem (cung cach publish-live-deals-multi).
    if (hide.length || fix.length) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [nowIso]);
  }
  return {generatedAt: nowIso, confirmed,changedDuringRead,exactReads:stock.filter(s=>s.radarTiki).length,visible: rows.length, hot: hot.length, slice: slice.length, slot, restTotal, hidden: hide.length, hiddenList: hide, priceFixed: fix.length, fixList: fix, stockUpdated: stock.filter((s) => 'stock_left' in s).length, perPlatform: report, partner, dryRun};
}

async function main() {
  const out = process.argv.find((a) => a.endsWith('.json')) || 'state/cloud/deal-heat-recheck.json';
  const query = d1Client({...process.env, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  let partnerToken = null;
  if (process.env.ACCESSTRADE_ENV_FILE) { try { partnerToken = await (await import('./deal-feed-job.mjs')).readToken(process.env.ACCESSTRADE_ENV_FILE); } catch (e) { console.error('partner token unavailable', e?.message); } }
  const r = await runHeatRecheck({query, partnerToken, dryRun: process.argv.includes('--dry-run')});
  await mkdir(dirname(out), {recursive: true});
  await writeFile(out, JSON.stringify(r, null, 2));
  for (const [p, s] of Object.entries(r.perPlatform)) console.log(`${p}: soat ${s.soat}, dung ${s.dung}, an ${s.an} ${JSON.stringify(s.lyDo)}, khong soat duoc ${s.khongSoatDuoc}, can cu ${JSON.stringify(s.canCu)}${s.sanBiChan ? ' (SAN CHAN MAY DOC)' : ''}`);
  console.log('Tiki exact reads='+r.exactReads+' saved='+r.confirmed+' stale writes blocked='+r.changedDuringRead);
  console.log(`deal-heat-recheck: hien ${r.visible}, soat nong ${r.hot} + lat ${r.slot} (${r.slice}/${r.restTotal}), an ${r.hidden}, sua gia ${r.priceFixed}, ghi so luong ${r.stockUpdated}${r.dryRun ? ' (dry-run)' : ''}`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error('DEAL_HEAT_RECHECK_FAILED', e?.message); process.exit(1); });
