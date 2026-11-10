import {copyGate} from './copy-gate.mjs';

const DAY = 86400000;
const price = value => Number.isSafeInteger(value) && value >= 0;
const time = value => {
 const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
 // Leave room for the UTC+7 month boundary before any ISO conversion.
 return Number.isFinite(parsed) && parsed >= -8640000000000000 && parsed <= 8640000000000000 - 7 * 3600000 ? parsed : NaN;
};
const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const monthAt = now => new Date(now + 7 * 3600000).toISOString().slice(0, 7);
const go = value => typeof value === 'string' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value);
const list = value => Array.isArray(value) ? value : [];
function currentRows(snapshot, now) {
 if (!Number.isFinite(now) || snapshot?.schema !== 'site-snapshot-v1' ||
     !Array.isArray(snapshot.shelves) || !(time(snapshot.generatedAt) <= now)) return [];
 const rows = snapshot.shelves.flatMap(shelf => list(shelf?.items));
 return rows.filter(row => row && typeof row.id === 'string' && typeof row.platform === 'string' &&
  rows.filter(other => other?.id === row.id).every(other => ['platform', 'goPath', 'priceVnd', 'code', 'personalization', 'source', 'expiresAt']
   .every(key => JSON.stringify(other[key]) === JSON.stringify(row[key]))) &&
  row.status === 'AVAILABLE' && go(row.goPath) && row.source?.goPath === row.goPath && copyGate(row.source?.label) &&
  time(row.source.checkedAt) <= time(snapshot.generatedAt) && time(row.expiresAt) > now &&
  time(row.expiresAt) - time(row.source.checkedAt) <= 3 * DAY);
}
// Final item price only; never stack coupons or infer applicability from platform.
// Shipping, payment and group offers need extra facts and are not estimated here.
function offerFor(product, rows) {
 if (!product || product.code || !price(product.priceVnd) || !product.priceVnd) return null;
 let saving = 0, coupon = null;
 for (const row of rows) {
  const voucher = row.personalization?.voucher;
  if (!row.code || row.platform !== product.platform || !Array.isArray(row.personalization?.applicableItemIds) ||
      !row.personalization.applicableItemIds.includes(product.id) ||
      voucher?.scope !== 'item' || voucher.minPeople !== 1 || !price(voucher.minSpendVnd) ||
      product.priceVnd < voucher.minSpendVnd || !price(voucher.value) || !voucher.value) continue;
  let discount = 0;
  if (voucher.kind === 'fixed') discount = voucher.value;
  if (voucher.kind === 'percent' && voucher.value <= 100 && price(voucher.maxDiscountVnd) && voucher.maxDiscountVnd > 0)
   discount = Math.min(Number(BigInt(product.priceVnd) * BigInt(voucher.value) / 100n), voucher.maxDiscountVnd);
  discount = Math.min(discount, product.priceVnd);
  if (discount > saving && discount < product.priceVnd) { saving = discount; coupon = row; }
 }
 return {finalPrice: product.priceVnd - saving, coupon};
}

// Only these commerce facts are retained, never URLs, names or customer details.
export function normalizeClickHistory(history, {now = Date.now()} = {}) {
 now = time(now);
 if (!Number.isFinite(now)) return [];
 return list(history).filter(row => row && typeof row.itemId === 'string' && typeof row.platform === 'string' &&
  go(row.goPath) && copyGate(row.sourceLabel) && price(row.finalPrice) && row.finalPrice > 0 &&
  time(row.clickedAt) <= now && time(row.clickedAt) > now - 30 * DAY &&
  time(row.checkedAt) <= time(row.clickedAt) && time(row.checkedAt) > time(row.clickedAt) - 3 * DAY)
  .sort((a, b) => time(b.clickedAt) - time(a.clickedAt)).slice(0, 50).map(row => ({
   itemId: row.itemId, platform: row.platform, goPath: row.goPath, sourceLabel: row.sourceLabel, finalPrice: row.finalPrice,
   clickedAt: new Date(time(row.clickedAt)).toISOString(), checkedAt: new Date(time(row.checkedAt)).toISOString()
  }));
}
export function recordLocalClick(history, goPath, snapshot, {now = Date.now()} = {}) {
 now = time(now);
 const rows = currentRows(snapshot, now), product = rows.find(row => row.goPath === goPath && !row.code);
 const offer = offerFor(product, rows), previous = normalizeClickHistory(history, {now});
 if (!offer?.finalPrice) return previous;
 return normalizeClickHistory([{itemId: product.id, platform: product.platform, goPath: product.goPath,
  sourceLabel: product.source.label, finalPrice: offer.finalPrice, clickedAt: new Date(now).toISOString(), checkedAt: product.source.checkedAt}, ...previous], {now});
}

export function detectPostClickBetterDeal(localClickHistory, currentSnapshot, {now = Date.now()} = {}) {
 now = time(now);
 const rows = currentRows(currentSnapshot, now), seen = new Set(), alerts = [];
 for (const click of normalizeClickHistory(localClickHistory, {now})) {
  if (now - time(click.clickedAt) > 3 * DAY) continue;
  const key = click.platform + ':' + click.itemId;
  if (seen.has(key)) continue;
  seen.add(key); // The latest click is the baseline, not the largest old price.
  const product = rows.find(row => row.id === click.itemId && row.platform === click.platform && row.source.label === click.sourceLabel && !row.code);
  const offer = offerFor(product, rows);
  if (!offer || !(time(currentSnapshot.generatedAt) > time(click.clickedAt)) ||
      !(Math.max(time(product.source.checkedAt), offer.coupon ? time(offer.coupon.source.checkedAt) : 0) > time(click.clickedAt))) continue;
  const differenceVnd = click.finalPrice - offer.finalPrice;
  if (differenceVnd <= 0 || differenceVnd < 20000 && BigInt(differenceVnd) * 100n < BigInt(click.finalPrice) * 8n) continue;
  const evidence = [product, offer.coupon].filter(Boolean);
  alerts.push({itemId: product.id, platform: product.platform, previousFinalPrice: click.finalPrice,
   finalPrice: offer.finalPrice, differenceVnd, couponId: offer.coupon?.id ?? null,
   goPath: product.goPath, couponGoPath: offer.coupon?.goPath ?? null, sourceGoPath: product.source.goPath,
   sourceLabel: product.source.label, checkedAt: new Date(Math.min(...evidence.map(row => time(row.source.checkedAt)))).toISOString(), expiresAt: new Date(Math.min(...evidence.map(row => time(row.expiresAt)), time(click.clickedAt) + 3 * DAY)).toISOString(),
   label: 'tiềm năng', text: `Món bạn vừa bấm có giá tiền hàng ước tính ${money(offer.finalPrice)}, giảm tiềm năng ${money(differenceVnd)}. Xem điều kiện mã và phí vận chuyển.`});
 }
 return alerts;
}

function lookups(state, now) {
 const seen = new Set();
 return list(state?.lookups).filter(row => {
  if (!row || typeof row.itemId !== 'string' || typeof row.platform !== 'string' ||
      !['Nên đợi', null].includes(row.decision) || !go(row.goPath) ||
      !(time(row.checkedAt) <= time(row.occurredAt) && time(row.occurredAt) <= now) ||
      time(row.occurredAt) - time(row.checkedAt) > 3 * DAY || monthAt(time(row.occurredAt)) !== monthAt(now)) return false;
  const key = row.platform + ':' + row.itemId + ':' + row.checkedAt;
  if (seen.has(key)) return false;
  seen.add(key); return true;
 }).map(row => ({itemId: row.itemId, platform: row.platform, goPath: row.goPath,
  checkedAt: row.checkedAt, occurredAt: row.occurredAt, decision: row.decision}));
}
export function recordLocalLookup(state, itemId, snapshot, {now = Date.now()} = {}) {
 now = time(now);
 if (!Number.isFinite(now)) return {lookups: []};
 const product = currentRows(snapshot, now).find(row => row.id === itemId && !row.code);
 const previous = lookups(state, now);
 if (product) previous.push({itemId: product.id, platform: product.platform, goPath: product.goPath,
  checkedAt: product.source.checkedAt, occurredAt: new Date(now).toISOString(),
  decision: product.decision?.label === 'Nên đợi' ? 'Nên đợi' : null});
 return {lookups: lookups({lookups: previous}, now).slice(-500)};
}
export function buildMonthlySmartRecap(localState, currentSnapshot, {now = Date.now(), savingsUnits = []} = {}) {
 now = time(now);
 if (!Number.isFinite(now)) now = Date.now();
 const visits = lookups(localState, now), seen = new Set();
 let totalPotentialVnd = 0;
 // V2-284 coupon-copy ledger: one coupon per month, never count mere alerts.
 for (const entry of list(localState?.entries)) {
  if (!entry || typeof entry.couponId !== 'string' || typeof entry.eventId !== 'string' || entry.label !== 'tiềm năng' ||
      !price(entry.potentialVnd) || !(time(entry.occurredAt) <= now) || monthAt(time(entry.occurredAt)) !== monthAt(now) ||
      seen.has(entry.couponId) || seen.has('event:' + entry.eventId) || !price(totalPotentialVnd + entry.potentialVnd)) continue;
  seen.add(entry.couponId); seen.add('event:' + entry.eventId); totalPotentialVnd += entry.potentialVnd;
 }
 // Same approved V2-231 unit contract as daily-picks. No default unit prices.
 const unit = list(savingsUnits).find(row => row?.approved === true && copyGate(row.label) && row.label.length <= 40 &&
  copyGate(row.source_label) && price(row.priceVnd) && row.priceVnd > 0 &&
  /^https:\/\//.test(row.source_url) && time(row.observed_at) <= now && now - time(row.observed_at) < 7 * DAY &&
  time(row.expires_at) > now && totalPotentialVnd >= row.priceVnd && totalPotentialVnd < 6 * row.priceVnd);
 const lookedUpCount = new Set(visits.map(row => row.platform + ':' + row.itemId)).size;
 const waitAdviceCount = visits.filter(row => row.decision === 'Nên đợi').length;
 const equivalent = unit ? {count: Math.floor(totalPotentialVnd / unit.priceVnd), label: unit.label,
  sourceLabel: unit.source_label, checkedAt: unit.observed_at, expiresAt: unit.expires_at,
  text: `Ước tính khoảng ${Math.floor(totalPotentialVnd / unit.priceVnd)} ${unit.label} từ tiết kiệm tiềm năng.`} : null;
 return {month: monthAt(now), lookedUpCount, waitAdviceCount, totalPotentialVnd, equivalent,
  equivalentReason: unit ? null : 'NO_VERIFIED_SUITABLE_UNIT', label: 'tiềm năng',
  text: `Mua Khôn tháng này: đã tra ${lookedUpCount} món, nhận ${waitAdviceCount} lời khuyên Nên đợi để cân nhắc tránh mua hớ; tiết kiệm tiềm năng ${money(totalPotentialVnd)}. Ước tính từ hoạt động trên thiết bị, chưa xác nhận giao dịch.`};
}

// A separate gate for local evidence: exact recomputation catches changed prices,
// times, links, counts and wording. Historical local data never proves a purchase.
export function retentionHonestyGate(entry, {snapshot, localState, now = Date.now(), savingsUnits = []} = {}) {
 if (!entry || !copyGate(entry.text) || !/tiềm năng|ước tính/iu.test(entry.text)) return false;
 const expected = entry.kind === 'post-click' ? detectPostClickBetterDeal(localState?.localClickHistory, snapshot, {now}) :
  entry.kind === 'monthly-recap' ? [buildMonthlySmartRecap(localState, snapshot, {now, savingsUnits})] : [];
 const canonical = value => value && typeof value === 'object' ? Array.isArray(value) ? value.map(canonical) :
  Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
 return expected.some(value => JSON.stringify(canonical({...value, kind: entry.kind})) === JSON.stringify(canonical(entry)));
}

// Browser adapter: no requests, telemetry or global storage access until invoked.
// Call update with each fresh snapshot; read results or subscribe to onUpdate.
export function createLocalRetention({storage = () => globalThis.localStorage, target, onUpdate = () => {}, now = () => Date.now(), savingsUnits = []} = {}) {
 let snapshot, history = [], state = {}, result;
 const read = (key, fallback) => { try { return JSON.parse(storage().getItem(key)) ?? fallback; } catch { return fallback; } };
 const write = (key, value) => { try { storage().setItem(key, JSON.stringify(value)); } catch {} };
 function update(currentSnapshot) {
  snapshot = currentSnapshot;
  history = normalizeClickHistory(read('localClickHistory', history), {now: now()});
  const loaded = read('jayt-local-smart-state-v1', state);
  state = {lookups: lookups(loaded, now()), entries: list(read('jayt-local-savings-v1', {}).entries)};
  write('localClickHistory', history);
  write('jayt-local-smart-state-v1', {lookups: state.lookups});
  result = {alerts: detectPostClickBetterDeal(history, snapshot, {now: now()}),
   recap: buildMonthlySmartRecap(state, snapshot, {now: now(), savingsUnits})};
  onUpdate(result); return result;
 }
 function click(event) {
  if (event.type === 'auxclick' && event.button !== 1) return;
  const anchor = event.target?.closest?.('a[href]');
  const path = anchor?.getAttribute('href');
  if (!go(path)) return;
  const product = currentRows(snapshot, now()).find(row => row.goPath === path && !row.code);
  if (product) {
   state = {...state, ...recordLocalLookup(state, product.id, snapshot, {now: now()})};
   write('jayt-local-smart-state-v1', {lookups: state.lookups});
  }
  history = recordLocalClick(history, path, snapshot, {now: now()});
  write('localClickHistory', history);
 }
 target?.addEventListener('click', click);
 target?.addEventListener('auxclick', click);
 return {update, get result() { return result; },
  recordLookup(itemId) {
   state = {...state, ...recordLocalLookup(state, itemId, snapshot, {now: now()})};
   write('jayt-local-smart-state-v1', {lookups: state.lookups});
  },
  dispose() { target?.removeEventListener('click', click); target?.removeEventListener('auxclick', click); }};
}
