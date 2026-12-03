import {mkdir, readFile, writeFile, rename, rm} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {optimizeCoupons, couponScopeKey, BASKETS, PLATFORMS} from '../lib/coupon-basket-optimizer.mjs';
import {bestCouponForBasket} from '../lib/coupon-benefits.mjs';
import {discountAmount} from '../lib/coupon-matcher.mjs';

export function validateOptimizedCoupons(result) {
 const need = ok => { if (!ok) throw Error('OPTIMIZER_GATE_FAILED'); };
 need(result?.gate === 'PASS' && result.schema === 'jayt-coupons-optimized-v1' && Number.isFinite(Date.parse(result.generatedAt)) &&
  typeof result.fixtureOnly === 'boolean' && Array.isArray(result.coupons) && Array.isArray(result.recheckQueue));
 const identity = row => JSON.stringify([row.platform, row.id, row.code]);
 const coupons = new Map(result.coupons.map(row => [identity(row), row]));
 const quarantined = new Set(result.recheckQueue.map(identity));
 const quarantinedScopes = new Set(result.recheckQueue.map(couponScopeKey).filter(Boolean));
 need(coupons.size === result.coupons.length);
 const checkEntry = (entry, amount, platform) => {
  const row = coupons.get(identity(entry.coupon));
  need(row && JSON.stringify(entry.coupon) === JSON.stringify(row) && !quarantined.has(identity(row)) && !quarantinedScopes.has(couponScopeKey(row)) &&
   row.optimizerStatus === 'CANDIDATE' && row.platform === platform && row.scope === 'toan_san' &&
   row.classification?.all_categories === true && row.classification.new_customer_only === false &&
   Number.isSafeInteger(row.classification.minimum_spend) && row.classification.minimum_spend >= 0 &&
   (result.fixtureOnly || row.fixtureOnly !== true && row.publication !== 'HELD_FIXTURE'));
  need(Number.isSafeInteger(entry.discount_vnd) && entry.discount_vnd > 0 &&
   discountAmount(row.classification, amount) === entry.discount_vnd);
  const expected = bestCouponForBasket({amount, coupons: [row], now: Date.parse(result.generatedAt)}, platform);
  need(expected.coupon && expected.discount_vnd === entry.discount_vnd);
 };
 for (const row of result.coupons) need(row.freeshipHighlight === (row.classification?.freeship === true || row.classification?.kind === 'FREESHIP'));
 need(Object.keys(result.bestCouponByBasket).length === BASKETS.length);
 for (const amount of BASKETS) {
  need(Object.keys(result.bestCouponByBasket[amount] ?? {}).length === PLATFORMS.length);
  for (const platform of PLATFORMS) {
   const cell = result.bestCouponByBasket[amount]?.[platform];
   need(cell && Array.isArray(cell.ranking) && Array.isArray(cell.backupCoupons));
   const checked = new Set(), checkedCodes = new Set();
   for (const [index, entry] of cell.ranking.entries()) {
    checkEntry(entry, amount, platform);
    need(!entry.coupon.payment_method);
    const id = identity(entry.coupon);
    need(coupons.has(id) && !quarantined.has(id) && !checked.has(id) && !checkedCodes.has(couponScopeKey(entry.coupon)) && entry.coupon.platform === platform &&
     Number.isSafeInteger(entry.discount_vnd) && entry.discount_vnd > 0 && entry.discount_vnd <= amount &&
     (index === 0 || cell.ranking[index - 1].discount_vnd >= entry.discount_vnd));
    checked.add(id); checkedCodes.add(couponScopeKey(entry.coupon));
   }
   need(JSON.stringify(cell.coupon) === JSON.stringify(cell.ranking[0]?.coupon ?? null) && cell.discount_vnd === (cell.ranking[0]?.discount_vnd ?? 0));
   need(JSON.stringify(cell.backupCoupons) === JSON.stringify(cell.ranking.slice(1, 4)));
   if (cell.paymentPromo) {
    checkEntry(cell.paymentPromo, amount - cell.discount_vnd, platform);
    need(['VNPAY', 'MOMO', 'ZALOPAY'].includes(String(cell.paymentPromo.coupon.payment_method).toUpperCase()));
    need(cell.coupon && couponScopeKey(cell.coupon) !== couponScopeKey(cell.paymentPromo.coupon) && coupons.has(identity(cell.paymentPromo.coupon)) && !quarantined.has(identity(cell.paymentPromo.coupon)) &&
    cell.paymentPromo.coupon.platform === platform && cell.paymentPromo.coupon.stackable_with_platform_coupon === true &&
    cell.paymentPromo.coupon.stackability_source_url === cell.paymentPromo.coupon.source_url &&
    cell.paymentPromo.coupon.classification.minimum_spend <= amount - cell.discount_vnd);
   }
  }
 }
 return true;
}

// 03/12 TĐH (dữ liệu không bao giờ tệ hơn): feed mã lỗi API giữa lượt (snapshot-local 19:37) làm tệp 3.485 mã bị ghi đè còn 45,
// kệ mã Shopee 150 -> 55. Bản mới rơi dưới 1/2 bản cũ còn tươi (<= 72 giờ, >= 100 mã) thì giữ bản cũ.
export function keepPreviousOptimized(prev, next, now = Date.now()) {
 const a = Array.isArray(prev?.coupons) ? prev.coupons.length : 0, b = Array.isArray(next?.coupons) ? next.coupons.length : 0;
 const age = now - Date.parse(prev?.generatedAt);
 return a >= 100 && b < a / 2 && Number.isFinite(age) && age >= 0 && age <= 72 * 3600000;
}
export async function writeOptimizedCoupons(result, outputFile = 'state/out/coupons-optimized.json', {now = Date.now()} = {}) {
 validateOptimizedCoupons(result);
 if (process.env.JAYT_ALLOW_COUPON_DROP !== '1') {
  let prev = null; try { prev = JSON.parse((await readFile(outputFile, 'utf8')).replace(/^﻿/, '')); } catch {}
  if (keepPreviousOptimized(prev, result, now)) { console.error(`OPTIMIZED_COUPONS_HELD ${result.coupons.length} < 1/2 of ${prev.coupons.length} (giữ bản ${prev.generatedAt})`); return result; }
 }
 await mkdir(dirname(outputFile), {recursive: true});
 const temporary = outputFile + '.' + randomUUID() + '.tmp';
 try {
  await writeFile(temporary, JSON.stringify(result, null, 1) + '\n', {flag: 'wx'});
  await rename(temporary, outputFile);
 } finally { await rm(temporary, {force: true}); }
 return result;
}

export async function runCouponOptimizer({input, inputFile = 'state/coupon-multi.status.json', eventsFile = 'state/inbox/coupon-votes.json', outputFile, now = Date.now()} = {}) {
 input ??= JSON.parse(await readFile(inputFile, 'utf8'));
 let events = input.events ?? [], recheckQueue = input.recheckQueue ?? [];
 try { events = JSON.parse(await readFile(eventsFile, 'utf8')).events; if (!Array.isArray(events)) throw Error('OPTIMIZER_EVENTS_INVALID'); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 try { recheckQueue = JSON.parse(await readFile(outputFile ?? 'state/out/coupons-optimized.json', 'utf8')).recheckQueue; if (!Array.isArray(recheckQueue)) throw Error('OPTIMIZER_RECHECKS_INVALID'); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 return writeOptimizedCoupons(optimizeCoupons({...input, events, recheckQueue}, {now}), outputFile);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { await runCouponOptimizer(); console.log('COUPON_OPTIMIZER_PASS'); }
 catch { console.error('COUPON_OPTIMIZER_FAILED'); process.exitCode = 1; }
}
