import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as shield from '../lib/peak-sale-shield.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';

const row = (id, platform = 'shopee', status = 'AVAILABLE') => ({id, platform, status});
const snap = (...rows) => ({shelves: [{id: 'deals', items: rows}]});
const shift = value => typeof value === 'string' && /^2026-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
 ? new Date(Date.parse(value) + 4 * 86400000).toISOString()
 : Array.isArray(value) ? value.map(shift) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shift(child)])) : value;
const calendar = shift((await snapshotSample()).saleCalendar);
const start = Date.parse(calendar.studio.events[0].start);
const end = Date.parse(calendar.studio.events[0].end);
const opts = {now: start, allowFixtures: true};

async function mutant(before, after) {
 let source = await readFile(new URL('../lib/peak-sale-shield.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'mutation target exists');
 source = source.replace(before, after);
 for (const specifier of ['./sale-calendar.mjs', './site-snapshot.mjs', '../config/site-snapshot-v1.schema.json']) {
  source = source.replace(specifier, new URL(specifier, new URL('../lib/peak-sale-shield.mjs', import.meta.url)).href);
 }
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('readShield: fichier absent, JSON et erreurs -> résultat fidèle', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'shield-edge-'));
 try {
  const file = join(dir, 'data.json');
  assert.equal(await shield.readShield(file), null);
  await writeFile(file, '0'); assert.equal(await shield.readShield(file), 0);
  await writeFile(file, '{'); await assert.rejects(shield.readShield(file), SyntaxError);
  await assert.rejects(shield.readShield(null), TypeError);
  const broken = await mutant("error.code === 'ENOENT'", "error.code !== 'ENOENT'");
  await assert.rejects(async () => assert.equal(await broken.readShield(join(dir, 'missing')), null));
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('mergePeakCoupons: capture partielle et entrées invalides -> conservation ciblée', async () => {
 const previous = {observed_at: 'time', data: [{merchant: 'a', id: 0}, {merchant: 'b', id: -1}]};
 const fresh = {acquisition: {partial: true}, data: [{merchant: 'a', id: 0}]};
 assert.deepEqual(shield.mergePeakCoupons(previous, fresh).data, [fresh.data[0], {...previous.data[1], observed_at: 'time'}]);
 assert.deepEqual(shield.mergePeakCoupons(null, {acquisition: {partial: true}, data: []}).data, []);
 assert.equal(shield.mergePeakCoupons(previous, {data: []}).data.length, 0);
 assert.throws(() => shield.mergePeakCoupons(null, null), TypeError);
 assert.throws(() => shield.mergePeakCoupons(null, {acquisition: {partial: true}, data: null}), TypeError);
 const broken = await mutant('!fresh.acquisition?.partial', 'fresh.acquisition?.partial');
 assert.throws(() => assert.deepEqual(broken.mergePeakCoupons(previous, fresh).data, shield.mergePeakCoupons(previous, fresh).data));
});

test('snapshotQuality: état et plateforme -> seuls les disponibles comptent', async () => {
 assert.equal(shield.snapshotQuality(snap()).shopee, 0);
 assert.equal(shield.snapshotQuality(snap(row('0'), row('-1', 'shopee', 'EXPIRED'), row('999999999999', 'tiki'))).shopee, 1);
 assert.throws(() => shield.snapshotQuality(null), TypeError);
 assert.throws(() => shield.snapshotQuality({shelves: null}), TypeError);
 const broken = await mutant("row.status === 'AVAILABLE').length", "row.status !== 'AVAILABLE').length");
 assert.throws(() => assert.equal(broken.snapshotQuality(snap(row('0'))).shopee, 1));
});

test('retainedSnapshotPlatforms: échec et identité -> plateforme conservée', async () => {
 const old = snap({...row('0'), rank: 0});
 const current = snap({...row('0'), rank: 999999999});
 assert.deepEqual(shield.retainedSnapshotPlatforms(old, current, ['shopee']), ['shopee']);
 assert.deepEqual(shield.retainedSnapshotPlatforms(old, current, []), []);
 assert.deepEqual(shield.retainedSnapshotPlatforms(snap(), current, ['shopee']), []);
 assert.throws(() => shield.retainedSnapshotPlatforms(null, current), TypeError);
 assert.throws(() => shield.retainedSnapshotPlatforms(old, null), TypeError);
 const broken = await mutant('failures.includes(row.platform)', '!failures.includes(row.platform)');
 assert.throws(() => assert.deepEqual(broken.retainedSnapshotPlatforms(old, current, ['shopee']), ['shopee']));
});

test('peakWindow: limites de temps et calendrier invalide -> fenêtre vérifiée', async () => {
 assert.equal(shield.peakWindow(null, {now: 0}), null);
 assert.equal(shield.peakWindow(calendar, {...opts, now: start - 12 * 3600000 - 1}), null);
 assert.ok(shield.peakWindow(calendar, opts));
 assert.equal(shield.peakWindow(calendar, {...opts, now: end}), null);
 assert.throws(() => shield.peakWindow({}, opts));
 assert.throws(() => shield.peakWindow({records: null}, opts));
 const broken = await mutant("row.status === 'verified'", "row.status !== 'verified'");
 assert.throws(() => assert.ok(broken.peakWindow(calendar, opts)));
});

test('peakLightEnabled: jour local et override -> activation attendue', async () => {
 const day = Date.parse('2026-11-10T17:00:00Z');
 assert.equal(shield.peakLightEnabled(null, {now: day - 1}), false);
 assert.equal(shield.peakLightEnabled(null, {now: day}), true);
 assert.equal(shield.peakLightEnabled(null, {now: 0, explicit: true}), true);
 assert.equal(shield.peakLightEnabled(null, {now: -1}), false);
 assert.throws(() => shield.peakLightEnabled(null, {now: Infinity}), RangeError);
 assert.throws(() => shield.peakLightEnabled(null, {now: NaN}), RangeError);
 const broken = await mutant("=== '11-11'", "=== '11-12'");
 assert.throws(() => assert.equal(broken.peakLightEnabled(null, {now: day}), true));
});
