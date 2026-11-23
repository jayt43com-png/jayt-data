// 22/11: Da Nang shelves are shown to customers with diacritics. Addresses come from OSM/Nominatim and sometimes carry the ASCII spelling of the city or a district;
// data/copy/danang-phrase-fixes.json lists the VERIFIED spellings (https source). A place whose NAME is listed in pending_verification has no verified accented
// spelling, so it is held back instead of being shown without diacritics or with a guessed one.
import {normalizeFixes, cleanPhrase} from './voucher-danang-copy-clean.mjs';

export function cleanDanangShelves(shelves, config) {
 const fixes = normalizeFixes(config), pending = new Set(fixes.pending.map(entry => String(entry.raw).toLowerCase()));
 const held = [], fixed = [];
 for (const shelf of shelves) {
  if (!/^danang-/.test(String(shelf?.id)) || !Array.isArray(shelf.items)) continue;
  shelf.items = shelf.items.filter(item => {
   if (![item.title, item.title_short, item.name].some(value => typeof value === 'string' && pending.has(value.trim().toLowerCase()))) return true;
   held.push(item.id); return false;
  }).map((item, index) => {
   const {text, applied} = cleanPhrase(item.address, fixes);
   if (applied.length) fixed.push(item.id);
   return {...item, ...(applied.length ? {address: text} : {}), ...(Number.isFinite(item.rank) ? {rank: index + 1} : {})};
  });
 }
 return {held, fixed};
}
