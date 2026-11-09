'use strict';

// Node 24 CJS; no storage, clock, network or global state. Callers parse/stringify
// localStorage and persist returned states only after success; retain the old
// state on error (rollback). now is explicit so stale tabs cannot extend evidence.
const {copyGate} = require('./copy-gate.mjs');
const {evaluateHours} = require('./editorial-ledger-hours.mjs');
const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const amount = value => Number.isSafeInteger(value) && value >= 0;
const monthAt = now => new Date(now + 7 * 3600000).toISOString().slice(0, 7);
const safeGo = value => typeof value === 'string' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value);
function clock(value) {
 const now = typeof value === 'number' ? value : Date.parse(value);
 if (!Number.isFinite(now)) throw Error('LOCAL_CLOCK_REQUIRED');
 return now;
}
function items(snapshot, now) {
 if (snapshot?.schema !== 'site-snapshot-v1' || !Array.isArray(snapshot.shelves) ||
     !(Date.parse(snapshot.generatedAt) <= now)) throw Error('SNAPSHOT_INVALID');
 const rows = snapshot.shelves.flatMap(shelf => shelf.items ?? []);
 for (const shelf of snapshot.shelves) {
  const ids = (shelf.items ?? []).map(row => row.id);
  if (new Set(ids).size !== ids.length) throw Error('SNAPSHOT_DUPLICATE_ID');
 }
 return rows.filter(row => row.status === 'AVAILABLE' && safeGo(row.goPath) && row.source?.goPath === row.goPath &&
  copyGate(row.source?.label) && Date.parse(row.source.checkedAt) <= Date.parse(snapshot.generatedAt) && Date.parse(row.expiresAt) > now &&
  Date.parse(row.expiresAt) - Date.parse(row.source.checkedAt) <= 72 * 3600000);
}
function discountFor(row, basket, people = 1) {
 const voucher = row.personalization?.voucher;
 if (!voucher || !['item', 'group'].includes(voucher.scope) || !amount(basket) || !amount(voucher.minSpendVnd) || basket < voucher.minSpendVnd ||
     !Number.isSafeInteger(voucher.minPeople) || voucher.minPeople < 1 || people < voucher.minPeople ||
     !amount(voucher.value) || voucher.value === 0) return 0;
 let discount;
 if (voucher.kind === 'fixed') discount = voucher.value;
 else if (voucher.kind === 'percent' && voucher.value <= 100 && amount(voucher.maxDiscountVnd) && voucher.maxDiscountVnd > 0) {
  discount = Number(BigInt(basket) * BigInt(voucher.value) / 100n);
  discount = Math.min(discount, voucher.maxDiscountVnd);
 } else return 0;
 return Math.min(basket, discount);
}

// State contract: {savedIds, baseline:{generatedAt, pricesById, couponIds}}.
// returnBaseline retains comparison evidence for repeated reads of a snapshot.
// Pass options.newVisit on a return visit to acknowledge the previous result.
// Baselines are comparison evidence only, never a source for price or links.
function computeReturnDiff(savedState = {}, currentSnapshot, options = {}) {
 const now = clock(options.now), rows = items(currentSnapshot, now);
 const savedIds = [...new Set(Array.isArray(savedState.savedIds) ? savedState.savedIds.filter(id => typeof id === 'string') : [])];
 const saved = rows.filter(row => savedIds.includes(row.id) && !row.code);
 const baseline = !options.newVisit && savedState.returnSnapshotAt === currentSnapshot.generatedAt ?
  savedState.returnBaseline : savedState.baseline;
 const comparable = baseline && Date.parse(baseline.generatedAt) < Date.parse(currentSnapshot.generatedAt) &&
  Array.isArray(baseline.couponIds) && baseline.pricesById && typeof baseline.pricesById === 'object';
 const newCouponIds = comparable ? [...new Set(rows.filter(row => row.code && !baseline.couponIds.includes(row.id) &&
  saved.some(product => row.platform === product.platform && row.personalization?.applicableItemIds?.includes(product.id) &&
   discountFor(row, product.priceVnd) > 0)).map(row => row.id))] : [];
 const priceDropIds = comparable ? [...new Set(saved.filter(row => amount(row.priceVnd) && row.priceVnd > 0 &&
  amount(baseline.pricesById[row.id]) && row.priceVnd < baseline.pricesById[row.id]).map(row => row.id))] : [];
 // Advance the next visit's baseline while retaining this visit's comparison.
 const nextBaseline = baseline && Date.parse(baseline.generatedAt) >= Date.parse(currentSnapshot.generatedAt) ? baseline : {
  generatedAt: currentSnapshot.generatedAt,
  pricesById: Object.fromEntries(saved.filter(row => amount(row.priceVnd) && row.priceVnd > 0).map(row => [row.id, row.priceVnd])),
  couponIds: rows.filter(row => row.code).map(row => row.id)
 };
 return {newCouponIds, priceDropIds, newCouponCount: newCouponIds.length, priceDropCount: priceDropIds.length,
  reason: comparable ? null : 'NO_EARLIER_BASELINE',
  text: `Từ lần trước: ${newCouponIds.length} mã mới cho món bạn lưu, ${priceDropIds.length} món vừa giảm giá`,
  nextState: {savedIds, baseline: structuredClone(nextBaseline), returnSnapshotAt: currentSnapshot.generatedAt,
   returnBaseline: baseline ? structuredClone(baseline) : null}};
}

// Local preferences are frequency maps, e.g. platforms:{shopee:4},
// districts:{'hai-chau':2}, tastes:{'ít ngọt':1}, basketVnd:300000.
// Unmatched and empty shelves keep their data, actions and distinct reasons.
function rankShelvesByLocalPrefs(prefs = {}, snapshot, options = {}) {
 const now = clock(options.now), available = new Set(items(snapshot, now));
 const weight = (map, key) => map && Object.hasOwn(map, key) && Number.isFinite(map[key]) && map[key] > 0 ? Math.min(map[key], 100) : 0;
 // A budget match is a sorting hint, never a claim that a coupon was used.
 // Group size and item applicability must not be guessed from platform alone.
 const fitsBasket = row => amount(prefs.basketVnd) && prefs.basketVnd > 0 && (row.code ?
  row.personalization?.voucher?.scope === 'item' && discountFor(row, prefs.basketVnd) > 0 &&
   [...available].some(product => !product.code && product.platform === row.platform &&
    row.personalization?.applicableItemIds?.includes(product.id) && amount(product.priceVnd) &&
    product.priceVnd > 0 && product.priceVnd <= prefs.basketVnd) :
  amount(row.priceVnd) && row.priceVnd > 0 && row.priceVnd <= prefs.basketVnd);
 const score = row => available.has(row) ? weight(prefs.platforms, row.platform) +
  weight(prefs.districts, row.personalization?.district) +
  (row.personalization?.tastes ?? []).reduce((sum, taste) => sum + weight(prefs.tastes, taste), 0) +
  (fitsBasket(row) ? 1 : 0) : 0;
 return structuredClone(snapshot.shelves.map(shelf => ({shelf: {...shelf, items: [...shelf.items].sort((a, b) => score(b) - score(a))},
  score: Math.max(0, ...shelf.items.map(score))})).sort((a, b) => b.score - a.score).map(row => row.shelf));
}

// Event contract: {type:'coupon-copy', eventId, couponId, basketVnd,
// basketItems:[{itemId,quantity}],
// occurredAt, now, snapshot, state}. Never accept an event's claimed saving.
// One coupon per local month prevents double counting copies/replays.
function recordPotentialSaving(actionEvent) {
 const event = actionEvent ?? {}, now = clock(event.now), month = monthAt(now);
 const occurred = clock(event.occurredAt);
 if (event.type !== 'coupon-copy' || typeof event.eventId !== 'string' || !event.eventId.trim() ||
     occurred > now || monthAt(occurred) !== month || Date.parse(event.snapshot?.generatedAt) > occurred) throw Error('SAVING_EVENT_INVALID');
 const rows = items(event.snapshot, now), coupon = rows.find(row => row.id === event.couponId && row.code);
 if (!coupon || Date.parse(coupon.source.checkedAt) > occurred || Date.parse(coupon.expiresAt) <= occurred) throw Error('SAVING_COUPON_INVALID');
 if (!Array.isArray(event.basketItems) || !event.basketItems.length ||
     new Set(event.basketItems.map(line => line?.itemId)).size !== event.basketItems.length) throw Error('SAVING_BASKET_INVALID');
 let basketVnd = 0, eligibleVnd = 0;
 for (const line of event.basketItems) {
  const product = rows.find(row => row.id === line?.itemId && row.platform === coupon.platform && !row.code);
  if (!product || !amount(product.priceVnd) || !product.priceVnd || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
      Date.parse(product.source.checkedAt) > occurred || Date.parse(product.expiresAt) <= occurred) throw Error('SAVING_BASKET_INVALID');
  const subtotal = product.priceVnd * line.quantity;
  basketVnd += subtotal;
  if (coupon.personalization?.applicableItemIds?.includes(product.id)) eligibleVnd += subtotal;
 }
 if (!amount(basketVnd) || !amount(eligibleVnd) || basketVnd !== event.basketVnd) throw Error('SAVING_BASKET_INVALID');
 const potentialVnd = discountFor(coupon, eligibleVnd);
 if (!potentialVnd) throw Error('SAVING_AMOUNT_UNVERIFIED');
 const previous = event.state?.entries ?? [];
 if (!Array.isArray(previous) || previous.some(row => !row || typeof row.eventId !== 'string' || typeof row.couponId !== 'string' ||
     !amount(row.potentialVnd) || row.potentialVnd === 0 || !Number.isFinite(Date.parse(row.occurredAt)) || Date.parse(row.occurredAt) > now || row.label !== 'tiềm năng') ||
     new Set(previous.map(row => row.eventId)).size !== previous.length ||
     new Set(previous.map(row => monthAt(Date.parse(row.occurredAt)) + ':' + row.couponId)).size !== previous.length) throw Error('SAVING_STATE_INVALID');
 const entries = structuredClone(previous);
 const duplicate = entries.some(row => row.eventId === event.eventId || row.couponId === coupon.id && monthAt(Date.parse(row.occurredAt)) === month);
 if (!duplicate) entries.push({eventId: event.eventId, couponId: coupon.id, occurredAt: new Date(occurred).toISOString(), potentialVnd, label: 'tiềm năng'});
 const current = entries.filter(row => monthAt(Date.parse(row.occurredAt)) === month);
 const totalPotentialVnd = current.reduce((sum, row) => sum + row.potentialVnd, 0);
 if (!amount(totalPotentialVnd)) throw Error('SAVING_TOTAL_INVALID');
 return {schema: 'jayt-local-savings-v1', entries, month, count: current.length, totalPotentialVnd, label: 'tiềm năng',
  text: `Tháng này bạn đã lấy ${current.length} mã, giảm tiềm năng ${money(totalPotentialVnd)}`};
}

// Integer largest remainder allocation: every dong is assigned, including a
// proportional voucher in by-item mode. Stable input order resolves ties.
function allocate(total, weights) {
 const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
 if (!sum) return weights.map(() => 0);
 const shares = weights.map((weight, i) => ({i, value: Number(BigInt(total) * BigInt(weight) / sum), remainder: BigInt(total) * BigInt(weight) % sum}));
 const rest = total - shares.reduce((a, row) => a + row.value, 0);
 const ordered = [...shares].sort((a, b) => a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1);
 for (let i = 0; i < rest; i++) ordered[i].value++;
 return shares.map(row => row.value);
}
function openNow(row, now, generatedAt) {
 const hours = row.openingHours;
 if (!hours || !(Date.parse(hours.checkedAt) <= Date.parse(generatedAt) && Date.parse(hours.expiresAt) > now)) return false;
 try { return evaluateHours(hours.schedule, now).openNow; } catch { return false; }
}
// Bill contract: {now,totalVnd,people:1..20 | [{id,name}], venueId,
// mode:'equal'|'items', items:[{personId,amountVnd}]}. District comes from the
// sourced venue, never inferred from a title. shareText uses a plain JayT domain
// and no control characters so the entire string passes V2-229 copyGate.
// Companion actions carry only existing snapshot /go paths, including source.
function calculateBillSplit(billInput, snapshot) {
 const bill = billInput ?? {}, now = clock(bill.now), rows = items(snapshot, now);
 if (!amount(bill.totalVnd) || !bill.totalVnd || !['equal', 'items', undefined].includes(bill.mode)) throw Error('BILL_INVALID');
 const people = Number.isSafeInteger(bill.people) && bill.people >= 1 && bill.people <= 20 ?
  Array.from({length: bill.people}, (_, i) => ({id: String(i + 1), name: `Bạn ${i + 1}`})) : structuredClone(bill.people);
 if (!Array.isArray(people) || !people.length || people.length > 20 || new Set(people.map(row => row?.id)).size !== people.length ||
     people.some(row => typeof row?.id !== 'string' || !row.id || !copyGate(row.name) || row.name.length > 20)) throw Error('BILL_PEOPLE_INVALID');
 let weights = people.map(() => 1);
 if (bill.mode === 'items') {
  if (!Array.isArray(bill.items) || !bill.items.length || bill.items.some(row => !people.some(person => person.id === row.personId) || !amount(row.amountVnd))) throw Error('BILL_ITEMS_INVALID');
  weights = people.map(person => bill.items.filter(row => row.personId === person.id).reduce((sum, row) => sum + row.amountVnd, 0));
  if (weights.some(value => !amount(value)) || weights.reduce((sum, value) => sum + value, 0) !== bill.totalVnd) throw Error('BILL_TOTAL_MISMATCH');
 }
 const venue = rows.find(row => row.id === bill.venueId && !row.code);
 const district = venue?.personalization?.district;
 const coupons = venue ? rows.filter(row => row.code && row.personalization?.voucher?.scope === 'group' &&
  row.personalization.applicableItemIds?.includes(venue.id) && row.platform === venue.platform &&
  row.personalization.district === district && copyGate(row.code) && row.code.length <= 24 &&
  discountFor(row, bill.totalVnd, people.length) > 0) : [];
 coupons.sort((a, b) => discountFor(b, bill.totalVnd, people.length) - discountFor(a, bill.totalVnd, people.length) || a.id.localeCompare(b.id));
 const coupon = coupons[0], discountVnd = coupon ? discountFor(coupon, bill.totalVnd, people.length) : 0;
 const payableVnd = bill.totalVnd - discountVnd;
 const shares = allocate(payableVnd, weights).map((payVnd, i) => ({...people[i], payVnd}));
 const coffeeRows = new Set(snapshot.shelves.find(shelf => shelf.id === 'danang-coffee')?.items ?? []);
 const coffee = district ? rows.find(row => coffeeRows.has(row) && !row.code && row.id !== venue.id && row.personalization?.district === district &&
  copyGate(row.title) && row.title.length <= 60 && openNow(row, now, snapshot.generatedAt)) : null;
 const equal = bill.mode !== 'items';
 const summary = equal ? `Chia ${people.length} người: ${money(Math.floor(payableVnd / people.length))}/người` +
  (payableVnd % people.length ? `; ${payableVnd % people.length} bạn thêm 1đ` : '') :
  shares.map(row => `${row.name}: ${money(row.payVnd)}`).join('; ');
 const shareText = `Bill ${money(bill.totalVnd)}. Giảm tiềm năng ${money(discountVnd)}` +
  (coupon ? ` với mã ${coupon.code}` : '') + `. Còn ${money(payableVnd)}. ${summary}.` +
  (coffee ? ` Tăng 2: ${coffee.title}, đang mở cùng quận.` : ' Tăng 2: chọn quán sau nhé.') +
  ' Tính nhanh trên jayt43.com.';
 if (!copyGate(shareText)) throw Error('BILL_COPY_GATE');
 return {totalVnd: bill.totalVnd, discountVnd, payableVnd, shares, label: 'tiềm năng', shareText,
  couponId: coupon?.id ?? null, coffeeId: coffee?.id ?? null,
  voucherReason: coupon ? null : 'NO_VERIFIED_ELIGIBLE_GROUP_VOUCHER',
  coffeeReason: coffee ? null : 'NO_VERIFIED_OPEN_SAME_DISTRICT_COFFEE',
  actions: [coupon, coffee].filter(Boolean).map(row => ({itemId: row.id, goPath: row.goPath, sourceGoPath: row.source.goPath}))};
}

module.exports = {computeReturnDiff, rankShelvesByLocalPrefs, recordPotentialSaving, calculateBillSplit,
 ...require('./post-click-retention.mjs')};
