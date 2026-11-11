import {eligibleTraffic, trafficDay, trafficSource, trafficDevice, trafficPlatform} from '../lib/traffic.mjs';
import {communityFetch} from './community.js';
import {copyMetricsFetch} from './copy-metrics.js';

export async function trafficItem(id, platform = 'partner') {
 const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([trafficPlatform(platform), String(id)])));
 return Array.from(new Uint8Array(hash).slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function recordTraffic(request, env, {kind, platform = 'site', id = 'page', now = Date.now(), source} = {}) {
 if (env?.TRAFFIC_DISABLED === '1' || !env?.JAYT_DATA_DB || !eligibleTraffic(request)) return;
 const url = new URL(request.url), db = env.JAYT_DATA_DB;
 const item = kind === 'view' ? 'page' : await trafficItem(id, platform);
 // All bind values are server-generated identities or fixed coarse categories.
 await db.prepare(`INSERT INTO traffic_daily (day, kind, platform, item, source, device, total)
 SELECT ?, ?, ?, ?, ?, ?, 1 FROM traffic_control WHERE id = 1 AND enabled = 1
 ON CONFLICT (day, kind, platform, item, source, device) DO UPDATE SET total = total + 1`)
  .bind(trafficDay(now), kind, kind === 'view' ? 'site' : trafficPlatform(platform), item,
   source ?? trafficSource(request.headers.get('Referer'), url.origin), trafficDevice(request.headers.get('User-Agent') ?? '')).run();
}
export function queueTraffic(request, env, ctx, event) {
 const task = recordTraffic(request, env, event).catch(() => {
  // Fixed code only; never serialize request headers, error messages or bodies.
  console.warn('TRAFFIC_WRITE_UNAVAILABLE');
 });
 if (ctx?.waitUntil) { ctx.waitUntil(task); return; }
 return task;
}
export async function trafficFetch(request, env) {
 const copy = await copyMetricsFetch(request, env);
 if (copy) return copy;
 const community = await communityFetch(request, env);
 if (community) return community;
 if (new URL(request.url).pathname !== '/studio-api/view') return null;
 const headers = {'Cache-Control': 'no-store'};
 if (request.method !== 'POST') return new Response(null, {status: 405, headers});
 // Cross-site submissions and arbitrary payloads never become persisted fields.
 if (request.headers.get('Origin') !== new URL(request.url).origin ||
  Number(request.headers.get('Content-Length') ?? 0) > 200) return new Response(null, {status: 403, headers});
 let body;
 try { const raw = await request.text(); if (raw.length > 200) throw Error(); body = JSON.parse(raw); }
 catch { return new Response(null, {status: 400, headers}); }
 const source = ['direct', 'internal', 'search', 'social', 'other'].includes(body?.source) ? body.source : 'other';
 try {
  await recordTraffic(request, env, {kind: 'view', source});
  return new Response(null, {status: 204, headers});
 } catch { return new Response(null, {status: 503, headers}); }
}
