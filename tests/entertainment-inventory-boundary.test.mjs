import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEntertainmentInventory, collectThinCinemaFacts} from '../lib/entertainment-inventory.mjs';
import {DAY} from '../lib/recurring-events.mjs';
import {now, fallback, input, links, linkConfig} from '../fixtures/entertainment.sample.mjs';

const collect = rows => collectThinCinemaFacts(rows, {now, fixtureOnly: true});
const build = options => buildEntertainmentInventory({...input, ...options}, {now, config: linkConfig});

test('fallback: verified cheap day -> preserves price and conditions', () => {
 const row = fallback.find(item => item.kind === 'cheap_day');
 const result = collect([row]);
 assert.equal(result.records[0].price_vnd, row.price_vnd);
 assert.equal(result.records[0].conditions, row.conditions);
 assert.deepEqual(result.held, []);
});

test('fallback: missing source -> holds record', () => {
 const row = {...fallback[0], source_url: ''};
 const result = collect([row]);
 assert.deepEqual(result.records, []);
 assert.equal(result.held[0].reason, 'FALLBACK_EVIDENCE_INVALID');
});

test('fallback: exact expiry and minimum price -> enforce boundaries', () => {
 const row = fallback.find(item => item.kind === 'cheap_day');
 assert.equal(collect([{...row, price_vnd: 10000}]).records[0].price_vnd, 10000);
 assert.equal(collect([{...row, price_vnd: 9999}]).held[0].reason, 'CHEAP_DAY_CONDITIONS_REQUIRED');
 const atExpiry = Date.parse(row.verified_at) + 7 * DAY;
 assert.equal(collectThinCinemaFacts([row], {now: atExpiry - 1, fixtureOnly: true}).records.length, 1);
 assert.equal(collectThinCinemaFacts([row], {now: atExpiry, fixtureOnly: true}).held[0].reason, 'FALLBACK_EVIDENCE_INVALID');
});

test('fallback: duplicate shortcuts and invalid batch -> hold each without leaking records', () => {
 const row = fallback[0];
 const result = collect([row, {...row, id: 'other-shortcut'}, {...row, id: 'invalid', title: ''}]);
 assert.deepEqual(result.records, []);
 assert.equal(result.held.filter(item => item.reason === 'DUPLICATE_CINEMA_SHORTCUT').length, 2);
 assert.equal(result.held.find(item => item.id === 'invalid').reason, 'FALLBACK_IDENTITY_INVALID');
});

test('inventory: verified links -> project affiliate routes', () => {
 const result = build({showtimes: [], recurring: {}, links});
 const row = result.cinemaBlock.shortcuts[0];
 const link = links.find(item => item.platform === row.cinema_id);
 assert.equal(row.publicLinks.booking, link.goPath);
 assert.equal(result.goRoutes[link.goPath], link.aff_link);
 assert.equal(result.publication, 'HELD_FIXTURE');
});

test('inventory: no affiliate links -> retain fallback but hold action', () => {
 const result = build({showtimes: [], recurring: {}, links: []});
 assert.equal(result.cinemaBlock.status, 'COMPLETE');
 assert.ok(result.cinemaBlock.shortcuts.every(row => row.needs_affiliate && !row.publicLinks.booking));
 assert.equal(result.actionsHeld.length, fallback.length);
});

test('inventory: empty input -> no data and missing fallback', () => {
 const result = buildEntertainmentInventory({}, {now});
 assert.equal(result.status.honestyGate.status, 'NO_DATA');
 assert.equal(result.publication, 'HELD_MISSING_DATA');
 assert.ok(result.cinemaBlock.missing.includes('cheap_day'));
});

test('inventory: all invalid fallback records -> no public action survives', () => {
 const rows = fallback.map(row => ({...row, source_url: ''}));
 const result = build({showtimes: [], recurring: {}, fallback: rows, links});
 assert.equal(result.held.length, rows.length);
 assert.equal(result.status.honestyGate.status, 'NO_DATA');
 assert.deepEqual(result.goRoutes, {});
});

test('fallback: duplicate ids -> hold both even when payloads differ', () => {
 const row = fallback.find(item => item.kind === 'cheap_day');
 const result = collect([row, {...row, title: 'Khác'}]);
 assert.deepEqual(result.records, []);
 assert.deepEqual(result.held.map(item => item.reason), ['FALLBACK_IDENTITY_INVALID', 'FALLBACK_IDENTITY_INVALID']);
});

test('fallback: invalid inputs -> reject instead of producing inventory', () => {
 assert.throws(() => collectThinCinemaFacts(null, {now}), /THIN_CINEMA_INPUT_INVALID/);
 assert.throws(() => collectThinCinemaFacts([], {now: NaN}), /THIN_CINEMA_INPUT_INVALID/);
});

test('inventory: invalid clock or link registry -> reject input', () => {
 assert.throws(() => buildEntertainmentInventory({}, {now: NaN}), /ENTERTAINMENT_INPUT_INVALID/);
 assert.throws(() => buildEntertainmentInventory({links: null}, {now}), /ENTERTAINMENT_INPUT_INVALID/);
});
