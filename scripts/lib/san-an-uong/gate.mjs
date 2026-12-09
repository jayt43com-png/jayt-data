import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { formatVnIso, resolveValidityVn, isExpiredAt, minutesUntil } from './time-vn.mjs';
import {
  stripDiacritics,
  classifyDealType,
  evaluateDanangScope,
  extractVoucherCode,
  extractHiddenConditions,
  checkCopyGate,
  buildJaytVerdict,
  buildJaytHowToClaim,
} from './parser-f4.mjs';

export const DEAL_TYPE_RANK = {
  free_or_gift: 1,
  bogo: 2,
  discount_pct: 3,
  flat_price: 4,
};

export const DEFAULT_GATE_CONFIG = {
  version: 1,
  timezone: 'Asia/Ho_Chi_Minh',
  utcOffsetHours: 7,
  sanAnUong: {
    minDiscountPct: 40,
    flatPriceMaxDrinkVnd: 30000,
    flatPriceMaxFoodVnd: 50000,
    allowedDealTypes: ['free_or_gift', 'bogo', 'discount_pct', 'flat_price'],
    bogoAcceptedRatios: ['1+1', '2+1'],
    maxAgeHours: 6,
    expiringSoonMinutes: 60,
    targetCity: 'Đà Nẵng',
    danangDistricts: [
      'Hải Châu',
      'Thanh Khê',
      'Sơn Trà',
      'Ngũ Hành Sơn',
      'Liên Chiểu',
      'Cẩm Lệ',
      'Hòa Vang',
    ],
    danangChains: [
      'Highlands',
      'Highlands Coffee',
      'Katinat',
      'Phúc Long',
      'Starbucks',
      'Gong Cha',
      'The Coffee House',
      'Lotteria',
      'KFC',
      'Jollibee',
      "Domino's",
      "Domino's Pizza",
      'Pizza Hut',
      "Pizza 4P's",
      'Gogi',
      'Gogi House',
      'Kichi',
      'Kichi-Kichi',
      "McDonald's",
    ],
    danangDeliveryApps: ['GrabFood', 'ShopeeFood', 'Be', 'BeFood', 'Pasgo'],
    goLinkPrefix: '/go/san-',
    goBaseUrl: 'https://jayt43.com',
    dropThresholdRatio: 0.5,
    sourceDropThresholdRatio: 0.5,
    imagePolicy: {
      requireRealSourceImage: true,
      allowedProtocols: ['https:'],
      blockedPatterns: [
        'placeholder',
        'placehold.co',
        'dummyimage',
        'picsum.photos',
        'no-image',
        'noimage',
        'default-thumb',
        'default-avatar',
        'blank.',
        'spacer.',
        'ai-generated',
        'generated-ai',
        'midjourney',
        'oaidalle',
        'dall-e',
        'dalle',
        'replicate.delivery',
        'leonardo.ai',
        'stablediffusion',
        'stability.ai',
      ],
      blockedHosts: ['localhost', '127.0.0.1', '0.0.0.0'],
    },
    copyGate: {
      forbidExclamation: true,
      requireVietnameseDiacritics: true,
      forbiddenExactPatterns: [
        'hoa hồng',
        'hoa hong',
        'sốc',
        'khủng',
        'giá gốc giả',
        'cam kết rẻ nhất',
        'rẻ nhất thị trường',
        'rẻ nhất vũ trụ',
      ],
    },
  },
};

export function mergeGateConfig(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object') {
    return structuredClone(DEFAULT_GATE_CONFIG);
  }
  const base = structuredClone(DEFAULT_GATE_CONFIG);
  const src = rawConfig.sanAnUong || {};
  return {
    ...base,
    ...rawConfig,
    sanAnUong: {
      ...base.sanAnUong,
      ...src,
      imagePolicy: {
        ...base.sanAnUong.imagePolicy,
        ...(src.imagePolicy || {}),
      },
      copyGate: {
        ...base.sanAnUong.copyGate,
        ...(src.copyGate || {}),
      },
    },
  };
}

export async function loadGateConfig(configPath) {
  if (!configPath) return mergeGateConfig(null);
  const raw = await fs.readFile(configPath, 'utf8');
  return mergeGateConfig(JSON.parse(raw));
}

export function buildDealId({ sourceId = '', destinationUrl = '', title = '', brand = '' } = {}) {
  const baseSlug =
    stripDiacritics(String(brand || sourceId || 'deal'))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'deal';
  const digest = crypto
    .createHash('sha256')
    .update(`${sourceId}|${destinationUrl}|${stripDiacritics(String(title)).toLowerCase().trim()}`)
    .digest('hex')
    .slice(0, 10);
  return `${baseSlug}-${digest}`;
}

export function buildJaytGoLink(id, gateCfg = DEFAULT_GATE_CONFIG.sanAnUong) {
  const prefix = gateCfg?.goLinkPrefix || '/go/san-';
  const safeId = String(id || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!safeId) return null;
  return `${prefix}${safeId}`;
}

export function isValidJaytGoLink(goUrl, gateCfg = DEFAULT_GATE_CONFIG.sanAnUong) {
  if (typeof goUrl !== 'string' || !goUrl.trim()) return false;
  const prefix = gateCfg?.goLinkPrefix || '/go/san-';
  const base = (gateCfg?.goBaseUrl || 'https://jayt43.com').replace(/\/+$/, '');
  const trimmed = goUrl.trim();

  let slug = null;
  if (trimmed.startsWith(prefix)) {
    slug = trimmed.slice(prefix.length);
  } else if (trimmed.startsWith(`${base}${prefix}`)) {
    slug = trimmed.slice(`${base}${prefix}`.length);
  } else {
    return false;
  }

  return /^[a-z0-9][a-z0-9-]{2,80}$/.test(slug);
}

export function isValidHttpUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr.trim());
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname) &&
      parsed.hostname.includes('.')
    );
  } catch {
    return false;
  }
}

export function isValidDestinationUrl(urlStr) {
  return isValidHttpUrl(urlStr);
}

export function isValidRealImageUrl(imageUrl, imagePolicy = DEFAULT_GATE_CONFIG.sanAnUong.imagePolicy) {
  const requireImage = imagePolicy?.requireRealSourceImage !== false;
  if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
    return requireImage
      ? { valid: false, reason: 'missing_image_url' }
      : { valid: true, reason: null };
  }

  const trimmed = imageUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'invalid_image_url' };
  }

  const allowedProtocols = Array.isArray(imagePolicy?.allowedProtocols)
    ? imagePolicy.allowedProtocols
    : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return { valid: false, reason: 'invalid_image_protocol' };
  }

  const hostLower = parsed.hostname.toLowerCase();
  const blockedHosts = Array.isArray(imagePolicy?.blockedHosts) ? imagePolicy.blockedHosts : [];
  if (!hostLower.includes('.') || blockedHosts.includes(hostLower)) {
    return { valid: false, reason: 'invalid_image_host' };
  }

  const lowerFull = trimmed.toLowerCase();
  const blockedPatterns = Array.isArray(imagePolicy?.blockedPatterns)
    ? imagePolicy.blockedPatterns
    : [];
  for (const pat of blockedPatterns) {
    if (pat && lowerFull.includes(pat.toLowerCase())) {
      return { valid: false, reason: 'blocked_placeholder_or_ai_image' };
    }
  }

  return { valid: true, reason: null };
}

export function evaluateDeal(input, options = {}) {
  if (!input || typeof input !== 'object') {
    return { passed: false, reasons: ['invalid_input'], copyViolations: [], deal: null };
  }

  const mergedConfig = mergeGateConfig(options.config);
  const gateCfg = mergedConfig.sanAnUong;
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const checkedAt = input.checkedAt ? formatVnIso(input.checkedAt) : formatVnIso(nowDate);
  const reasons = [];

  const fullText = [input.title, input.description].filter(Boolean).join(' ');

  // Dieu 1: Loai keo
  const dealMatch = classifyDealType(input, gateCfg);
  if (!dealMatch.matched) {
    reasons.push(dealMatch.reason || 'deal_type_not_qualified');
  } else if (
    Array.isArray(gateCfg.allowedDealTypes) &&
    !gateCfg.allowedDealTypes.includes(dealMatch.dealType)
  ) {
    reasons.push('deal_type_disallowed');
  }

  // Dieu 2: Con han hom nay (gio VN) & khung gio
  const validity = resolveValidityVn({
    startsAt: input.startsAt,
    expiresAt: input.expiresAt,
    timeWindow: input.timeWindow,
    text: fullText,
    now: nowDate,
  });
  if (!validity.valid) {
    reasons.push(validity.reason || 'expired');
  }

  if (options.enforceFreshness && checkedAt) {
    const ageMs = nowDate.getTime() - new Date(checkedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs > gateCfg.maxAgeHours * 3600 * 1000) {
      reasons.push('stale_checked_at');
    }
  }

  // Dieu 3: Dung duoc o Da Nang
  const danang = evaluateDanangScope(input, gateCfg);
  if (!danang.eligible) {
    reasons.push(danang.reason || 'not_confirmed_danang');
  }

  // Dieu 4: Bam la toi, link boc JayT /go/, ma & cach lay, dieu kien an, anh that, copy-gate
  const sourceUrl = typeof input.sourceUrl === 'string' ? input.sourceUrl.trim() : '';
  if (!isValidHttpUrl(sourceUrl)) {
    reasons.push('invalid_source_url');
  }

  const rawDest =
    Object.prototype.hasOwnProperty.call(input, 'destinationUrl')
      ? input.destinationUrl
      : sourceUrl;
  const destinationUrl = typeof rawDest === 'string' ? rawDest.trim() : '';
  if (!isValidDestinationUrl(destinationUrl)) {
    reasons.push('invalid_destination_url');
  }

  const id =
    typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : buildDealId({
          sourceId: input.sourceId,
          destinationUrl: destinationUrl || sourceUrl,
          title: input.title,
          brand: input.brand,
        });

  let goUrl = null;
  if (Object.prototype.hasOwnProperty.call(input, 'goUrl') && input.goUrl !== undefined) {
    goUrl = typeof input.goUrl === 'string' ? input.goUrl.trim() : '';
    if (!isValidJaytGoLink(goUrl, gateCfg)) {
      reasons.push('invalid_go_link');
    }
  } else {
    goUrl = buildJaytGoLink(id, gateCfg);
    if (!isValidJaytGoLink(goUrl, gateCfg)) {
      reasons.push('invalid_go_link');
    }
  }

  const codeInfo = extractVoucherCode(fullText, input.voucherCode);
  if (codeInfo.codeRequired && !codeInfo.voucherCode) {
    reasons.push('missing_voucher_code');
  }

  let howToClaim;
  if (Object.prototype.hasOwnProperty.call(input, 'howToClaim') && input.howToClaim !== undefined) {
    howToClaim = typeof input.howToClaim === 'string' ? input.howToClaim.trim() : '';
    if (!howToClaim) reasons.push('missing_how_to_claim');
  } else {
    howToClaim = buildJaytHowToClaim({
      voucherCode: codeInfo.voucherCode,
      deliveryApp: input.deliveryApp,
      brand: input.brand,
    });
  }

  const condInfo = extractHiddenConditions(
    fullText,
    input.hiddenConditions,
    Boolean(input.hasUnreadableConditions)
  );
  if (condInfo.unreadableReasons.length > 0) {
    for (const ur of condInfo.unreadableReasons) {
      reasons.push(ur);
    }
  }

  const imgCheck = isValidRealImageUrl(input.imageUrl, gateCfg.imagePolicy);
  if (!imgCheck.valid) {
    reasons.push(imgCheck.reason);
  }

  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const dealLabel =
    typeof input.dealLabel === 'string' && input.dealLabel.trim()
      ? input.dealLabel.trim()
      : dealMatch.dealLabel || '';

  const verdictText =
    Object.prototype.hasOwnProperty.call(input, 'verdictText') && input.verdictText !== undefined
      ? typeof input.verdictText === 'string'
        ? input.verdictText.trim()
        : ''
      : buildJaytVerdict({
          dealLabel,
          brand: input.brand,
          deliveryApp: input.deliveryApp,
          timeWindow: validity.timeWindow,
          district: danang.district || input.district || null,
        });

  const copyCheck = checkCopyGate(
    {
      title,
      verdictText,
      howToClaim,
      dealLabel: dealMatch.matched ? dealLabel : '',
      hiddenConditions: condInfo.conditions,
    },
    gateCfg.copyGate
  );
  if (!copyCheck.passed) {
    reasons.push('copy_gate_failed');
  }

  const minsLeft = validity.expiresAt ? minutesUntil(validity.expiresAt, nowDate) : null;
  const ageHours = checkedAt
    ? (nowDate.getTime() - new Date(checkedAt).getTime()) / 3600000
    : null;

  const deal = {
    id,
    muc: 'an',
    sourceId: input.sourceId || 'unknown',
    machine: input.machine || 'F1',
    brand: input.brand || input.deliveryApp || null,
    deliveryApp: input.deliveryApp || null,
    title,
    dealType: dealMatch.matched ? dealMatch.dealType : null,
    dealLabel: dealLabel || null,
    discountPct: dealMatch.discountPct ?? null,
    originalPrice: dealMatch.originalPrice ?? null,
    dealPrice: dealMatch.dealPrice ?? null,
    itemKind: dealMatch.itemKind || 'unknown',
    city: gateCfg.targetCity || 'Đà Nẵng',
    district: danang.district || input.district || null,
    danangReason: danang.eligible ? danang.reason : null,
    timeWindow: validity.timeWindow || null,
    slotStatus: validity.valid ? validity.slotStatus : 'expired',
    startsAt: validity.startsAt || null,
    expiresAt: validity.expiresAt || null,
    campaignExpiresAt: validity.campaignExpiresAt || validity.expiresAt || null,
    checkedAt,
    voucherCode: codeInfo.voucherCode,
    howToClaim,
    hiddenConditions: condInfo.conditions,
    verdictText,
    sourceUrl,
    destinationUrl,
    goUrl,
    imageUrl: typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '',
    needsRecheck: minsLeft !== null && minsLeft > 0 && minsLeft <= gateCfg.expiringSoonMinutes,
    stale: ageHours !== null && ageHours > gateCfg.maxAgeHours,
  };

  return {
    passed: reasons.length === 0,
    reasons: Array.from(new Set(reasons)),
    copyViolations: copyCheck.violations,
    deal,
  };
}

export function rankDeals(deals, options = {}) {
  if (!Array.isArray(deals) || deals.length === 0) return [];
  const preferredNorm = options.preferredDistrict
    ? stripDiacritics(String(options.preferredDistrict)).toLowerCase().trim()
    : '';

  return [...deals].sort((a, b) => {
    const rankA = DEAL_TYPE_RANK[a?.dealType] || 99;
    const rankB = DEAL_TYPE_RANK[b?.dealType] || 99;
    if (rankA !== rankB) return rankA - rankB;

    if (a?.dealType === 'discount_pct') {
      const pctDiff = (b?.discountPct || 0) - (a?.discountPct || 0);
      if (pctDiff !== 0) return pctDiff;
    }

    if (a?.dealType === 'flat_price') {
      const priceA = typeof a?.dealPrice === 'number' ? a.dealPrice : Number.POSITIVE_INFINITY;
      const priceB = typeof b?.dealPrice === 'number' ? b.dealPrice : Number.POSITIVE_INFINITY;
      if (priceA !== priceB) return priceA - priceB;
    }

    const expA = a?.expiresAt ? new Date(a.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    const expB = b?.expiresAt ? new Date(b.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    if (expA !== expB) return expA - expB;

    if (preferredNorm) {
      const matchA = stripDiacritics(String(a?.district || '')).toLowerCase().trim() === preferredNorm ? 0 : 1;
      const matchB = stripDiacritics(String(b?.district || '')).toLowerCase().trim() === preferredNorm ? 0 : 1;
      if (matchA !== matchB) return matchA - matchB;
    }

    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
}

export function sweepExpiredDeals(deals, options = {}) {
  if (!Array.isArray(deals) || deals.length === 0) {
    return { active: [], removedExpired: [], expiringSoon: [], stale: [] };
  }

  const mergedConfig = mergeGateConfig(options.config);
  const gateCfg = mergedConfig.sanAnUong;
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());

  const active = [];
  const removedExpired = [];
  const expiringSoon = [];
  const stale = [];

  for (const item of deals) {
    if (!item || typeof item !== 'object') continue;
    if (isExpiredAt(item.expiresAt, nowDate)) {
      removedExpired.push({
        ...item,
        slotStatus: 'expired',
        removedAt: formatVnIso(nowDate),
      });
      continue;
    }

    const minsLeft = minutesUntil(item.expiresAt, nowDate);
    const needsRecheck = minsLeft !== null && minsLeft <= gateCfg.expiringSoonMinutes;
    const ageHours = item.checkedAt
      ? (nowDate.getTime() - new Date(item.checkedAt).getTime()) / 3600000
      : Number.POSITIVE_INFINITY;
    const isStale = !Number.isFinite(ageHours) || ageHours > gateCfg.maxAgeHours;

    const startsMs = item.startsAt ? new Date(item.startsAt).getTime() : null;
    const slotStatus =
      startsMs !== null && Number.isFinite(startsMs) && nowDate.getTime() < startsMs
        ? 'upcoming_today'
        : 'active';

    const updated = {
      ...item,
      slotStatus,
      needsRecheck,
      stale: isStale,
    };

    active.push(updated);
    if (needsRecheck) expiringSoon.push(updated);
    if (isStale) stale.push(updated);
  }

  return { active, removedExpired, expiringSoon, stale };
}
