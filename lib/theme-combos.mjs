import {comboImage, comboTitle} from './combo-images.mjs';
// 13/11 "Săn theo ngân sách" theo chủ đề: tags by real title/category words + 3-item combos per theme per budget.
// Only items already on the snapshot (price, goPath, status AVAILABLE); never invents an item. A combo that cannot reach 3 real items is absent.
export const THEMES = Object.freeze([
 {id: 'ban-hoc', label: 'Bàn học', words: /\b(sach|but|vo|so tay|den ban|den hoc|ban phim|chuot|cap sac|cap usb|balo|cap sach|giay|may tinh|laptop|tai nghe)\b/},
 {id: 'di-tap', label: 'Đi tập', words: /\b(binh giu nhiet|binh nuoc|xa don|xa kep|day nhay|tham tap|yoga|gang tay|dumbbell|ta tay|giay the thao|quan ao the thao|tai nghe|dong ho thong minh|vong tay|thiet bi tap)\b/},
 {id: 'sach-ca-phe', label: 'Sách và cà phê', words: /\b(sach|ca phe|coffee|phin|ly su|ly giu nhiet|hat ca phe|bot ca phe)\b/}
]);
export const THEME_BUDGETS = Object.freeze([100000, 300000, 500000]);
const norm = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const price = item => Number.isSafeInteger(item?.priceVnd) && item.priceVnd > 0 ? item.priceVnd : null;
const ok = item => item?.status === 'AVAILABLE' && item.goPath && comboImage(item) && price(item) !== null && typeof item.title === 'string' && item.title.trim();

export function categoryTags(item) {
 const text = norm(item?.title);
 return THEMES.filter(theme => theme.words.test(text)).map(theme => theme.id);
}
// Best 3 distinct items with total <= budget: most saving first, then spend closer to the budget, then id. Exhaustive over a small pool.
function bestTriple(pool, budget) {
 let best = null;
 for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) for (let c = b + 1; c < pool.length; c++) {
  const trio = [pool[a], pool[b], pool[c]], total = trio.reduce((sum, item) => sum + price(item), 0);
  if (total > budget) continue;
  const saving = trio.reduce((sum, item) => sum + (item.saving_vnd ?? 0), 0), key = trio.map(item => item.id).sort().join('|');
  if (!best || saving > best.saving || saving === best.saving && (total > best.total || total === best.total && key < best.key)) best = {trio, total, saving, key};
 }
 return best;
}
// shelves: snapshot.shelves. Returns [{theme, label, budget_vnd, total_vnd, saving_vnd, items:[{id,title,priceVnd,goPath,saving_vnd?}]}].
export function themeCombos(shelves, {themes = THEMES, budgets = THEME_BUDGETS, poolLimit = 14} = {}) {
 const items = new Map();
 for (const shelf of shelves ?? []) if (['deals', 'books', 'quick-picks'].includes(shelf.id)) for (const item of shelf.items ?? []) if (ok(item) && !items.has(item.id)) items.set(item.id, item);
 const out = [];
 for (const budget of budgets) {
  const used = new Set(); // within one budget level, themes never share an item
  for (const theme of themes) {
   const pool = [...items.values()].filter(item => categoryTags(item).includes(theme.id) && !used.has(item.id) && price(item) <= budget)
    .sort((a, b) => (b.saving_vnd ?? 0) - (a.saving_vnd ?? 0) || price(a) - price(b) || a.id.localeCompare(b.id)).slice(0, poolLimit);
   const best = pool.length >= 3 ? bestTriple(pool, budget) : null;
   if (!best) continue;
   // A bigger budget must differ from the smaller one by at least one item, otherwise it is hidden (no duplicate rows).
   const previous = out.filter(row => row.theme === theme.id).at(-1), key = best.key;
   if (previous && previous.items.map(item => item.id).sort().join('|') === key) continue;
   for (const item of best.trio) used.add(item.id);
   out.push({theme: theme.id, label: theme.label, budget_vnd: budget, total_vnd: best.total, ...(best.saving > 0 ? {saving_vnd: best.saving} : {}), images: best.trio.map(comboImage),
    items: best.trio.map(item => ({id: item.id, title: comboTitle(item.title), priceVnd: price(item), goPath: item.goPath, ...(item.saving_vnd ? {saving_vnd: item.saving_vnd} : {})}))});
  }
 }
 return out;
}
// Event dates in the Vietnamese calendar so the UI can group multi-day events ("Cuối tuần"); absent when the source has no valid window.
const vnDay = value => { const at = Date.parse(value); return Number.isFinite(at) ? new Date(at + 7 * 3600000).toISOString().slice(0, 10) : null; };
export function eventDates(row) {
 const start = vnDay(row?.starts_at ?? row?.start_at ?? row?.startsAt), end = vnDay(row?.ends_at ?? row?.end_at ?? row?.endsAt);
 if (!start) return {};
 return end && end >= start ? {start_date: start, end_date: end} : {start_date: start, end_date: start};
}
export function eventDateErrors(shelves) {
 const bad = (shelves ?? []).some(shelf => shelf.id === 'danang-events' && (shelf.items ?? []).some(item =>
  (item.start_date !== undefined || item.end_date !== undefined) && !(/^\d{4}-\d{2}-\d{2}$/.test(item.start_date) && /^\d{4}-\d{2}-\d{2}$/.test(item.end_date) && item.end_date >= item.start_date)));
 return bad ? ['EVENT_DATES_INVALID'] : [];
}
// Voucher -> items map (V2-312 reverse side): each voucher lists the product items whose best_coupon it is, cheapest-after-coupon first.
export const APPLIES_MAX = 20;
export function attachVoucherItems(shelves) {
 const byVoucher = new Map();
 for (const shelf of shelves ?? []) if (['deals', 'books', 'quick-picks'].includes(shelf.id)) for (const item of shelf.items ?? [])
  if (item.best_coupon?.voucher_id) { if (!byVoucher.has(item.best_coupon.voucher_id)) byVoucher.set(item.best_coupon.voucher_id, []); byVoucher.get(item.best_coupon.voucher_id).push(item); }
 for (const shelf of shelves ?? []) if (shelf.id.startsWith('vouchers-')) for (const voucher of shelf.items ?? []) {
  delete voucher.applies_to; delete voucher.applies_count;
  const list = (byVoucher.get(voucher.id) ?? []).sort((a, b) => a.price_after_coupon - b.price_after_coupon || a.id.localeCompare(b.id));
  if (list.length) { voucher.applies_count = list.length; voucher.applies_to = list.slice(0, APPLIES_MAX).map(item => item.id); }
 }
}
export function voucherItemErrors(shelves) {
 const items = new Map();
 for (const shelf of shelves ?? []) for (const item of shelf.items ?? []) items.set(item.id, item);
 const bad = (shelves ?? []).some(shelf => shelf.id.startsWith('vouchers-') && (shelf.items ?? []).some(voucher =>
  (voucher.applies_to !== undefined || voucher.applies_count !== undefined) && (!Array.isArray(voucher.applies_to) || !voucher.applies_to.length ||
   !(voucher.applies_count >= voucher.applies_to.length) || voucher.applies_to.some(id => items.get(id)?.best_coupon?.voucher_id !== voucher.id))));
 return bad ? ['VOUCHER_ITEMS_INVALID'] : [];
}
export function themeComboErrors(combos, shelves) {
 const byId = new Map();
 for (const shelf of shelves ?? []) if (['deals', 'books', 'quick-picks'].includes(shelf.id)) for (const item of shelf.items ?? []) if (ok(item) && !byId.has(item.id)) byId.set(item.id, item);
 const errors = [];
 for (const combo of combos ?? []) {
  const total = combo.items?.reduce((sum, item) => sum + item.priceVnd, 0);
  if (combo.images?.length !== 3 || combo.items?.some((item, i) => combo.images[i] !== comboImage(byId.get(item.id)) || item.title !== comboTitle(byId.get(item.id)?.title)) ||
   combo.saving_vnd !== (combo.items?.reduce((sum, item) => sum + (byId.get(item.id)?.saving_vnd ?? 0), 0) || undefined) || combo.items?.some(item => item.saving_vnd !== byId.get(item.id)?.saving_vnd) ||
   combo.items?.length !== 3 || new Set(combo.items.map(item => item.id)).size !== 3 || total !== combo.total_vnd || total > combo.budget_vnd ||
   combo.items.some(item => byId.get(item.id)?.priceVnd !== item.priceVnd || byId.get(item.id)?.goPath !== item.goPath)) errors.push('THEME_COMBO_INVALID');
 }
 return [...new Set(errors)];
}
