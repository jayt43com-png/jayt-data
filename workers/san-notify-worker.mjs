// Cloudflare Worker cho M6 (Săn live) + F6 (Săn ăn uống):
// - Cron mỗi phút (* * * * *): chỉ đọc D1 khi có phiên đạt cổng, tối đa 3 tin/ngày/khách, tối đa 40 subrequest/tick.
// - API: đăng ký nhắc ẩn danh, tắt nhắc 1 chạm, webhook Telegram (/start, /stop, nút tắt nhắc), sức khỏe kênh.

import {
  evaluateWatches,
  evaluateChannelHealth,
  validateWatchInput,
  generateAnonymousId,
  generateUnsubToken,
  generateRandomHex,
} from '../lib/san-notify-core.mjs';
import {
  getVnDateKey,
  buildTelegramReply,
  buildUnsubHtmlPage,
} from '../lib/san-notify-copy.mjs';
import {
  sendWebPush,
  sendTelegramMessage,
  answerTelegramCallback,
  parseTelegramUpdate,
} from '../lib/san-notify-channels.mjs';

export const MAX_DISPATCH_PER_TICK = 40;
const D1_IN_CHUNK_SIZE = 50;
const TG_BIND_TTL_MS = 15 * 60 * 1000;

function chunkArray(arr, size = D1_IN_CHUNK_SIZE) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function parseVapidConfig(env) {
  if (!env?.VAPID_PRIVATE_JWK || !env?.VAPID_SUBJECT) return null;
  try {
    const privateKeyJwk = typeof env.VAPID_PRIVATE_JWK === 'string'
      ? JSON.parse(env.VAPID_PRIVATE_JWK)
      : env.VAPID_PRIVATE_JWK;
    return {
      subject: env.VAPID_SUBJECT,
      publicKey: env.VAPID_PUBLIC_KEY || null,
      privateKeyJwk,
    };
  } catch {
    return null;
  }
}

async function queryChunkedIn(db, buildSql, values, extraBindings = []) {
  const rows = [];
  for (const chunk of chunkArray(values)) {
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => '?').join(', ');
    const sql = buildSql(placeholders);
    const res = await db.prepare(sql).bind(...extraBindings, ...chunk).all();
    if (Array.isArray(res?.results)) rows.push(...res.results);
  }
  return rows;
}

export async function runNotifyTick(env, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const maxDispatch = opts.maxDispatch ?? MAX_DISPATCH_PER_TICK;
  const db = env?.DB;
  if (!db) {
    throw new Error('Thiếu cấu hình D1 binding (env.DB).');
  }

  // Bước 1: đọc các phiên/kèo đạt cổng. Không có phiên đạt cổng -> dừng ngay (0 ghi D1).
  const itemRes = await db
    .prepare(
      'SELECT item_id, muc, brand, title, start_at, expires_at, current_price, median_30d, save_amount, deal_label, area, go_url, in_stock, gate_passed FROM san_item WHERE gate_passed = 1 LIMIT 200',
    )
    .all();
  const items = Array.isArray(itemRes?.results) ? itemRes.results : [];
  if (items.length === 0) {
    return { ok: true, eligibleItems: 0, dueCount: 0, dispatched: 0, failed: 0, skippedNoGate: true };
  }

  // Bước 2: đánh giá sức khỏe 1 giờ gần nhất của từng kênh (> 5% lỗi thì chỉ tắt kênh lỗi).
  const oneHourAgo = nowMs - 60 * 60 * 1000;
  const recentLogRes = await db
    .prepare("SELECT channel, status FROM san_notify_log WHERE created_at >= ? AND status IN ('sent', 'failed')")
    .bind(oneHourAgo)
    .all();
  const health = evaluateChannelHealth(recentLogRes?.results || []);

  const stateRes = await db
    .prepare('SELECT channel, paused, error_rate, sample_size, reason FROM san_channel_state')
    .all();
  const channelState = { webpush: { paused: false }, telegram: { paused: false } };
  for (const row of stateRes?.results || []) {
    if (channelState[row.channel]) {
      channelState[row.channel] = {
        paused: Boolean(row.paused),
        errorRate: row.error_rate,
        sampleSize: row.sample_size,
        reason: row.reason,
      };
    }
  }

  for (const ch of ['webpush', 'telegram']) {
    if (health[ch].shouldPause && !channelState[ch].paused) {
      channelState[ch].paused = true;
      channelState[ch].reason = health[ch].reason;
      await db
        .prepare(
          'UPDATE san_channel_state SET paused = 1, error_rate = ?, sample_size = ?, paused_at = ?, reason = ?, updated_at = ? WHERE channel = ?',
        )
        .bind(health[ch].errorRate, health[ch].total, nowMs, health[ch].reason, nowMs, ch)
        .run();
    }
  }

  // Bước 3: chỉ đọc đăng ký nhắc khớp các item_id đang đạt cổng.
  const itemIds = items.map((i) => i.item_id).filter(Boolean);
  const watches = await queryChunkedIn(
    db,
    (ph) => `SELECT watch_id, device_id, muc, watch_type, item_id, target_price, lead_minutes, channel, unsub_token, status, last_notified_at FROM san_watch WHERE status = 'active' AND item_id IN (${ph})`,
    itemIds,
  );
  if (watches.length === 0) {
    return { ok: true, eligibleItems: items.length, dueCount: 0, dispatched: 0, failed: 0 };
  }

  const deviceIds = [...new Set(watches.map((w) => w.device_id).filter(Boolean))];
  const watchIds = watches.map((w) => w.watch_id).filter(Boolean);
  const vnDate = getVnDateKey(nowMs);

  const dailyRows = await queryChunkedIn(
    db,
    (ph) => `SELECT recipient_key, COUNT(*) AS cnt FROM san_notify_log WHERE vn_date = ? AND status = 'sent' AND recipient_key IN (${ph}) GROUP BY recipient_key`,
    deviceIds,
    [vnDate],
  );
  const dailyCounts = new Map(dailyRows.map((r) => [r.recipient_key, Number(r.cnt || 0)]));

  const lookbackMs = nowMs - 48 * 60 * 60 * 1000;
  const sentRows = await queryChunkedIn(
    db,
    (ph) => `SELECT watch_id, dedup_key FROM san_notify_log WHERE status = 'sent' AND created_at >= ? AND watch_id IN (${ph})`,
    watchIds,
    [lookbackMs],
  );
  const sentLogKeys = new Set(sentRows.map((r) => `${r.watch_id}|${r.dedup_key}`));

  const evalResult = evaluateWatches({
    items,
    watches,
    sentLogKeys,
    dailyCounts,
    channelState,
    nowMs,
    siteOrigin: env.SITE_ORIGIN || 'https://jayt43.com',
  });

  if (evalResult.due.length === 0) {
    return {
      ok: true,
      eligibleItems: evalResult.stats.eligibleItems,
      dueCount: 0,
      dispatched: 0,
      failed: 0,
      skippedCount: evalResult.skipped.length,
    };
  }

  const batch = evalResult.due.slice(0, maxDispatch);
  const batchDeviceIds = [...new Set(batch.map((d) => d.recipientKey))];

  const pushRows = await queryChunkedIn(
    db,
    (ph) => `SELECT sub_id, device_id, endpoint, p256dh, auth FROM san_push_sub WHERE status = 'active' AND device_id IN (${ph})`,
    batchDeviceIds,
  );
  const pushByDevice = new Map();
  for (const row of pushRows) {
    if (!pushByDevice.has(row.device_id)) pushByDevice.set(row.device_id, row);
  }

  const tgRows = await queryChunkedIn(
    db,
    (ph) => `SELECT device_id, chat_id, unsub_token FROM san_tg_link WHERE status = 'active' AND device_id IN (${ph})`,
    batchDeviceIds,
  );
  const tgByDevice = new Map(tgRows.map((r) => [r.device_id, r]));

  const vapid = parseVapidConfig(env);
  let dispatched = 0;
  let failed = 0;

  for (const job of batch) {
    let sendRes = null;

    if (job.channel === 'webpush') {
      const sub = pushByDevice.get(job.recipientKey);
      if (!sub || !vapid) {
        sendRes = {
          ok: false,
          status: 0,
          errorCode: !sub ? 'NO_ACTIVE_PUSH_SUB' : 'VAPID_NOT_CONFIGURED',
          permanentGone: false,
        };
      } else {
        sendRes = await sendWebPush({
          subscription: sub,
          payload: job.copy,
          vapid,
          fetchFn,
        });
        if (sendRes.permanentGone) {
          await db
            .prepare("UPDATE san_push_sub SET status = 'gone', updated_at = ? WHERE sub_id = ?")
            .bind(nowMs, sub.sub_id)
            .run();
        }
      }
    } else if (job.channel === 'telegram') {
      const tg = tgByDevice.get(job.recipientKey);
      if (!tg || !env.TELEGRAM_BOT_TOKEN) {
        sendRes = {
          ok: false,
          status: 0,
          errorCode: !tg ? 'NO_ACTIVE_TG_LINK' : 'TG_TOKEN_NOT_CONFIGURED',
          permanentRevoked: false,
        };
      } else {
        sendRes = await sendTelegramMessage({
          botToken: env.TELEGRAM_BOT_TOKEN,
          chatId: tg.chat_id,
          copy: job.copy,
          unsubToken: job.watch.unsub_token,
          fetchFn,
        });
        if (sendRes.permanentRevoked) {
          await db
            .prepare("UPDATE san_tg_link SET status = 'revoked', updated_at = ? WHERE device_id = ?")
            .bind(nowMs, job.recipientKey)
            .run();
        }
      }
    }

    const logStatus = sendRes?.ok ? 'sent' : 'failed';
    const logId = generateAnonymousId('log');
    await db
      .prepare(
        'INSERT OR IGNORE INTO san_notify_log (log_id, watch_id, recipient_key, channel, muc, item_id, trigger_type, dedup_key, vn_date, status, http_status, error_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        logId,
        job.watch.watch_id,
        job.recipientKey,
        job.channel,
        job.muc,
        job.item.item_id,
        job.triggerType,
        job.dedupKey,
        job.vnDate,
        logStatus,
        sendRes?.status ?? 0,
        sendRes?.errorCode ?? null,
        nowMs,
      )
      .run();

    if (sendRes?.ok) {
      dispatched += 1;
      if (job.triggerType === 'pre_start') {
        await db
          .prepare("UPDATE san_watch SET status = 'sent', last_notified_at = ?, updated_at = ? WHERE watch_id = ?")
          .bind(nowMs, nowMs, job.watch.watch_id)
          .run();
      } else {
        await db
          .prepare('UPDATE san_watch SET last_notified_at = ?, updated_at = ? WHERE watch_id = ?')
          .bind(nowMs, nowMs, job.watch.watch_id)
          .run();
      }
    } else {
      failed += 1;
    }
  }

  return {
    ok: true,
    eligibleItems: evalResult.stats.eligibleItems,
    dueCount: evalResult.due.length,
    deferredCount: Math.max(0, evalResult.due.length - batch.length),
    dispatched,
    failed,
  };
}

async function handleCreateWatch(request, env, nowMs) {
  let body = null;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, errors: ['Nội dung JSON không hợp lệ.'] }, 400);
  }

  const check = validateWatchInput(body);
  if (!check.ok) {
    return jsonResponse({ ok: false, errors: check.errors }, 400);
  }

  const { data } = check;
  const db = env.DB;
  const watchId = generateAnonymousId('w');
  const unsubToken = generateUnsubToken();

  if (data.channel === 'webpush' && data.subscription) {
    const subId = generateAnonymousId('ps');
    await db
      .prepare(
        "INSERT INTO san_push_sub (sub_id, device_id, endpoint, p256dh, auth, status, fail_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET device_id = excluded.device_id, p256dh = excluded.p256dh, auth = excluded.auth, status = 'active', fail_count = 0, updated_at = excluded.updated_at",
      )
      .bind(subId, data.device_id, data.subscription.endpoint, data.subscription.p256dh, data.subscription.auth, nowMs, nowMs)
      .run();
  }

  await db
    .prepare(
      "INSERT INTO san_watch (watch_id, device_id, muc, watch_type, item_id, target_price, lead_minutes, channel, unsub_token, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)",
    )
    .bind(
      watchId,
      data.device_id,
      data.muc,
      data.watch_type,
      data.item_id,
      data.target_price,
      data.lead_minutes,
      data.channel,
      unsubToken,
      nowMs,
      nowMs,
    )
    .run();

  let telegramStartUrl = null;
  if (data.channel === 'telegram') {
    const existingLink = await db
      .prepare("SELECT chat_id FROM san_tg_link WHERE device_id = ? AND status = 'active'")
      .bind(data.device_id)
      .first();
    if (!existingLink) {
      const bindToken = generateRandomHex(12);
      await db
        .prepare('INSERT INTO san_tg_bind_token (bind_token, device_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
        .bind(bindToken, data.device_id, nowMs + TG_BIND_TTL_MS, nowMs)
        .run();
      const botUser = env.TELEGRAM_BOT_USERNAME || 'JayT43Bot';
      telegramStartUrl = `https://t.me/${botUser}?start=${bindToken}`;
    }
  }

  const siteOrigin = String(env.SITE_ORIGIN || 'https://jayt43.com').replace(/\/+$/, '');
  return jsonResponse({
    ok: true,
    watch_id: watchId,
    device_id: data.device_id,
    unsub_url: `${siteOrigin}/api/san/watch/unsub?token=${encodeURIComponent(unsubToken)}`,
    telegram_start_url: telegramStartUrl,
    message: 'Đã bật nhắc ẩn danh. Bạn có thể tắt lại bằng một chạm bất cứ lúc nào.',
  }, 201);
}

async function handleUnsubscribe(request, env, nowMs) {
  const url = new URL(request.url);
  let token = url.searchParams.get('token') || '';
  let scope = url.searchParams.get('scope') || 'one';

  if (request.method === 'POST') {
    try {
      const body = await request.json();
      if (typeof body?.token === 'string') token = body.token.trim();
      if (typeof body?.scope === 'string') scope = body.scope.trim();
    } catch {
      return jsonResponse({ ok: false, error: 'Thiếu mã tắt nhắc hợp lệ.' }, 400);
    }
  }

  if (!token) {
    if (request.method === 'GET') {
      return new Response(buildUnsubHtmlPage(false), {
        status: 400,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return jsonResponse({ ok: false, error: 'Thiếu mã tắt nhắc.' }, 400);
  }

  const db = env.DB;
  let updated = false;

  const watch = await db
    .prepare('SELECT watch_id, device_id FROM san_watch WHERE unsub_token = ?')
    .bind(token)
    .first();

  if (watch) {
    if (scope === 'all') {
      await db
        .prepare("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE device_id = ? AND status = 'active'")
        .bind(nowMs, watch.device_id)
        .run();
    } else {
      await db
        .prepare("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE watch_id = ?")
        .bind(nowMs, watch.watch_id)
        .run();
    }
    updated = true;
  } else {
    const tgLink = await db
      .prepare('SELECT device_id FROM san_tg_link WHERE unsub_token = ?')
      .bind(token)
      .first();
    if (tgLink) {
      await db
        .prepare("UPDATE san_tg_link SET status = 'unsubscribed', updated_at = ? WHERE device_id = ?")
        .bind(nowMs, tgLink.device_id)
        .run();
      await db
        .prepare("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE device_id = ? AND channel = 'telegram' AND status = 'active'")
        .bind(nowMs, tgLink.device_id)
        .run();
      updated = true;
    }
  }

  if (request.method === 'GET') {
    return new Response(buildUnsubHtmlPage(updated), {
      status: updated ? 200 : 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  return jsonResponse({
    ok: updated,
    message: updated
      ? 'Đã tắt nhắc cho thiết bị này. Bạn có thể bật lại bất cứ lúc nào trên jayt43.com/san.'
      : 'Mã tắt nhắc không tồn tại hoặc đã được dùng trước đó.',
  }, updated ? 200 : 404);
}

async function handleTelegramWebhook(request, env, nowMs, fetchFn) {
  if (env.TELEGRAM_WEBHOOK_SECRET) {
    const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!constantTimeEqual(provided, env.TELEGRAM_WEBHOOK_SECRET)) {
      return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
    }
  }

  let update = null;
  try {
    update = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Bad JSON' }, 400);
  }

  const parsed = parseTelegramUpdate(update);
  const db = env.DB;
  const botToken = env.TELEGRAM_BOT_TOKEN;

  if (parsed.type === 'start') {
    if (!parsed.bindToken) {
      if (botToken) {
        await sendTelegramMessage({
          botToken,
          chatId: parsed.chatId,
          copy: { body: buildTelegramReply('start_unbound') },
          fetchFn,
        });
      }
      return jsonResponse({ ok: true, action: 'start_unbound' });
    }

    const row = await db
      .prepare('SELECT bind_token, device_id, expires_at, used_at FROM san_tg_bind_token WHERE bind_token = ?')
      .bind(parsed.bindToken)
      .first();

    if (!row || row.used_at || Number(row.expires_at) <= nowMs) {
      if (botToken) {
        await sendTelegramMessage({
          botToken,
          chatId: parsed.chatId,
          copy: { body: buildTelegramReply('start_expired') },
          fetchFn,
        });
      }
      return jsonResponse({ ok: true, action: 'start_expired' });
    }

    const linkUnsub = generateUnsubToken();
    await db
      .prepare('UPDATE san_tg_bind_token SET used_at = ? WHERE bind_token = ?')
      .bind(nowMs, parsed.bindToken)
      .run();
    await db
      .prepare(
        "INSERT INTO san_tg_link (device_id, chat_id, unsub_token, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?) ON CONFLICT(device_id) DO UPDATE SET chat_id = excluded.chat_id, unsub_token = excluded.unsub_token, status = 'active', updated_at = excluded.updated_at",
      )
      .bind(row.device_id, parsed.chatId, linkUnsub, nowMs, nowMs)
      .run();

    if (botToken) {
      await sendTelegramMessage({
        botToken,
        chatId: parsed.chatId,
        copy: { body: buildTelegramReply('start_bound') },
        unsubToken: linkUnsub,
        fetchFn,
      });
    }
    return jsonResponse({ ok: true, action: 'start_bound' });
  }

  if (parsed.type === 'stop') {
    const links = await db
      .prepare("SELECT device_id FROM san_tg_link WHERE chat_id = ? AND status = 'active'")
      .bind(parsed.chatId)
      .all();
    const list = Array.isArray(links?.results) ? links.results : [];
    for (const row of list) {
      await db
        .prepare("UPDATE san_tg_link SET status = 'unsubscribed', updated_at = ? WHERE device_id = ?")
        .bind(nowMs, row.device_id)
        .run();
      await db
        .prepare("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE device_id = ? AND channel = 'telegram' AND status = 'active'")
        .bind(nowMs, row.device_id)
        .run();
    }
    if (botToken) {
      await sendTelegramMessage({
        botToken,
        chatId: parsed.chatId,
        copy: { body: buildTelegramReply(list.length > 0 ? 'stop_ok' : 'stop_none') },
        fetchFn,
      });
    }
    return jsonResponse({ ok: true, action: 'stop', disabledDevices: list.length });
  }

  if (parsed.type === 'unsub_callback') {
    const watch = await db
      .prepare('SELECT watch_id FROM san_watch WHERE unsub_token = ?')
      .bind(parsed.token)
      .first();
    if (watch) {
      await db
        .prepare("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE watch_id = ?")
        .bind(nowMs, watch.watch_id)
        .run();
    } else {
      const link = await db
        .prepare('SELECT device_id FROM san_tg_link WHERE unsub_token = ?')
        .bind(parsed.token)
        .first();
      if (link) {
        await db
          .prepare("UPDATE san_tg_link SET status = 'unsubscribed', updated_at = ? WHERE device_id = ?")
          .bind(nowMs, link.device_id)
          .run();
        await db
          .prepare("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE device_id = ? AND channel = 'telegram' AND status = 'active'")
          .bind(nowMs, link.device_id)
          .run();
      }
    }

    if (botToken) {
      await answerTelegramCallback({
        botToken,
        callbackQueryId: parsed.callbackQueryId,
        text: 'Đã tắt nhắc.',
        fetchFn,
      });
      await sendTelegramMessage({
        botToken,
        chatId: parsed.chatId,
        copy: { body: buildTelegramReply('stop_ok') },
        fetchFn,
      });
    }
    return jsonResponse({ ok: true, action: 'unsub_callback' });
  }

  return jsonResponse({ ok: true, action: 'ignored' });
}

async function handleHealth(env, nowMs) {
  const db = env.DB;
  const oneHourAgo = nowMs - 60 * 60 * 1000;
  const logs = await db
    .prepare("SELECT channel, status FROM san_notify_log WHERE created_at >= ? AND status IN ('sent', 'failed')")
    .bind(oneHourAgo)
    .all();
  const states = await db
    .prepare('SELECT channel, paused, reason FROM san_channel_state')
    .all();
  const health = evaluateChannelHealth(logs?.results || []);
  const pausedMap = {};
  for (const row of states?.results || []) {
    pausedMap[row.channel] = { paused: Boolean(row.paused), reason: row.reason || null };
  }
  const anyPaused = Boolean(pausedMap.webpush?.paused || pausedMap.telegram?.paused);
  return jsonResponse({
    ok: !anyPaused,
    channels: {
      webpush: { ...health.webpush, ...(pausedMap.webpush || { paused: false }) },
      telegram: { ...health.telegram, ...(pausedMap.telegram || { paused: false }) },
    },
  });
}

export async function handleFetch(request, env, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const fetchFn = opts.fetchFn || globalThis.fetch;
  if (!env?.DB) {
    return jsonResponse({ ok: false, error: 'Dịch vụ nhắc chưa kết nối cơ sở dữ liệu.' }, 503);
  }

  const url = new URL(request.url);
  if (url.pathname === '/api/san/watch' && request.method === 'POST') {
    return handleCreateWatch(request, env, nowMs);
  }
  if (url.pathname === '/api/san/watch/unsub' && (request.method === 'GET' || request.method === 'POST')) {
    return handleUnsubscribe(request, env, nowMs);
  }
  if (url.pathname === '/api/san/telegram/webhook' && request.method === 'POST') {
    return handleTelegramWebhook(request, env, nowMs, fetchFn);
  }
  if (url.pathname === '/api/san/notify/health' && request.method === 'GET') {
    return handleHealth(env, nowMs);
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    return handleFetch(request, env);
  },
  async scheduled(event, env, ctx) {
    const task = runNotifyTick(env, { nowMs: event?.scheduledTime || Date.now() });
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
