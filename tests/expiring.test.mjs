import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const fixture = JSON.parse(await readFile(new URL('./fixtures/v2-337/expiry.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.now), hour = 3600000;
const at = hours => new Date(now + hours * hour).toISOString();
async function build(overrides = {}) {
 const sample = await snapshotSample();
 const catalog = structuredClone(sample.catalog);
 catalog.records = catalog.records.map(row => ({...row, source: fixture.source, observed_at: fixture.observed_at,
  expires_at: fixture.expires_at, refresh_by: fixture.refresh_by, ...overrides}));
 return buildSnapshot({fixtureOnly: true, catalog, links: sample.links}, {now, allowFixtures: true});
}
const items = snapshot => snapshot.shelves.flatMap(s => s.items);

test('expiring: real expiry within 24 hours -> published ids sorted by expiry', async () => {
 const sample = await snapshotSample();
 const seed = sample.quickPicks.records[0];
 // Distinct fixture titles survive semantic deduplication; IDs use the source platform.
 const records = [5, 1, 24].map((hours, index) => ({...seed, source: fixture.source, observed_at: fixture.observed_at,
  id: 'expiry-' + index, title: 'Mẫu' + index, expires_at: at(hours)}));
 const snapshot = buildSnapshot({fixtureOnly: true, quickPicks: {records}}, {now, allowFixtures: true});
 assert.deepEqual(snapshot.expiring, [1, 0, 2].map(index => seed.platform + ':expiry-' + index));
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('expiring: only refresh deadline or legacy expiresAt -> item retained but excluded', async () => {
 for (const overrides of [{expires_at: undefined}, {expires_at: undefined, expiresAt: at(1)}]) {
  const snapshot = await build(overrides);
  assert.ok(items(snapshot).length > 0);
  assert.deepEqual(snapshot.expiring, []);
  assert.ok(items(snapshot).every(item => !Object.hasOwn(item, 'expires_at')));
 }
});

test('expiring: exact now, beyond 24 hours and malformed expiry -> excluded', async () => {
 for (const expires_at of [at(0), at(24 + 1 / hour), 'invalid']) {
  assert.deepEqual((await build({expires_at})).expiring, []);
 }
 assert.ok((await build({expires_at: at(24)})).expiring.length > 0);
});

test('expiry separation: true deadline beyond refresh -> preserve both and old display cap', async () => {
 const snapshot = await build({expires_at: at(100), refresh_by: at(90)});
 assert.ok(items(snapshot).length > 0);
 for (const item of items(snapshot)) {
  assert.equal(item.expires_at, at(100));
  assert.equal(item.refresh_by, fixture.refresh_by);
  assert.equal(item.expiresAt, fixture.refresh_by);
 }
 assert.deepEqual(snapshot.expiring, []);
 const earlier = await build({expires_at: at(2), refresh_by: at(1)});
 for (const item of items(earlier)) {
  assert.equal(item.refresh_by, at(1));
  assert.equal(item.expiresAt, at(1));
  assert.equal(item.expires_at, at(2));
 }
});

test('expiring: over 12 and duplicate shelf ids -> earliest 12 unique ids', async () => {
 const sample = await snapshotSample(), seed = sample.quickPicks.records[0];
 const records = Array.from({length: 20}, (_, index) => ({...seed, source: fixture.source,
  observed_at: fixture.observed_at, id: 'load-' + index, title: 'Mẫu' + index, expires_at: at(20 - index)}));
 const snapshot = buildSnapshot({fixtureOnly: true, quickPicks: {records: [...records, records[0]]}}, {now, allowFixtures: true});
 assert.deepEqual(snapshot.expiring, Array.from({length: 12}, (_, index) => seed.platform + ':load-' + (19 - index)));
 assert.deepEqual(buildSnapshot({}, {now}).expiring, []);
});

test('expiring: runtime clock or hidden fixture -> no stale ids', async () => {
 const snapshot = await build();
 assert.ok(snapshot.expiring.length > 0);
 assert.deepEqual(currentSnapshot(snapshot, {now}).expiring, []);
 snapshot.fixtureOnly = false;
 assert.deepEqual(currentSnapshot(snapshot, {now: now + hour}).expiring, []);
});

test('expiring schema and gate: wrong type, excessive ids or malformed dates -> rejected', async () => {
 const snapshot = await build();
 const changed = structuredClone(snapshot);
 changed.expiring = 'refresh-only';
 assert.equal(validateSnapshot(changed, schema, {now, allowFixtures: true}).status, 'FAIL');
 const oversized = {...snapshot, expiring: Array(13).fill('id')};
 assert.ok(schemaErrors(oversized, schema).some(error => error.includes('maxItems')));
 for (const field of ['expires_at', 'refresh_by']) {
  const invalid = structuredClone(snapshot);
  items(invalid)[0][field] = 'invalid';
  assert.ok(schemaErrors(invalid, schema).some(error => error.includes(field)));
 }
});
