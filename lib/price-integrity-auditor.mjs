import {observedPrice, priceObservationsFor} from './list-price-evidence.mjs';
import {sourceTime} from './data-window.mjs';
import {detectPriceGlitch} from './price-glitch.mjs';

const DAY = 86400000;
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
 .toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
// Internal suspicion thresholds in VND, not sourced claims about market prices.
// Unknown categories stay unclassified; these rules never invent a reference price.
export const PRICE_FLOORS = Object.freeze([
 ['headphones', 39000, ['tai nghe', 'headphones', 'earbuds']],
 ['charger', 39000, ['cu sac', 'adapter sac', 'charger']],
 ['power-bank', 69000, ['sac du phong', 'power bank']],
 ['keyboard', 49000, ['ban phim', 'keyboard']],
 ['mouse', 39000, ['chuot', 'mouse']],
 ['thermal-bottle', 39000, ['binh giu nhiet', 'thermal bottle']],
 ['air-fryer', 299000, ['noi chien', 'air fryer']],
 ['iron', 79000, ['ban ui', 'ban la', 'steam iron']],
 ['backpack', 49000, ['balo', 'ba lo', 'backpack']],
 ['kettle', 99000, ['am sieu toc', 'binh dun', 'kettle']],
 ['rice-cooker', 199000, ['noi com dien', 'rice cooker']],
 ['blender', 99000, ['may xay', 'blender']],
 ['fan', 79000, ['quat dien', 'quat dung', 'electric fan']],
 ['vacuum', 199000, ['may hut bui', 'vacuum']],
 ['induction-cooker', 199000, ['bep tu', 'bep hong ngoai', 'induction cooker']],
 ['hair-dryer', 49000, ['may say toc', 'hair dryer']],
 ['electric-toothbrush', 49000, ['ban chai dien', 'electric toothbrush']],
 ['speaker', 49000, ['loa bluetooth', 'loa khong day', 'speaker']],
 ['smartwatch', 99000, ['dong ho thong minh', 'smartwatch']],
 ['monitor', 499000, ['man hinh may tinh', 'monitor']],
 ['ssd', 99000, ['o cung ssd', 'ssd']],
 ['memory-card', 39000, ['the nho', 'memory card']],
 ['router', 99000, ['bo phat wifi', 'router']],
 ['phone', 499000, ['dien thoai', 'smartphone']],
 ['tablet', 699000, ['may tinh bang', 'tablet']]
].map(([group, floorVnd, aliases]) => Object.freeze({group, floorVnd, aliases: Object.freeze(aliases)})));

const accessory = /^(?:giay lot|mieng lot|lot noi|ban di chuot|mieng di chuot|vo boc|vo hop|hop dung|bao dung|bao da|op lung|tui dung|day deo|day cap|cap sac|dau sac|nut phim|keycap|dau ban chai|mang loc|phu kien)(?: |$)/;
const accessoryVariant = value => accessory.test(normalize(value)
 .replace(/^(?:(?:loai|phan loai|phan loai hang|mau|tuy chon|lua chon|option|variant|sku)(?: \d+)? +)+/, ''));
const groupFor = record => {
 const name = normalize(record.name) || normalize(record.title);
 // A standalone accessory is not bait merely because its parent category is
 // an appliance. In bundles, the first named product sets the floor, not a gift.
 if (accessory.test(name)) return null;
 const matches = text => {
  let match = null, first = Infinity;
  for (const row of PRICE_FLOORS) for (const alias of [row.group, ...row.aliases]) {
   const at = (' ' + text + ' ').indexOf(' ' + normalize(alias) + ' ');
   if (at >= 0 && at < first) { match = row; first = at; }
  }
  return match;
 };
 return matches(name) ?? matches(normalize(record.productGroup)) ??
  matches(normalize(record.category_name ?? record.category));
};
const median = prices => {
 const sorted = [...prices].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2;
};
const day = at => Math.floor((at + 7 * 3600000) / DAY);

export function auditPriceIntegrity(record, options = {}) {
 const now = options.now ?? Date.now(), captured = sourceTime(record.observed_at ?? record.observedAt);
 const price = observedPrice(record), group = groupFor(record);
 const variants = [record.variant_name, record.variantName, record.sku_name, record.selectedVariant?.name,
  typeof record.variant === 'string' ? record.variant : record.variant?.name];
 const bait = Boolean(price && group && (price < group.floorVnd || variants.some(accessoryVariant)));
 const result = {code: bait ? 'SUSPECTED_BAIT_VARIANT' : 'INSUFFICIENT_PRICE_HISTORY',
  eligible: !bait, group: group?.group ?? null, floorVnd: group?.floorVnd ?? null,
  observationDays: 0, medianSalePrice30d: null, minSalePrice30d: null};
 if (bait || !price || !Number.isFinite(now) || !(captured <= now && now - captured <= 3 * DAY) || record.historical === true ||
  [record.expires_at, record.expiresAt].some(expiry => expiry != null && !(sourceTime(expiry) > now))) return result;
 // Complete Vietnam calendar days before this sale capture only. Each day's
 // median has equal weight; a burst of two-hour captures cannot move the baseline.
 const days = new Map(), end = day(captured);
 for (const point of priceObservationsFor(record, {...options, now: captured})) {
  const date = day(sourceTime(point.observed_at));
  if (date < end - 30 || date >= end) continue;
  if (!days.has(date)) days.set(date, []);
  days.get(date).push(point.price_vnd);
 }
 result.observationDays = days.size;
 if (days.size < 3) return result;
 const prices = [...days.values()], baseline = median(prices.map(median));
 const low = Math.min(...prices.flat());
 Object.assign(result, {medianSalePrice30d: baseline, minSalePrice30d: low});
 if (price > baseline * 1.05) return {...result, code: 'SALE_PRICE_ABOVE_30_DAY_MEDIAN', eligible: false};
 result.code = 'PRICE_INTEGRITY_CHECKED';
 // Keep the detector's stock, seller and seven-day proof gates. Include every
 // intraday low in the guard so a later raised capture cannot invent a glitch.
 // Only a boolean reaches decision.priceIntegrity; source actions keep goPath.
 if (price <= low * 0.4 && detectPriceGlitch(record, options)) result.priceGlitch = true;
 if (price <= low) result.priceIntegrityBadge = 'Đúng giá đáy 30 ngày';
 else if (baseline - price >= 1) result.priceIntegrityBadge = `Rẻ hơn trung bình tháng ${new Intl.NumberFormat('vi-VN').format(Math.floor(baseline - price))}đ`;
 return result;
}
