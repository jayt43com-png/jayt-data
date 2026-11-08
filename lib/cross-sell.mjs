import {readFile} from 'node:fs/promises';
import {marketplaceDeals, dealCard} from './marketplace-deals.mjs';

export const CROSS_SELL_CONTEXTS = {
 cinema_dn: ['power_bank', 'mini_fan', 'raincoat'],
 events_dn: ['power_bank', 'mini_fan', 'raincoat'],
 coffee_work: ['cable_2m', 'charger', 'thermal_cup'],
 books: ['reading_lamp']
};
const rules = {
 power_bank: [/sạc dự phòng|power\s*bank/iu, /sạc|pin|điện|phụ kiện/iu],
 mini_fan: [/quạt mini|quạt cầm tay/iu, /quạt|điện|gia dụng/iu],
 raincoat: [/áo mưa (?:gọn|bỏ túi|gấp gọn)/iu, /áo mưa|thời trang|du lịch/iu],
 cable_2m: [/cáp.*\b2\s*m\b|cáp.*2 mét/iu, /cáp|điện|phụ kiện/iu],
 charger: [/củ sạc|bộ sạc/iu, /sạc|điện|phụ kiện/iu],
 thermal_cup: [/(?:ly|bình|cốc) giữ nhiệt/iu, /giữ nhiệt|gia dụng|nhà cửa/iu],
 reading_lamp: [/đèn đọc(?: sách)?|đèn bàn/iu, /đèn|chiếu sáng|nhà cửa/iu]
};
export const crossSellCategory = row => Object.keys(rules).find(key => rules[key][0].test(row.title) && rules[key][1].test(row.category));

export async function readCrossSellPicks(file = new URL('../state/editorial/cross-sell-picks.json', import.meta.url)) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}

export function selectCrossSell(feed, context, {now = Date.now(), picks} = {}) {
 if (!Object.hasOwn(CROSS_SELL_CONTEXTS, context)) throw Error('CROSS_SELL_CONTEXT_INVALID');
 const prepared = marketplaceDeals(feed, {now});
 const skus = picks?.schema === 'jayt-cross-sell-picks-v1' && Array.isArray(picks.contexts?.[context]) ? picks.contexts[context] : [];
 const candidates = prepared.records.map(row => ({...row, cross_sell_category: crossSellCategory(row)}))
  .filter(row => CROSS_SELL_CONTEXTS[context].includes(row.cross_sell_category));
 const priority = row => { const index = skus.findIndex(pick => pick?.merchant === row.merchant && pick.sku === row.sku); return index < 0 ? Infinity : index; };
 candidates.sort((a, b) => priority(a) - priority(b) || a.price_vnd / a.listing_price_vnd - b.price_vnd / b.listing_price_vnd || a.id.localeCompare(b.id));
 const selected = [], merchants = new Set(), categories = new Set();
 while (selected.length < 3 && candidates.length) {
  // First diversify storefronts, then product types; editorial order breaks ties.
  const row = [...candidates].sort((a, b) => Number(merchants.has(a.merchant)) - Number(merchants.has(b.merchant)) ||
   Number(categories.has(a.cross_sell_category)) - Number(categories.has(b.cross_sell_category)))[0];
  candidates.splice(candidates.indexOf(row), 1); selected.push(row);
  merchants.add(row.merchant); categories.add(row.cross_sell_category);
 }
 return {context, records: selected.map(dealCard), candidates: selected, held: prepared.held,
  status: selected.length >= 2 && merchants.size >= 2 ? 'READY_OFFLINE' : 'INSUFFICIENT_VERIFIED_DEALS',
  fixtureOnly: selected.some(row => row.fixtureOnly) || picks?.fixtureOnly === true,
  writes: 0};
}
