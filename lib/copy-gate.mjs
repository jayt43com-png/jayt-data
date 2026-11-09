import {renderCopy} from './copy-bank.mjs';
import {sourceTime} from './data-window.mjs';
import {entertainmentAction} from './entertainment-links.mjs';

const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const entryKeys = ['id', 'template', 'variant', 'values', 'text', 'sources', 'checkedAt', 'expiresAt'];
const sourceKeys = ['shelfId', 'itemId', 'label', 'checkedAt', 'goPath', 'event', 'startsAt', 'expiresAt'];
// Cover the feed interval and a delayed refresh without carrying today's copy
// into tomorrow or a time-specific lead into the next part of the day (UTC+7).
export function copyDeadline(template, generated) {
 const hour = 3600000, local = new Date(generated + 7 * hour);
 const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 7 * hour;
 const boundary = template.startsWith('lead:') && ['morning', 'noon', 'afternoon', 'evening', 'lateNight'].includes(template.slice(5))
  ? [5, 11, 14, 18, 22, 24].find(end => midnight + end * hour > generated) : 24;
 return Math.min(generated + 3 * hour, midnight + boundary * hour);
}
export function copyGate(value) {
 if (typeof value !== 'string' || !value.trim() || value.length > 650 || /[<>\p{Cc}\p{Cf}]|https?:|www\.|javascript:|\/\/|\/go\//iu.test(value)) return false;
 return !/hoa\s*hong|affiliate|commission|chua co|thieu (?:du lieu|nguon)|khong the|han che|dang cho|gia goc|chi con|sap het|dem nguoc|khan hiem|re nhat|dam bao|chac chan|100\s*%|crypto|ca cuoc|tpcn|vay tien|thuc pham chuc nang/iu.test(fold(value));
}
export function honestyGate(entry, {snapshot, links = [], now = Date.now()} = {}) {
 if (!entry || !snapshot || !Array.isArray(entry.sources) || !entry.sources.length ||
     Object.keys(entry).some(key => !entryKeys.includes(key)) ||
     entry.sources.some(source => !source || typeof source !== 'object' || Object.keys(source).some(key => !sourceKeys.includes(key))) ||
     !copyGate(entry.text) || Object.values(entry.values ?? {}).some(value => !copyGate(value)) ||
     renderCopy(entry.template, entry.variant, entry.values) !== entry.text) return false;
 const generated = sourceTime(snapshot.generatedAt), checked = sourceTime(entry.checkedAt), end = sourceTime(entry.expiresAt);
 if (!(generated <= now && checked <= generated && end > now && end <= copyDeadline(entry.template, generated))) return false;
 const items = entry.sources.map(source => {
  if (source.shelfId !== 'sale-calendar') return snapshot.shelves.find(shelf => shelf.id === source.shelfId)?.items.find(item => item.id === source.itemId);
  const link = links.find(link => link.goPath === source.goPath);
  let host;
  try { host = new URL(link?.destination_url).hostname; } catch { return null; }
  if (!link || !(sourceTime(source.startsAt) <= generated) || !(sourceTime(source.expiresAt) > generated) ||
      !copyGate(source.event) || host !== source.label ||
      !entertainmentAction(link.destination_url, {links, now, fixtureOnly: snapshot.fixtureOnly}).href) return null;
  return {status: 'AVAILABLE', goPath: source.goPath, source, expiresAt: source.expiresAt};
 });
 if (items.some((item, i) => !item || item.status !== 'AVAILABLE' || !item.goPath ||
     item.goPath !== entry.sources[i].goPath || item.source.label !== entry.sources[i].label ||
     item.source.checkedAt !== entry.sources[i].checkedAt || sourceTime(item.expiresAt) < end || sourceTime(item.source.checkedAt) > generated)) return false;
 return checked === Math.min(...items.map(item => sourceTime(item.source.checkedAt)));
}
export function validateCopy(copy, options) {
 if (!copy || !Array.isArray(copy.tips) || !copy.blockLeads || typeof copy.blockLeads !== 'object' || Array.isArray(copy.blockLeads) ||
     copy.generatedAt !== options.snapshot.generatedAt) return false;
 if (Object.entries(copy.blockLeads).some(([id, entry]) => !options.snapshot.shelves.some(shelf => shelf.id === id) ||
     entry?.id !== 'lead:' + id || !entry?.template?.startsWith('lead:') || !entry?.sources?.some(source => source?.shelfId === id))) return false;
 return [...copy.tips, ...Object.values(copy.blockLeads)].every(entry => honestyGate(entry, options));
}
