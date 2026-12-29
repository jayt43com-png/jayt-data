import {tracker,targets,readQueue,QUEUE} from './at-comparison.mjs';
import {supplementalTikTok} from './at-url-coverage.mjs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {runAtDeepDealsJob} from './at-deep-deals-job.mjs';
import {normalizeAtDeepLiveRecords} from '../lib/at-scan-live-pool.mjs';
import {fetchPdpDiscount, originalFromDeclaredPct} from '../lib/tiktok-pdp-discount.mjs';
import {mergeDays, medianDeals, seedFromHistoryRows, MIN_DAYS} from '../lib/tiktok-price-days.mjs';

export const PDP_CACHE_SCHEMA = 'jayt-tiktok-pdp-cache-v1';
export const PDP_CACHE_MAX_AGE_MS = 24 * 3_600_000; // Luật 19g: giá nguồn quá 24 giờ thì bỏ

export const TIKTOK_ACCOUNT = '7056405346456083290';
export const TIKTOK_CAMPAIGN = '6648523843406889655';
export const AT_V2_TIKTOK_API = 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds';
export const MIN_DEEP_PCT = 30;
export const MAX_DEEP_PCT = 90;
export const MIN_PRICE_VND = 10_000;
export const MAX_PRICE_VND = 100_000_000;
export const MAX_HISTORY_AGE_DAYS = 35;
export const HISTORY_EVIDENCE_WINDOW_DAYS = 30;
export const MIN_HISTORY_EVIDENCE_DAYS = 7;
export const MAX_CANDIDATE_AGE_MS = 72 * 3_600_000;
const TIKTOK_HISTORY_SOURCE = 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED';
const VN_OFFSET_MS = 7 * 3_600_000;

export const DEFAULT_KEYWORDS = Object.freeze([
  'sữa rửa mặt', 'kem chống nắng', 'serum', 'son', 'nước hoa', 'dầu gội',
  'áo khoác', 'áo thun', 'giày', 'dép', 'túi xách', 'đồng hồ',
  'tai nghe', 'sạc dự phòng', 'bàn phím', 'chuột', 'loa',
  'nồi chiên', 'bình giữ nhiệt', 'cà phê', 'trà', 'sách',
  'đồ gia dụng', 'phụ kiện', 'mỹ phẩm',
  // 10/12 TĐH: phủ thêm nhóm hay giảm sâu để lịch sử giá đủ món (48 deal >=30% từ 1.367 món).
  'quần jean', 'váy', 'balo', 'ví', 'kính mát', 'nồi cơm điện', 'máy sấy tóc',
  'bàn chải điện', 'kem dưỡng', 'tẩy trang', 'mặt nạ', 'đồ chơi', 'tã', 'khăn', 'ốp lưng',
]);

// 12/12 M1 (B3): mỗi lượt chỉ cần đọc giá một món một lần trong ngày, nên 12 lượt/ngày cùng 41 từ khóa là đọc lại cùng ~4.300 món.
// Xoay 3 nhóm từ khóa (cùng số lượt gọi): sổ giá theo dõi gấp ~3 số món, mỗi nhóm vẫn được đọc nhiều lượt mỗi ngày. Ưu tiên đồ sinh viên, dân văn phòng.
export const KEYWORD_GROUPS = Object.freeze([DEFAULT_KEYWORDS, Object.freeze([
  'áo sơ mi', 'áo polo', 'áo hoodie', 'áo len', 'áo khoác gió', 'quần tây', 'quần short', 'quần ống rộng', 'chân váy', 'đầm công sở',
  'đồ bộ', 'đồ ngủ', 'tất vớ', 'thắt lưng', 'mũ nón', 'giày sneaker', 'giày cao gót', 'dép quai ngang', 'túi tote', 'túi đeo chéo',
  'balo laptop', 'bình nước', 'hộp cơm', 'ly giữ nhiệt', 'đèn bàn', 'đèn ngủ', 'quạt mini', 'kệ sách', 'kệ để đồ', 'hộp đựng đồ',
  'móc treo', 'ga giường', 'gối ngủ', 'chăn', 'rèm cửa', 'thảm', 'gương', 'sổ tay', 'bút bi', 'giấy note',
]), Object.freeze([
  'cáp sạc', 'củ sạc', 'giá đỡ điện thoại', 'giá đỡ laptop', 'tai nghe bluetooth', 'kính cường lực', 'đồng hồ thông minh', 'lót chuột', 'usb', 'đèn led',
  'nước tẩy trang', 'sữa tắm', 'dầu xả', 'kem đánh răng', 'bàn chải', 'phấn phủ', 'cushion', 'mascara', 'son tint', 'xịt khoáng', 'toner', 'tẩy tế bào chết',
  'lăn khử mùi', 'dưỡng tóc', 'nước giặt', 'nước xả vải', 'nước rửa chén', 'khăn giấy', 'nồi', 'chảo', 'ấm siêu tốc', 'máy xay', 'dao kéo nhà bếp', 'hộp đựng thực phẩm',
  'cà phê hòa tan', 'mì', 'bánh', 'hạt dinh dưỡng', 'trái cây sấy', 'áo mưa',
]), Object.freeze([ // 15/12 S66 (TĐH): đồ ăn vặt và đồ tiêu dùng
  'đồ ăn vặt', 'bánh quy', 'bánh tráng', 'kẹo', 'kẹo dẻo', 'snack', 'khô gà', 'khô bò', 'cơm cháy', 'rong biển', 'hạt điều', 'ngũ cốc', 'granola', 'sô cô la', 'trà sữa',
  'trà túi lọc', 'mì ly', 'miến', 'nước ép', 'sữa hạt', 'chân gà', 'bánh gạo',
  'giấy vệ sinh', 'giấy ăn', 'khăn ướt', 'bột giặt', 'viên giặt', 'nước lau sàn', 'túi rác', 'băng vệ sinh', 'nước súc miệng', 'bàn chải đánh răng', 'xà phòng', 'nước rửa tay',
  'dầu gội thảo dược', 'sữa tắm nước hoa', 'màng bọc thực phẩm', 'tẩy lồng giặt', 'nước tẩy bồn cầu', 'miếng rửa chén',
])]);
// Nhóm kế tiếp theo lượt trước đã lưu (lịch GitHub hay trễ, tính theo giờ sẽ bỏ sót nhóm).
export const nhomKeTiep = (scanTruoc) => { const g = scanTruoc?.diagnostics?.keyword_group; return Number.isInteger(g) ? (g + 1) % KEYWORD_GROUPS.length : 0; };

export const DEFAULT_SORT_FIELDS = Object.freeze([
  'BEST_SELLERS',
  'RECOMMENDED',
  'HIGH_COMMISSION_RATE',
]);

// 09/12 TĐH (Luật 15+16): AT v2 trả giá bán = giá gốc (1.084/1.120 dòng) nên deal sâu TikTok chỉ đến từ lịch sử giá tự ghi.
// Quét cũ 2 trang/truy vấn (380 món) quá mỏng; lật sâu 15 trang x mọi truy vấn (mỗi trang ~20 món mới).
export const TIKTOK_SCAN_DEFAULTS = Object.freeze({
  // 11/12 M4 luật 16: lật hết trang theo total_count (26/32 truy vấn từng bị cắt ở 15 trang).
  maxPagesPerQuery: 120,
  maxApiCalls: (DEFAULT_SORT_FIELDS.length + DEFAULT_KEYWORDS.length) * 120,
});

const ALLOWED_IMAGE_HOSTS =Object.freeze(['ibyteimg.com', 'tiktokcdn.com', 'tiktokcdn-us.com']);
const ALLOWED_DEST_HOSTS = Object.freeze(['tiktok.com']);
const ALLOWED_AFF_HOSTS = Object.freeze([
  'go.isclix.com', 'isclix.com', 'fast.accesstrade.com.vn', 'click.accesstrade.vn', 'accesstrade.vn', 'accesstrade.com.vn',
]);

const EXCLUDED_TITLE_RE = /(?:thực phẩm chức năng|thuốc|viên uống|collagen uống|thực phẩm bổ sung|cá cược|crypto|tiền mã hóa|cho vay|rượu|18\+|sinh lý|kích dục|bao cao su|người lớn|bảo hiểm)/iu;
const TEST_SKU_RE = /(?:nha may du lieu|data factory|test sku|sku test|sao chep|\btest\b|\bdemo\b|\bsandbox\b)/i;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const foldVi = s => String(s || '').normalize('NFC').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd');

function hostMatches(hostname, allowed) {
  const h = String(hostname || '').toLowerCase();
  return allowed.some(d => h === d || h.endsWith('.' + d));
}

function parseHttpsUrl(raw, allowedHosts = null) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\t\u0000-\u001F\u007F<>]/.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password || u.port) return null;
    if (allowedHosts && !hostMatches(u.hostname, allowedHosts)) return null;
    return u.href;
  } catch {
    return null;
  }
}

function cleanTitle(raw) {
  if (typeof raw !== 'string') return '';
  const out = raw.normalize('NFC').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!out || /[<>]/.test(out) || !/\p{L}/u.test(out)) return '';
  if (EXCLUDED_TITLE_RE.test(out) || TEST_SKU_RE.test(foldVi(out))) return '';
  return out.slice(0, 200);
}

function parseIntPrice(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : String(raw).trim();
  if (!/^\d+(?:\.0+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= MIN_PRICE_VND && n <= MAX_PRICE_VND ? n : null;
}

function parsePriceObject(obj) {
  if (!obj || typeof obj !== 'object') return {min: null, max: null, single: null, isRange: false};
  if (obj.currency && String(obj.currency).toUpperCase() !== 'VND') {
    return {min: null, max: null, single: null, isRange: false};
  }
  const min = parseIntPrice(obj.minimum_amount ?? obj.amount);
  const max = parseIntPrice(obj.maximum_amount ?? obj.amount ?? obj.minimum_amount);
  if (min === null || max === null || min > max) return {min: null, max: null, single: null, isRange: false};
  return {min, max, single: min === max ? min : null, isRange: min !== max};
}

export function buildTikTokAffLink(productUrl) {
  const safeDest = parseHttpsUrl(productUrl, ALLOWED_DEST_HOSTS);
  if (!safeDest) return null;
  return `https://go.isclix.com/deep_link/${TIKTOK_ACCOUNT}/${TIKTOK_CAMPAIGN}?url=${encodeURIComponent(safeDest)}`;
}

function extractProductIdFromUrl(rawUrl) {
  const m = String(rawUrl || '').match(/\/product\/(\d{6,})/);
  return m ? m[1] : '';
}

function computePct(orig, sale) {
  if (!orig || !sale || sale >= orig) return 0;
  return Math.round(((orig - sale) * 100) / orig);
}

function makeScanItem({productId, name, priceOriginal, priceVnd, pct, image, url, affLink, cate, shopName, updateTime, evidenceBasis}) {
  return {
    domain: 'tiktok.com',
    product_id: productId,
    name,
    price_original: priceOriginal,
    price_vnd: priceVnd,
    pct,
    image,
    url,
    aff_link: affLink,
    cate: cate || null,
    shop_name: shopName || null,
    update_time: updateTime || null,
    evidence_basis: evidenceBasis,
  };
}

/**
 * Chuẩn hóa 1 dòng sản phẩm từ AccessTrade /v2/tiktokshop_product_feeds.
 * - KHÔNG bao giờ coi khoảng giá biến thể (min < max) là giảm giá.
 * - Chỉ phát deal khi sales_price < original_price thật (30..90%) và là giá đơn rõ ràng.
 * - Với sản phẩm giá đơn chưa giảm trên API, trả `observation` để tích lũy lịch sử giá thật.
 */
export function extractTikTokV2DealOrObservation(row, {observedAt = new Date().toISOString()} = {}) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return {ok: false, reason: 'ROW_INVALID', deal: null, observation: null, salesEqualsOriginal: false};
  const productId = typeof row.id === 'string' && /^\d{6,}$/.test(row.id.trim()) ? row.id.trim() : '';
  if (!productId) return {ok: false, reason: 'ID_INVALID', deal: null, observation: null, salesEqualsOriginal: false};
  if (row.has_inventory !== true) return {ok: false, reason: 'OUT_OF_STOCK', deal: null, observation: null, salesEqualsOriginal: false};

  const name = cleanTitle(row.title ?? row.name);
  if (!name) return {ok: false, reason: 'TITLE_INVALID', deal: null, observation: null, salesEqualsOriginal: false};

  const url = parseHttpsUrl(row.detail_link ?? row.product_url ?? row.url, ALLOWED_DEST_HOSTS);
  if (!url) return {ok: false, reason: 'URL_INVALID', deal: null, observation: null, salesEqualsOriginal: false};

  const image = parseHttpsUrl(row.main_image_url ?? row.image_url ?? row.image, ALLOWED_IMAGE_HOSTS);
  if (!image) return {ok: false, reason: 'IMAGE_INVALID', deal: null, observation: null, salesEqualsOriginal: false};

  const affLink = buildTikTokAffLink(url);
  if (!affLink) return {ok: false, reason: 'AFF_INVALID', deal: null, observation: null, salesEqualsOriginal: false};

  const orig = parsePriceObject(row.original_price);
  const sale = parsePriceObject(row.sales_price);
  if (orig.min === null) return {ok: false, reason: 'PRICE_INVALID', deal: null, observation: null, salesEqualsOriginal: false};

  const cate = Array.isArray(row.category_chains) && row.category_chains.length
    ? String(row.category_chains.at(-1)?.local_name ?? '').trim() || null
    : null;
  const shopName = typeof row.shop?.name === 'string' && row.shop.name.trim()
    ? row.shop.name.normalize('NFC').replace(/\s+/g, ' ').trim()
    : null;

  const salesEqualsOriginal = sale.min !== null && sale.min === orig.min && sale.max === orig.max;

  // 1. Có giá giảm thật từ API (sales_price < original_price, đều là giá đơn rõ ràng -> không lẫn biến thể)
  let deal = null;
  if (orig.single !== null && sale.single !== null && sale.single < orig.single) {
    const pct = computePct(orig.single, sale.single);
    if (pct >= MIN_DEEP_PCT && pct <= MAX_DEEP_PCT) {
      deal = makeScanItem({
        productId, name, priceOriginal: orig.single, priceVnd: sale.single, pct,
        image, url, affLink, cate, shopName, updateTime: observedAt, evidenceBasis: 'AT_V2_DECLARED_SALE',
      });
    }
  }

  // 2. Ghi nhận điểm giá đơn hiện tại để so lịch sử tự quan sát (không ghi khoảng giá biến thể)
  const effectiveSingle = sale.single ?? orig.single;
  const observation = effectiveSingle !== null ? {
    product_id: productId,
    name,
    price_vnd: effectiveSingle,
    image,
    url,
    aff_link: affLink,
    cate,
    shop_name: shopName,
    observed_at: observedAt,
  } : null;

  return {ok: true, reason: null, deal, observation, salesEqualsOriginal};
}

export function collectTikTokDeepDealsFromHistory(observations, historyRows, {now = Date.now(), minPct = MIN_DEEP_PCT, maxPct = MAX_DEEP_PCT} = {}) {
  const evidenceWindowMs = HISTORY_EVIDENCE_WINDOW_DAYS * 86_400_000;
  const historyByProduct = new Map();
  for (const h of Array.isArray(historyRows) ? historyRows : []) {
    if (!h || typeof h !== 'object') continue;
    if (h.platform && String(h.platform).toLowerCase() !== 'tiktok') continue;
    if (h.source_kind !== TIKTOK_HISTORY_SOURCE) continue;
    const rawId = String(h.item_id ?? h.product_id ?? '').replace(/^tiktok(?:shop)?:/i, '').trim();
    if (!/^\d{6,}$/.test(rawId)) continue;
    const price = parseIntPrice(h.price_vnd ?? h.price);
    const ts = Date.parse(h.observed_at ?? '');
    if (!price || !Number.isFinite(ts) || ts >= now || now - ts > evidenceWindowMs) continue;
    const day = vnDayKey(ts);
    const days = historyByProduct.get(rawId) ?? new Map();
    const prev = days.get(day);
    if (!prev || price > prev.price) days.set(day, {price, observed_at: new Date(ts).toISOString(), ts});
    historyByProduct.set(rawId, days);
  }

  const deals = [];
  const seen = new Set();
  for (const obs of Array.isArray(observations) ? observations : []) {
    if (!obs || !obs.product_id || seen.has(obs.product_id)) continue;
    const days = historyByProduct.get(obs.product_id);
    if (!days || days.size < MIN_HISTORY_EVIDENCE_DAYS) continue;
    const peak = [...days.values()].reduce((best, point) => !best || point.price > best.price ? point : best, null);
    const obsTs = Date.parse(obs.observed_at ?? '');
    // Chỉ so với điểm giá quan sát trước đó ít nhất 1 giờ (không tự so cùng lượt)
    if (!Number.isFinite(obsTs) || obsTs - peak.ts < 3_600_000) continue;
    if (obs.price_vnd >= peak.price) continue;
    const pct = computePct(peak.price, obs.price_vnd);
    if (pct < minPct || pct > maxPct) continue;
    seen.add(obs.product_id);
    deals.push(makeScanItem({
      productId: obs.product_id,
      name: obs.name,
      priceOriginal: peak.price,
      priceVnd: obs.price_vnd,
      pct,
      image: obs.image,
      url: obs.url,
      affLink: obs.aff_link,
      cate: obs.cate,
      shopName: obs.shop_name,
      updateTime: obs.observed_at,
      evidenceBasis: 'HISTORICAL_SELF_OBSERVED',
    }));
  }
  return deals;
}

export function collectTikTokDeepDealsFromCandidates(candDoc, {now = Date.now(), maxAgeMs = MAX_CANDIDATE_AGE_MS} = {}) {
  if (!candDoc || typeof candDoc !== 'object' || !Array.isArray(candDoc.records)) return [];
  const deals = [];
  const seen = new Set();
  for (const r of candDoc.records) {
    if (!r || typeof r !== 'object' || r.fixtureOnly === true) continue;
    const productId = String(r.product_id ?? '').replace(/^tiktok(?:shop)?:/i, '').trim();
    if (!/^\d{6,}$/.test(productId) || seen.has(productId)) continue;
    const obsMs = Date.parse(r.observed_at ?? candDoc.generatedAt ?? '');
    if (!Number.isFinite(obsMs) || obsMs > now + 5 * 60_000 || now - obsMs > maxAgeMs) continue;
    const name = cleanTitle(r.name ?? r.title);
    if (!name) continue;
    const priceVnd = parseIntPrice(r.price_vnd ?? r.salePrice);
    if (!priceVnd) continue;
    const url = parseHttpsUrl(r.product_url ?? r.url, ALLOWED_DEST_HOSTS);
    const image = parseHttpsUrl(r.image ?? r.image_url, ALLOWED_IMAGE_HOSTS);
    const affRaw = parseHttpsUrl(r.affiliate_url ?? r.aff_link, ALLOWED_AFF_HOSTS);
    const affLink = affRaw || (url ? buildTikTokAffLink(url) : null);
    if (!url || !image || !affLink) continue;
    const verified = collectTikTokDeepDealsFromHistory([{
      product_id: productId, name, price_vnd: priceVnd, observed_at: new Date(obsMs).toISOString(),
      image, url, aff_link: affLink, cate: r.category ?? null, shop_name: r.shop_name ?? null,
    }], (Array.isArray(r.history_points) ? r.history_points : []).filter(point => {
      const historyId = String(point?.item_id ?? point?.product_id ?? '').replace(/^tiktok(?:shop)?:/i, '').trim();
      return historyId === productId;
    }), {now});
    if (!verified.length) continue;
    seen.add(productId);
    deals.push(verified[0]);
  }
  return deals;
}

export function collectTikTokDeepDealsFromCommunity(commDoc, {now = Date.now(), maxAgeMs = MAX_CANDIDATE_AGE_MS} = {}) {
  if (!commDoc || typeof commDoc !== 'object' || !Array.isArray(commDoc.deals)) return [];
  const deals = [];
  const seen = new Set();
  for (const d of commDoc.deals) {
    if (!d || typeof d !== 'object') continue;
    if (d.deal_that === false || String(d.platform || '').toLowerCase() !== 'tiktok') continue;
    const obsMs = Date.parse(d.fetched_at ?? commDoc.generated_at ?? '');
    if (!Number.isFinite(obsMs) || obsMs > now + 5 * 60_000 || now - obsMs > maxAgeMs) continue;
    const url = parseHttpsUrl(d.target_url ?? d.url, ALLOWED_DEST_HOSTS);
    if (!url) continue;
    const productId = extractProductIdFromUrl(url);
    if (!productId || seen.has(productId)) continue;
    const image = parseHttpsUrl(d.image ?? d.image_url, ALLOWED_IMAGE_HOSTS);
    if (!image) continue;
    const name = cleanTitle(d.title ?? d.name);
    if (!name) continue;
    const priceVnd = parseIntPrice(d.price_vnd);
    const priceOrig = parseIntPrice(d.original_price_vnd);
    if (!priceVnd || !priceOrig || priceVnd >= priceOrig) continue;
    const pct = computePct(priceOrig, priceVnd);
    if (pct < MIN_DEEP_PCT || pct > MAX_DEEP_PCT) continue;
    const affLink = buildTikTokAffLink(url);
    if (!affLink) continue;
    seen.add(productId);
    deals.push(makeScanItem({
      productId,
      name,
      priceOriginal: priceOrig,
      priceVnd,
      pct,
      image,
      url,
      affLink,
      cate: null,
      shopName: null,
      updateTime: new Date(obsMs).toISOString(),
      evidenceBasis: 'COMMUNITY_VERIFIED_DEAL',
    }));
  }
  return deals;
}

function vnDayKey(ms) {
  return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function mergePriceHistoryEntries(existingRows, newObservations, {now = Date.now(), maxEntries = 20_000} = {}) {
  const cutoffMs = now - MAX_HISTORY_AGE_DAYS * 86_400_000;
  const byDayKey = new Map();

  const upsert = (itemId, priceVnd, observedAtIso, url) => {
    const ts = Date.parse(observedAtIso ?? '');
    if (!Number.isFinite(ts) || ts < cutoffMs || ts > now + 5 * 60_000) return;
    if (!priceVnd || priceVnd < MIN_PRICE_VND || priceVnd > MAX_PRICE_VND) return;
    const key = `${itemId}|${vnDayKey(ts)}`;
    const prev = byDayKey.get(key);
    if (!prev || priceVnd < prev.price_vnd) {
      byDayKey.set(key, {
        item_id: itemId,
        platform: 'tiktok',
        price_vnd: priceVnd,
        observed_at: new Date(ts).toISOString(),
        source_url: url || prev?.source_url || null,
        source_kind: 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED',
      });
    }
  };

  for (const h of Array.isArray(existingRows) ? existingRows : []) {
    if (!h || typeof h !== 'object') continue;
    const id = String(h.item_id ?? '').startsWith('tiktok:') ? String(h.item_id) : (h.product_id ? `tiktok:${h.product_id}` : '');
    if (!/^tiktok:\d{6,}$/.test(id)) continue;
    upsert(id, parseIntPrice(h.price_vnd ?? h.price), h.observed_at, h.source_url ?? h.source);
  }
  for (const o of Array.isArray(newObservations) ? newObservations : []) {
    if (!o || !/^\d{6,}$/.test(String(o.product_id ?? ''))) continue;
    upsert(`tiktok:${o.product_id}`, o.price_vnd, o.observed_at, o.url);
  }

  const all = [...byDayKey.values()].sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at));
  if (all.length <= maxEntries) return all;
  // Giữ tối đa 7 ngày giá cho mỗi món trước khi lấp phần còn lại bằng dòng mới nhất.
  // Nếu chỉ giữ một đỉnh, lịch sử không còn đủ điểm để xác minh mức giảm trong 30 ngày.
  const evidenceByItem = new Map();
  for (const r of all) {
    const points = evidenceByItem.get(r.item_id) ?? [];
    points.push(r);
    evidenceByItem.set(r.item_id, points);
  }
  const peakAnchors = [], dailyAnchors = [];
  for (const points of evidenceByItem.values()) {
    if (!points.length) continue;
    const peak = points.reduce((best, r) => r.price_vnd > best.price_vnd ? r : best);
    peakAnchors.push(peak);
    dailyAnchors.push(...points.filter(r => r !== peak).slice(0, MIN_HISTORY_EVIDENCE_DAYS - 1));
  }
  const keep = new Set([...peakAnchors, ...dailyAnchors].slice(0, maxEntries));
  for (const r of all) {
    if (keep.size >= maxEntries) break;
    keep.add(r);
  }
  return all.filter(r => keep.has(r));
}

async function readJsonOptional(filePath) {
  if (!filePath) return null;
  try {
    const raw = (await readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function readJsonlOptional(filePath) {
  if (!filePath) return [];
  try {
    const raw = (await readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try { out.push(JSON.parse(t)); } catch {}
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchV2Page({token, sortField, keyword, pageToken, limit = 20, fetchImpl = fetch, pauseMs = 700}) {
  const u = new URL(AT_V2_TIKTOK_API);
  u.searchParams.set('sort_field', sortField);
  u.searchParams.set('limit', String(limit));
  if (keyword) u.searchParams.set('title_keywords', keyword);
  if (pageToken) u.searchParams.set('page_token', pageToken);

  for (let attempt = 0; attempt < 4; attempt++) {
    let r;
    try {
      r = await fetchImpl(u.href, {
        headers: {
          Authorization: 'Token ' + token,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      if (pauseMs > 0) await sleep(pauseMs * (attempt + 2));
      continue;
    }
    if (r.status === 429 || r.status >= 500) {
      if (pauseMs > 0) await sleep(Math.min(30_000, pauseMs * 4 * (attempt + 1)));
      continue;
    }
    if (!r.ok) return {ok: false, status: r.status, products: [], nextPageToken: ''};
    const text = typeof r.text === 'function' ? await r.text() : JSON.stringify(await r.json());
    let body = null;
    try { body = JSON.parse(text); } catch { return {ok: false, status: r.status, products: [], nextPageToken: ''}; }
    const products = Array.isArray(body?.data?.products) ? body.data.products : [];
    const nextPageToken = typeof body?.data?.next_page_token === 'string' ? body.data.next_page_token.trim() : '';
    const rawTotal = Number(body?.data?.total_count);
    const totalCount = Number.isSafeInteger(rawTotal) && rawTotal >= 0 ? rawTotal : null;
    return {ok: true, status: r.status, products, nextPageToken, totalCount};
  }
  return {ok: false, status: 0, products: [], nextPageToken: ''};
}

/**
 * Đọc % giảm sàn khai trên trang sản phẩm cho các món feed giá đơn, ghép giá bán feed VN -> deal >= 30%.
 * Giá gốc suy từ % sàn khai (làm tròn nghìn, cùng công thức giao diện). Sổ đệm: món đã đọc < 24 giờ không đọc lại.
 */
export async function collectTikTokPdpDeals(observations, {cacheFile = null, now = Date.now(), max = 250, pauseMs = 1000, fetchImpl = globalThis.fetch,
  deadlineMs = 9 * 60_000, blockedStreakStop = 10, clock = Date.now, log = null} = {}) {
  const startedAt = clock();
  const raw = await readJsonOptional(cacheFile);
  const entries = {};
  for (const [pid, e] of Object.entries(raw?.schema === PDP_CACHE_SCHEMA && raw.entries ? raw.entries : {})) {
    const ts = Date.parse(e?.at ?? '');
    if (/^\d{6,}$/.test(pid) && Number.isFinite(ts) && now - ts < PDP_CACHE_MAX_AGE_MS && ts <= now + 300_000 && Number.isFinite(Number(e.pct))) entries[pid] = {pct: Number(e.pct), at: e.at};
  }
  const diagnostics = {pdp_fetched: 0, pdp_ok: 0, pdp_blocked: 0, pdp_failed: 0, pdp_cache_hits: 0, pdp_deep30: 0, pdp_cache_size: 0, pdp_stopped: null};
  const list = Array.isArray(observations) ? observations : [];
  let budget = Math.max(0, Number(max) || 0);
  let blockedStreak = 0;
  for (const obs of list) {
    if (budget <= 0) break;
    if (!obs?.product_id || entries[obs.product_id]) continue;
    // 09/12: run 48304683871 hết 20 phút vì không có trần; IP bị chặn thì mỗi món tốn ~8 giây thử lại.
    if (clock() - startedAt >= deadlineMs) { diagnostics.pdp_stopped = 'DEADLINE'; break; }
    if (blockedStreak >= blockedStreakStop) { diagnostics.pdp_stopped = 'BLOCKED_STREAK'; break; }
    budget--;
    diagnostics.pdp_fetched++;
    const r = await fetchPdpDiscount(obs.product_id, {fetchImpl, retries: pauseMs > 0 ? 2 : 0, pauseMs});
    const isBlocked = r.reason === 'BLOCKED' || String(r.reason).startsWith('HTTP_') || r.reason === 'NETWORK';
    if (r.ok) { diagnostics.pdp_ok++; entries[obs.product_id] = {pct: r.pct, at: new Date(now).toISOString()}; }
    else if (isBlocked) diagnostics.pdp_blocked++;
    else diagnostics.pdp_failed++;
    blockedStreak = isBlocked ? blockedStreak + 1 : 0;
    if (log && diagnostics.pdp_fetched % 25 === 0) log(`TIKTOK_PDP_PROGRESS ${JSON.stringify({fetched: diagnostics.pdp_fetched, ok: diagnostics.pdp_ok, blocked: diagnostics.pdp_blocked})}`);
    if (pauseMs > 0) await sleep(pauseMs);
  }
  const deals = [];
  for (const obs of list) {
    const e = entries[obs?.product_id];
    if (!e) continue;
    const orig = originalFromDeclaredPct(obs.price_vnd, e.pct);
    const pct = computePct(orig, obs.price_vnd);
    if (!orig || pct < MIN_DEEP_PCT || pct > MAX_DEEP_PCT) continue;
    deals.push(makeScanItem({
      productId: obs.product_id, name: obs.name, priceOriginal: orig, priceVnd: obs.price_vnd, pct,
      image: obs.image, url: obs.url, affLink: obs.aff_link, cate: obs.cate, shopName: obs.shop_name,
      updateTime: obs.observed_at, evidenceBasis: 'TIKTOK_PDP_DECLARED_SALE',
    }));
  }
  diagnostics.pdp_cache_hits = list.filter(o => entries[o?.product_id]).length - diagnostics.pdp_ok;
  diagnostics.pdp_deep30 = deals.length;
  diagnostics.pdp_cache_size = Object.keys(entries).length;
  if (cacheFile) {
    await mkdir(path.dirname(cacheFile), {recursive: true});
    await writeFile(cacheFile, JSON.stringify({schema: PDP_CACHE_SCHEMA, generated_at: new Date(now).toISOString(), entries}) + '\n', 'utf8');
  }
  return {deals, diagnostics};
}

export async function runTikTokDeepDealsCloud({
  token = process.env.ACCESSTRADE_API_TOKEN || '',
  keywords = DEFAULT_KEYWORDS,
  sortFields = DEFAULT_SORT_FIELDS,
  maxPagesPerQuery = TIKTOK_SCAN_DEFAULTS.maxPagesPerQuery,
  maxApiCalls = TIKTOK_SCAN_DEFAULTS.maxApiCalls,
  pauseMs = 650,
  now = Date.now(),
  fetchImpl = globalThis.fetch,
  historyFiles = ['state/at-scan/tiktok-price-history.jsonl', 'state/price-history/tiktok.jsonl'],
  candidatesFile = 'state/out/tiktok-history-candidates.json',
  communityFile = 'state/out/community-cloud.json',
  outScanFile = 'state/at-scan/tiktok.com.json',
  outHistoryFile = 'state/at-scan/tiktok-price-history.jsonl',
  outDeepDealsFile = null,
  scanDir = null,
  pdpCacheFile = outScanFile ? path.join(path.dirname(outScanFile), 'tiktok-pdp-cache.json') : null,
  pdpMax = 250,
  pdpPauseMs = pauseMs > 0 ? 1000 : 0,
  pdpDeadlineMs = 9 * 60_000,
  daysFile = null,
  keywordGroup = null,
  rawFile = null,
} = {}) {
  const observedAt = new Date(now).toISOString();
  const seenProducts = new Map(), rawProducts = [];
  const observations = [];
  const declaredDeals = [];
  let apiCalls = 0, apiErrors = 0, rowsSeen = 0, salesEqualsOriginalCount = 0;
  const truncatedDetail = []; // 11/12 M1 (luat 16): ly do tung nhom truy van bi cat
  let queryRowsExpected = 0, queryRowsFetched = 0, queriesComplete = 0, queriesTruncated = 0, queryPageLimitReached = 0, queryCallLimitReached = 0;

  if (token) {
    const queryPlan = [];
    // First scan top BEST_SELLERS + RECOMMENDED without keyword, then per-category VN keywords
    for (const sf of sortFields) queryPlan.push({sortField: sf, keyword: ''});
    for (const kw of keywords) queryPlan.push({sortField: sortFields[0] || 'BEST_SELLERS', keyword: kw});

    for (const q of queryPlan) {
      if (apiCalls >= maxApiCalls) break;
      let pageToken = '';
      let queryRows = 0, queryTotal = null, queryEnded = false, lastPage = 0, stopReason = '';
      for (let p = 1; p <= maxPagesPerQuery && apiCalls < maxApiCalls; p++) {
        lastPage = p;
        apiCalls++;
        const res = await fetchV2Page({token, sortField: q.sortField, keyword: q.keyword, pageToken, fetchImpl, pauseMs});
        if (!res.ok) {
          stopReason = 'http_' + (res.status ?? 'loi');
          apiErrors++;
          break;
        }
        rowsSeen += res.products.length;
        queryRows += res.products.length;
        if (res.totalCount !== null) queryTotal = res.totalCount;
        for (const prod of res.products) {
          const parsed = extractTikTokV2DealOrObservation(prod, {observedAt});
          if (parsed.salesEqualsOriginal) salesEqualsOriginalCount++;
          if (!parsed.ok) continue;
          const pid = parsed.deal?.product_id ?? parsed.observation?.product_id;
          if (!pid || seenProducts.has(pid)) continue;
          seenProducts.set(pid, true);
          if (rawFile) rawProducts.push(prod);
          if (parsed.deal) declaredDeals.push(parsed.deal);
          if (parsed.observation) observations.push(parsed.observation);
        }
        pageToken = res.nextPageToken;
        if (queryTotal !== null && queryRows >= queryTotal) { queryEnded = true; break; }
        if (!pageToken || res.products.length === 0) { stopReason = res.products.length ? 'het_page_token' : 'trang_rong'; queryEnded = queryTotal === null || queryRows >= queryTotal; break; }
        if (pauseMs > 0) await sleep(pauseMs);
      }
      if (queryTotal !== null) queryRowsExpected += queryTotal;
      queryRowsFetched += queryRows;
      if (queryEnded) queriesComplete++;
      else {
        queriesTruncated++;
        truncatedDetail.push({kw: q.keyword || '(' + q.sortField + ')', rows: queryRows, total: queryTotal, pages: lastPage, ly_do: stopReason || (apiCalls >= maxApiCalls ? 'het_luot_goi' : 'gioi_han_trang')});
        if (lastPage >= maxPagesPerQuery && pageToken) queryPageLimitReached++;
        else if (apiCalls >= maxApiCalls && pageToken) queryCallLimitReached++;
      }
      if (pauseMs > 0) await sleep(pauseMs);
    }
  }

  // Load existing self-observed history across cloud & local files
  const existingHistory = [];
  for (const hf of Array.isArray(historyFiles) ? historyFiles : []) {
    existingHistory.push(...await readJsonlOptional(hf));
  }

  // 11/12 M4: deal theo lịch sử dùng TRUNG VỊ 30 ngày (lib/tiktok-price-days.mjs), không so đỉnh. Hàm so đỉnh cũ chỉ còn để đếm.
  const peakHistoryDeals = collectTikTokDeepDealsFromHistory(observations, existingHistory, {now});
  let daysState = seedFromHistoryRows((await readJsonOptional(daysFile)) || {v: 1, items: {}}, existingHistory, now);
  const historyDeals = medianDeals(observations, daysState, now);
  daysState = mergeDays(daysState, observations, now);
  const daysItems = Object.values(daysState.items);
  const daysReady = daysItems.filter((it) => Object.keys(it.d).length >= MIN_DAYS + 1).length;
  if (daysFile) { await mkdir(path.dirname(daysFile), {recursive: true}); await writeFile(daysFile, JSON.stringify(daysState) + '\n', 'utf8'); }
  const candDoc = await readJsonOptional(candidatesFile);
  const candidateDeals = collectTikTokDeepDealsFromCandidates(candDoc, {now});
  const commDoc = await readJsonOptional(communityFile);
  const communityDeals = collectTikTokDeepDealsFromCommunity(commDoc, {now});

  // 09/12 TĐH: % giảm sàn khai đọc từ trang sản phẩm công khai (AT v2 không có giá gạch). Sổ đệm 24 giờ để mỗi lượt đọc món mới.
  const pdp = await collectTikTokPdpDeals(observations, {cacheFile: pdpCacheFile, now, max: pdpMax, pauseMs: pdpPauseMs, fetchImpl,
    deadlineMs: pdpDeadlineMs, log: pdpPauseMs > 0 ? console.log : null});

  // Dedupe across all verified sources (prefer higher pct, declared > history > community)
  const byId = new Map();
  for (const item of [...declaredDeals, ...pdp.deals, ...historyDeals, ...candidateDeals, ...communityDeals]) {
    const prev = byId.get(item.product_id);
    if (!prev || item.pct > prev.pct) {
      byId.set(item.product_id, item);
    }
  }
  const items = [...byId.values()].sort((a, b) => b.pct - a.pct || (b.price_original - b.price_vnd) - (a.price_original - a.price_vnd));

  const compare=tracker(scanDir ? targets(readQueue(path.join(scanDir,QUEUE),now)) : new Set());
  for(const obs of observations)compare.add('tiktok.com',obs.product_id,obs,Date.parse(observedAt));
  const scan = {
    ...compare.finish(),
    schema: 'jayt-at-scan-v1',
    at: observedAt,
    domain: 'tiktok.com',
    from_page: 1,
    last_page: apiCalls,
    pages: apiCalls,
    rows: rowsSeen,
    total: seenProducts.size,
    errors: apiErrors,
    deep30: items.length,
    // Keep the identity index independent of discounts. Never export price or affiliate data for extra items.
    ...supplementalTikTok(observations, byId),
    deep50: items.filter(i => i.pct >= 50).length,
    diagnostics: {
      keyword_group: keywordGroup,
      v2_unique_valid: seenProducts.size,
      v2_query_rows_expected: queryRowsExpected,
      v2_query_rows_fetched: queryRowsFetched,
      v2_queries_complete: queriesComplete,
      v2_queries_truncated: queriesTruncated,
      v2_truncated_detail: truncatedDetail,
      v2_api_errors: apiErrors,
      v2_query_page_limit_reached: queryPageLimitReached,
      v2_query_call_limit_reached: queryCallLimitReached,
      v2_single_price_observations: observations.length,
      v2_sales_equals_original_count: salesEqualsOriginalCount,
      v2_declared_deep30: declaredDeals.length,
      history_points_loaded: existingHistory.length,
      history_deep30: historyDeals.length,
      history_peak_deep30_unused: peakHistoryDeals.length,
      history_days_products: daysItems.length,
      history_days_ready_7: daysReady,
      candidates_deep30: candidateDeals.length,
      community_deep30: communityDeals.length,
      ...pdp.diagnostics,
    },
    items,
  };

  if (outScanFile) {
    await mkdir(path.dirname(outScanFile), {recursive: true});
    await writeFile(outScanFile, JSON.stringify(scan, null, 1) + '\n', 'utf8');
  }

  // 12/12 M1 (B7): dòng gốc của lượt quét để cầu nối làm mới 150 món đang bày mà không gọi thêm nguồn. Tệp tạm trong lượt chạy, không đẩy lên nhánh.
  if (rawFile) { await mkdir(path.dirname(rawFile), {recursive: true}); await writeFile(rawFile, JSON.stringify({at: observedAt, products: rawProducts}) + '\n', 'utf8'); }

  const mergedHistory = mergePriceHistoryEntries(existingHistory, observations, {now});
  if (outHistoryFile && mergedHistory.length > 0) {
    await mkdir(path.dirname(outHistoryFile), {recursive: true});
    await writeFile(outHistoryFile, mergedHistory.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  }

  let deepDeals = null;
  let livePoolVerifiedCount = 0;
  if (outDeepDealsFile) {
    const resolvedScanDir = scanDir || (outScanFile ? path.dirname(outScanFile) : 'state/at-scan');
    deepDeals = await runAtDeepDealsJob({
      scanDir: resolvedScanDir,
      outFile: outDeepDealsFile,
      now,
      capPerPlatform: 200,
    });
    const verified = normalizeAtDeepLiveRecords(deepDeals, {platforms: ['tiktokshop'], now});
    livePoolVerifiedCount = verified.records.length;
  }

  return {scan, historyCount: mergedHistory.length, deepDeals, livePoolVerifiedCount};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const argVal = (flag, fallback = null) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const outScanFile = argVal('--out-scan', 'state/at-scan/tiktok.com.json');
  const outHistoryFile = argVal('--out-history', 'state/at-scan/tiktok-price-history.jsonl');
  const outDeepDealsFile = argVal('--out-deep-deals', null);
  const scanDir = argVal('--scan-dir', path.dirname(outScanFile));
  const candidatesFile = argVal('--candidates', 'state/out/tiktok-history-candidates.json');
  const communityFile = argVal('--community', 'state/out/community-cloud.json');
  const maxApiCalls = Number(argVal('--max-calls', process.env.TIKTOK_MAX_API_CALLS || '')) || TIKTOK_SCAN_DEFAULTS.maxApiCalls;
  const maxPagesPerQuery = Number(argVal('--max-pages', process.env.TIKTOK_MAX_PAGES || '')) || TIKTOK_SCAN_DEFAULTS.maxPagesPerQuery;
  const daysFile = argVal('--days-file', null);
  const pdpMaxRaw = argVal('--pdp-max', process.env.TIKTOK_PDP_MAX ?? '');
  const pdpMax = pdpMaxRaw === '' || pdpMaxRaw === null ? 250 : Math.max(0, Number(pdpMaxRaw) || 0);

  const keywordGroup = nhomKeTiep(await readJsonOptional(outScanFile));

  const res = await runTikTokDeepDealsCloud({
    keywords: KEYWORD_GROUPS[keywordGroup],
    keywordGroup,
    rawFile: argVal('--raw', null),
    token: process.env.ACCESSTRADE_API_TOKEN || '',
    maxApiCalls,
    maxPagesPerQuery,
    outScanFile,
    outHistoryFile,
    outDeepDealsFile,
    scanDir,
    candidatesFile,
    communityFile,
    historyFiles: [outHistoryFile, 'state/price-history/tiktok.jsonl'],
    pdpMax,
    daysFile,
  });
  console.log('TIKTOK_DEEP_DEALS_SUMMARY', JSON.stringify({
    at: res.scan.at,
    api_calls: res.scan.pages,
    rows_seen: res.scan.rows,
    deep30: res.scan.deep30,
    deep50: res.scan.deep50,
    history_entries: res.historyCount,
    diagnostics: res.scan.diagnostics,
    at_deep_deals_tiktokshop: res.deepDeals?.counts?.by_platform?.tiktokshop ?? null,
    live_pool_verified_tiktokshop: res.livePoolVerifiedCount,
  }));
}
