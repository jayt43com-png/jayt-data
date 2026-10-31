import {collect} from './accesstrade.js';
import {normalize} from './normalize.js';
import {saveFailure, saveSnapshot} from './fuse.js';
import {runTikiPrices} from './tiki.js';

export async function runAllScheduled(env, options = {}) {
 // Independent pipelines: a voucher failure cannot suppress Tiki collection.
 const coupons = await Promise.allSettled([runScheduled(env, options)]);
 const prices = await Promise.allSettled([runTikiPrices(env, options)]);
 const failures = [...coupons, ...prices].filter(result => result.status === 'rejected');
 if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'SCHEDULED_STORAGE_FAILED');
 return {coupons:coupons[0], prices:prices[0]};
}

export async function runScheduled(env, options = {}) {
 const now = options.now || Date.now;
 const startedAt = new Date(now()).toISOString();
 let payload;
 try {
  const batch = await collect(env, options);
  ({payload} = await normalize(batch, now()));
 } catch (error) {
  // Only our own fixed codes are kept; anything else could echo provider text.
  const code = /^[A-Z][A-Z0-9_]{2,59}$/.test(error?.message || '') ? error.message : 'UNEXPECTED';
  return saveFailure(env.JAYT_DATA_DB, startedAt, new Date(now()).toISOString(), code);
 }
 return saveSnapshot(env.JAYT_DATA_DB, payload, startedAt, new Date(now()).toISOString());
}

export default {
 scheduled(_event, env, ctx) {
  ctx.waitUntil(runAllScheduled(env));
 },
 fetch() {
  return new Response('Not found', {status:404, headers:{'Cache-Control':'no-store', 'Content-Type':'text/plain; charset=utf-8'}});
 }
};
