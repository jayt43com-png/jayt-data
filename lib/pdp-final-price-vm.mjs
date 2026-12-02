import { bestFinalPrice } from './best-final-price.mjs';

const STEP_LABELS = Object.freeze({
  shop: 'Mã cửa hàng',
  platform: 'Mã sàn',
  bonus: 'Mã thưởng sàn',
  freeship: 'Mã vận chuyển',
  wallet: 'Ưu đãi ví hoặc thẻ',
  any: 'Mã giảm giá',
});

const FORBIDDEN_PATTERNS = [
  /hoa\s*hồng/gi,
  /hoa\s*hong/gi,
];

const DISCLAIMER_DEFAULT =
  'Giá ước tính theo mã hiện có, cần kiểm tra lại tại bước thanh toán trên sàn.';
const DISCLAIMER_WITH_FREESHIP =
  'Giá ước tính đã trừ mã vận chuyển, cần kiểm tra lại tổng thanh toán trên sàn.';

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function resolvePlatformRule(rules, platform) {
  if (
    !rules ||
    typeof rules !== 'object' ||
    Array.isArray(rules) ||
    typeof platform !== 'string' ||
    platform === ''
  ) {
    return null;
  }
  const map =
    rules.platforms &&
    typeof rules.platforms === 'object' &&
    !Array.isArray(rules.platforms)
      ? rules.platforms
      : rules;
  if (!Object.prototype.hasOwnProperty.call(map, platform)) {
    return null;
  }
  const rule = map[platform];
  return rule && typeof rule === 'object' && !Array.isArray(rule) ? rule : null;
}

function sanitizeText(value) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/!+/g, '');
  for (const pattern of FORBIDDEN_PATTERNS) {
    text = text.replace(pattern, '');
  }
  return text.replace(/\s{2,}/g, ' ').trim();
}

function getStepLabel(type) {
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(STEP_LABELS, type)) {
    return STEP_LABELS[type];
  }
  return STEP_LABELS.any;
}

export function formatVnd(value) {
  if (!isFiniteNumber(value) || value < 0) return '0 ₫';
  const whole = Math.floor(value);
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${grouped} ₫`;
}

export function buildPdpFinalPriceView(
  item,
  vouchers = [],
  walletOffers = [],
  stackingRules = null,
  ctx = {}
) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { visible: false, reason: 'INVALID_ITEM' };
  }
  if (!isFiniteNumber(item.priceVnd) || item.priceVnd < 1) {
    return { visible: false, reason: 'INVALID_ITEM' };
  }

  const platformRule = resolvePlatformRule(stackingRules, item.platform);
  if (platformRule?.verified !== true) {
    return { visible: false, reason: 'UNVERIFIED_STACKING_RULES' };
  }

  const basePriceVnd = Math.floor(item.priceVnd);
  const normalizedItem =
    basePriceVnd === item.priceVnd ? item : { ...item, priceVnd: basePriceVnd };
  const safeVouchers = Array.isArray(vouchers) ? vouchers : [];
  const safeWalletOffers = Array.isArray(walletOffers) ? walletOffers : [];
  const safeCtx = ctx && typeof ctx === 'object' && !Array.isArray(ctx) ? ctx : {};

  const calc = bestFinalPrice(
    normalizedItem,
    safeVouchers,
    safeWalletOffers,
    stackingRules,
    safeCtx
  );

  if (!calc || !isFiniteNumber(calc.priceVnd) || calc.priceVnd < 0) {
    return { visible: false, reason: 'INVALID_ITEM' };
  }
  if (calc.allowed_to_display !== true) {
    return { visible: false, reason: 'UNVERIFIED_STACKING_RULES' };
  }

  const finalPriceVnd = Math.max(0, Math.floor(calc.priceVnd));
  const savedVnd = basePriceVnd - finalPriceVnd;
  if (savedVnd <= 0) {
    return { visible: false, reason: 'NO_DISCOUNT' };
  }

  const savedPercent = Math.floor((savedVnd * 100) / basePriceVnd);
  const listedPriceText = formatVnd(basePriceVnd);
  const finalPriceText = formatVnd(finalPriceVnd);
  const savedAmountText = formatVnd(savedVnd);
  const savingsText =
    savedPercent > 0
      ? `Tiết kiệm ${savedAmountText} (${savedPercent}%)`
      : `Tiết kiệm ${savedAmountText}`;

  const steps = (Array.isArray(calc.steps) ? calc.steps : []).map((step) => {
    const type = typeof step?.loai === 'string' ? step.loai : 'any';
    const amountVnd = isFiniteNumber(step?.bot) && step.bot > 0 ? Math.floor(step.bot) : 0;
    return {
      type,
      label: getStepLabel(type),
      code: typeof step?.ma === 'string' ? sanitizeText(step.ma) : '',
      amountVnd,
      amountText: `-${formatVnd(amountVnd)}`,
    };
  });

  const includesFreeship = steps.some((step) => step.type === 'freeship');

  const needs = (Array.isArray(calc.needs) ? calc.needs : [])
    .filter((entry) => typeof entry === 'string')
    .map(sanitizeText)
    .filter((entry) => entry !== '');

  const needsText = needs.length > 0 ? `Cần thanh toán qua ${needs.join(', ')}` : null;

  const maybe = (Array.isArray(calc.maybe) ? calc.maybe : [])
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      code: typeof entry.ma === 'string' ? sanitizeText(entry.ma) : '',
      reason: typeof entry.lyDo === 'string' ? entry.lyDo : '',
      note: typeof entry.ghiChu === 'string' ? sanitizeText(entry.ghiChu) : '',
    }));

  const hint =
    calc.hint &&
    typeof calc.hint === 'object' &&
    isFiniteNumber(calc.hint.addPriceVnd) &&
    calc.hint.addPriceVnd > 0 &&
    isFiniteNumber(calc.hint.cartPriceVnd) &&
    calc.hint.cartPriceVnd >= 0 &&
    isFiniteNumber(calc.hint.savedVnd) &&
    calc.hint.savedVnd > 0
      ? {
          addPriceVnd: Math.floor(calc.hint.addPriceVnd),
          addPriceText: formatVnd(calc.hint.addPriceVnd),
          cartPriceVnd: Math.floor(calc.hint.cartPriceVnd),
          cartPriceText: formatVnd(calc.hint.cartPriceVnd),
          savedVnd: Math.floor(calc.hint.savedVnd),
          savedText: formatVnd(calc.hint.savedVnd),
          text: `Mua thêm ${formatVnd(calc.hint.addPriceVnd)} để tổng giỏ còn ${formatVnd(calc.hint.cartPriceVnd)}, tiết kiệm thêm ${formatVnd(calc.hint.savedVnd)}`,
        }
      : null;

  return {
    visible: true,
    reason: null,
    platform: item.platform,
    title: 'Giá ước tính sau mã',
    listedPriceVnd: basePriceVnd,
    listedPriceText,
    finalPriceVnd,
    finalPriceText,
    savedVnd,
    savedPercent,
    savedAmountText,
    savingsText,
    steps,
    needs,
    needsText,
    maybe,
    hint,
    anchorUsed: Boolean(calc.anchorUsed),
    includesFreeship,
    disclaimer: includesFreeship ? DISCLAIMER_WITH_FREESHIP : DISCLAIMER_DEFAULT,
    computedAt: calc.computedAt,
  };
}

export default buildPdpFinalPriceView;
