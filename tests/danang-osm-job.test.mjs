import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {parseOpeningHours, osmVenues} from '../scripts/danang-osm-job.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';

test('scheduled live feed refreshes OSM venues before snapshot publication and skips fixtures', () => {
 const workflow = readFileSync(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 const step = workflow.split(/(?=^      - name:)/m).find(block => block.includes('run: node scripts/danang-osm-job.mjs'));
 assert.ok(step, 'scheduled feed must call the OSM job');
 assert.match(workflow, /cron: '0 \*\/2 \* \* \*'/);
 assert.match(step, /if: env\.FIXTURES != 'true' && \(github\.event_name == 'workflow_dispatch' \|\| github\.event\.schedule == '0 \*\/2 \* \* \*'\)/);
 const publish = workflow.indexOf('run: node scripts/cloud-feed-jobs.mjs --live');
 assert.ok(publish > workflow.indexOf('run: node scripts/danang-osm-job.mjs'), 'refresh must precede snapshot input loading');
});

test('opening_hours: simple rules parse, anything else is rejected (never guessed)', () => {
 assert.deepEqual(parseOpeningHours('Mo-Su 07:00-22:30'), [{open: '07:00', close: '22:30', days: [0, 1, 2, 3, 4, 5, 6].sort(), closes_next_day: false}].map(x => ({...x, days: [0, 1, 2, 3, 4, 5, 6]})));
 assert.deepEqual(parseOpeningHours('Mo-Fr 8:00-17:00; Sa 08:00-12:00')?.map(x => [x.days.join(''), x.open, x.close]), [['12345', '08:00', '17:00'], ['6', '08:00', '12:00']]);
 assert.equal(parseOpeningHours('18:00-02:00')[0].closes_next_day, true);
 assert.equal(parseOpeningHours('24/7')[0].days.length, 7);
 for (const bad of ['Mo-Fr sunrise-sunset', 'Mo-Fr 08:00-17:00 "by appointment"', 'PH off', '', null, 'Mo 09:00-09:00', 'Mo-Fr 25:00-26:00']) assert.equal(parseOpeningHours(bad), null);
});

test('osm venues: only places with parseable hours, each with an OSM source and 72h evidence window', () => {
 const now = Date.parse('2026-11-15T03:00:00Z');
 const json = {elements: [
  {type: 'node', id: 1, lat: 16.05, lon: 108.2, tags: {amenity: 'cafe', name: 'A Cafe', opening_hours: 'Mo-Su 07:00-22:00'}},
  {type: 'node', id: 2, lat: 16.05, lon: 108.2, tags: {amenity: 'cafe', name: 'B Cafe', opening_hours: 'by appointment'}},
  {type: 'node', id: 3, lat: 16.05, lon: 108.2, tags: {amenity: 'cafe', name: 'C Cafe'}}]};
 const out = osmVenues(json, {now});
 assert.equal(out.venues.length, 1); assert.equal(out.held.bad_hours, 1);
 assert.equal(out.venues[0].hours.source_url, 'https://www.openstreetmap.org/node/1');
 const projected = projectDanangVenues(out, {now}).venues[0];
 assert.equal(projected.hoursState, 'AVAILABLE');
 assert.ok(projected.hours.closesAt, 'open at 10:00 Da Nang time');
 assert.equal(projectDanangVenues(out, {now: now + 4 * 86400000}).venues[0].hoursState, 'MISSING');
});
test('osm cinemas are listed by name even without opening_hours; unnamed ones are dropped', () => {
 const now = Date.parse('2026-11-15T03:00:00Z');
 const out = osmVenues({elements: [
  {type: 'node', id: 10, lat: 16.06, lon: 108.21, tags: {amenity: 'cinema', name: 'CGV Test', 'addr:street': 'Tran Phu'}},
  {type: 'node', id: 11, lat: 16.06, lon: 108.21, tags: {amenity: 'cinema'}}]}, {now});
 assert.equal(out.venues.length, 0);
 assert.deepEqual(out.cinemas.map(c => [c.name, c.source_url]), [['CGV Test', 'https://www.openstreetmap.org/node/10']]);
});

import {fetchOverpass} from '../scripts/danang-osm-job.mjs';
test('overpass: a 504 on the first server falls through to the next mirror; all failing returns the last status', async () => {
 const calls = [];
 const fetchImpl = async url => { calls.push(url); return calls.length < 3 ? {status: 504} : {status: 200}; };
 const ok = await fetchOverpass(fetchImpl, {endpoints: ['a', 'b', 'c'], attempts: 1, wait: async () => {}});
 assert.equal(ok.status, 200); assert.deepEqual(calls, ['a', 'b', 'c']);
 const bad = await fetchOverpass(async () => ({status: 504}), {endpoints: ['a', 'b'], attempts: 2, wait: async () => {}});
 assert.equal(bad.status, 504);
 const thrown = await fetchOverpass(async () => { throw new Error('net'); }, {endpoints: ['a'], attempts: 1, wait: async () => {}});
 assert.equal(thrown.status, 0);
});

test('overpass: 200 with an XML error body falls through to the next mirror (08/12 DANANG_OSM_FAILED)', async () => {
 const calls = [];
 const fetchImpl = async url => { calls.push(url); return calls.length === 1 ? {status: 200, text: async () => '<?xml version="1.0"?><osm><remark>runtime error</remark></osm>'} : {status: 200, text: async () => '{"elements":[]}'}; };
 const r = await fetchOverpass(fetchImpl, {wait: async () => {}});
 assert.equal(calls.length, 2);
 assert.equal(r.status, 200);
 assert.deepEqual(await r.json(), {elements: []});
});

test('15/12 S67: 200 + JSON nhung thieu (remark loi, goc cu) thi hoi may khac; khong may nao tot hon thi lay ban nhieu nhat', async () => {
 const now = Date.parse('2026-12-15T05:31:00Z'), tra = o => ({status: 200, text: async () => JSON.stringify(o)});
 const moi = {osm3s: {timestamp_osm_base: '2026-12-15T05:00:00Z'}, elements: [1, 2, 3]}, cu = {osm3s: {timestamp_osm_base: '2026-12-01T00:00:00Z'}, elements: [1, 2]}, dở = {...moi, remark: 'runtime error: Query timed out', elements: [1]};
 const ds = [dở, cu, moi]; let i = 0;
 const r = await fetchOverpass(async () => tra(ds[i++]), {endpoints: ['a', 'b', 'c'], attempts: 1, wait: async () => {}, now});
 assert.equal(r.endpoint, 'c'); assert.equal((await r.json()).elements.length, 3);
 i = 0; const t = await fetchOverpass(async () => tra([dở, cu][i++]), {endpoints: ['a', 'b'], attempts: 1, wait: async () => {}, now});
 assert.equal(t.thieu, 'GOC_CU'); assert.equal(t.n, 2);
});
test('15/12 S67: cho vang mat duoc giu toi het han cua no; qua han, hoac nguon tra ve ma khong con dat thi khong giu', async () => {
 const {giuChoVang} = await import('../scripts/danang-osm-job.mjs');
 const now = Date.parse('2026-12-15T05:31:00Z'), con = '2026-12-18T04:20:00Z', het = '2026-12-15T05:00:00Z';
 const truoc = {venues: [{id: 'osm-node-1', name: 'Highlands', hours: {expires_at: con}}, {id: 'osm-node-2', name: 'Qua han', hours: {expires_at: het}}, {id: 'osm-node-3', name: 'Doi gio', hours: {expires_at: con}}], cinemas: [{id: 'osm-node-9', name: 'Galaxy Cinema', expires_at: con}]};
 const out = {venues: [], cinemas: []};
 assert.deepEqual(giuChoVang(out, truoc, [{type: 'node', id: 3}], now), ['Highlands', 'Galaxy Cinema']);
 assert.equal(out.cinemas[0].expires_at, con); assert.equal(out.venues.length, 1);
});
