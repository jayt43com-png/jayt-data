import {collect} from './accesstrade.js';
import {normalize} from './normalize.js';
import {saveFailure, saveSnapshot} from './fuse.js';
import {runTikiPrices} from './tiki.js';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {discoveryFetch} from './discovery.js';
import {snapshotFetch} from './snapshot.js';
import {trafficFetch} from './traffic.js';
import {resolverFetch} from './resolver.js';
import {couponVotesFetch} from './coupon-votes.js';
import {couponSurvivalFetch} from './coupon-survival.js';
import {resolverFetch as legacyResolverFetch} from './resolve.js';
import {runSavedPriceAlerts, savedPushFetch} from './saved-price-alerts.js';
import {policyFetch} from './policies.js';

export async function runAllScheduled(env, options = {}) {
 // Independent pipelines: a voucher failure cannot suppress Tiki collection.
 const coupons = await Promise.allSettled([runScheduled(env, options)]);
 const prices = await Promise.allSettled([runTikiPrices(env, options)]);
 const alerts = await runSavedPriceAlerts(env, {now: (options.now ?? Date.now)()});
 const failures = [...coupons, ...prices].filter(result => result.status === 'rejected');
 if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'SCHEDULED_STORAGE_FAILED');
 return {coupons:coupons[0], prices:prices[0], alerts};
}

export async function runScheduled(env, options = {}) {
 const now = options.now || Date.now;
 const startedAt = new Date(now()).toISOString();
 let payload;
 try {
  const batch = await collect(env, options);
  ({payload} = await normalize(batch, now()));
  const guard = guardFeed(payload.records, {now: now()});
  if (guard.status === 'HELD') {
   const held = new Set(guard.held.map(row => row.index));
   payload.records = payload.records.filter((_row, index) => !held.has(index));
   payload.counts.COPY_CODE = payload.records.length;
   payload.guard = guard;
   if (!payload.records.length) return {status: 'HELD', reason: 'AFFILIATE_AND_TRUTH_GUARD', guard, records: 0, writes: 0};
  }
 } catch (error) {
  // Only our own fixed codes are kept; anything else could echo provider text.
  const code = /^[A-Z][A-Z0-9_]{2,59}$/.test(error?.message || '') ? error.message : 'UNEXPECTED';
  return saveFailure(env.JAYT_DATA_DB, startedAt, new Date(now()).toISOString(), code);
 }
 return saveSnapshot(env.JAYT_DATA_DB, payload, startedAt, new Date(now()).toISOString());
}

export default {
 scheduled(_event, env, ctx) {
  // Constitution (11/11): no extra cron: alerts run inside the existing two daily runs, which keeps D1 reads inside the daily budget.
  ctx.waitUntil(runAllScheduled(env));
 },
 async fetch(request, env, ctx) {
  if (request) {
   const policy = policyFetch(request);
   if (policy) return policy;
   const savedPush = await savedPushFetch(request, env);
   if (savedPush) return savedPush;
   if (new URL(request.url).pathname.startsWith('/go/resolve-')) {
    const legacy = await legacyResolverFetch(request, env || {}, {ctx});
    if (legacy) return legacy;
   }
   const couponVote = await couponVotesFetch(request, env);
   if (couponVote) return couponVote;
   const survival = await couponSurvivalFetch(request, {db: env?.JAYT_DATA_DB});
   if (survival) return survival;
   const resolver = await resolverFetch(request, env || {}, {ctx});
   if (resolver) return resolver;
   const traffic = await trafficFetch(request, env);
   if (traffic) return traffic;
   const snapshot = await snapshotFetch(request, {db: env?.JAYT_DATA_DB, env, ctx, resolverEnabled: String(env?.STUDIO_RESOLVER_ENABLED ?? 'true') !== 'false'});
   if (snapshot) return snapshot;
   const discovery = await discoveryFetch(request, env || {}, {ctx});
   if (discovery) return discovery;
  }
  return new Response('Not found', {status:404, headers:{'Cache-Control':'no-store', 'Content-Type':'text/plain; charset=utf-8'}});
 }
};
