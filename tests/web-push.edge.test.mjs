import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validPushSubscription, sendWebPush } from '../lib/web-push.mjs';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const b64 = value => Buffer.from(value).toString('base64url');
const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const publicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const signing = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', signing.privateKey);
const publicSigning = new Uint8Array(await crypto.subtle.exportKey('raw', signing.publicKey));
const sub = { endpoint: 'https://fcm.googleapis.com/send/example', keys: { p256dh: b64(publicBytes), auth: b64(new Uint8Array(16)) } };
const env = { VAPID_PUBLIC_KEY: b64(publicSigning), VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: 'mailto:test@example.com' };
const now = Date.parse('2025-01-01T00:00:00Z');
const silent = { status: 'SILENT' };
const copy = () => structuredClone(sub);
const fetchOk = async () => ({ ok: true, status: 201 });
const options = { now, fetchImpl: fetchOk };

async function mutant(from, to) {
 const source = await readFile(new URL('../lib/web-push.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(from), 'mutation target exists');
 return import(`data:text/javascript;base64,${Buffer.from(source.replace(from, to)).toString('base64')}`);
}

test('validPushSubscription: valid keys and endpoint -> true', () => {
 assert.equal(validPushSubscription(sub), true);
});
test('validPushSubscription: empty, null and numeric inputs -> false', () => {
 for (const value of ['', null, 0, -1, Number.MAX_VALUE, {}, { endpoint: sub.endpoint }]) assert.equal(validPushSubscription(value), false);
});
test('validPushSubscription: invalid key shapes and endpoints -> false', () => {
 for (const change of [s => { s.extra = 1; }, s => { s.keys.extra = 1; }, s => { s.endpoint = 'http://fcm.googleapis.com/x'; }, s => { s.endpoint = 'https://evil.example/x'; }, s => { s.keys.auth = ''; }, s => { s.keys.p256dh = b64(new Uint8Array(65)); }]) {
  const value = copy(); change(value); assert.equal(validPushSubscription(value), false);
 }
});
test('validPushSubscription: endpoint and key length boundaries -> correct result', () => {
 const value = copy(); const prefix = 'https://fcm.googleapis.com/';
 value.endpoint = prefix + 'a'.repeat(2048 - prefix.length); assert.equal(validPushSubscription(value), true);
 value.endpoint += 'a'; assert.equal(validPushSubscription(value), false);
 for (const size of [15, 17]) { const item = copy(); item.keys.auth = b64(new Uint8Array(size)); assert.equal(validPushSubscription(item), false); }
 for (const size of [64, 66]) { const item = copy(); const key = new Uint8Array(size); key[0] = 4; item.keys.p256dh = b64(key); assert.equal(validPushSubscription(item), false); }
});
test('validPushSubscription: mutated endpoint limit -> detected', async () => {
 const changed = await mutant('sub.endpoint.length <= 2048', 'sub.endpoint.length < 2048');
 const value = copy(); const prefix = 'https://fcm.googleapis.com/'; value.endpoint = prefix + 'a'.repeat(2048 - prefix.length);
 assert.throws(() => assert.equal(changed.validPushSubscription(value), true), assert.AssertionError);
});

test('sendWebPush: valid payload -> sends with bounded TTL', async () => {
 let sent;
 const result = await sendWebPush(sub, { data: { expires_at: new Date(now + 9999999).toISOString() } }, env, { now, fetchImpl: async (url, request) => { sent = { url, request }; return { ok: true, status: 201 }; } });
 assert.deepEqual(result, { status: 'SENT', gone: false }); assert.equal(sent.url, sub.endpoint); assert.equal(sent.request.headers.TTL, '300');
});
test('sendWebPush: invalid environment or subscription -> silent without fetch', async () => {
 let called = false; const opts = { now, fetchImpl: async () => { called = true; } };
 for (const [subscription, environment] of [[null, env], [{}, env], [sub, null], [sub, {}], [sub, { ...env, SAVED_PUSH_DISABLED: '1' }]]) assert.deepEqual(await sendWebPush(subscription, {}, environment, opts), silent);
 assert.equal(called, false);
});
test('sendWebPush: expiry at, before, or just after boundary -> correct result', async () => {
 for (const delta of [0, -1000, 999]) assert.deepEqual(await sendWebPush(sub, { data: { expires_at: new Date(now + delta).toISOString() } }, env, options), silent);
 assert.deepEqual(await sendWebPush(sub, { data: { expires_at: new Date(now + 1000).toISOString() } }, env, options), { status: 'SENT', gone: false });
});
test('sendWebPush: plaintext size boundary -> correct result', async () => {
 // JSON string quotes and the record delimiter consume three bytes.
 assert.deepEqual(await sendWebPush(sub, 'a'.repeat(3990), env, options), { status: 'SENT', gone: false });
 assert.deepEqual(await sendWebPush(sub, 'a'.repeat(3991), env, options), silent);
 assert.deepEqual(await sendWebPush(sub, 'a'.repeat(10000), env, options), silent);
});
test('sendWebPush: response failures and invalid keys -> correct result', async () => {
 assert.deepEqual(await sendWebPush(sub, null, env, { now, fetchImpl: async () => ({ ok: false, status: 410 }) }), { status: 'FAILED', gone: true });
 for (const key of ['', b64(new Uint8Array(31))]) assert.deepEqual(await sendWebPush(sub, 0, { ...env, VAPID_PRIVATE_KEY: key }, options), silent);
});
test('sendWebPush: mutated plaintext limit -> detected', async () => {
 const changed = await mutant('plaintext.length > 3993', 'plaintext.length >= 3993');
 const result = await changed.sendWebPush(sub, 'a'.repeat(3990), env, options);
 assert.throws(() => assert.deepEqual(result, { status: 'SENT', gone: false }), assert.AssertionError);
});
