import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {COUPON_VOTE_WRITE, VOTE_TYPES} from '../lib/coupon-votes.mjs';
import {PLATFORMS} from '../lib/coupon-basket-optimizer.mjs';

const reply = status => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});
export async function couponVotesFetch(request, env, {now = Date.now()} = {}) {
 const url = new URL(request.url);
 if (url.pathname !== '/studio-api/coupon-vote') return null;
 if (request.method !== 'POST') return reply(405);
 if (request.headers.get('Origin') !== url.origin || Number(request.headers.get('Content-Length') ?? 0) > 512) return reply(403);
 if (env?.COUPON_VOTES_DISABLED === '1' || !env?.JAYT_DATA_DB) return reply(503);
 let body;
 try {
  const raw = await request.text();
  if (raw.length > 512) return reply(413);
  body = JSON.parse(raw);
 } catch { return reply(400); }
 // eventId is an idempotency key for one vote, never a persistent visitor key.
 if (!body || Object.keys(body).some(key => !['eventId', 'couponId', 'type'].includes(key)) ||
  !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.eventId ?? '') ||
  typeof body.couponId !== 'string' || body.couponId.length > 250 || !VOTE_TYPES.includes(body.type)) return reply(400);
 try {
  const db = env.JAYT_DATA_DB, row = await db.prepare(SNAPSHOT_READ).first();
  const {snapshot} = JSON.parse(row.payload);
  if (snapshot.fixtureOnly) return reply(409);
  const item = snapshot.shelves.filter(shelf => shelf.id.startsWith('vouchers-')).flatMap(shelf => shelf.items)
   .find(item => item.id === body.couponId && item.status === 'AVAILABLE' && PLATFORMS.includes(item.platform) &&
    Date.parse(item.source?.checkedAt) <= now && Date.parse(item.expiresAt) > now);
  if (!item || !item.code || !item.id.startsWith(item.platform + ':')) return reply(409);
  await db.prepare(COUPON_VOTE_WRITE).bind(body.eventId.toLowerCase(), item.id.slice(item.platform.length + 1),
   item.platform, body.type, new Date(now).toISOString()).run();
  return reply(204);
 } catch { return reply(503); }
}
