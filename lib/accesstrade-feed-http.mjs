import {setTimeout as wait} from 'node:timers/promises';

// The cloud transport also retains a 60-second cooldown when AT omits the header.
const MAX_WAIT_MS = 120000, WAIT_BUDGET_MS = 180000, MAX_ATTEMPTS = 4;
export async function fetchPriceFeed(url, options, {fetchImpl, now = Date.now,
 sleep = ms => wait(ms, undefined, {signal: options.signal})} = {}) {
 let waited = 0;
 for (let attempt = 1; ; attempt++) {
  options.signal?.throwIfAborted();
  const response = await fetchImpl(url, options);
  if (response.status !== 429) return response;
  const header = response.headers.get('retry-after')?.trim();
  const fallback = Math.min(MAX_WAIT_MS, 60000 * 2 ** (attempt - 1));
  const isNumeric = /^\d+(?:\.\d+)?$/.test(header ?? '');
  const numeric = isNumeric ? Number(header) * 1000 : NaN;
  const date = /^[A-Za-z]{3}, /.test(header ?? '') ? Date.parse(header) - now() : NaN;
  const requested = isNumeric ? numeric : Number.isFinite(date) ? Math.max(0, date) : fallback;
  const delay = Math.max(1000, requested);
  try { await response.body?.cancel(); } catch {}
  // A long partner window is never truncated into an early retry.
  if (attempt >= MAX_ATTEMPTS || delay > MAX_WAIT_MS || waited + delay > WAIT_BUDGET_MS)
   throw Object.assign(Error('FEED_RATE_LIMITED'), {http_status: 429});
  waited += delay;
  await sleep(delay, options.signal);
 }
}
