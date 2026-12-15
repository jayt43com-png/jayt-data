import test from 'node:test'; import assert from 'node:assert/strict';
import {phanCron, haiLanTruoc, xet, grace, docLich, boChuThich, UU_TIEN} from '../scripts/nhip-chung.mjs';
const T = Date.parse('2026-12-15T10:30:00Z');
test('cron: hai lan truoc dung theo UTC', () => {
 assert.deepEqual(haiLanTruoc([phanCron('9 * * * *')], T).map(x => new Date(x).toISOString()), ['2026-12-15T10:09:00.000Z', '2026-12-15T09:09:00.000Z']);
 assert.deepEqual(haiLanTruoc([phanCron('*/10 * * * *')], T).map(x => new Date(x).toISOString()), ['2026-12-15T10:30:00.000Z', '2026-12-15T10:20:00.000Z']);
 assert.deepEqual(haiLanTruoc([phanCron('0 */2 * * *'), phanCron('0 1-23/2 * * *')], T).map(x => new Date(x).toISOString()), ['2026-12-15T10:00:00.000Z', '2026-12-15T09:00:00.000Z']);
 const tuan = haiLanTruoc([phanCron('0 20 * * 0')], T); // CN 20:00
 assert.equal(new Date(tuan[0]).toISOString(), '2026-12-13T20:00:00.000Z');
});
test('xet: khong day hon cron, chi bu luot bi bo', () => {
 const t0 = Date.parse('2026-12-15T10:09:00Z'), t1 = t0 - 3600e3;
 assert.equal(xet({t0, t1, lanCuoi: t0 + 30e3, now: T}).viec, 'du');
 assert.equal(xet({t0, t1, lanCuoi: t1, now: t0 + 5 * 60e3}).viec, 'cho', 'chua qua grace 9p');
 const k = xet({t0, t1, lanCuoi: t1 + 60e3, now: T}); assert.equal(k.viec, 'kich'); assert.equal(k.qua_han, false);
 assert.equal(xet({t0, t1, lanCuoi: t1 - 3600e3, now: T}).qua_han, true, 'lo 2 lan lien tiep');
 assert.equal(grace(10), 4); assert.equal(grace(60), 9); assert.equal(grace(1440), 20);
});
test('doc lich that: bo radar va chinh no, uu tien co trong repo', () => {
 const ds = docLich('.github/workflows').map(w => w.f);
 assert.ok(!ds.includes('nhip-chung.yml') && !ds.includes('radar-ma.yml'));
 for (const f of UU_TIEN) assert.ok(ds.includes(f), f);
});
test('lich da khoa bang # khong bi kich nham (15/12 M4)', () => {
 assert.doesNotMatch(boChuThich("on:\n  # schedule:\n    # - cron: '*/30 * * * *'\n  workflow_dispatch:\n"), /cron/);
 assert.match(boChuThich("on:\n  schedule:\n    - cron: '5 * * * *' # ghi chu\n"), /cron: '5 /);
 const f = docLich('.github/workflows').map(x => x.f);
 for (const x of ['san-live-lazmall-tiktok.yml', 'san-m6-canh-ho.yml', 'lazada-deep-deals.yml', 'tiki-public-deals.yml', 'san-an-uong.yml', 'san-notify-check.yml']) assert.ok(!f.includes(x), x);
 assert.ok(f.includes('san-live-m3-m4.yml') && f.includes('khach-thay.yml'));
});
