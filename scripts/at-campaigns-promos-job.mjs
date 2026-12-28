#!/usr/bin/env node
/**
 * Job tự động quét toàn bộ chiến dịch AccessTrade đã duyệt (/v1/campaigns?approval=successful)
 * + khuyến mãi (/v1/offers_informations) cho F&B / dịch vụ / vé / du lịch, bọc deeplink affiliate JayT,
 * hợp nhất vào state/out/venue-promos.json (nối khối Đà Nẵng có sẵn, không thêm kệ mới)
 * và xuất danh sách chiến dịch đã duyệt chưa dùng trên web tại state/out/at-approved-campaigns.json.
 *
 * Chạy hằng ngày tự động trong feed-jobs.ps1 và .github/workflows/feed-jobs.yml.
 */

import fs from 'node:fs';
import path from 'node:path';
import {allPages,summary} from './at-inventory.mjs';
import { fileURLToPath } from 'node:url';

export const AT_CAMPAIGNS_SCHEMA = 'jayt-at-approved-campaigns-v1';
export const VENUE_PROMOS_SCHEMA = 'jayt-venue-promos-v1';
export const DEFAULT_PUBLISHER_ID = '7056405346456083290';
export const DEFAULT_MIN_DELAY_MS = 1200;
export const DEFAULT_TIMEOUT_MS = 25000;
export const MAX_OFFER_FETCHES = 25;

const VN_OFFSET_MS = 7 * 3600 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BANNED_COPY_RE = /(?<![\p{L}\p{N}])(?:hoa\s*hồng|hoa\s*hong)(?![\p{L}\p{N}])/iu;

export const KNOWN_FNB_SERVICE_CHAINS = Object.freeze({
  highlands: {
    chain_id: 'highlands',
    chain_name: 'Highlands Coffee',
    category: 'drink',
    merchants: ['highland_antsomi_zalo', 'highlands', 'highlandscoffee'],
    keywords: ['highlands coffee', 'highlands'],
    da_nang_branches: [
      '74 Bạch Đằng, Hải Châu, Đà Nẵng',
      '239 Điện Biên Phủ, Thanh Khê, Đà Nẵng',
      '459 Tôn Đức Thắng, Liên Chiểu, Đà Nẵng',
    ],
  },
  'the-coffee-house': {
    chain_id: 'the-coffee-house',
    chain_name: 'The Coffee House',
    category: 'drink',
    merchants: ['thecoffeehouse_cpv', 'thecoffeehouse'],
    keywords: ['the coffee house'],
    da_nang_branches: [
      '80 Pasteur, Hải Châu, Đà Nẵng',
      'A4-2 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
    ],
  },
  'ding-tea': {
    chain_id: 'ding-tea',
    chain_name: 'Ding Tea',
    category: 'drink',
    merchants: ['dingtea'],
    keywords: ['ding tea', 'dingtea'],
    da_nang_branches: [
      'Đà Nẵng (hệ thống Ding Tea toàn quốc, kiểm chi nhánh mở trên trang ưu đãi)',
    ],
  },
  'k-coffee': {
    chain_id: 'k-coffee',
    chain_name: 'K Coffee',
    category: 'drink',
    merchants: ['kcoffee_cps', 'kcoffee'],
    keywords: ['k coffee', 'kcoffee'],
    da_nang_branches: ['Đặt giao toàn quốc (có giao Đà Nẵng)'],
  },
  kingfoodmart: {
    chain_id: 'kingfoodmart',
    chain_name: 'Kingfoodmart',
    category: 'food',
    merchants: ['kingfoodmart'],
    keywords: ['kingfoodmart'],
    da_nang_branches: ['Đặt trực tuyến qua Kingfoodmart (kiểm khu vực giao hàng)'],
  },
  vinwonders: {
    chain_id: 'vinwonders',
    chain_name: 'VinWonders',
    category: 'entertainment',
    merchants: ['vinwonders'],
    keywords: ['vinwonders', 'vinpearl'],
    da_nang_branches: ['VinWonders Nam Hội An (gần Đà Nẵng)'],
  },
  traveloka: {
    chain_id: 'traveloka',
    chain_name: 'Traveloka',
    category: 'travel',
    merchants: ['traveloka_partnerize', 'traveloka'],
    keywords: ['traveloka'],
    da_nang_branches: ['Vé máy bay, khách sạn, Xperience Đà Nẵng'],
  },
  vexere: {
    chain_id: 'vexere',
    chain_name: 'Vexere',
    category: 'travel',
    merchants: ['vexere'],
    keywords: ['vexere'],
    da_nang_branches: ['Đặt vé xe khách tuyến Đà Nẵng'],
  },
  klook: {
    chain_id: 'klook',
    chain_name: 'Klook',
    category: 'entertainment',
    merchants: ['klookvn', 'klook'],
    keywords: ['klook'],
    da_nang_branches: ['Vé Bà Nà Hills, Hội An, tour Đà Nẵng'],
  },
  'phuc-long': {
    chain_id: 'phuc-long',
    chain_name: 'Phúc Long Coffee & Tea',
    category: 'drink',
    merchants: ['phuclong'],
    keywords: ['phúc long', 'phuc long'],
    da_nang_branches: [
      '59 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      'Tầng 1 Vincom Plaza, 910A Ngô Quyền, Sơn Trà, Đà Nẵng',
    ],
  },
  kfc: {
    chain_id: 'kfc',
    chain_name: 'KFC',
    category: 'food',
    merchants: ['kfc', 'kfcvietnam'],
    keywords: ['kfc'],
    da_nang_branches: ['Hệ thống KFC Đà Nẵng'],
  },
  lotteria: {
    chain_id: 'lotteria',
    chain_name: 'Lotteria',
    category: 'food',
    merchants: ['lotteria'],
    keywords: ['lotteria'],
    da_nang_branches: ['Hệ thống Lotteria Đà Nẵng'],
  },
  jollibee: {
    chain_id: 'jollibee',
    chain_name: 'Jollibee',
    category: 'food',
    merchants: ['jollibee'],
    keywords: ['jollibee'],
    da_nang_branches: ['Hệ thống Jollibee Đà Nẵng'],
  },
  pizza: {
    chain_id: 'pizza',
    chain_name: 'Pizza',
    category: 'food',
    merchants: ['pizzahut', 'dominos', 'thepizzacompany'],
    keywords: ['pizza hut', 'domino', 'pizza company'],
    da_nang_branches: ['Hệ thống giao Pizza Đà Nẵng'],
  },
  grab: {
    chain_id: 'grab',
    chain_name: 'Grab / GrabFood',
    category: 'delivery',
    merchants: ['grab', 'grabfood'],
    keywords: ['grabfood', 'grab'],
    da_nang_branches: ['Đà Nẵng'],
  },
  shopeefood: {
    chain_id: 'shopeefood',
    chain_name: 'ShopeeFood',
    category: 'delivery',
    merchants: ['shopeefood'],
    keywords: ['shopeefood'],
    da_nang_branches: ['Đà Nẵng'],
  },
  befood: {
    chain_id: 'befood',
    chain_name: 'beFood / be',
    category: 'delivery',
    merchants: ['befood', 'be_app'],
    keywords: ['befood', 'be food'],
    da_nang_branches: ['Đà Nẵng'],
  },
  cinema: {
    chain_id: 'cinema',
    chain_name: 'Rạp chiếu phim',
    category: 'entertainment',
    merchants: ['cgv', 'lottecinema', 'galaxycine', 'moveek'],
    keywords: ['cgv', 'lotte cinema', 'galaxy cine', 'moveek', 'beta cinema', 'rạp phim'],
    da_nang_branches: ['Đà Nẵng'],
  },
});

const FNB_DRINK_RE =
  /highland|coffee|cafe|cà\s*phê|ding\s*tea|dingtea|phúc\s*long|phuc\s*long|katinat|phê\s*la|phe\s*la|trà\s*sữa|tra\s*sua|gong\s*cha|tocotoco|starbucks|cộng\s*cà\s*phê|trung\s*nguyên/iu;
const FNB_FOOD_RE =
  /kingfoodmart|kfc|lotteria|jollibee|pizza|domino|mcdonald|burger|popeyes|texas\s*chicken|grabfood|shopeefood|befood|be\s*food|thực\s*phẩm|đồ\s*uống|food|ẩm\s*thực|nhà\s*hàng|quán\s*ăn|lẩu|nướng|buffet/iu;
const TRAVEL_TICKET_RE =
  /vinwonders|traveloka|vexere|klook|agoda|booking|gotadi|ivivu|cgv|lotte\s*cinema|galaxy|cinema|rạp\s*phim|moveek|vé\s*tham\s*quan|đặt\s*vé|du\s*lịch/iu;
const ECOM_CORE_RE = /^(?:shopee|lazada_kol|tikivn|tiktok_cps|cellphones_cps)$/i;
const RETAIL_TECH_RE = /fpt_shop|hoanghamobile|shopdunk|mediamart|elmich/i;
const BOOKS_KIDS_RE = /nxbkimdong|kidsplaza|concung|mykingdom/i;
const FASHION_RE = /adidas|bitis|vascara/i;
const REFERRAL_RE = /referral/i;

export function vnToday(now = Date.now()) {
  const d = new Date(now + VN_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}

export function foldText(value) {
  return String(value ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseIsoDateStrict(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (y < 2024 || y >= 2037 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const out = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const check = new Date(`${out}T00:00:00Z`);
    if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== out) return null;
    return out;
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    return parseIsoDateStrict(`${dmy[3]}-${dmy[2]}-${dmy[1]}`);
  }
  return null;
}

export function extractHostname(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return '';
  try {
    return new URL(urlStr.trim()).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function classifyCampaign(camp) {
  const merchant = String(camp?.merchant ?? '').trim();
  const text = `${camp?.name ?? ''} ${merchant} ${camp?.category ?? ''} ${camp?.sub_category ?? ''} ${camp?.url ?? ''}`;
  if (FNB_DRINK_RE.test(text)) return { vertical: 'fnb_drink', isFnbOrService: true };
  if (FNB_FOOD_RE.test(text)) return { vertical: 'fnb_food', isFnbOrService: true };
  if (TRAVEL_TICKET_RE.test(text) || String(camp?.category ?? '') === '63') {
    return { vertical: 'travel_ticket', isFnbOrService: true };
  }
  if (ECOM_CORE_RE.test(merchant)) return { vertical: 'ecommerce', isFnbOrService: false };
  if (RETAIL_TECH_RE.test(merchant)) return { vertical: 'retail_tech', isFnbOrService: false };
  if (BOOKS_KIDS_RE.test(merchant)) return { vertical: 'books_kids', isFnbOrService: false };
  if (FASHION_RE.test(merchant)) return { vertical: 'fashion', isFnbOrService: false };
  if (REFERRAL_RE.test(merchant) || REFERRAL_RE.test(text)) return { vertical: 'referral', isFnbOrService: false };
  return { vertical: 'other', isFnbOrService: false };
}

export function matchCampaignToChain(camp) {
  const merchantLow = String(camp?.merchant ?? '').trim().toLowerCase();
  const haystack = foldText(`${camp?.name ?? ''} ${merchantLow} ${camp?.url ?? ''}`);
  for (const chain of Object.values(KNOWN_FNB_SERVICE_CHAINS)) {
    if (chain.merchants.some((m) => m.toLowerCase() === merchantLow)) return chain;
  }
  for (const chain of Object.values(KNOWN_FNB_SERVICE_CHAINS)) {
    if (chain.keywords.some((kw) => haystack.includes(foldText(kw)))) return chain;
  }
  return null;
}

export function buildJaytDeeplink(destUrl, { publisherId = DEFAULT_PUBLISHER_ID, campaignId } = {}) {
  if (typeof destUrl !== 'string' || !destUrl.trim()) return null;
  const trimmed = destUrl.trim();
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  const pub = String(publisherId || DEFAULT_PUBLISHER_ID).replace(/[^\d]/g, '');
  const cid = String(campaignId || '').replace(/[^\d]/g, '');
  if (!pub) return null;
  const base = cid
    ? `https://go.isclix.com/deep_link/${pub}/${cid}`
    : `https://go.isclix.com/deep_link/${pub}`;
  return `${base}?utm_source=jayt43&utm_medium=affiliate&url=${encodeURIComponent(trimmed)}`;
}

// 05/12 TĐH: route brand_program (cà phê qua Zalo, voucher chuỗi) chỉ chạy khi Worker còn chương trình hợp lệ
// (CoffeeRules: đúng route, còn hạn theo ngày VN, nguồn đọc trong 24 giờ); thiếu thì Worker trả 503.
// Khi đó không gắn go_path, để thẻ quán về "Chỉ đường" thay vì dẫn khách tới trang lỗi.
export function brandProgramLive(key, entry, coffeePrograms, now = Date.now()) {
  const records = coffeePrograms?.schema === 'jayt-coffee-redemption-programs-v1' && Array.isArray(coffeePrograms.records) ? coffeePrograms.records : [];
  const day = vnToday(now);
  return records.some((p) => {
    if (!p || p.merchant !== entry?.record_id || p.go_path !== `/go/${key}`) return false;
    const start = parseIsoDateStrict(String(p.start_date ?? '')), end = parseIsoDateStrict(String(p.end_date ?? ''));
    const age = now - Date.parse(String(p.source?.observed_at ?? ''));
    return Boolean(start && end && start <= day && day <= end) && Number.isFinite(age) && age >= 0 && age < 864e5;
  });
}

export function extractRegistryGoByCampaignId(registryObj, { coffeePrograms = null, now = Date.now() } = {}) {
  const map = new Map();
  map.paused = new Set();
  const routes = registryObj && typeof registryObj === 'object' ? registryObj.routes || {} : {};
  for (const [key, entry] of Object.entries(routes)) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.kind === 'brand_program' && !brandProgramLive(key, entry, coffeePrograms, now)) { map.paused.add(`/go/${key}`); continue; }
    const aff = String(entry.affiliate_url ?? '');
    const m = /go\.isclix\.com\/deep_link\/\d+\/(\d{10,25})/.exec(aff);
    if (m && !map.has(m[1])) {
      map.set(m[1], {
        go_path: `/go/${key}`,
        affiliate_url: aff,
        source_url: entry.source_url || null,
      });
    }
  }
  return map;
}

export function readEnvCollector(envFilePath) {
  const out = { token: '', publisherId: DEFAULT_PUBLISHER_ID };
  if (envFilePath && fs.existsSync(envFilePath)) {
    try {
      const text = fs.readFileSync(envFilePath, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('ACCESSTRADE_API_TOKEN=')) {
          out.token = line.slice('ACCESSTRADE_API_TOKEN='.length).trim();
        } else if (line.startsWith('PUBLISHER_ID=')) {
          const p = line.slice('PUBLISHER_ID='.length).trim();
          if (/^\d+$/.test(p)) out.publisherId = p;
        }
      }
    } catch {
      // fallback to env
    }
  }
  if (!out.token && process.env.ACCESSTRADE_API_TOKEN && process.env.ACCESSTRADE_API_TOKEN !== 'TOKEN_THAT_CUA_CHU_TICH') {
    out.token = process.env.ACCESSTRADE_API_TOKEN.trim();
  }
  if (process.env.PUBLISHER_ID && /^\d+$/.test(process.env.PUBLISHER_ID.trim())) {
    out.publisherId = process.env.PUBLISHER_ID.trim();
  }
  return out;
}

export function inferPromoType(text) {
  const f = foldText(text);
  if (/mua\s*1\s*tang\s*1|mua\s*2\s*tang\s*1|bogo|tang\s*1\s*ly|tang\s*kem/.test(f)) return 'bogo';
  if (/(?:^|\s)0\s*(?:dong|d)(?:$|\s)|mien\s*phi\s*100%|free\s*100%/.test(f)) return 'free';
  if (/combo/.test(f)) return 'combo';
  if (/\d{1,2}\s*%/.test(f)) return 'pct';
  if (/(?:giam|bot|tiet kiem|hoan)\s*(?:toi da\s*)?\d[\d.,]*\s*(?:k|d|vnd|dong|nghin|ngan)(?![a-z])/.test(f)) return 'vnd';
  return null;
}

const PROMO_LABELS = {
  bogo: 'Mua 1 tặng 1',
  free: 'Ưu đãi 0 đồng',
  pct: 'Giảm phần trăm',
  vnd: 'Giảm tiền trực tiếp',
  combo: 'Combo ưu đãi',
};

export function formatShortVnDate(isoDate) {
  if (!ISO_DATE_RE.test(String(isoDate || ''))) return '';
  const [, , m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return `${d}/${m}`;
}

export function normalizeAtOfferToVenuePromo(offer, campaign, { publisherId = DEFAULT_PUBLISHER_ID, registryGoByCampaignId = new Map(), now = Date.now() } = {}) {
  if (!offer || typeof offer !== 'object' || !campaign) return null;
  const todayVn = vnToday(now);
  const title = String(offer.name ?? offer.title ?? '').replace(/\s+/g, ' ').trim();
  if (title.length < 6 || BANNED_COPY_RE.test(title)) return null;

  const expiresAt = parseIsoDateStrict(String(offer.end_time ?? ''));
  if (!expiresAt || expiresAt < todayVn) return null;
  const rawStart = parseIsoDateStrict(String(offer.start_time ?? ''));
  const startsAt = rawStart && rawStart <= expiresAt ? rawStart : todayVn;

  const chain = matchCampaignToChain(campaign);
  const chainId = chain?.chain_id || foldText(campaign.merchant || campaign.name).replace(/[^a-z0-9]+/g, '-');
  const chainName = chain?.chain_name || String(campaign.name || campaign.merchant).trim();

  const rawAff = typeof offer.aff_link === 'string' && offer.aff_link.startsWith('https://go.isclix.com/')
    ? offer.aff_link.trim()
    : buildJaytDeeplink(offer.link || campaign.url, { publisherId, campaignId: campaign.id });
  if (!rawAff) return null;

  const sourceUrl = String(offer.link || campaign.url || '').trim();
  if (!/^https?:\/\//i.test(sourceUrl)) return null;

  const regEntry = registryGoByCampaignId.get(String(campaign.id));
  const content = String(offer.content ?? '').replace(/\s+/g, ' ').trim();
  const safeCond = BANNED_COPY_RE.test(content) ? `Áp dụng đến hết ${formatShortVnDate(expiresAt)}` : (content.slice(0, 220) || `Áp dụng đến hết ${formatShortVnDate(expiresAt)}`);
  const promoType = inferPromoType(`${title} ${safeCond}`);
  if(!promoType)return null;
  const promoLabel = PROMO_LABELS[promoType];
  const slug = foldText(title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

  return {
    id: `vp:at:${chainId}:${offer.id ?? slug}:${expiresAt}`,
    chain_id: chainId,
    chain_name: chainName,
    category: chain?.category || 'service',
    title,
    promo_type: promoType,
    promo_label: promoLabel,
    promo_badge: `${promoLabel} · hạn ${formatShortVnDate(expiresAt)}`,
    conditions: safeCond,
    da_nang_branches: chain?.da_nang_branches || ['Đà Nẵng / toàn quốc'],
    starts_at: startsAt,
    expires_at: expiresAt,
    source: 'accesstrade.vn',
    source_url: sourceUrl,
    observed_at: new Date(now).toISOString(),
    official_source: true,
    campaign_id: String(campaign.id),
    merchant: String(campaign.merchant),
    affiliate_url: rawAff,
    ...(regEntry?.go_path ? { go_path: regEntry.go_path } : {}),
    affiliate_source: 'accesstrade-offers-api',
  };
}

export function enrichVenuePromosWithApprovedCampaigns(
  existingVenueDoc,
  approvedCampaigns,
  atOfferItems = [],
  { publisherId = DEFAULT_PUBLISHER_ID, registryGoByCampaignId = new Map(), now = Date.now() } = {}
) {
  const todayVn = vnToday(now);
  const campaignByChainId = new Map();
  const approvedFnbCampaigns = [];

  for (const camp of approvedCampaigns || []) {
    if (String(camp?.approval || '') !== 'successful') continue;
    if (camp.status !== undefined && Number(camp.status) !== 1) continue;
    const cls = classifyCampaign(camp);
    const chain = matchCampaignToChain(camp);
    const regEntry = registryGoByCampaignId.get(String(camp.id));
    const affUrl = regEntry?.affiliate_url || buildJaytDeeplink(camp.url, { publisherId, campaignId: camp.id });
    if (chain && affUrl) {
      campaignByChainId.set(chain.chain_id, {
        campaign_id: String(camp.id),
        merchant: String(camp.merchant),
        name: String(camp.name),
        chain_id: chain.chain_id,
        chain_name: chain.chain_name,
        category: chain.category,
        vertical: cls.vertical,
        source_url: String(camp.url),
        affiliate_url: affUrl,
        go_path: regEntry?.go_path || null,
        da_nang_branches: chain.da_nang_branches,
      });
    }
    if (cls.isFnbOrService && affUrl) {
      approvedFnbCampaigns.push({
        campaign_id: String(camp.id),
        merchant: String(camp.merchant),
        name: String(camp.name),
        chain_id: chain?.chain_id || foldText(camp.merchant || camp.name).replace(/[^a-z0-9]+/g, '-'),
        chain_name: chain?.chain_name || String(camp.name),
        vertical: cls.vertical,
        category: chain?.category || 'service',
        source_url: String(camp.url),
        affiliate_url: affUrl,
        go_path: regEntry?.go_path || null,
        da_nang_branches: chain?.da_nang_branches || ['Đà Nẵng'],
        offers_count: (atOfferItems || []).filter((o) => String(o.campaign_id) === String(camp.id)).length,
      });
    }
  }

  const baseItems = Array.isArray(existingVenueDoc?.items) ? existingVenueDoc.items : [];
  const merged = [];
  const seenIds = new Set();
  let enrichedAffiliateCount = 0;

  for (const raw of [...baseItems, ...(atOfferItems || [])]) {
    if (!raw || typeof raw !== 'object') continue;
    const exp = parseIsoDateStrict(String(raw.expires_at ?? ''));
    if (!exp || exp < todayVn) continue;
    const id = String(raw.id || '');
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    if(raw.affiliate_source==='accesstrade-offers-api'&&!atOfferItems.includes(raw))continue;
    const item = { ...raw };
    if (item.go_path && registryGoByCampaignId.paused?.has(item.go_path)) delete item.go_path; // go_path cũ của route đang 503
    const matchedCamp = campaignByChainId.get(String(item.chain_id || ''));
    if(matchedCamp?.merchant==='highland_antsomi_zalo'&&
       !(atOfferItems.includes(raw)&&String(raw.campaign_id)===String(matchedCamp.campaign_id))){
      if(item.merchant==='highland_antsomi_zalo'||item.go_path==='/go/brand-highlands-zalo'){
       for(const field of ['go_path','affiliate_url','campaign_id','merchant','affiliate_source'])delete item[field];
      }
      merged.push(item);continue;
    }
    if (matchedCamp) {
      item.campaign_id = matchedCamp.campaign_id;
      item.merchant = matchedCamp.merchant;
      item.affiliate_url = item.affiliate_url || matchedCamp.affiliate_url;
      if (!item.go_path && matchedCamp.go_path) item.go_path = matchedCamp.go_path;
      item.affiliate_source = item.affiliate_source || 'accesstrade-approved';
      enrichedAffiliateCount += 1;
    }
    merged.push(item);
  }

  const chains = [...new Set(merged.map((x) => x.chain_id).filter(Boolean))].sort();
  const byType = { bogo: 0, free: 0, pct: 0, vnd: 0, combo: 0 };
  for (const it of merged) {
    if (Object.hasOwn(byType, it.promo_type)) byType[it.promo_type] += 1;
  }

  const sources = Array.isArray(existingVenueDoc?.sources) ? [...existingVenueDoc.sources] : [];
  if (!sources.some((s) => s.source_id === 'accesstrade-campaigns-api')) {
    sources.push({
      source_id: 'accesstrade-campaigns-api',
      url: 'https://api.accesstrade.vn/v1/campaigns?approval=successful',
      http_status: 200,
      candidates: approvedFnbCampaigns.length,
    });
  }

  return {
    schema: VENUE_PROMOS_SCHEMA,
    generated_at: new Date(now).toISOString(),
    as_of_vn: todayVn,
    status: merged.length > 0 ? 'READY' : 'EMPTY',
    summary: {
      ...(existingVenueDoc?.summary || {}),
      active_count: merged.length,
      chain_count: chains.length,
      chains,
      by_type: byType,
      affiliate_wrapped_count: enrichedAffiliateCount,
      approved_fnb_service_campaigns: approvedFnbCampaigns.length,
    },
    sources,
    approved_fnb_campaigns: approvedFnbCampaigns,
    items: merged,
  };
}

export function auditCampaignUsage(
  approvedCampaigns,
  { registryText = '', bundleText = '', venuePromosDoc = null, prevApprovedDoc = null, publisherId = DEFAULT_PUBLISHER_ID, registryGoByCampaignId = new Map(), now = Date.now() } = {}
) {
  const prevIds = new Set(
    (Array.isArray(prevApprovedDoc?.campaigns) ? prevApprovedDoc.campaigns : []).map((c) => String(c.id))
  );
  const vpCampaignIds = new Set(
    [
      ...(Array.isArray(venuePromosDoc?.items) ? venuePromosDoc.items.map((x) => x.campaign_id) : []),
      ...(Array.isArray(venuePromosDoc?.approved_fnb_campaigns) ? venuePromosDoc.approved_fnb_campaigns.map((x) => x.campaign_id) : []),
    ]
      .filter(Boolean)
      .map(String)
  );
  const genericHosts = new Set(['zalo.me', 'accesstradevn.onelink.me', 'adidasvn.pxf.io']);

  const campaigns = [];
  for (const c of approvedCampaigns || []) {
    if (String(c?.approval || '') !== 'successful') continue;
    if (c.status !== undefined && Number(c.status) !== 1) continue;
    const id = String(c.id ?? '');
    const merchant = String(c.merchant ?? '');
    const host = extractHostname(c.url);
    const cls = classifyCampaign(c);
    const chain = matchCampaignToChain(c);
    const regEntry = registryGoByCampaignId.get(id);

    const inRegistry = Boolean(regEntry) || (id && registryText.includes(id));
    const inBundle = Boolean((id && bundleText.includes(id)) || (host && !genericHosts.has(host) && bundleText.includes(host)));
    const inVenuePromos = vpCampaignIds.has(id);
    const liveOnWeb = inBundle || inVenuePromos;
    const newlyApproved = prevIds.size > 0 && !prevIds.has(id);

    campaigns.push({
      id,
      merchant,
      name: String(c.name ?? ''),
      category: String(c.category ?? ''),
      sub_category: String(c.sub_category ?? ''),
      vertical: cls.vertical,
      is_fnb_or_service: cls.isFnbOrService,
      chain_id: chain?.chain_id || null,
      url: String(c.url ?? ''),
      host,
      affiliate_url: regEntry?.affiliate_url || buildJaytDeeplink(c.url, { publisherId, campaignId: id }),
      go_path: regEntry?.go_path || null,
      in_registry: inRegistry,
      in_bundle: inBundle,
      in_venue_promos: inVenuePromos,
      live_on_web: liveOnWeb,
      newly_approved: newlyApproved,
    });
  }

  const unusedOnWeb = campaigns.filter((c) => !c.live_on_web);
  const unusedInBundle = campaigns.filter((c) => !c.in_bundle);
  const fnbService = campaigns.filter((c) => c.is_fnb_or_service);
  const newlyApproved = campaigns.filter((c) => c.newly_approved);

  return {
    schema: AT_CAMPAIGNS_SCHEMA,
    generated_at: new Date(now).toISOString(),
    as_of_vn: vnToday(now),
    summary: {
      total_approved: campaigns.length,
      fnb_service_approved: fnbService.length,
      live_on_web_count: campaigns.length - unusedOnWeb.length,
      unused_on_web_count: unusedOnWeb.length,
      unused_in_bundle_count: unusedInBundle.length,
      newly_approved_count: newlyApproved.length,
    },
    newly_approved: newlyApproved.map((c) => ({ id: c.id, merchant: c.merchant, name: c.name, vertical: c.vertical })),
    unused_on_web: unusedOnWeb.map((c) => ({
      id: c.id,
      merchant: c.merchant,
      name: c.name,
      vertical: c.vertical,
      in_registry: c.in_registry,
      go_path: c.go_path,
      url: c.url,
    })),
    campaigns,
  };
}

function compactDanangPromo(p) {
  return {
    id: p.id,
    chain_id: p.chain_id,
    chain_name: p.chain_name,
    title: p.title,
    promo_type: p.promo_type,
    promo_label: p.promo_label,
    promo_badge: p.promo_badge,
    conditions: p.conditions,
    starts_at: p.starts_at,
    expires_at: p.expires_at,
    da_nang_branches: p.da_nang_branches,
    source: p.source,
    source_url: p.source_url,
    observed_at: p.observed_at,
    ...(p.campaign_id ? { campaign_id: p.campaign_id } : {}),
    ...(p.merchant ? { merchant: p.merchant } : {}),
    ...(p.go_path ? { goPath: p.go_path } : {}),
    ...(p.affiliate_url ? { affiliate_url: p.affiliate_url } : {}),
    // 04/12 Chủ tịch: ưu đãi kèm ảnh CỦA CHÍNH ưu đãi (tờ khuyến mãi đã đọc chữ khớp) — bản gộp này từng làm rơi promo_image
    ...(p.promo_image && /^\/img\/[0-9a-f]{10}\.webp$/.test(String(p.promo_image.src || '')) ? { promo_image: p.promo_image } : {}),
  };
}

/**
 * Nối ưu đãi F&B/dịch vụ kèm deeplink affiliate JayT từ venue-promos.json vào khối Đà Nẵng có sẵn.
 * KHÔNG thêm kệ mới vào snapshot.shelves.
 */
export function attachVenuePromosAndCampaignsToDanang(snapshot, promoDoc, { now = Date.now() } = {}) {
  const todayVn = vnToday(now);
  const rawItems = Array.isArray(promoDoc?.items) ? promoDoc.items : [];
  const active = rawItems.filter((p) => {
    if (!p || typeof p !== 'object') return false;
    const exp = parseIsoDateStrict(String(p.expires_at ?? ''));
    return Boolean(exp && exp >= todayVn && p.source_url);
  });

  if (!snapshot || typeof snapshot !== 'object') {
    return { matchedMenu: 0, matchedShelfItems: 0, activeCount: active.length };
  }

  const matchByName = (name) => {
    const f = foldText(name);
    if (!f) return null;
    for (const p of active) {
      const chain = KNOWN_FNB_SERVICE_CHAINS[p.chain_id];
      const kws = chain?.keywords?.length ? chain.keywords : [p.chain_name];
      if (kws.some((kw) => { const fk = foldText(kw); return fk.length >= 3 && f.includes(fk); })) {
        return p;
      }
    }
    return null;
  };

  let matchedMenu = 0;
  let matchedShelfItems = 0;

  if (Array.isArray(snapshot.danangMenu)) {
    for (const m of snapshot.danangMenu) {
      if (!m || typeof m !== 'object') continue;
      const hit = matchByName(m.name || m.title);
      if (hit) {
        m.venue_promo = compactDanangPromo(hit);
        m.deal_badge = hit.promo_badge;
        if (hit.go_path && !m.goPath) m.goPath = hit.go_path;
        matchedMenu += 1;
      }
    }
  }

  if (Array.isArray(snapshot.shelves)) {
    for (const sh of snapshot.shelves) {
      if (!sh || (sh.id !== 'danang-places' && sh.id !== 'danang-coffee') || !Array.isArray(sh.items)) continue;
      for (const it of sh.items) {
        if (!it || typeof it !== 'object') continue;
        const hit = matchByName(it.title || it.name_vi || it.name);
        if (hit) {
          it.venue_promo = compactDanangPromo(hit);
          it.deal_badge = hit.promo_badge;
          if (hit.go_path && !it.goPath) it.goPath = hit.go_path;
          matchedShelfItems += 1;
        }
      }
    }
  }

  if (snapshot.danangContextDeals && typeof snapshot.danangContextDeals === 'object') {
    snapshot.danangContextDeals.venuePromos = active.map(compactDanangPromo);
    if (Array.isArray(promoDoc?.approved_fnb_campaigns)) {
      snapshot.danangContextDeals.approvedCampaigns = promoDoc.approved_fnb_campaigns.map((c) => ({
        campaign_id: c.campaign_id,
        merchant: c.merchant,
        chain_id: c.chain_id,
        chain_name: c.chain_name,
        vertical: c.vertical,
        goPath: c.go_path || null,
        affiliate_url: c.affiliate_url,
        source_url: c.source_url,
        da_nang_branches: c.da_nang_branches,
      }));
    }
  }

  return { matchedMenu, matchedShelfItems, activeCount: active.length };
}

function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export async function runAtCampaignsPromosJob(options = {}) {
  const cwd = options.cwd || process.cwd();
  const dryRun = Boolean(options.dryRun);
  const now = typeof options.now === 'number' ? options.now : Date.now();
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleepImpl = options.sleepImpl || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const minDelayMs = Number.isFinite(Number(options.minDelayMs)) ? Math.max(0, Number(options.minDelayMs)) : DEFAULT_MIN_DELAY_MS;
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Math.max(1000, Number(options.timeoutMs)) : DEFAULT_TIMEOUT_MS;

  const envFile =
    options.envFile ||
    process.env.ACCESSTRADE_ENV_FILE ||
    'D:\\Công Việc MMO\\OPC JayT\\JayT-Web-V2-Candidate-D22\\10_PRODUCTION_STAGING\\.env.collector';
  const creds = options.token
    ? { token: options.token, publisherId: options.publisherId || DEFAULT_PUBLISHER_ID }
    : readEnvCollector(envFile);

  const venuePromosPath = options.venuePromosPath || path.join(cwd, 'state', 'out', 'venue-promos.json');
  const b8SeedPath =
    options.b8SeedPath || path.resolve(cwd, '..', 'wt', 'jayt-data', 'b8-venue-promos', 'state', 'out', 'venue-promos.json');
  const campaignsOutPath = options.campaignsOutPath || path.join(cwd, 'state', 'out', 'at-approved-campaigns.json');
  const registryPath =
    options.registryPath || path.resolve(cwd, '..', 'wt', 'studio', 'gop-run', 'data', 'redirect-registry.json');
  const bundlePath =
    options.bundlePath || path.resolve(cwd, '..', 'wt', 'studio', 'gop-run', 'data', 'site-snapshot-bundle.json');

  const coffeeProgramsPath =
    options.coffeeProgramsPath || path.resolve(path.dirname(registryPath), 'coffee-programs-r49.json');

  const registryObj = readJsonSafe(registryPath);
  const registryGoByCampaignId = extractRegistryGoByCampaignId(registryObj, { coffeePrograms: readJsonSafe(coffeeProgramsPath), now });
  const registryText = registryPath && fs.existsSync(registryPath) ? fs.readFileSync(registryPath, 'utf8') : '';
  const bundleText = bundlePath && fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath, 'utf8') : '';
  const prevApprovedDoc = readJsonSafe(campaignsOutPath);

  let approvedCampaigns = Array.isArray(options.fixtureCampaigns) ? options.fixtureCampaigns : null;
  const rawOffersByMerchant = options.fixtureOffersByMerchant || {};
  let offersCalls = 0;

  if (!approvedCampaigns) {
    if (!creds.token) throw new Error('ACCESSTRADE_API_TOKEN_MISSING');
    const read=async(url,init)=>{
      if(offersCalls>0&&minDelayMs)await sleepImpl(minDelayMs);
      offersCalls++;
      return fetchImpl(url,{...init,signal:AbortSignal.timeout(Math.max(90000,timeoutMs))});
    };
    const noPause=async()=>{};
    approvedCampaigns=await allPages('campaigns',creds.token,read,noPause);
    if(!approvedCampaigns.length)throw Error('AT_CAMPAIGNS_EMPTY');
    const offers=await allPages('offers',creds.token,read,noPause);
    if(!offers.length)throw Error('AT_OFFERS_EMPTY');
    const counts=summary(approvedCampaigns,offers);
    const eligible=approvedCampaigns.filter(c=>c.approval==='successful'&&Number(c.status)===1&&c.merchant);
    const matched=offers.filter(o=>Object.hasOwn(counts.byMerchant,o.merchant));
    const inventoryPath=options.inventoryPath||path.join(cwd,'state','out','at-active-inventory.json');
    const previous=readJsonSafe(inventoryPath);
    if(!matched.length||matched.length<(previous?.items?.length||0)/2)throw Error('AT_CHECK_DROP');
    const items=matched.map(({id,merchant,name,start_time,end_time,domain,link,coupons})=>{
      let source=null;
      try{const url=new URL(link);if(url.protocol==='https:'&&!url.username&&!url.password)source=url.origin+url.pathname}catch{}
      return {id:String(id),merchant,name,start_time,end_time,domain,source,coupon_count:Array.isArray(coupons)?coupons.length:null};
    });
    if(!dryRun)writeJsonAtomic(inventoryPath,{asOf:new Date(now).toISOString(),counts,items});
    for(const c of eligible){
      if(!classifyCampaign(c).isFnbOrService||eligible.filter(x=>x.merchant===c.merchant).length!==1)continue;
      rawOffersByMerchant[c.merchant]=matched.filter(o=>o.merchant===c.merchant);
    }
  }
  const normalizedOffers = [];
  for (const camp of approvedCampaigns) {
    if(!options.fixtureCampaigns&&(camp.approval!=='successful'||Number(camp.status)!==1))continue;
    const rows = Array.isArray(rawOffersByMerchant[camp.merchant]) ? rawOffersByMerchant[camp.merchant] : [];
    for (const row of rows) {
      const norm = normalizeAtOfferToVenuePromo(row, camp, {
        publisherId: creds.publisherId,
        registryGoByCampaignId,
        now,
      });
      if (norm) normalizedOffers.push(norm);
    }
  }

  const existingVenueDoc = readJsonSafe(venuePromosPath) || readJsonSafe(b8SeedPath) || { items: [], sources: [] };
  const updatedVenueDoc = enrichVenuePromosWithApprovedCampaigns(
    existingVenueDoc,
    approvedCampaigns,
    normalizedOffers,
    { publisherId: creds.publisherId, registryGoByCampaignId, now }
  );

  const auditDoc = auditCampaignUsage(approvedCampaigns, {
    registryText,
    bundleText,
    venuePromosDoc: updatedVenueDoc,
    prevApprovedDoc,
    publisherId: creds.publisherId,
    registryGoByCampaignId,
    now,
  });

  if (!dryRun) {
    writeJsonAtomic(venuePromosPath, updatedVenueDoc);
    writeJsonAtomic(campaignsOutPath, auditDoc);
  }

  return {
    dryRun,
    offersCalls,
    atOfferItemsCount: normalizedOffers.length,
    venuePromos: updatedVenueDoc,
    audit: auditDoc,
    venuePromosPath,
    campaignsOutPath,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const envArg = argv.find((a) => a.startsWith('--env-file='));
  const res = await runAtCampaignsPromosJob({
    dryRun,
    ...(envArg ? { envFile: envArg.slice('--env-file='.length) } : {}),
  });
  console.log(
    JSON.stringify(
      {
        dry_run: res.dryRun,
        offers_calls: res.offersCalls,
        at_offers_valid: res.atOfferItemsCount,
        venue_promos_active: res.venuePromos.summary.active_count,
        venue_promos_affiliate_wrapped: res.venuePromos.summary.affiliate_wrapped_count,
        approved_fnb_service: res.audit.summary.fnb_service_approved,
        total_approved: res.audit.summary.total_approved,
        unused_on_web: res.audit.summary.unused_on_web_count,
        unused_in_bundle: res.audit.summary.unused_in_bundle_count,
        newly_approved: res.audit.summary.newly_approved_count,
      },
      null,
      2
    )
  );
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(`at-campaigns-promos-job error: ${err?.message || String(err)}`);
    process.exitCode = 1;
  });
}
