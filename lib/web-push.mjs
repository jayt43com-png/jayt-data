// RFC 8291 aes128gcm + RFC 8292 VAPID. No address is logged or placed in outbox.
const encode = value => new TextEncoder().encode(value);
const bytes = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
const base64 = value => btoa(String.fromCharCode(...new Uint8Array(value))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const concat = (...arrays) => { const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0)); let at = 0; for (const a of arrays) {out.set(a, at); at += a.length;} return out; };

export function validPushSubscription(sub) {
 try {
  const url = new URL(sub.endpoint);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
   (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) ||
    url.hostname.endsWith('.notify.windows.com')) &&
   Object.keys(sub).sort().join() === 'endpoint,keys' && Object.keys(sub.keys).sort().join() === 'auth,p256dh' &&
   bytes(sub.keys.p256dh).length === 65 && bytes(sub.keys.p256dh)[0] === 4 && bytes(sub.keys.auth).length === 16 && sub.endpoint.length <= 2048;
 } catch { return false; }
}
export const pushConfigured = env => env?.SAVED_PUSH_DISABLED !== '1' && !!env?.VAPID_PUBLIC_KEY && !!env?.VAPID_PRIVATE_KEY && /^mailto:[^\s@]+@[^\s@]+$/.test(env?.VAPID_SUBJECT ?? '');

async function hkdf(secret, salt, info, length) {
 const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
 return new Uint8Array(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info}, key, length * 8));
}

export async function sendWebPush(subscription, payload, env, {now = Date.now(), fetchImpl = fetch} = {}) {
 if (!pushConfigured(env) || !validPushSubscription(subscription)) return {status: 'SILENT'};
 try {
  const ttl = payload?.data?.expires_at === undefined ? 300 : Math.min(300, Math.floor((Date.parse(payload.data.expires_at) - now) / 1000));
  if (!(ttl > 0)) return {status: 'SILENT'};
  const publicKey = bytes(env.VAPID_PUBLIC_KEY), privateKey = bytes(env.VAPID_PRIVATE_KEY);
  if (publicKey.length !== 65 || privateKey.length !== 32) return {status: 'SILENT'};
  const recipient = bytes(subscription.keys.p256dh), auth = bytes(subscription.keys.auth);
  const peer = await crypto.subtle.importKey('raw', recipient, {name: 'ECDH', namedCurve: 'P-256'}, false, []);
  const ephemeral = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
  const local = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: peer}, ephemeral.privateKey, 256));
  const ikm = await hkdf(shared, auth, concat(encode('WebPush: info\0'), recipient, local), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, salt, encode('Content-Encoding: nonce\0'), 12);
  const plaintext = concat(encode(JSON.stringify(payload)), new Uint8Array([2]));
  if (plaintext.length > 3993) return {status: 'SILENT'};
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv: nonce}, key, plaintext));
  const body = concat(salt, new Uint8Array([0, 0, 16, 0, 65]), local, encrypted);
  const signingKey = await crypto.subtle.importKey('jwk', {kty: 'EC', crv: 'P-256',
   x: base64(publicKey.slice(1, 33)), y: base64(publicKey.slice(33)), d: base64(privateKey)},
   {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign']);
  const unsigned = base64(encode('{"typ":"JWT","alg":"ES256"}')) + '.' + base64(encode(JSON.stringify({
   aud: new URL(subscription.endpoint).origin, exp: Math.floor(now / 1000) + 3600, sub: env.VAPID_SUBJECT})));
  const signature = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, signingKey, encode(unsigned));
  const response = await fetchImpl(subscription.endpoint, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
   headers: {TTL: String(ttl), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    Authorization: 'vapid t=' + unsigned + '.' + base64(signature) + ', k=' + env.VAPID_PUBLIC_KEY}, body});
  return {status: response.ok ? 'SENT' : 'FAILED', gone: [404, 410].includes(response.status)};
 } catch { return {status: 'SILENT'}; }
}
