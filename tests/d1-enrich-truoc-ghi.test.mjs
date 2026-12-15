// 12/12 M1 (TĐH P0, luật 22): gắn d1-enrich vào gói ỨNG VIÊN trên tệp trước khi ghi (publish-d1-enrich --d1-file --out).
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {snapshotStats} from '../lib/snapshot-write-gate.mjs';

const FUT = new Date(Date.now() + 5 * 864e5).toISOString();
const env0 = items => ({snapshot: {generatedAt: '2026-12-12T00:00:00.000Z', shelves: [{id: 'deals', items}]}, routes: [], resolver: {links: {}}});
const deal = (id, platform, extra = {}) => ({id, platform, priceVnd: 100000, price_after_coupon: 80000, best_coupon: {code: 'X', expires_at: FUT}, image: 'https://img.example/x.jpg', goPath: '/go/snapshot-' + id, ...extra});
// 15/12 M1: trên GitHub có khóa D1 nên bước bù sàn hụt đọc GÓI THẬT đang chạy, kết quả test đổi theo production (vòng 49425145480 đỏ vì gói thật có Lazada).
// Test chạy không khóa; gói đang chạy chỉ đưa vào bằng --current-file.
const MOI_TRUONG = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:CLOUDFLARE_|JAYT_D1_)/.test(k)));
function run(candidate, bundle, args = [], dangChay = null) {
 const d = mkdtempSync(join(tmpdir(), 'enrich-')), p = join(d, 'p.json'), b = join(d, 'b.json'), out = join(d, 'out.json');
 writeFileSync(p, JSON.stringify(candidate)); if (bundle !== null) writeFileSync(b, JSON.stringify(bundle));
 if (dangChay) { const c = join(d, 'c.json'); writeFileSync(c, JSON.stringify(dangChay)); args = [...args, '--current-file', c]; }
 const r = spawnSync(process.execPath, ['scripts/publish-d1-enrich.mjs', b, '--d1-file', p, ...args, '--out', out], {encoding: 'utf8', env: {...MOI_TRUONG, JAYT_SKIP_PROD_IMG_PROBE: '1'}});
 return {r, out, has: existsSync(out), stats: existsSync(out) ? snapshotStats(JSON.parse(readFileSync(out, 'utf8'))) : null};
}

test('duong: mon Lazada/TikTok tu liveDealsMulti duoc gan vao goi ung vien truoc khi ghi', () => {
 const x = run(env0([{id: 't1', platform: 'tiki'}]), {snapshot: {shelves: []}, liveDealsMulti: [deal('l1', 'Lazada'), deal('k1', 'TikTok')]});
 assert.equal(x.r.status, 0, x.r.stderr); assert.equal(x.has, true);
 assert.deepEqual(x.stats.deals, {tiki: 1, lazada: 1, tiktokshop: 1});
});

test('am: thieu goi bundle thi loi, KHONG ghi tep (workflow giu goi chua gan, cong chan neu thieu)', () => {
 const x = run(env0([{id: 't1', platform: 'tiki'}]), null);
 assert.notEqual(x.r.status, 0); assert.equal(x.has, false);
});

test('am: mon het han ma / khong anh https / khong goPath khong duoc gan', () => {
 const x = run(env0([{id: 't1', platform: 'tiki'}]), {snapshot: {shelves: []}, liveDealsMulti: [
  deal('a', 'Lazada', {best_coupon: {code: 'X', expires_at: '2020-01-01T00:00:00Z'}}), deal('b', 'Lazada', {image: 'http://x/y.jpg'}), deal('c', 'Lazada', {goPath: 'x'})]});
 assert.equal(x.r.status, 0, x.r.stderr); assert.deepEqual(x.stats.deals, {tiki: 1});
});

test('bien: khong co gi de gan thi tep ra van du mon nhu goi ung vien (khong rot mon nao)', () => {
 const x = run(env0([{id: 't1', platform: 'tiki'}, {id: 'c1', platform: 'cellphones'}]), {snapshot: {shelves: []}, liveDealsMulti: []});
 assert.equal(x.r.status, 0, x.r.stderr); assert.deepEqual(x.stats.deals, {tiki: 1, cellphones: 1});
});

test('bien: --out ma khong co --d1-file thi tu choi', () => {
 const r = spawnSync(process.execPath, ['scripts/publish-d1-enrich.mjs', 'x.json', '--out', join(tmpdir(), 'nope.json')], {encoding: 'utf8'});
 assert.equal(r.status, 64);
});

test('workflow: buoc ghi goi gan d1-enrich truoc publish-snapshot-d1, khong con ignoreAddedBy', () => {
 const y = readFileSync('.github/workflows/vong-du-lieu-cloud.yml', 'utf8');
 const a = y.indexOf('--d1-file "$P" --out "$P.enriched"'), b = y.indexOf('node scripts/publish-snapshot-d1.mjs', a);
 assert.ok(a > 0 && b > a); assert.equal(/JAYT_ENRICH_FOLLOWS|ignoreAddedBy/.test(y + readFileSync('scripts/publish-snapshot-d1.mjs', 'utf8')), false);
});

test('15/12: bu san hut theo goi dang chay: mon giu gia that, ma het han va gia sau ma bi bo; ma con han giu nguyen', () => {
 const cu = env0([{id: 't0', platform: 'tiki'}, {id: 'l0', platform: 'lazada'}, {id: 'l9', platform: 'lazada'}]);
 const het = {...deal('het', 'Lazada', {best_coupon: {code: 'CU', expires_at: '2020-01-01T00:00:00Z'}}), coupons_applicable: [{code: 'CU'}]};
 const x = run(env0([{id: 't1', platform: 'tiki'}]), {snapshot: {shelves: []}, liveDealsMulti: [het, deal('con', 'Lazada'), deal('http', 'Lazada', {image: 'http://x/y.jpg'})]}, [], cu);
 assert.equal(x.r.status, 0, x.r.stderr); assert.deepEqual(x.stats.deals, {tiki: 1, lazada: 2});
 const items = JSON.parse(readFileSync(x.out, 'utf8')).snapshot.shelves[0].items, a = items.find(i => i.id === 'het'), b = items.find(i => i.id === 'con');
 assert.equal(a.priceVnd, 100000); for (const k of ['best_coupon', 'price_after_coupon', 'coupon_ids', 'coupons_applicable']) assert.equal(k in a, false, k);
 assert.equal(b.best_coupon.code, 'X'); assert.equal(b.price_after_coupon, 80000);
});

test('15/12 S60: mon san co trong goi chinh duoc gan loai o buoc ghi, khong them khong bot mon', () => {
 const x = run(env0([{id: 't1', platform: 'tiki', title: 'Sạc Anker Nano 1C 100W'}, {id: 't2', platform: 'shopee', title: 'Mô hình robot'}]), {snapshot: {shelves: []}, liveDealsMulti: []});
 assert.equal(x.r.status, 0, x.r.stderr); const it = JSON.parse(readFileSync(x.out, 'utf8')).snapshot.shelves[0].items;
 assert.deepEqual(it.map(i => [i.id, i.loai]), [['t1', 'sac'], ['t2', undefined]]);
});
