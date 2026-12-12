// 12/12 M2 (TĐH U2): lượt 48960285190 bị cổng ghi giữ vì CellphoneS 114 < 117, TikTok 23 < 24 sau khi live-deal-verify bỏ món hết hàng.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fillShortPlatforms} from '../lib/d1-enrich-from-bundle.mjs';
import {snapshotWriteGate, snapshotStats} from '../lib/snapshot-write-gate.mjs';

const ke = (p, n, t = '') => Array.from({length: n}, (_, i) => ({id: `${p}:${t}${i}`, platform: p, title: 't', priceVnd: 9000, goPath: '/go/x'}));
const snap = items => ({generatedAt: '2026-12-12T11:00:00Z', shelves: [{id: 'deals', items}]});
const moi = (P, i, extra = {}) => ({id: `${P}:moi${i}`, platform: P, title: 'm', priceVnd: 50000, discountRate: i, goPath: '/go/m' + i, imageRemote: 'https://cdn.example/a.jpg', ...extra});

test('duong: bu dung phan hut bang mon vua kiem, giam sau truoc, cong ghi dat', () => {
 const cur = snap([...ke('cellphones', 117, 'cu'), ...ke('tiktokshop', 24, 'cu')]), next = snap([...ke('cellphones', 114), ...ke('tiktokshop', 23)]);
 assert.equal(snapshotWriteGate({next, current: cur}).ok, false);
 const r = fillShortPlatforms(next, snapshotStats(cur).deals, [...[10, 50, 30, 40].map(i => moi('CellphoneS', i)), moi('TikTok', 20)]);
 assert.deepEqual(r, {added: 4, byPlatform: {cellphones: 3, tiktokshop: 1}, short: {}});
 assert.equal(snapshotWriteGate({next, current: cur}).ok, true);
 const them = next.shelves[0].items.filter(x => x.added_by === 'd1-enrich');
 assert.deepEqual(them.map(x => x.discountRate), [50, 40, 30, 20]);
 assert.ok(them.every(x => x.image === 'https://cdn.example/a.jpg' && !('imageRemote' in x)));
});

test('am: thieu anh, thieu /go, thieu gia, trung id thi khong bu; kho khong du thi cong van chan', () => {
 const cur = snap(ke('tiki', 5)), next = snap([...ke('tiki', 2), {...moi('tiki', 1), id: 'trung'}]);
 const r = fillShortPlatforms(next, snapshotStats(cur).deals, [moi('Tiki', 1, {imageRemote: '/assets/a.webp'}), moi('Tiki', 2, {goPath: 'https://x'}), moi('Tiki', 3, {priceVnd: 0}), moi('Tiki', 4, {id: 'trung'}), moi('Tiki', 5)]);
 assert.deepEqual(r, {added: 1, byPlatform: {tiki: 1}, short: {tiki: 1}});
 assert.equal(snapshotWriteGate({next, current: cur}).ok, false);
});

test('bien: san du hoac nhieu hon thi khong them; khong co goi dang chay thi khong lam gi', () => {
 const next = snap(ke('shopee', 3));
 assert.equal(fillShortPlatforms(next, {shopee: 3}, [moi('Shopee', 1)]).added, 0);
 assert.equal(fillShortPlatforms(next, null, [moi('Shopee', 1)]).added, 0);
 assert.equal(next.shelves[0].items.length, 3);
});

test('noi day: publish-d1-enrich --out bu san hut vao tep ung vien', () => {
 const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bu-san-')), w = (n, v) => { const p = path.join(d, n); fs.writeFileSync(p, JSON.stringify(v)); return p; };
 const b = w('b.json', {snapshot: {shelves: []}, liveDealsMulti: [10, 20, 30].map(i => moi('CellphoneS', i))}), c = w('c.json', {snapshot: snap(ke('cellphones', 2)), routes: []}), cur = w('cur.json', {snapshot: snap(ke('cellphones', 4, 'cu')), routes: []});
 const log = execFileSync(process.execPath, ['scripts/publish-d1-enrich.mjs', b, '--d1-file', c, '--out', c + '.out', '--current-file', cur], {encoding: 'utf8'});
 assert.match(log, /"buSan":\{"added":2,"byPlatform":\{"cellphones":2\},"short":\{\}\}/);
 assert.equal(snapshotStats(JSON.parse(fs.readFileSync(c + '.out', 'utf8'))).deals.cellphones, 4);
});