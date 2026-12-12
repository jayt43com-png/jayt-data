const HOME = 'https://jayt43.com/';
const COMMERCE = 'https://jayt43.com/studio-api/studio/commerce';
const MONITOR = 'jayt43.com';
const TIMEOUT_MS = 10000;
const MAX_BYTES = 2 * 1024 * 1024;
const RUN_MAX_AGE = 14 * 3600000;
const DEAL_MAX_AGE = 3 * 86400000;
// 12/12 M1 (TĐH): gói khách đọc cũ > 3 giờ hoặc một sàn 0 món là LỖI (trước đó báo tốt khi gói cũ 14 giờ, Lazada + TikTok = 0).
const SNAPSHOT_MAX_AGE = 3 * 3600000;
const PLATFORMS = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];
const iso = time => new Date(time).toISOString();

function requireHealth(condition, code) {
 if (!condition) throw Error(code);
}

// Bound the whole request, including a stalled body. Never persist response
// text or transport exceptions: Telegram errors may contain the bot token.
async function request(url, options, fetchImpl, consume) {
 const controller = new AbortController();
 let response, rejectTimeout;
 const timeout = new Promise((_resolve, reject) => { rejectTimeout = reject; });
 const timer = setTimeout(() => { controller.abort(); rejectTimeout(Error('HEALTH_TIMEOUT')); }, TIMEOUT_MS);
 const work = async () => {
  response = await fetchImpl(url, {...options, redirect:'manual', cache:'no-store', signal:controller.signal});
  if (controller.signal.aborted) void response.body?.cancel().catch(() => {});
  controller.signal.throwIfAborted();
  requireHealth(response.status === 200, 'HEALTH_HTTP');
  return consume(response, controller.signal);
 };
 try {
  return await Promise.race([work(), timeout]);
 } finally {
  clearTimeout(timer);
  controller.abort();
  void response?.body?.cancel().catch(() => {});
 }
}

async function readBody(response, signal) {
 requireHealth(Number(response.headers.get('content-length')) <= MAX_BYTES, 'HEALTH_TOO_LARGE');
 const reader = response.body?.getReader();
 requireHealth(reader, 'HEALTH_BODY_MISSING');
 const abort = () => { void reader.cancel().catch(() => {}); };
 signal.addEventListener('abort', abort, {once:true});
 const decoder = new TextDecoder('utf-8', {fatal:true});
 let bytes = 0, text = '';
 try {
  while (true) {
   const {value, done} = await reader.read();
   signal.throwIfAborted();
   if (done) break;
   bytes += value.byteLength;
   requireHealth(bytes <= MAX_BYTES, 'HEALTH_TOO_LARGE');
   text += decoder.decode(value, {stream:true});
  }
  return text + decoder.decode();
 } finally {
  signal.removeEventListener('abort', abort);
  void reader.cancel().catch(() => {});
  reader.releaseLock();
 }
}

function fresh(value, now, maxAge) {
 const time = typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
 return Number.isFinite(time) && time <= now && now - time <= maxAge;
}

async function inspect(env, fetchImpl, now) {
 let perPlatform = null;
 const commerceOnce = () => request(COMMERCE, {method:'GET', headers:{Accept:'application/json'}}, fetchImpl, async (response, signal) => {
    requireHealth(/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || ''), 'HEALTH_CONTENT_TYPE');
    const snapshot = JSON.parse(await readBody(response, signal));
    requireHealth(snapshot?.schema === 'jayt-studio-commerce-snapshot-v1', 'HEALTH_COMMERCE_SCHEMA');
    // 11/12 M3 (TĐH P0): catalog.items là kệ duyệt tay cũ (0 món từ khi chuyển sang deal sống); khách thấy liveDeals.
    // Ngưỡng giữ nguyên 100 món, đếm món khách thấy = catalog.items + liveDeals.
    const items = snapshot.catalog?.items, live = snapshot.liveDeals;
    requireHealth(Array.isArray(items) || Array.isArray(live), 'HEALTH_COMMERCE_SHAPE');
    perPlatform = Object.fromEntries(PLATFORMS.map(name => [name, 0]));
    for (const deal of [...(Array.isArray(items) ? items : []), ...(Array.isArray(live) ? live : [])]) {
     const name = PLATFORMS.find(item => item.toLowerCase() === String(deal?.platform ?? '').toLowerCase());
     if (name) perPlatform[name]++;
    }
    const total = (Array.isArray(items) ? items.length : 0) + (Array.isArray(live) ? live.length : 0);
    if (total < 100) throw Object.assign(Error('HEALTH_COMMERCE_TOO_FEW'), {observed:{items:total, catalog:Array.isArray(items) ? items.length : null, liveDeals:Array.isArray(live) ? live.length : null, colo:String(response.headers.get('cf-ray') || '').split('-')[1] || null, asOf:typeof snapshot.asOf === 'string' ? snapshot.asOf.slice(0, 24) : null, hidden:Number(snapshot.report?.freshness?.deals?.hidden) || 0}}); // 11/12 M3: ghi so that khi thieu
    return {items:total};
 });
 let commerceRun;
 // Một lần đọc dùng chung cho hai phép kiểm; thử lại khi thiếu món hoặc có sàn 0 món (trạm xa), tối đa 3 lần cách 3 giây.
 const commerce = () => commerceRun ??= (async () => {
  for (let lan = 0; ; lan++) {
   try {
    const result = await commerceOnce();
    if (lan >= 2 || PLATFORMS.every(name => perPlatform[name] > 0)) return result;
   } catch (e) { if (e?.message !== 'HEALTH_COMMERCE_TOO_FEW' || lan >= 2) throw e; }
   await new Promise(r => setTimeout(r, 3000));
  }
 })();
 const checks = [
  ['home', 'Trang chủ', async () => {
   await request(HOME, {method:'GET', headers:{Accept:'text/html'}}, fetchImpl, async (response, signal) => {
    requireHealth(/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') || ''), 'HEALTH_CONTENT_TYPE');
    requireHealth((await readBody(response, signal)).trim().length > 0, 'HEALTH_BODY_MISSING');
   });
  }],
  ['commerce', 'Danh sách món', async () => {
   // 11/12 M3: trạm Cloudflare xa (PRG) có lúc chỉ nhận 24 món trong khi trạm khác 800 -> thử lại tối đa 3 lần cách 3 giây; ngưỡng 100 giữ nguyên.
   return commerce();
  }],
  ['platforms', 'Đủ 5 sàn', async () => {
   await commerce().catch(() => {});
   requireHealth(perPlatform, 'HEALTH_PLATFORM_UNKNOWN');
   const zero = PLATFORMS.filter(name => !perPlatform[name]);
   if (zero.length) throw Object.assign(Error('HEALTH_PLATFORM_ZERO'), {observed:{per_platform:perPlatform, note:'0 món: ' + zero.join(', ')}});
   return {per_platform:perPlatform};
  }],
  ['snapshot', 'Gói khách đọc', async () => {
   const row = await env.JAYT_DATA_DB.prepare('SELECT generated_at FROM site_snapshot_current WHERE id = 1').first();
   requireHealth(row, 'HEALTH_SNAPSHOT_MISSING');
   const age = now() - Date.parse(row.generated_at);
   if (!fresh(row.generated_at, now(), SNAPSHOT_MAX_AGE)) throw Object.assign(Error('HEALTH_SNAPSHOT_STALE'), {observed:{generated_at:String(row.generated_at).slice(0, 24), note:Number.isFinite(age) ? 'cũ ' + (age / 3600000).toFixed(1) + ' giờ' : 'giờ không đọc được'}});
   return {generated_at:row.generated_at};
  }],
  ['data_runs', 'Lượt dữ liệu', async () => {
   // 11/12 M3: một lượt HELD (AccessTrade treo) không làm mất mã đang hiện - khách vẫn thấy bản PUBLISHED gần nhất.
   // LỖI khi 3 lượt liền không đăng, hoặc bản đăng gần nhất cũ quá 14 giờ (RUN_MAX_AGE giữ nguyên).
   const row = await env.JAYT_DATA_DB.prepare("SELECT (SELECT count(*) FROM (SELECT id FROM data_runs ORDER BY id DESC LIMIT 3)) AS n, (SELECT count(*) FROM (SELECT status FROM data_runs ORDER BY id DESC LIMIT 3) WHERE status = 'PUBLISHED') AS pub, (SELECT finished_at FROM data_runs WHERE status = 'PUBLISHED' ORDER BY id DESC LIMIT 1) AS finished_at").first();
   requireHealth(row && row.n > 0, 'HEALTH_DATA_RUN_MISSING');
   requireHealth(row.finished_at && (row.n < 3 || row.pub > 0), 'HEALTH_DATA_RUN_NOT_PUBLISHED');
   requireHealth(fresh(row.finished_at, now(), RUN_MAX_AGE), 'HEALTH_DATA_RUN_STALE');
   return {finished_at:row.finished_at};
  }],
  ['deal_feed', 'Nguồn deal', async () => {
   const row = await env.JAYT_DATA_DB.prepare('SELECT observed_at, source_updated_at FROM deal_feed ORDER BY observed_at DESC LIMIT 1').first();
   requireHealth(row, 'HEALTH_DEAL_FEED_MISSING');
   const checkedAt = now();
   requireHealth(fresh(row.observed_at, checkedAt, DEAL_MAX_AGE) && fresh(row.source_updated_at, checkedAt, DEAL_MAX_AGE), 'HEALTH_DEAL_FEED_STALE');
   return {observed_at:row.observed_at, source_updated_at:row.source_updated_at};
  }]
 ];
 const results = await Promise.allSettled(checks.map(([, , check]) => check()));
 return results.map((result, index) => {
  const [id, label] = checks[index];
  if (result.status === 'fulfilled') return {id, label, ok:true, ...result.value};
  const message = result.reason?.message || '';
  const code = /^(?:HEALTH_(?:TIMEOUT|HTTP|TOO_LARGE|BODY_MISSING|CONTENT_TYPE|COMMERCE_(?:SCHEMA|SHAPE|TOO_FEW)|DATA_RUN_(?:MISSING|NOT_PUBLISHED|STALE)|DEAL_FEED_(?:MISSING|STALE)|SNAPSHOT_(?:MISSING|STALE)|PLATFORM_(?:ZERO|UNKNOWN)))$/.test(message) ? message : 'HEALTH_CHECK_FAILED';
  return {id, label, ok:false, code, ...(result.reason?.observed || {})};
 });
}

async function notify(env, checks, checkedAt, fetchImpl) {
 try {
  const token = env.TELEGRAM_BOT_TOKEN, chat = env.TELEGRAM_CHAT_ID;
  requireHealth(typeof token === 'string' && /^\d+:[A-Za-z0-9_-]+$/.test(token) && typeof chat === 'string' && chat.trim(), 'HEALTH_TELEGRAM_FAILED');
  const failures = checks.filter(check => !check.ok);
  const text = [failures.length ? 'JayT: CẢNH BÁO' : 'JayT: ĐÃ HỒI PHỤC',
   HOME, 'Giờ kiểm: ' + checkedAt,
   ...checks.map(check => check.label + ': ' + (check.ok ? 'ổn' : check.code + (check.note ? ' (' + check.note + ')' : '')))].join('\n');
  await request('https://api.telegram.org/bot' + token + '/sendMessage', {
   method:'POST', headers:{'Content-Type':'application/json'},
   body:JSON.stringify({chat_id:chat, text, disable_web_page_preview:true})
  }, fetchImpl, async (response, signal) => {
   requireHealth(JSON.parse(await readBody(response, signal))?.ok === true, 'HEALTH_TELEGRAM_FAILED');
  });
 } catch {
  throw Error('HEALTH_TELEGRAM_FAILED');
 }
}

export async function runHealth(env, {fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now} = {}) {
 const db = env.JAYT_DATA_DB, token = crypto.randomUUID(), startedAt = now();
 // An atomic lease prevents two overlapping cron invocations sending the same
 // transition. A terminated invocation releases itself after two minutes.
 const previous = await db.prepare(`INSERT INTO health_state (monitor, lease_token, lease_until) VALUES (?, ?, ?)
  ON CONFLICT (monitor) DO UPDATE SET lease_token = excluded.lease_token, lease_until = excluded.lease_until
  WHERE health_state.lease_until <= ? RETURNING *`).bind(MONITOR, token, startedAt + 120000, startedAt).first();
 if (!previous) return {status:'SKIPPED'};
 try {
  const checks = await inspect(env, fetchImpl, now);
  const signature = JSON.stringify(checks.filter(check => !check.ok).map(check => check.id + ':' + check.code));
  const checkedAt = iso(now());
  const saved = await db.prepare('UPDATE health_state SET signature = ?, details = ?, checked_at = ?, lease_until = ? WHERE monitor = ? AND lease_token = ? AND lease_until > ?')
   .bind(signature, JSON.stringify(checks), checkedAt, now() + 120000, MONITOR, token, now()).run();
  if (saved.meta.changes !== 1) return {status:'SKIPPED'};
  const baseline = previous.checked_at === null && signature === '[]';
  const pending = signature !== previous.notified_signature;
  if (pending && !baseline) {
   try {
    await notify(env, checks, checkedAt, fetchImpl);
   } catch {
    await db.prepare('UPDATE health_state SET notification_error = ? WHERE monitor = ? AND lease_token = ?')
     .bind('HEALTH_TELEGRAM_FAILED', MONITOR, token).run();
    throw Error('HEALTH_TELEGRAM_FAILED');
   }
  }
  if (pending) {
   await db.prepare('UPDATE health_state SET notified_signature = ?, notified_at = ?, notification_error = NULL WHERE monitor = ? AND lease_token = ?')
    .bind(signature, baseline ? null : iso(now()), MONITOR, token).run();
  } else if (previous.notification_error) {
   await db.prepare('UPDATE health_state SET notification_error = NULL WHERE monitor = ? AND lease_token = ?').bind(MONITOR, token).run();
  }
  return {status:signature === '[]' ? 'OK' : 'ALERT', notified:pending && !baseline, checks};
 } finally {
  await db.prepare('UPDATE health_state SET lease_token = NULL, lease_until = 0 WHERE monitor = ? AND lease_token = ?').bind(MONITOR, token).run();
 }
}

export default {
 scheduled(_event, env, ctx) {
  // Fixed failure text only; D1/transport errors may contain private details.
  ctx.waitUntil(runHealth(env).catch(() => { throw Error('HEALTH_RUN_FAILED'); }));
 },
 fetch() {
  return new Response('Not found', {status:404, headers:{'Cache-Control':'no-store'}});
 }
};
