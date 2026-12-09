import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getVnDateKey,
  formatVnTime,
  validateJayTCopy,
  buildNotificationCopy,
  buildTelegramReply,
} from '../lib/san-notify-copy.mjs';
import {
  MAX_DAILY_NOTIFICATIONS,
  validateWatchInput,
  evaluateWatches,
  evaluateChannelHealth,
  estimateDailyD1Usage,
  generateAnonymousId,
} from '../lib/san-notify-core.mjs';
import {
  b64urlEncode,
  b64urlDecode,
  createVapidAuthHeader,
  encryptWebPushPayload,
  decryptWebPushPayload,
  sendWebPush,
  sendTelegramMessage,
  parseTelegramUpdate,
} from '../lib/san-notify-channels.mjs';
import {
  runNotifyTick,
  handleFetch,
} from '../workers/san-notify-worker.mjs';

// ===== Mock D1 trong bộ nhớ (không mạng, không gói ngoài) =====
function createMockD1() {
  const tables = {
    san_item: [],
    san_watch: [],
    san_push_sub: [],
    san_tg_link: [],
    san_tg_bind_token: [],
    san_notify_log: [],
    san_channel_state: [
      { channel: 'webpush', paused: 0, error_rate: 0, sample_size: 0, paused_at: null, reason: null, updated_at: 0 },
      { channel: 'telegram', paused: 0, error_rate: 0, sample_size: 0, paused_at: null, reason: null, updated_at: 0 },
    ],
  };

  function exec(sql, params) {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.startsWith('SELECT item_id, muc, brand, title')) {
      return { results: tables.san_item.filter((r) => r.gate_passed === 1 || r.gate_passed === true) };
    }
    if (s.startsWith('SELECT channel, status FROM san_notify_log WHERE created_at >=')) {
      const [since] = params;
      return {
        results: tables.san_notify_log.filter((r) => r.created_at >= since && (r.status === 'sent' || r.status === 'failed')),
      };
    }
    if (s.startsWith('SELECT channel, paused, error_rate, sample_size, reason FROM san_channel_state')
      || s.startsWith('SELECT channel, paused, reason FROM san_channel_state')) {
      return { results: tables.san_channel_state.map((r) => ({ ...r })) };
    }
    if (s.startsWith('UPDATE san_channel_state SET paused = 1')) {
      const [errorRate, sampleSize, pausedAt, reason, updatedAt, ch] = params;
      const row = tables.san_channel_state.find((r) => r.channel === ch);
      if (row) Object.assign(row, { paused: 1, error_rate: errorRate, sample_size: sampleSize, paused_at: pausedAt, reason, updated_at: updatedAt });
      return { success: true };
    }
    if (s.startsWith('SELECT watch_id, device_id, muc, watch_type, item_id')) {
      const idSet = new Set(params);
      return { results: tables.san_watch.filter((w) => w.status === 'active' && idSet.has(w.item_id)) };
    }
    if (s.startsWith('SELECT recipient_key, COUNT(*) AS cnt FROM san_notify_log')) {
      const [vnDate, ...keys] = params;
      const keySet = new Set(keys);
      const map = new Map();
      for (const r of tables.san_notify_log) {
        if (r.vn_date === vnDate && r.status === 'sent' && keySet.has(r.recipient_key)) {
          map.set(r.recipient_key, (map.get(r.recipient_key) || 0) + 1);
        }
      }
      return { results: [...map.entries()].map(([recipient_key, cnt]) => ({ recipient_key, cnt })) };
    }
    if (s.startsWith('SELECT watch_id, dedup_key FROM san_notify_log')) {
      const [since, ...wids] = params;
      const widSet = new Set(wids);
      return {
        results: tables.san_notify_log.filter((r) => r.status === 'sent' && r.created_at >= since && widSet.has(r.watch_id)),
      };
    }
    if (s.startsWith('SELECT sub_id, device_id, endpoint, p256dh, auth FROM san_push_sub')) {
      const devSet = new Set(params);
      return { results: tables.san_push_sub.filter((r) => r.status === 'active' && devSet.has(r.device_id)) };
    }
    if (s.startsWith('SELECT device_id, chat_id, unsub_token FROM san_tg_link')) {
      const devSet = new Set(params);
      return { results: tables.san_tg_link.filter((r) => r.status === 'active' && devSet.has(r.device_id)) };
    }
    if (s.startsWith('INSERT INTO san_push_sub')) {
      const [sub_id, device_id, endpoint, p256dh, auth, created_at, updated_at] = params;
      const existing = tables.san_push_sub.find((r) => r.endpoint === endpoint);
      if (existing) {
        Object.assign(existing, { device_id, p256dh, auth, status: 'active', fail_count: 0, updated_at });
      } else {
        tables.san_push_sub.push({ sub_id, device_id, endpoint, p256dh, auth, status: 'active', fail_count: 0, created_at, updated_at });
      }
      return { success: true };
    }
    if (s.startsWith('INSERT INTO san_watch')) {
      const [watch_id, device_id, muc, watch_type, item_id, target_price, lead_minutes, channel, unsub_token, created_at, updated_at] = params;
      tables.san_watch.push({
        watch_id, device_id, muc, watch_type, item_id, target_price, lead_minutes, channel, unsub_token,
        status: 'active', last_notified_at: null, created_at, updated_at,
      });
      return { success: true };
    }
    if (s.startsWith("SELECT chat_id FROM san_tg_link WHERE device_id = ? AND status = 'active'")) {
      const [deviceId] = params;
      return { results: tables.san_tg_link.filter((r) => r.device_id === deviceId && r.status === 'active') };
    }
    if (s.startsWith('INSERT INTO san_tg_bind_token')) {
      const [bind_token, device_id, expires_at, created_at] = params;
      tables.san_tg_bind_token.push({ bind_token, device_id, expires_at, used_at: null, created_at });
      return { success: true };
    }
    if (s.startsWith('SELECT bind_token, device_id, expires_at, used_at FROM san_tg_bind_token')) {
      const [tok] = params;
      return { results: tables.san_tg_bind_token.filter((r) => r.bind_token === tok) };
    }
    if (s.startsWith('UPDATE san_tg_bind_token SET used_at = ? WHERE bind_token = ?')) {
      const [usedAt, tok] = params;
      const row = tables.san_tg_bind_token.find((r) => r.bind_token === tok);
      if (row) row.used_at = usedAt;
      return { success: true };
    }
    if (s.startsWith('INSERT INTO san_tg_link')) {
      const [device_id, chat_id, unsub_token, created_at, updated_at] = params;
      const existing = tables.san_tg_link.find((r) => r.device_id === device_id);
      if (existing) {
        Object.assign(existing, { chat_id, unsub_token, status: 'active', updated_at });
      } else {
        tables.san_tg_link.push({ device_id, chat_id, unsub_token, status: 'active', created_at, updated_at });
      }
      return { success: true };
    }
    if (s.startsWith('SELECT watch_id, device_id FROM san_watch WHERE unsub_token = ?')
      || s.startsWith('SELECT watch_id FROM san_watch WHERE unsub_token = ?')) {
      const [tok] = params;
      return { results: tables.san_watch.filter((w) => w.unsub_token === tok) };
    }
    if (s.startsWith('SELECT device_id FROM san_tg_link WHERE unsub_token = ?')) {
      const [tok] = params;
      return { results: tables.san_tg_link.filter((r) => r.unsub_token === tok) };
    }
    if (s.startsWith("SELECT device_id FROM san_tg_link WHERE chat_id = ? AND status = 'active'")) {
      const [chatId] = params;
      return { results: tables.san_tg_link.filter((r) => r.chat_id === chatId && r.status === 'active') };
    }
    if (s.startsWith("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE watch_id = ?")) {
      const [now, wid] = params;
      const w = tables.san_watch.find((r) => r.watch_id === wid);
      if (w) Object.assign(w, { status: 'unsubscribed', updated_at: now });
      return { success: true };
    }
    if (s.startsWith("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE device_id = ? AND channel = 'telegram'")) {
      const [now, dev] = params;
      for (const w of tables.san_watch) {
        if (w.device_id === dev && w.channel === 'telegram' && w.status === 'active') {
          w.status = 'unsubscribed';
          w.updated_at = now;
        }
      }
      return { success: true };
    }
    if (s.startsWith("UPDATE san_watch SET status = 'unsubscribed', updated_at = ? WHERE device_id = ?")) {
      const [now, dev] = params;
      for (const w of tables.san_watch) {
        if (w.device_id === dev && w.status === 'active') {
          w.status = 'unsubscribed';
          w.updated_at = now;
        }
      }
      return { success: true };
    }
    if (s.startsWith("UPDATE san_tg_link SET status = 'unsubscribed'")) {
      const [now, dev] = params;
      const l = tables.san_tg_link.find((r) => r.device_id === dev);
      if (l) Object.assign(l, { status: 'unsubscribed', updated_at: now });
      return { success: true };
    }
    if (s.startsWith("UPDATE san_tg_link SET status = 'revoked'")) {
      const [now, dev] = params;
      const l = tables.san_tg_link.find((r) => r.device_id === dev);
      if (l) Object.assign(l, { status: 'revoked', updated_at: now });
      return { success: true };
    }
    if (s.startsWith("UPDATE san_push_sub SET status = 'gone'")) {
      const [now, subId] = params;
      const p = tables.san_push_sub.find((r) => r.sub_id === subId);
      if (p) Object.assign(p, { status: 'gone', updated_at: now });
      return { success: true };
    }
    if (s.startsWith("UPDATE san_watch SET status = 'sent'")) {
      const [last, now, wid] = params;
      const w = tables.san_watch.find((r) => r.watch_id === wid);
      if (w) Object.assign(w, { status: 'sent', last_notified_at: last, updated_at: now });
      return { success: true };
    }
    if (s.startsWith('UPDATE san_watch SET last_notified_at = ?')) {
      const [last, now, wid] = params;
      const w = tables.san_watch.find((r) => r.watch_id === wid);
      if (w) Object.assign(w, { last_notified_at: last, updated_at: now });
      return { success: true };
    }
    if (s.startsWith('INSERT OR IGNORE INTO san_notify_log')) {
      const [log_id, watch_id, recipient_key, channel, muc, item_id, trigger_type, dedup_key, vn_date, status, http_status, error_code, created_at] = params;
      const dup = tables.san_notify_log.find((r) => r.watch_id === watch_id && r.dedup_key === dedup_key);
      if (!dup) {
        tables.san_notify_log.push({ log_id, watch_id, recipient_key, channel, muc, item_id, trigger_type, dedup_key, vn_date, status, http_status, error_code, created_at });
      }
      return { success: true };
    }
    throw new Error(`Mock D1 chưa hỗ trợ SQL: ${s}`);
  }

  return {
    tables,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async all() {
          return exec(sql, bound);
        },
        async first() {
          const res = exec(sql, bound);
          return res.results?.[0] || null;
        },
        async run() {
          return exec(sql, bound);
        },
      };
      return stmt;
    },
  };
}

async function generateEcKeypairJwk(name) {
  const kp = await globalThis.crypto.subtle.generateKey(
    { name, namedCurve: 'P-256' },
    true,
    name === 'ECDSA' ? ['sign', 'verify'] : ['deriveBits'],
  );
  const privateJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey));
  return {
    keyPair: kp,
    privateJwk,
    publicKeyB64Url: b64urlEncode(rawPub),
  };
}

// =========================================================================
// 1. NHÓM CA DƯƠNG (POSITIVE)
// =========================================================================

test('Dương 1: M6 nhắc trước giờ mở phiên live 10 phút khi phiên đạt cổng', () => {
  const nowMs = Date.parse('2026-12-09T12:50:00Z'); // 19:50 VN
  const startAt = Date.parse('2026-12-09T13:00:00Z'); // 20:00 VN
  const res = evaluateWatches({
    nowMs,
    items: [{
      item_id: 'live-lock-1',
      muc: 'live',
      brand: 'LocknLock Official',
      title: 'Nồi chiên không dầu 5L',
      start_at: startAt,
      expires_at: startAt + 2 * 3600_000,
      current_price: 990_000,
      save_amount: 450_000,
      go_url: '/go/san-live-lock-1',
      in_stock: true,
      gate_passed: true,
    }],
    watches: [{
      watch_id: 'w1',
      device_id: 'jt_1111111111111111',
      muc: 'live',
      watch_type: 'pre_start',
      item_id: 'live-lock-1',
      lead_minutes: 10,
      channel: 'webpush',
      unsub_token: 'tok123',
      status: 'active',
    }],
  });

  assert.equal(res.due.length, 1);
  assert.equal(res.due[0].copy.title, 'Phiên live LocknLock Official sắp mở');
  assert.match(res.due[0].copy.body, /20:00/);
  assert.match(res.due[0].copy.body, /990\.000đ/);
  assert.equal(validateJayTCopy(res.due[0].copy.title).ok, true);
  assert.equal(validateJayTCopy(res.due[0].copy.body).ok, true);
  assert.equal(res.due[0].copy.url, 'https://jayt43.com/go/san-live-lock-1');
  assert.match(res.due[0].copy.unsubUrl, /token=tok123/);
});

test('Dương 2: F6 nhắc trước giờ mở kèo ăn uống tại Đà Nẵng', () => {
  const nowMs = Date.parse('2026-12-09T03:52:00Z'); // 10:52 VN
  const startAt = Date.parse('2026-12-09T04:00:00Z'); // 11:00 VN
  const res = evaluateWatches({
    nowMs,
    items: [{
      item_id: 'an-highlands-1',
      muc: 'an',
      brand: 'Highlands Coffee',
      title: 'Mua 1 tặng 1 trà sen vàng',
      deal_label: 'Mua 1 tặng 1 size M',
      area: 'Đà Nẵng',
      start_at: startAt,
      expires_at: startAt + 3 * 3600_000,
      go_url: '/go/san-an-highlands-1',
      gate_passed: 1,
    }],
    watches: [{
      watch_id: 'w-an-1',
      device_id: 'jt_2222222222222222',
      muc: 'an',
      watch_type: 'pre_start',
      item_id: 'an-highlands-1',
      lead_minutes: 10,
      channel: 'telegram',
      unsub_token: 'tok-an-1',
      status: 'active',
    }],
  });

  assert.equal(res.due.length, 1);
  assert.equal(res.due[0].muc, 'an');
  assert.match(res.due[0].copy.body, /11:00/);
  assert.match(res.due[0].copy.body, /Đà Nẵng/);
  assert.equal(validateJayTCopy(res.due[0].copy.body).ok, true);
});

test('Dương 3: M6 nhắc khi giá live chạm mức đặt của khách', () => {
  const nowMs = Date.parse('2026-12-09T13:15:00Z');
  const res = evaluateWatches({
    nowMs,
    items: [{
      item_id: 'live-sony-1',
      muc: 'live',
      brand: 'Sony Official',
      title: 'Tai nghe chống ồn WF',
      current_price: 1_450_000,
      go_url: '/go/san-live-sony-1',
      in_stock: true,
      gate_passed: true,
    }],
    watches: [{
      watch_id: 'w-price-1',
      device_id: 'jt_3333333333333333',
      muc: 'live',
      watch_type: 'price_target',
      item_id: 'live-sony-1',
      target_price: 1_500_000,
      channel: 'webpush',
      unsub_token: 'tok-p1',
      status: 'active',
    }],
  });

  assert.equal(res.due.length, 1);
  assert.match(res.due[0].copy.body, /1\.450\.000đ/);
  assert.match(res.due[0].copy.body, /1\.500\.000đ/);
});

test('Dương 4: validateWatchInput cấp device_id ẩn danh ngẫu nhiên khi khách mới chưa có', () => {
  const out = validateWatchInput({
    muc: 'live',
    watch_type: 'price_target',
    item_id: 'live-item-99',
    target_price: 250000,
    channel: 'telegram',
  });
  assert.equal(out.ok, true);
  assert.match(out.data.device_id, /^jt_[0-9a-f]{32}$/);
  assert.equal(out.data.target_price, 250000);
});

test('Dương 5: VAPID ES256 JWT ký và xác thực thành công bằng Web Crypto', async () => {
  const vapidKeys = await generateEcKeypairJwk('ECDSA');
  const nowSec = 1_765_300_000;
  const auth = await createVapidAuthHeader({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    subject: 'mailto:admin@jayt43.com',
    publicKeyB64Url: vapidKeys.publicKeyB64Url,
    privateKeyJwk: vapidKeys.privateJwk,
    nowSec,
  });

  assert.match(auth.header, /^vapid t=.+, k=.+$/);
  const [h, p, s] = auth.jwt.split('.');
  const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
  assert.equal(payload.aud, 'https://fcm.googleapis.com');
  assert.equal(payload.sub, 'mailto:admin@jayt43.com');
  assert.equal(payload.exp, nowSec + 12 * 3600);

  const verified = await globalThis.crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    vapidKeys.keyPair.publicKey,
    b64urlDecode(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  assert.equal(verified, true);
});

test('Dương 6: Mã hóa và giải mã Web Push RFC 8291 (aes128gcm) khứ hồi chuẩn byte', async () => {
  const uaKeys = await generateEcKeypairJwk('ECDH');
  const authSecret = b64urlEncode(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const original = JSON.stringify({
    title: 'Phiên live sắp mở',
    body: 'Mở lúc 20:00. Giảm thật theo cổng JayT.',
    url: 'https://jayt43.com/go/san-test',
  });

  const encrypted = await encryptWebPushPayload({
    payloadText: original,
    uaPublicKeyB64Url: uaKeys.publicKeyB64Url,
    authSecretB64Url: authSecret,
  });

  assert.ok(encrypted.byteLength > 86);
  assert.equal(encrypted[20], 65);

  const decrypted = await decryptWebPushPayload({
    body: encrypted,
    uaPrivateKeyJwk: uaKeys.privateJwk,
    uaPublicKeyB64Url: uaKeys.publicKeyB64Url,
    authSecretB64Url: authSecret,
  });
  assert.equal(decrypted, original);
});

test('Dương 7: sendWebPush gửi đúng header VAPID + aes128gcm qua fetch giả lập', async () => {
  const vapidKeys = await generateEcKeypairJwk('ECDSA');
  const uaKeys = await generateEcKeypairJwk('ECDH');
  const authSecret = b64urlEncode(globalThis.crypto.getRandomValues(new Uint8Array(16)));

  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return new Response('', { status: 201 });
  };

  const res = await sendWebPush({
    subscription: {
      endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/test',
      p256dh: uaKeys.publicKeyB64Url,
      auth: authSecret,
    },
    payload: { title: 'Nhắc live', body: 'Mở lúc 20:00.' },
    vapid: {
      subject: 'mailto:admin@jayt43.com',
      publicKey: vapidKeys.publicKeyB64Url,
      privateKeyJwk: vapidKeys.privateJwk,
    },
    fetchFn: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 201);
  assert.equal(captured.init.headers['Content-Encoding'], 'aes128gcm');
  assert.match(captured.init.headers.Authorization, /^vapid t=/);
});

test('Dương 8: sendTelegramMessage gửi kèm nút mở JayT và nút tắt nhắc 1 chạm', async () => {
  let sentBody = null;
  const mockFetch = async (url, init) => {
    sentBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const res = await sendTelegramMessage({
    botToken: '123456:TEST_TOKEN',
    chatId: '987654321',
    copy: {
      title: 'Phiên live sắp mở',
      body: 'Mở lúc 20:00. Đã qua cổng JayT.',
      url: 'https://jayt43.com/go/san-demo',
    },
    unsubToken: 'unsub-abc',
    fetchFn: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(sentBody.chat_id, '987654321');
  assert.equal(sentBody.reply_markup.inline_keyboard[0][0].url, 'https://jayt43.com/go/san-demo');
  assert.equal(sentBody.reply_markup.inline_keyboard[0][1].callback_data, 'unsub:unsub-abc');
});

test('Dương 9: Luồng Worker đầu-cuối (đăng ký -> /start Telegram -> cron gửi -> tắt nhắc 1 chạm)', async () => {
  const db = createMockD1();
  const nowMs = Date.parse('2026-12-09T12:52:00Z');
  const startAt = Date.parse('2026-12-09T13:00:00Z');

  db.tables.san_item.push({
    item_id: 'live-e2e',
    muc: 'live',
    brand: 'Elmiche Official',
    title: 'Bộ nồi inox 3 món',
    start_at: startAt,
    expires_at: startAt + 3600_000,
    current_price: 590_000,
    save_amount: 310_000,
    go_url: '/go/san-live-e2e',
    in_stock: 1,
    gate_passed: 1,
  });

  const tgSent = [];
  const mockFetch = async (url, init) => {
    tgSent.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env = {
    DB: db,
    SITE_ORIGIN: 'https://jayt43.com',
    TELEGRAM_BOT_TOKEN: 'TEST_BOT_TOKEN',
    TELEGRAM_BOT_USERNAME: 'JayT43Bot',
    TELEGRAM_WEBHOOK_SECRET: 'sec-123',
  };

  // 1) Khách tạo nhắc ẩn danh qua Telegram
  const createRes = await handleFetch(
    new Request('https://jayt43.com/api/san/watch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        muc: 'live',
        watch_type: 'pre_start',
        item_id: 'live-e2e',
        channel: 'telegram',
      }),
    }),
    env,
    { nowMs, fetchFn: mockFetch },
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(created.telegram_start_url);
  const bindToken = new URL(created.telegram_start_url).searchParams.get('start');
  assert.ok(bindToken);

  // 2) Khách tự bấm /start <bindToken> trong Telegram
  const whRes = await handleFetch(
    new Request('https://jayt43.com/api/san/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'sec-123',
      },
      body: JSON.stringify({
        message: { chat: { id: 5550001 }, text: `/start ${bindToken}` },
      }),
    }),
    env,
    { nowMs: nowMs + 5000, fetchFn: mockFetch },
  );
  assert.equal(whRes.status, 200);
  assert.equal(db.tables.san_tg_link.length, 1);

  // 3) Cron chạy trước giờ mở phiên 8 phút -> gửi 1 tin
  const tick1 = await runNotifyTick(env, { nowMs: nowMs + 10_000, fetchFn: mockFetch });
  assert.equal(tick1.dispatched, 1);
  assert.equal(db.tables.san_notify_log.length, 1);

  // 4) Tạo thêm 1 nhắc nữa rồi bấm tắt 1 chạm bằng GET unsub_url
  const createRes2 = await handleFetch(
    new Request('https://jayt43.com/api/san/watch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: created.device_id,
        muc: 'live',
        watch_type: 'price_target',
        item_id: 'live-e2e',
        target_price: 600_000,
        channel: 'telegram',
      }),
    }),
    env,
    { nowMs: nowMs + 15_000, fetchFn: mockFetch },
  );
  const created2 = await createRes2.json();

  const unsubRes = await handleFetch(
    new Request(created2.unsub_url, { method: 'GET' }),
    env,
    { nowMs: nowMs + 20_000, fetchFn: mockFetch },
  );
  assert.equal(unsubRes.status, 200);
  const html = await unsubRes.text();
  assert.match(html, /Đã tắt nhắc/);

  // 5) Cron chạy lại -> 0 tin gửi
  const tick2 = await runNotifyTick(env, { nowMs: nowMs + 25_000, fetchFn: mockFetch });
  assert.equal(tick2.dispatched, 0);
});

// =========================================================================
// 2. NHÓM CA ÂM (NEGATIVE)
// =========================================================================

test('Âm 10: Không gửi bất kỳ tin nào khi không có phiên đạt cổng', () => {
  const nowMs = Date.parse('2026-12-09T12:55:00Z');
  const res = evaluateWatches({
    nowMs,
    items: [{
      item_id: 'live-fail',
      muc: 'live',
      start_at: nowMs + 5 * 60_000,
      current_price: 100_000,
      gate_passed: false,
    }],
    watches: [{
      watch_id: 'w-fail',
      device_id: 'jt_aaaaaaaaaaaaaaaa',
      muc: 'live',
      watch_type: 'pre_start',
      item_id: 'live-fail',
      channel: 'webpush',
      unsub_token: 't1',
      status: 'active',
    }],
  });

  assert.equal(res.due.length, 0);
  assert.equal(res.stats.eligibleItems, 0);
  assert.equal(res.skipped[0].reason, 'no_gate_passed_items');
});

test('Âm 11: Phiên hết hạn hoặc hết hàng không được gửi nhắc dù gate_passed=true', () => {
  const nowMs = Date.parse('2026-12-09T13:00:00Z');
  const res = evaluateWatches({
    nowMs,
    items: [
      { item_id: 'valid-other', muc: 'live', gate_passed: true, in_stock: true, expires_at: nowMs + 3600_000 },
      { item_id: 'expired-1', muc: 'live', gate_passed: true, in_stock: true, current_price: 100_000, expires_at: nowMs - 1000 },
      { item_id: 'oos-1', muc: 'live', gate_passed: true, in_stock: false, current_price: 100_000, expires_at: nowMs + 3600_000 },
    ],
    watches: [
      { watch_id: 'w-exp', device_id: 'jt_1111111111111111', muc: 'live', watch_type: 'price_target', item_id: 'expired-1', target_price: 200_000, channel: 'webpush', unsub_token: 'a', status: 'active' },
      { watch_id: 'w-oos', device_id: 'jt_1111111111111111', muc: 'live', watch_type: 'price_target', item_id: 'oos-1', target_price: 200_000, channel: 'webpush', unsub_token: 'b', status: 'active' },
    ],
  });
  assert.equal(res.due.length, 0);
  assert.equal(res.skipped.every((s) => s.reason === 'item_not_eligible'), true);
});

test('Âm 12: Từ chối dữ liệu đăng ký có email, số điện thoại hoặc device_id dạng PII', () => {
  const r1 = validateWatchInput({
    email: 'khach@example.com',
    muc: 'live',
    watch_type: 'pre_start',
    item_id: 'live-1',
    channel: 'webpush',
  });
  assert.equal(r1.ok, false);

  const r2 = validateWatchInput({
    so_dien_thoai: '0905123456',
    muc: 'an',
    watch_type: 'pre_start',
    item_id: 'an-1',
    channel: 'telegram',
  });
  assert.equal(r2.ok, false);

  const r3 = validateWatchInput({
    device_id: '0905123456',
    muc: 'live',
    watch_type: 'pre_start',
    item_id: 'live-1',
    channel: 'telegram',
  });
  assert.equal(r3.ok, false);
});

test('Âm 13: validateJayTCopy chặn dấu chấm than, chữ cấm và đếm ngược giả', () => {
  assert.equal(validateJayTCopy('Giảm sâu lắm!').ok, false);
  assert.equal(validateJayTCopy('Link có hoa hồng nhẹ.').ok, false);
  assert.equal(validateJayTCopy('Deal sốc hôm nay.').ok, false);
  assert.equal(validateJayTCopy('Còn 00:09:59 là hết.').ok, false);
  assert.equal(validateJayTCopy('').ok, false);
  assert.equal(validateJayTCopy(buildTelegramReply('start_bound')).ok, true);
  assert.equal(validateJayTCopy(buildTelegramReply('stop_ok')).ok, true);
});

test('Âm 14: Web Push trả HTTP 410 đánh dấu permanentGone và tắt subscription trong D1', async () => {
  const db = createMockD1();
  const vapidKeys = await generateEcKeypairJwk('ECDSA');
  const uaKeys = await generateEcKeypairJwk('ECDH');
  const authSecret = b64urlEncode(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const nowMs = Date.parse('2026-12-09T12:55:00Z');

  db.tables.san_item.push({
    item_id: 'live-410',
    muc: 'live',
    brand: 'Test Mall',
    title: 'Bình giữ nhiệt',
    start_at: nowMs + 5 * 60_000,
    go_url: '/go/san-live-410',
    in_stock: 1,
    gate_passed: 1,
  });
  db.tables.san_push_sub.push({
    sub_id: 'ps_dead',
    device_id: 'jt_deadbeef12345678',
    endpoint: 'https://fcm.googleapis.com/fcm/send/gone',
    p256dh: uaKeys.publicKeyB64Url,
    auth: authSecret,
    status: 'active',
    fail_count: 0,
    created_at: nowMs,
    updated_at: nowMs,
  });
  db.tables.san_watch.push({
    watch_id: 'w_410',
    device_id: 'jt_deadbeef12345678',
    muc: 'live',
    watch_type: 'pre_start',
    item_id: 'live-410',
    target_price: null,
    lead_minutes: 10,
    channel: 'webpush',
    unsub_token: 'tok-410',
    status: 'active',
    last_notified_at: null,
    created_at: nowMs,
    updated_at: nowMs,
  });

  const env = {
    DB: db,
    VAPID_SUBJECT: 'mailto:admin@jayt43.com',
    VAPID_PUBLIC_KEY: vapidKeys.publicKeyB64Url,
    VAPID_PRIVATE_JWK: JSON.stringify(vapidKeys.privateJwk),
  };

  const out = await runNotifyTick(env, {
    nowMs,
    fetchFn: async () => new Response('Gone', { status: 410 }),
  });

  assert.equal(out.failed, 1);
  assert.equal(db.tables.san_push_sub[0].status, 'gone');
});

test('Âm 15: Telegram trả HTTP 403 đánh dấu permanentRevoked và ngừng gửi cho chat đó', async () => {
  const res = await sendTelegramMessage({
    botToken: '123:ABC',
    chatId: '999',
    copy: { title: 'Nhắc', body: 'Phiên sắp mở.' },
    fetchFn: async () => new Response(JSON.stringify({ ok: false }), { status: 403 }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.permanentRevoked, true);
  assert.equal(res.errorCode, 'TG_BLOCKED');
});

test('Âm 16: Telegram webhook từ chối secret token sai bằng HTTP 401', async () => {
  const db = createMockD1();
  const res = await handleFetch(
    new Request('https://jayt43.com/api/san/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'wrong-secret',
      },
      body: JSON.stringify({ message: { chat: { id: 1 }, text: '/start' } }),
    }),
    { DB: db, TELEGRAM_WEBHOOK_SECRET: 'real-secret' },
  );
  assert.equal(res.status, 401);
});

test('Âm 17: An toàn với dữ liệu null, undefined và mảng rỗng', () => {
  assert.equal(evaluateWatches({ items: null, watches: undefined }).due.length, 0);
  assert.equal(evaluateChannelHealth(null).webpush.shouldPause, false);
  assert.equal(parseTelegramUpdate(null).type, 'ignore');
  assert.equal(parseTelegramUpdate({ message: { chat: { id: 1 }, text: '/start', from: { username: 'secret_user' } } }).bindToken, null);
  assert.equal(estimateDailyD1Usage({ activeUsers: 0 }).withinFreeTier, true);
});

// =========================================================================
// 3. NHÓM CA BIÊN (BOUNDARY)
// =========================================================================

test('Biên 18: Giới hạn cứng tối đa 3 tin/ngày/khách ngay cả khi 5 kèo khớp cùng 1 phút', () => {
  const nowMs = Date.parse('2026-12-09T12:55:00Z');
  const items = [1, 2, 3, 4, 5].map((n) => ({
    item_id: `live-${n}`,
    muc: 'live',
    brand: `Hãng ${n}`,
    title: `Món ${n}`,
    start_at: nowMs + 5 * 60_000,
    go_url: `/go/san-live-${n}`,
    gate_passed: true,
    in_stock: true,
  }));
  const watches = items.map((it, idx) => ({
    watch_id: `w-${idx + 1}`,
    device_id: 'jt_same_device_0001',
    muc: 'live',
    watch_type: 'pre_start',
    item_id: it.item_id,
    lead_minutes: 10,
    channel: idx % 2 === 0 ? 'webpush' : 'telegram',
    unsub_token: `tok-${idx + 1}`,
    status: 'active',
  }));

  const res = evaluateWatches({ items, watches, nowMs });
  assert.equal(res.due.length, MAX_DAILY_NOTIFICATIONS);
  assert.equal(res.due.length, 3);
  const capSkips = res.skipped.filter((s) => s.reason === 'daily_cap_reached');
  assert.equal(capSkips.length, 2);

  // Nếu đã gửi 2 tin trước đó trong ngày -> chỉ gửi thêm tối đa 1 tin
  const res2 = evaluateWatches({
    items,
    watches,
    dailyCounts: new Map([['jt_same_device_0001', 2]]),
    nowMs,
  });
  assert.equal(res2.due.length, 1);
});

test('Biên 19: Chuyển ngày theo giờ Việt Nam (UTC+7) tại mốc 17:00 UTC', () => {
  const beforeMidnightVn = Date.parse('2026-12-09T16:59:59Z'); // 23:59:59 VN 09/12
  const atMidnightVn = Date.parse('2026-12-09T17:00:00Z'); // 00:00:00 VN 10/12
  assert.equal(getVnDateKey(beforeMidnightVn), '2026-12-09');
  assert.equal(formatVnTime(beforeMidnightVn), '23:59');
  assert.equal(getVnDateKey(atMidnightVn), '2026-12-10');
  assert.equal(formatVnTime(atMidnightVn), '00:00');
});

test('Biên 20: Ranh giới cửa sổ nhắc trước giờ mở (đúng 10 phút / sớm 1ms / đã mở)', () => {
  const startAt = Date.parse('2026-12-09T13:00:00Z');
  const item = {
    item_id: 'live-edge',
    muc: 'live',
    brand: 'Hãng Biên',
    title: 'Sản phẩm biên',
    start_at: startAt,
    go_url: '/go/san-live-edge',
    gate_passed: true,
    in_stock: true,
  };
  const watch = {
    watch_id: 'w-edge',
    device_id: 'jt_edge_0000000001',
    muc: 'live',
    watch_type: 'pre_start',
    item_id: 'live-edge',
    lead_minutes: 10,
    channel: 'webpush',
    unsub_token: 'tok-edge',
    status: 'active',
  };

  // Đúng 10 phút trước -> gửi
  assert.equal(evaluateWatches({ items: [item], watches: [watch], nowMs: startAt - 10 * 60_000 }).due.length, 1);
  // Sớm hơn 1ms -> chưa gửi
  assert.equal(evaluateWatches({ items: [item], watches: [watch], nowMs: startAt - 10 * 60_000 - 1 }).due.length, 0);
  // Đúng giờ mở (0ms còn lại) -> không gửi nhắc "sắp mở"
  assert.equal(evaluateWatches({ items: [item], watches: [watch], nowMs: startAt }).due.length, 0);
  // Đã qua giờ mở -> không gửi
  assert.equal(evaluateWatches({ items: [item], watches: [watch], nowMs: startAt + 1000 }).due.length, 0);
});

test('Biên 21: Ranh giới mức giá đặt (đúng bằng / cao hơn 1đ / giá 0)', () => {
  const nowMs = Date.parse('2026-12-09T13:00:00Z');
  const watch = {
    watch_id: 'w-p-edge',
    device_id: 'jt_edge_price_0001',
    muc: 'live',
    watch_type: 'price_target',
    item_id: 'live-p',
    target_price: 199_000,
    channel: 'webpush',
    unsub_token: 'tok-pe',
    status: 'active',
  };
  const makeItem = (price) => ({
    item_id: 'live-p',
    muc: 'live',
    brand: 'Mall',
    title: 'Món canh giá',
    current_price: price,
    go_url: '/go/san-live-p',
    gate_passed: true,
    in_stock: true,
  });

  assert.equal(evaluateWatches({ items: [makeItem(199_000)], watches: [watch], nowMs }).due.length, 1);
  assert.equal(evaluateWatches({ items: [makeItem(199_001)], watches: [watch], nowMs }).due.length, 0);
  assert.equal(evaluateWatches({ items: [makeItem(0)], watches: [watch], nowMs }).due.length, 0);
});

test('Biên 22: Chống gửi lặp cùng phiên/mức giá qua sentLogKeys', () => {
  const nowMs = Date.parse('2026-12-09T12:55:00Z');
  const startAt = Date.parse('2026-12-09T13:00:00Z');
  const item = {
    item_id: 'live-dup',
    muc: 'live',
    brand: 'Mall',
    title: 'Món trùng',
    start_at: startAt,
    go_url: '/go/san-live-dup',
    gate_passed: true,
    in_stock: true,
  };
  const watch = {
    watch_id: 'w-dup',
    device_id: 'jt_dup_00000000001',
    muc: 'live',
    watch_type: 'pre_start',
    item_id: 'live-dup',
    lead_minutes: 10,
    channel: 'webpush',
    unsub_token: 'tok-dup',
    status: 'active',
  };

  const first = evaluateWatches({ items: [item], watches: [watch], nowMs });
  assert.equal(first.due.length, 1);
  const sentKeys = new Set([`${watch.watch_id}|${first.due[0].dedupKey}`]);

  const second = evaluateWatches({ items: [item], watches: [watch], sentLogKeys: sentKeys, nowMs: nowMs + 60_000 });
  assert.equal(second.due.length, 0);
  assert.equal(second.skipped[0].reason, 'already_notified');
});

test('Biên 23: Cầu dao lỗi > 5% chỉ tắt kênh lỗi, giữ kênh còn chạy và tôn trọng mẫu tối thiểu 20', () => {
  // 19 mẫu, 2 lỗi (10.5%) -> chưa đủ 20 mẫu nên chưa tắt
  const smallLogs = [
    ...Array.from({ length: 17 }, () => ({ channel: 'webpush', status: 'sent' })),
    ...Array.from({ length: 2 }, () => ({ channel: 'webpush', status: 'failed' })),
  ];
  assert.equal(evaluateChannelHealth(smallLogs).webpush.shouldPause, false);

  // 20 mẫu, đúng 1 lỗi (5.0% tròn, không vượt > 5%) -> chưa tắt
  const exact5 = [
    ...Array.from({ length: 19 }, () => ({ channel: 'webpush', status: 'sent' })),
    { channel: 'webpush', status: 'failed' },
  ];
  assert.equal(evaluateChannelHealth(exact5).webpush.shouldPause, false);

  // 20 mẫu, 2 lỗi (10%) ở webpush; telegram 20 mẫu, 0 lỗi -> chỉ tắt webpush
  const mixed = [
    ...Array.from({ length: 18 }, () => ({ channel: 'webpush', status: 'sent' })),
    ...Array.from({ length: 2 }, () => ({ channel: 'webpush', status: 'failed' })),
    ...Array.from({ length: 20 }, () => ({ channel: 'telegram', status: 'sent' })),
  ];
  const health = evaluateChannelHealth(mixed);
  assert.equal(health.webpush.shouldPause, true);
  assert.equal(health.telegram.shouldPause, false);
});

test('Biên 24: Ước tính dòng D1 mỗi ngày nằm trong gói miễn phí ở 100 và 1.000 khách', () => {
  const s100 = estimateDailyD1Usage({ activeUsers: 100 });
  const s1000 = estimateDailyD1Usage({ activeUsers: 1000 });
  const s5000 = estimateDailyD1Usage({ activeUsers: 5000, avgSentPerUserPerDay: 3, avgUpdatesPerSend: 2 });

  assert.equal(s100.withinFreeTier, true);
  assert.equal(s100.withinJayTWriteTarget, true);
  assert.equal(s1000.withinFreeTier, true);
  assert.equal(s1000.withinJayTWriteTarget, true);
  assert.equal(s5000.withinFreeTier, true);
  assert.equal(s5000.withinJayTWriteTarget, false);
  assert.ok(generateAnonymousId().startsWith('jt_'));
});
