import {eligibleTraffic, trafficDay} from '../lib/traffic.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';

const kinds = ['copy_view', 'copy_tap', 'go'];
const tones = ['neutral', 'friendly', 'concise'];
const contexts = ['home', 'product', 'voucher', 'saved', 'shelf'];
const reply = status => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});

export async function copyMetricsFetch(request, env, {now = Date.now()} = {}) {
 const url = new URL(request.url);
 if (url.pathname !== '/studio-api/copy-event') return null;
 if (request.method !== 'POST') return reply(405);
 if (request.headers.get('Origin') !== url.origin) return reply(403);
 if (env?.TRAFFIC_DISABLED === '1' || env?.COPY_METRICS_DISABLED === '1' || !env?.JAYT_DATA_DB) return reply(503);
 if (!eligibleTraffic(request)) return reply(204);
 // A random, session-only nonce is used solely for the short-lived rate gate.
 // Never accept a login, device identifier, IP address or cookie as this nonce.
 const session = request.headers.get('X-Copy-Session');
 if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(session ?? '')) return reply(400);
 if (Number(request.headers.get('Content-Length') ?? 0) > 1024) return reply(413);
 let body;
 try {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 1024) return reply(413);
  body = JSON.parse(raw);
 } catch { return reply(400); }
 if (!body || !kinds.includes(body.type) || !tones.includes(body.tone) || !contexts.includes(body.context) ||
  typeof body.copy_id !== 'string' || body.copy_id.length > 250) return reply(400);
 try {
  const db = env.JAYT_DATA_DB, row = await db.prepare(SNAPSHOT_READ).first();
  const {snapshot} = JSON.parse(row?.payload ?? 'null');
  const entries = [...(snapshot.copy?.tips ?? []), ...Object.values(snapshot.copy?.blockLeads ?? {})];
  if (snapshot.fixtureOnly || !entries.some(entry => entry?.id === body.copy_id &&
   Date.parse(entry.checkedAt) <= now && Date.parse(entry.expiresAt) > now)) return reply(409);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(session.toLowerCase()));
  const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  // D1 batch is a transaction. The second statement sees the first statement's
  // changes(), so a concurrent or repeated request cannot increment a counter.
  await db.batch([
   db.prepare('DELETE FROM copy_rate WHERE expires_ms <= ?').bind(now),
   db.prepare(`INSERT INTO copy_rate (session_hash, expires_ms) SELECT ?, ?
    WHERE (SELECT COUNT(*) FROM copy_rate) < 100000
    ON CONFLICT (session_hash) DO NOTHING`).bind(key, now + 30000),
   db.prepare(`INSERT INTO copy_daily (day, kind, copy_id, tone, context, total)
    SELECT ?, ?, ?, ?, ?, 1 WHERE changes() = 1
     AND EXISTS (SELECT 1 FROM traffic_control WHERE id = 1 AND enabled = 1)
    ON CONFLICT (day, kind, copy_id, tone, context) DO UPDATE SET total = total + 1`)
    .bind(trafficDay(now), body.type, body.copy_id, body.tone, body.context)
  ]);
  return reply(204);
 } catch { return reply(503); }
}
