// Kênh gửi Web Push (VAPID RFC 8292 + mã hóa RFC 8291 aes128gcm thuần Web Crypto) và Telegram Bot.
// Không dùng gói npm ngoài; chạy đồng nhất trên Cloudflare Workers và Node.js >= 20.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function b64urlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64urlDecode(str) {
  if (typeof str !== 'string' || !str.length) return new Uint8Array(0);
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...parts) {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

export function deriveVapidPublicKeyFromJwk(jwk) {
  if (!jwk || !jwk.x || !jwk.y) {
    throw new Error('VAPID JWK thiếu tọa độ công khai x/y.');
  }
  const x = b64urlDecode(jwk.x);
  const y = b64urlDecode(jwk.y);
  if (x.byteLength !== 32 || y.byteLength !== 32) {
    throw new Error('VAPID JWK không phải đường cong P-256 hợp lệ.');
  }
  return b64urlEncode(concatBytes(Uint8Array.of(0x04), x, y));
}

export async function createVapidAuthHeader({
  endpoint,
  subject,
  publicKeyB64Url,
  privateKeyJwk,
  nowSec = Math.floor(Date.now() / 1000),
  ttlSec = 12 * 3600,
}) {
  if (!endpoint || !subject || !privateKeyJwk) {
    throw new Error('Thiếu cấu hình VAPID (endpoint, subject hoặc privateKeyJwk).');
  }
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(nowSec) + Math.min(24 * 3600, Math.max(60, ttlSec));
  const pubKey = publicKeyB64Url || deriveVapidPublicKeyFromJwk(privateKeyJwk);

  const headerB64 = b64urlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = b64urlEncode(textEncoder.encode(JSON.stringify({ aud, exp, sub: subject })));
  const signingInput = `${headerB64}.${payloadB64}`;

  const cleanJwk = {
    kty: 'EC',
    crv: 'P-256',
    x: privateKeyJwk.x,
    y: privateKeyJwk.y,
    d: privateKeyJwk.d,
  };
  const privKey = await globalThis.crypto.subtle.importKey(
    'jwk',
    cleanJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privKey,
      textEncoder.encode(signingInput),
    ),
  );
  const jwt = `${signingInput}.${b64urlEncode(sig)}`;
  return {
    header: `vapid t=${jwt}, k=${pubKey}`,
    jwt,
    publicKey: pubKey,
    aud,
    exp,
  };
}

// Mã hóa nội dung Web Push theo RFC 8291 (aes128gcm) bằng Web Crypto thuần.
export async function encryptWebPushPayload({
  payloadText,
  uaPublicKeyB64Url,
  authSecretB64Url,
  salt = null,
}) {
  const subtle = globalThis.crypto.subtle;
  const uaPubBytes = b64urlDecode(uaPublicKeyB64Url);
  const authBytes = b64urlDecode(authSecretB64Url);

  if (uaPubBytes.byteLength !== 65 || uaPubBytes[0] !== 0x04) {
    throw new Error('Khóa p256dh không đúng chuẩn uncompressed P-256 (65 byte).');
  }
  if (authBytes.byteLength !== 16) {
    throw new Error('Khóa auth Web Push phải đúng 16 byte.');
  }

  const asKeyPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const asPubBytes = new Uint8Array(await subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPubKey = await subtle.importKey(
    'raw',
    uaPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await subtle.deriveBits({ name: 'ECDH', public: uaPubKey }, asKeyPair.privateKey, 256),
  );

  const keyInfo = concatBytes(textEncoder.encode('WebPush: info\0'), uaPubBytes, asPubBytes);
  const ecdhHkdfKey = await subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
  const ikm = new Uint8Array(
    await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: authBytes, info: keyInfo },
      ecdhHkdfKey,
      256,
    ),
  );

  const saltBytes = salt
    ? new Uint8Array(salt)
    : globalThis.crypto.getRandomValues(new Uint8Array(16));
  if (saltBytes.byteLength !== 16) {
    throw new Error('Salt Web Push phải đúng 16 byte.');
  }

  const ikmHkdfKey = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cek = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: saltBytes,
        info: textEncoder.encode('Content-Encoding: aes128gcm\0'),
      },
      ikmHkdfKey,
      128,
    ),
  );
  const nonce = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: saltBytes,
        info: textEncoder.encode('Content-Encoding: nonce\0'),
      },
      ikmHkdfKey,
      96,
    ),
  );

  const plainBytes = textEncoder.encode(String(payloadText || ''));
  const padded = concatBytes(plainBytes, Uint8Array.of(0x02));
  const recordSize = 4096;
  if (padded.byteLength + 16 > recordSize) {
    throw new Error('Nội dung Web Push vượt quá 1 bản ghi 4096 byte.');
  }

  const aesKey = await subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, padded),
  );

  const header = new Uint8Array(16 + 4 + 1 + asPubBytes.byteLength);
  header.set(saltBytes, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = asPubBytes.byteLength;
  header.set(asPubBytes, 21);

  return concatBytes(header, ciphertext);
}

// Hàm giải mã đối xứng RFC 8291 phục vụ kiểm thử nội bộ (offline test).
export async function decryptWebPushPayload({
  body,
  uaPrivateKeyJwk,
  uaPublicKeyB64Url,
  authSecretB64Url,
}) {
  const subtle = globalThis.crypto.subtle;
  const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
  const saltBytes = bytes.subarray(0, 16);
  const idLen = bytes[20];
  const asPubBytes = bytes.subarray(21, 21 + idLen);
  const ciphertext = bytes.subarray(21 + idLen);

  const uaPubBytes = b64urlDecode(uaPublicKeyB64Url);
  const authBytes = b64urlDecode(authSecretB64Url);

  const uaPrivKey = await subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: uaPrivateKeyJwk.x,
      y: uaPrivateKeyJwk.y,
      d: uaPrivateKeyJwk.d,
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const asPubKey = await subtle.importKey(
    'raw',
    asPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await subtle.deriveBits({ name: 'ECDH', public: asPubKey }, uaPrivKey, 256),
  );
  const keyInfo = concatBytes(textEncoder.encode('WebPush: info\0'), uaPubBytes, asPubBytes);
  const ecdhHkdfKey = await subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
  const ikm = new Uint8Array(
    await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: authBytes, info: keyInfo },
      ecdhHkdfKey,
      256,
    ),
  );

  const ikmHkdfKey = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cek = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: saltBytes,
        info: textEncoder.encode('Content-Encoding: aes128gcm\0'),
      },
      ikmHkdfKey,
      128,
    ),
  );
  const nonce = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: saltBytes,
        info: textEncoder.encode('Content-Encoding: nonce\0'),
      },
      ikmHkdfKey,
      96,
    ),
  );

  const aesKey = await subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(
    await subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext),
  );

  let end = padded.byteLength - 1;
  while (end >= 0 && padded[end] === 0x00) end -= 1;
  if (end < 0 || padded[end] !== 0x02) {
    throw new Error('Không tìm thấy byte kết thúc bản ghi 0x02.');
  }
  return textDecoder.decode(padded.subarray(0, end));
}

export async function sendWebPush({
  subscription,
  payload,
  vapid,
  fetchFn = globalThis.fetch,
  ttl = 600,
}) {
  if (!subscription?.endpoint || !subscription?.p256dh || !subscription?.auth) {
    return { ok: false, status: 0, errorCode: 'INVALID_SUBSCRIPTION', permanentGone: false };
  }
  try {
    const auth = await createVapidAuthHeader({
      endpoint: subscription.endpoint,
      subject: vapid.subject,
      publicKeyB64Url: vapid.publicKey,
      privateKeyJwk: vapid.privateKeyJwk,
    });
    const body = await encryptWebPushPayload({
      payloadText: JSON.stringify(payload),
      uaPublicKeyB64Url: subscription.p256dh,
      authSecretB64Url: subscription.auth,
    });

    const res = await fetchFn(subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: auth.header,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'high',
      },
      body,
    });

    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, errorCode: null, permanentGone: false };
    }
    if (res.status === 404 || res.status === 410) {
      return { ok: false, status: res.status, errorCode: 'SUBSCRIPTION_GONE', permanentGone: true };
    }
    return {
      ok: false,
      status: res.status,
      errorCode: res.status === 429 ? 'PUSH_RATE_LIMIT' : `PUSH_HTTP_${res.status}`,
      permanentGone: false,
      retryable: res.status === 429 || res.status >= 500,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      errorCode: 'PUSH_NETWORK_ERROR',
      detail: err?.message || 'unknown',
      permanentGone: false,
      retryable: true,
    };
  }
}

export async function sendTelegramMessage({
  botToken,
  chatId,
  copy,
  unsubToken = '',
  fetchFn = globalThis.fetch,
}) {
  if (!botToken || !chatId || !copy?.body) {
    return { ok: false, status: 0, errorCode: 'INVALID_TG_INPUT', permanentRevoked: false };
  }
  const text = copy.title ? `${copy.title}\n${copy.body}` : copy.body;
  const row = [];
  if (copy.url) {
    row.push({ text: 'Mở trên JayT', url: copy.url });
  }
  if (unsubToken) {
    row.push({ text: 'Tắt nhắc', callback_data: `unsub:${unsubToken}` });
  }

  const reqBody = {
    chat_id: String(chatId),
    text,
    disable_web_page_preview: true,
    ...(row.length > 0 ? { reply_markup: { inline_keyboard: [row] } } : {}),
  };

  try {
    const res = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reqBody),
    });

    let parsed = null;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }

    if (res.status === 200 && parsed?.ok === true) {
      return { ok: true, status: 200, errorCode: null, permanentRevoked: false };
    }
    if (res.status === 403) {
      return { ok: false, status: 403, errorCode: 'TG_BLOCKED', permanentRevoked: true };
    }
    return {
      ok: false,
      status: res.status,
      errorCode: res.status === 429 ? 'TG_RATE_LIMIT' : `TG_HTTP_${res.status}`,
      permanentRevoked: false,
      retryable: res.status === 429 || res.status >= 500,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      errorCode: 'TG_NETWORK_ERROR',
      detail: err?.message || 'unknown',
      permanentRevoked: false,
      retryable: true,
    };
  }
}

export async function answerTelegramCallback({
  botToken,
  callbackQueryId,
  text,
  fetchFn = globalThis.fetch,
}) {
  if (!botToken || !callbackQueryId) return { ok: false };
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: String(callbackQueryId), text: String(text || '') }),
    });
    return { ok: res.status === 200 };
  } catch {
    return { ok: false };
  }
}

// Chỉ trích xuất chat_id và lệnh/callback; tuyệt đối bỏ qua username, họ tên, số điện thoại.
export function parseTelegramUpdate(update) {
  if (!update || typeof update !== 'object') return { type: 'ignore' };

  if (update.callback_query && typeof update.callback_query === 'object') {
    const cq = update.callback_query;
    const chatId = cq?.message?.chat?.id;
    const data = typeof cq.data === 'string' ? cq.data.trim() : '';
    if (chatId !== undefined && data.startsWith('unsub:')) {
      const token = data.slice('unsub:'.length).trim();
      if (token) {
        return {
          type: 'unsub_callback',
          chatId: String(chatId),
          callbackQueryId: cq.id ? String(cq.id) : '',
          token,
        };
      }
    }
    return { type: 'ignore' };
  }

  const msg = update.message;
  if (!msg || typeof msg !== 'object') return { type: 'ignore' };
  const chatId = msg?.chat?.id;
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (chatId === undefined || !text) return { type: 'ignore' };

  const startMatch = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{8,64}))?$/i.exec(text);
  if (startMatch) {
    return {
      type: 'start',
      chatId: String(chatId),
      bindToken: startMatch[1] || null,
    };
  }

  if (/^\/(stop|tat)(?:@[A-Za-z0-9_]+)?$/i.test(text)) {
    return {
      type: 'stop',
      chatId: String(chatId),
    };
  }

  return { type: 'unknown', chatId: String(chatId) };
}
