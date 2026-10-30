import {collect} from './accesstrade.js';
import {normalize} from './normalize.js';
import {saveFailure, saveSnapshot} from './fuse.js';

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
  ctx.waitUntil(runScheduled(env));
 },
 fetch() {
  return new Response('Not found', {status:404, headers:{'Cache-Control':'no-store', 'Content-Type':'text/plain; charset=utf-8'}});
 }
};
