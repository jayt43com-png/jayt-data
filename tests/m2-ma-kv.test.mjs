// 11/12 M2: write the full voucher shelves to D1 jayt_kv (ma:<san>) so /ma no longer depends on the lite part
// (lite kept 24 codes per platform: Shopee 154 -> 24, chip 143 -> 13). Never cut; a drop over 1/2 keeps the old row.
import test from 'node:test';
import assert from 'node:assert/strict';
import {maPayloads, decideMaWrite, publishMaKv, MA_KEYS} from '../scripts/publish-ma-kv.mjs';

const v = (plat, n) => ({id: 'vouchers-' + plat, items: [...Array(n)].map((_, i) => ({id: plat + i, code: 'C' + i, platform: plat, status: 'AVAILABLE'}))});
const bundle = {generatedAt: '2026-12-11T05:00:00Z', routes: [{goPath: '/go/s0', aff_link: 'https://x/0'}, {goPath: '/go/other'}], snapshot: {shelves: [v('shopee', 154), v('tiktokshop', 14), v('lazada', 28), v('tiki', 22), v('cellphones', 25), {id: 'deals', items: [{id: 'd'}]}]}};

test('keys and full shelves, nothing cut', () => {
 const p = maPayloads(bundle);
 assert.deepEqual(Object.keys(p).sort(), ['ma:cellphones', 'ma:lazada', 'ma:shopee', 'ma:tiki', 'ma:tiktok']);
 assert.equal(p['ma:shopee'].items.length, 154);
 assert.equal(p['ma:tiktok'].shelf, 'vouchers-tiktokshop');
 assert.equal(p['ma:tiktok'].items.length, 14);
 assert.equal(MA_KEYS.length, 5);
});

test('union with the live D1 shelf: never fewer codes than customers see', () => {
 const d1Shelves = [{id: 'vouchers-lazada', items: [{id: 'lazada0'}, {id: 'lazadaX', goPath: '/go/lx'}]}];
 const p = maPayloads(bundle, {d1Shelves, d1Routes: [{goPath: '/go/lx'}]})['ma:lazada'];
 assert.equal(p.items.length, 29);
 assert.deepEqual(p.routes.map(r => r.goPath), ['/go/lx']);
});

test('payload carries the routes of its own codes and counts missing ones', () => {
 const b = structuredClone(bundle);
 b.snapshot.shelves[0].items[0].goPath = '/go/s0';
 b.snapshot.shelves[0].items[1].goPath = '/go/nope';
 const p = maPayloads(b)['ma:shopee'];
 assert.deepEqual(p.routes.map(r => r.goPath), ['/go/s0']);
 assert.equal(p.missing_routes, 1);
 assert.equal(p.items.length, 154);
});

test('drop over half keeps the old row; empty never written; growth written', () => {
 assert.equal(decideMaWrite(154, 76).write, false);
 assert.equal(decideMaWrite(154, 77).write, true);
 assert.equal(decideMaWrite(22, 0).write, false);
 assert.equal(decideMaWrite(0, 5).write, true);
});

test('publish: upsert per key with ON CONFLICT, one read, payload under 1 MB', async () => {
 const calls = [];
 const query = async (sql, params) => {
  calls.push({sql, params});
  if (/^SELECT/i.test(sql)) return {results: [{key: 'ma:shopee', payload: JSON.stringify({items: [...Array(154)]})}, {key: 'ma:tiki', payload: JSON.stringify({items: [...Array(60)]})}]};
  return {results: []};
 };
 const r = await publishMaKv(bundle, {query, now: Date.parse('2026-12-11T05:01:00Z')});
 assert.equal(calls.filter(c => /^SELECT/i.test(c.sql)).length, 2);
 const ups = calls.filter(c => /INSERT INTO jayt_kv/i.test(c.sql));
 assert.ok(ups.every(c => /ON CONFLICT\s*\(key\)\s*DO UPDATE/i.test(c.sql)));
 assert.deepEqual(ups.map(c => c.params[0]).sort(), ['ma:cellphones', 'ma:lazada', 'ma:shopee', 'ma:tiktok']);
 assert.equal(r.held['ma:tiki'], 'DROP_OVER_HALF');
 assert.ok(ups.every(c => Buffer.byteLength(c.params[1]) < 1e6));
});

test('sources: generated_at is the platform source time; a failed source keeps the old row; expired codes dropped', async () => {
 const calls = [];
 const query = async (sql, params) => { calls.push({sql, params}); return {results: []}; };
 const b = structuredClone(bundle);
 b.snapshot.shelves[1].items[0].expiresAt = '2026-12-10T00:00:00Z';
 const sources = {shopee: {ok: true, at: '2026-12-11T04:00:00Z'}, tiktok: {ok: true, at: '2026-12-11T05:00:30Z'}, lazada: {ok: false}, tiki: {ok: true, at: '2026-12-11T05:00:10Z'}, cellphones: {ok: true, at: '2026-12-11T05:00:20Z'}};
 const r = await publishMaKv(b, {query, now: Date.parse('2026-12-11T05:01:00Z'), sources});
 const ups = Object.fromEntries(calls.filter(c => /INSERT/.test(c.sql)).map(c => [c.params[0], c.params]));
 assert.equal(r.held['ma:lazada'], 'SOURCE_ERROR');
 assert.equal(ups['ma:shopee'][2], '2026-12-11T04:00:00Z');
 assert.equal(ups['ma:tiktok'][2], '2026-12-11T05:00:30Z');
 assert.equal(r.written['ma:tiktok'], 13);
});

test('age guard: skip when ma:* was written < 25 min ago; run when older or unknown', async () => {
 const {decideSkip} = await import('../scripts/ma-kv-age.mjs');
 const now = Date.parse('2026-12-11T10:30:00Z');
 assert.equal(decideSkip('2026-12-11T10:10:00Z', now).skip, true);
 assert.equal(decideSkip('2026-12-11T10:04:00Z', now).skip, false);
 assert.equal(decideSkip(null, now).skip, false);
});

test('only: a workflow writes just its own keys (ma:shopee by coupon-shopee-hourly)', async () => {
 const calls = [];
 const query = async (sql, params) => { calls.push({sql, params}); return {results: []}; };
 const r = await publishMaKv(bundle, {query, now: Date.parse('2026-12-11T05:01:00Z'), only: ['shopee'], sources: {shopee: {ok: true, at: '2026-12-11T05:00:00Z'}}});
 const keys = calls.filter(c => /INSERT/.test(c.sql)).map(c => c.params[0]);
 assert.deepEqual(keys, ['ma:shopee']);
 assert.deepEqual(Object.keys(r.written), ['ma:shopee']);
});

// 12/12 M2 (TĐH, luật 22): ma:shopee trần lớn của job mã giờ không bị kệ trần 150 của vòng dữ liệu đè khi còn mới.
test('a smaller-cap shelf does not overwrite a fresh larger-cap ma:shopee row', async () => {
 const now = Date.parse('2026-12-12T19:00:00Z');
 const prev = JSON.stringify({tran: 300, refreshedAt: '2026-12-12T17:34:00Z', items: [...Array(290)].map((_, i) => ({id: 'p' + i}))});
 const mk = (tran, refreshedAt) => async (sql, params) => { if (/INSERT/.test(sql)) mk.calls.push(params[0]); return {results: /FROM jayt_kv/.test(sql) ? [{key: 'ma:shopee', payload: tran ? prev : prev.replace('"tran":300,', '').replace('17:34', refreshedAt)}] : []}; };
 const small = {...bundle, snapshot: {shelves: bundle.snapshot.shelves.map(s => s.id === 'vouchers-shopee' ? {...s, tran: 150} : s)}};
 mk.calls = []; let r = await publishMaKv(small, {query: mk(true), now, only: ['shopee']});
 assert.equal(r.held['ma:shopee'], 'GIU_BAN_TRAN_LON'); assert.deepEqual(mk.calls, []);
 mk.calls = []; r = await publishMaKv(small, {query: mk(true), now: now + 3 * 3600000, only: ['shopee']});
 assert.deepEqual(mk.calls, ['ma:shopee'], 'older than 3 hours: written as usual');
 const big = {...bundle, snapshot: {shelves: bundle.snapshot.shelves.map(s => s.id === 'vouchers-shopee' ? {...s, tran: 300} : s)}};
 mk.calls = []; r = await publishMaKv(big, {query: mk(true), now, only: ['shopee']});
 assert.deepEqual(mk.calls, ['ma:shopee'], 'same cap: normal rules');
});
