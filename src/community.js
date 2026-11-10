import {eligibleTraffic} from '../lib/traffic.mjs';
import {COMMUNITY_WRITE} from '../lib/community.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';

export async function recordCommunity(request, env, {couponId, type, now = Date.now()} = {}) {
 if (!env?.JAYT_DATA_DB || env.TRAFFIC_DISABLED === '1' || !eligibleTraffic(request) ||
  !['copy_code', 'go'].includes(type) || typeof couponId !== 'string') return;
 // Retention also runs while the display gate is null.
 await env.JAYT_DATA_DB.prepare('DELETE FROM community_events WHERE observed_at <= ?')
  .bind(new Date(now - 86400000).toISOString()).run();
 await env.JAYT_DATA_DB.prepare(COMMUNITY_WRITE).bind(couponId, type, new Date(now).toISOString()).run();
}
export async function communityFetch(request, env, {now = Date.now()} = {}) {
 const url = new URL(request.url), reply = status => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});
 if (url.pathname !== '/studio-api/copy-code') return null;
 if (request.method !== 'POST') return reply(405);
 if (request.headers.get('Origin') !== url.origin || Number(request.headers.get('Content-Length') ?? 0) > 512) return reply(403);
 if (!env?.JAYT_DATA_DB || env.TRAFFIC_DISABLED === '1') return reply(503);
 let body;
 try { const raw = await request.text(); if (raw.length > 512) return reply(413); body = JSON.parse(raw); } catch { return reply(400); }
 if (!body || Object.keys(body).length !== 1 || typeof body.couponId !== 'string' || body.couponId.length > 250) return reply(400);
 try {
  const row = await env.JAYT_DATA_DB.prepare(SNAPSHOT_READ).first();
  const {snapshot} = JSON.parse(row.payload);
  const item = !snapshot.fixtureOnly && snapshot.shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items)
   .find(item => item.id === body.couponId && item.code && item.status === 'AVAILABLE' &&
    Date.parse(item.source?.checkedAt) <= now && Date.parse(item.expiresAt) > now);
  if (!item) return reply(409);
  await recordCommunity(request, env, {couponId: item.id, type: 'copy_code', now});
  return reply(204);
 } catch { return reply(503); }
}
