import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {buildDanangFeed, refreshDanangFeed, recoverDanangInput, runDanangJob, validateDanangInput, danangDataStatus} from '../scripts/danang-live-job.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot} from '../lib/site-snapshot.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('fixtures/danang-places-and-movies.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-09T12:00:00+07:00');
const copy = () => structuredClone(fixture);

test('DN-01/02/03: 60 restaurants, 40 cafes with 3 sourced attributes, CGV/Metiz/Galaxy within 24h', () => {
 const feed = buildDanangFeed(copy(), {now});
 assert.deepEqual(feed.coverage, {restaurants:60,cafes:40,cinemas:3});
 assert.equal(feed.honestyGate, 'PASS');
 assert.equal(feed.fixtureOnly, true);
 for (const place of feed.places) {
  assert.equal(place.isOpenNow, true);
  assert.equal(place.closesAtLabel, '22:00');
  assert.ok(place.facts.every(row => row.source_url && Date.parse(row.expires_at) > now));
  if (place.kind === 'cafe') assert.ok(place.facts.filter(row => row.type === 'cafe_attr').length >= 3);
 }
 for (const film of feed.entertainment.films) assert.ok(film.nextShowtimes.every(time => Date.parse(time) > now && Date.parse(time) <= now+86400000));
 assert.ok(feed.entertainment.films.every(row => Object.keys(row.publicLinks).length === 0));
 assert.ok(feed.outbox.some(row => row.code === 'MISSING_AFFILIATE'));
});

test('expiry boundary excludes 100% of expired facts and 24h-old cinema rows', () => {
 const feed = buildDanangFeed(copy(), {now:Date.parse('2026-11-10T06:00:00+07:00')});
 assert.equal(feed.ledger.records.length, 0);
 assert.equal(feed.entertainment.films.length, 0);
 assert.equal(feed.sources.records.length, 0);
 assert.equal(feed.outbox.filter(row => row.code === 'EXPIRING_SOON').length, 0);
 assert.equal(feed.status, 'NEEDS_DATA');
});

test('EXPIRING_SOON is strict <12h, excludes expired, never renews source time', () => {
 const input = copy();
 const expiry = '2026-11-09T23:59:59+07:00';
 input.rows[0].expires_at = expiry;
 assert.equal(buildDanangFeed(input, {now}).outbox.filter(row => row.code === 'EXPIRING_SOON').length, 1);
 const edge = now + 6*3600000;
 const before = buildDanangFeed(copy(), {now:edge});
 assert.equal(before.outbox.filter(row => row.code === 'EXPIRING_SOON').length, 0);
 const after = buildDanangFeed(copy(), {now:edge+1});
 assert.equal(after.outbox.filter(row => row.code === 'EXPIRING_SOON').length, fixture.rows.length+fixture.showtimes.length);
 assert.equal(after.ledger.records[0].verified_at, '2026-11-08T23:00:00.000Z');
});

test('expiry alerts retain verified cinema rows after their last show, without publishing past starts', () => {
 const input = copy();
 input.showtimes.forEach(row => { row.showtimes = '18:00'; });
 const late = Date.parse('2026-11-09T20:00:00+07:00');
 const feed = buildDanangFeed(input, {now:late});
 // V2-318 C7: elapsed films stay in the full list; only their spotlight expires.
 assert.deepEqual(new Set(feed.entertainment.films.map(row => row.cinema_id)), new Set(input.showtimes.map(row => row.cinema_id)));
 assert.ok(feed.entertainment.films.every(row => !row.spotlight && !row.nextShowtimes.length && !row.next_showtime));
 const alerts = feed.outbox.filter(row => row.code === 'EXPIRING_SOON' && row.item === 'V2-260');
 assert.equal(alerts.length, 3);
 assert.ok(alerts.every(row => Date.parse(row.expires_at) > late && Date.parse(row.expires_at) - late < 12*3600000));
 input.showtimes[0].status = 'draft_agy';
 assert.equal(buildDanangFeed(input, {now:late}).outbox.filter(row => row.code === 'EXPIRING_SOON' && row.item === 'V2-260').length, 2);
 const nextDay = buildDanangFeed(input, {now:Date.parse('2026-11-10T01:00:00+07:00')});
 assert.equal(nextDay.entertainment.films.length, 0);
 assert.equal(nextDay.outbox.filter(row => row.code === 'EXPIRING_SOON' && row.item === 'V2-260').length, 2);
});

test('hours use Vietnamese civil time: overnight, split shifts, exact close and exception', () => {
 const input = copy(), row = input.rows[0];
 const weekly = {week:Object.fromEntries(Array.from({length:7}, (_,day)=>[day,[['20:00','02:00']]]))};
 row.value = JSON.stringify(weekly);
 let feed = buildDanangFeed(input, {now:Date.parse('2026-11-10T01:59:59+07:00')});
 assert.equal(feed.places[0].isOpenNow, true);
 assert.equal(feed.places[0].closesAtLabel, '02:00');
 assert.equal(buildDanangFeed(input, {now:Date.parse('2026-11-10T02:00:00+07:00')}).places[0].isOpenNow, false);
 weekly.exceptions = {'2026-11-10':[]}; row.value = JSON.stringify(weekly);
 assert.equal(buildDanangFeed(input, {now:Date.parse('2026-11-10T01:00:00+07:00')}).places[0].isOpenNow, false);
 weekly.week['1'] = [['06:00','11:00'],['13:00','22:00']]; row.value = JSON.stringify(weekly);
 assert.equal(buildDanangFeed(input, {now}).places[0].isOpenNow, false);
});

test('a missing price never erases independently sourced hours or other cafes', () => {
 const input = copy(); input.rows = input.rows.filter(row => row.venue_id !== 'restaurant-1' || row.type === 'venue_hours');
 const feed = buildDanangFeed(input, {now});
 assert.equal(feed.places.find(row => row.id === 'restaurant-1').isOpenNow, true);
 assert.equal(feed.coverage.restaurants, 59);
 assert.equal(feed.coverage.cafes, 40);
});

test('recovery preserves only still-fresh source facts and shows, with no timestamp extension', () => {
 const old = copy(), missing = {fixtureOnly:true, rows:[],showtimes:[],preview:{venues:[]}};
 const input = recoverDanangInput(missing, old, {now});
 assert.deepEqual(buildDanangFeed(input, {now}).coverage, {restaurants:60,cafes:40,cinemas:3});
 const expired = recoverDanangInput(missing, old, {now:now+24*3600000});
 assert.equal(buildDanangFeed(expired, {now:now+24*3600000}).ledger.records.length, 0);
 const live = recoverDanangInput({rows:[],showtimes:[]}, old, {now});
 assert.equal(live.rows.length, 0, 'fixture cache never becomes production');
});

test('refresh removes yesterday, expired attributes, and past showtimes on every export', () => {
 const feed = buildDanangFeed(copy(), {now});
 const late = refreshDanangFeed(feed, {now:Date.parse('2026-11-09T20:00:00+07:00')});
 assert.deepEqual(late.entertainment.films[0].nextShowtimes, ['2026-11-09T15:00:00.000Z']);
 assert.equal(refreshDanangFeed(feed, {now:now+86400000}).ledger.records.length, 0);
});

test('refresh preserves names, affiliate registry and independently sourced recurring events', () => {
 const input = copy();
 input.entertainment.links = [{destination_url: input.showtimes[0].booking_url, goPath:'/go/cgv', status:'draft_agy'}];
 input.entertainment.recurring = {rules:[{id:'sourced-event', title:'Fixture event', location:'Fixture location',
  days:[0,1,2,3,4,5,6], start_time:'18:00', end_time:'22:00', ends_next_day:false,
  season:{from:'2026-11-09',through:'2026-11-10'}, status:'verified', source_type:'official_site',
  source_url:'https://fixture.example.invalid/event', verified_by:'Fixture verifier',
  verified_at:'2026-11-09T06:00:00+07:00', expires_at:'2026-11-10T06:00:00+07:00'}], exceptions:[]};
 const feed = buildDanangFeed(input, {now}), refreshed = refreshDanangFeed(feed, {now});
 assert.equal(refreshed.places[0].name, input.preview.venues[0].name);
 assert.deepEqual(refreshed.links, input.entertainment.links);
 assert.deepEqual(refreshed.entertainment.actionsHeld, feed.entertainment.actionsHeld);
 assert.deepEqual(refreshed.entertainment.events, feed.entertainment.events);
 assert.ok(refreshed.entertainment.events.length);
 assert.ok(feed.outbox.some(row => row.code === 'EXPIRING_SOON' && row.item === 'V2-260' && row.id === 'sourced-event-2026-11-09'));
});

test('site-snapshot includes cafe and movie data without exposing raw source or booking URLs', () => {
 const feed = buildDanangFeed(copy(), {now});
 const snapshot = buildSnapshot({danang:feed}, {now,allowFixtures:true});
 assert.equal(snapshot.shelves.find(row => row.id === 'danang-coffee').items.length,120);
 assert.equal(snapshot.shelves.find(row => row.id === 'danang-cinemas').items.length,3);
 assert.ok(snapshot.shelves.find(row => row.id === 'danang-places').items[0].isOpenNow);
 assert.doesNotMatch(JSON.stringify(snapshot), /https:\/\/|source_url|booking_url/);
 assert.throws(() => buildSnapshot({danang:feed}, {now}), /FIXTURE_FORBIDDEN/);
});

test('snapshot read recomputes closing state, filters past shows, and independently expires hour evidence', () => {
 const feed = buildDanangFeed(copy(), {now});
 const snapshot = buildSnapshot({danang:feed}, {now,allowFixtures:true});
 snapshot.fixtureOnly = false; // exercise production reader with synthetic values only
 const closed = currentSnapshot(snapshot, {now:Date.parse('2026-11-09T22:00:00+07:00') + 1});
 assert.equal(closed.shelves.find(row => row.id === 'danang-places').items[0].isOpenNow, false);
 // V2-318 C7 keeps the full film list after the last start.
 const cinemaItems = closed.shelves.find(row => row.id === 'danang-cinemas').items;
 assert.deepEqual(cinemaItems.map(row => row.id), snapshot.shelves.find(row => row.id === 'danang-cinemas').items.map(row => row.id));
 assert.ok(cinemaItems.every(row => !row.spotlight && !row.nextShowtimes.length && !row.next_showtime));
 const first = snapshot.shelves.find(row => row.id === 'danang-places').items[0];
 first.openingHours.expiresAt = new Date(now+1000).toISOString();
 const current = currentSnapshot(snapshot, {now:now+1000});
 assert.equal(current.shelves.find(row => row.id === 'danang-places').items[0].isOpenNow, null);
});

test('cloud merge refreshes live Danang separately and never imports fixtures', () => {
 const feed = buildDanangFeed(copy(), {now});
 assert.equal(mergeSnapshotFeeds({danang:feed}, {}, {}, {}, {now}).danang, undefined);
 const live = {...feed,fixtureOnly:false};
 assert.deepEqual(mergeSnapshotFeeds({danang:live}, {}, {}, {}, {now}).danang, live);
});

test('job exports, outbox and cache survive malformed source via rollback; fixtures stay isolated', async () => {
 const root = await mkdtemp(join(process.cwd(), '.tmp-danang-'));
 try {
  const fixtureFile = join(root,'fixture.json'); await writeFile(fixtureFile,JSON.stringify(copy()));
  const result = await runDanangJob({root,fixtureFile,now});
  assert.equal(result.fixtureOnly,true);
  await assert.rejects(readFile(join(root,'state/out/danang-live-feed.json')), {code:'ENOENT'});
  const input = copy(); input.fixtureOnly = false; input.preview.fixtureOnly = false; input.sources.fixtureOnly = false;
  for (const row of input.rows) row.source_url = row.source_url.replace('fixture.example.invalid','verified.jayt43.com');
  input.showtimes = []; // no synthetic cinema sources in the production branch
  await mkdir(join(root,'state/cloud/danang'),{recursive:true});
  await writeFile(join(root,'state/cloud/danang/input.json'),JSON.stringify(input));
  await mkdir(join(root,'state/editorial'),{recursive:true});
  await writeFile(join(root,'state/editorial/entertainment.json'),'{invalid');
  const rollback = await runDanangJob({root,now});
  assert.equal(rollback.honestyGate,'PASS');
  assert.ok(rollback.outbox.some(row => row.code === 'SOURCE_ROLLBACK'));
  assert.equal(JSON.parse(await readFile(join(root,'state/out/danang-live-feed.json'),'utf8')).places.length,100);
  const expired = await runDanangJob({root,now:now+86400000});
  assert.equal(expired.places.length,0);
 } finally { await rm(root,{recursive:true,force:true}); }
});

test('odd-hour cache export revalidates expiry and writes outbox without rereading broken inbox', async () => {
 const root = await mkdtemp(join(process.cwd(), '.tmp-danang-'));
 try {
  const input = copy(); input.fixtureOnly = false; input.preview.fixtureOnly = false; input.sources.fixtureOnly = false;
  input.showtimes = [];
  for (const row of input.rows) row.source_url = row.source_url.replace('fixture.example.invalid','verified.jayt43.com');
  await mkdir(join(root,'state/cloud/danang'),{recursive:true});
  await writeFile(join(root,'state/cloud/danang/input.json'),JSON.stringify(input));
  await mkdir(join(root,'state/editorial'),{recursive:true});
  await writeFile(join(root,'state/editorial/entertainment.json'),'{invalid');
  const at = Date.parse('2026-11-09T21:00:00+07:00');
  const feed = await runDanangJob({root,now:at,cached:true});
  assert.equal(feed.places.length,100);
  assert.ok(!feed.outbox.some(row => row.code === 'SOURCE_ROLLBACK'));
  assert.ok(feed.outbox.some(row => row.code === 'EXPIRING_SOON'));
  assert.deepEqual(JSON.parse(await readFile(join(root,'state/cloud/outbox/danang.json'),'utf8')),feed.outbox);
  const expired = await runDanangJob({root,now:now+86400000,cached:true});
  const output = JSON.parse(await readFile(join(root,'state/out/danang-live-feed.json'),'utf8'));
  assert.equal(output.ledger.records.length,0);
  assert.equal(expired.places.length,0);
  assert.equal(output.outbox.filter(row => row.code === 'EXPIRING_SOON').length,0);
  await assert.rejects(runDanangJob({root,now,cached:true,fixtureFile:'unused.json'}), /DANANG_MODE_INVALID/);
 } finally { await rm(root,{recursive:true,force:true}); }
});

test('workflow keeps hourly feeds and selects Danang by even-hour cron, with persisted output/outbox', async () => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml',import.meta.url),'utf8');
 assert.match(workflow,/cron: '0 \*\/2 \* \* \*'/);
 assert.match(workflow,/cron: '0 1-23\/2 \* \* \*'/);
 assert.match(workflow,/node scripts\/danang-live-job.mjs/);
 assert.match(workflow,/node scripts\/danang-live-job.mjs --cached/);
 assert.doesNotMatch(workflow,/cp state\/cloud\/danang\/feed.json/);
 assert.match(workflow,/state\/out\/danang-live-feed.json/);
 // state/cloud must still be persisted between runs; the cache path may be a one-line value or the first entry of a multi-line list (now also price-history and snapshots).
 assert.match(workflow,/path: (?:\|\s*\n\s*)?state\/cloud\b/);
 assert.match(workflow,/state\/V2-276.status.json/);
 const danangStep = workflow.indexOf('      - name: Da Nang V2-249');
 const harvestStep = workflow.indexOf('      - name: Harvest licensed photos');
 assert.ok(danangStep >= 0 && harvestStep > danangStep, 'photo harvesting must not block the Danang export');
});

test('full static coverage never claims a verified automatic showtime refresh source', () => {
 const feed = buildDanangFeed(copy(), {now});
 // Isolate the missing refresh source from coverage, source and affiliate gaps.
 feed.fixtureOnly = false;
 feed.sources.records = [{id:'synthetic-source'}];
 feed.entertainment.actionsHeld = [];
 assert.deepEqual(feed.coverage, {restaurants:60,cafes:40,cinemas:3});
 const status = danangDataStatus(feed);
 assert.equal(status.status, 'NEEDS_DATA');
 assert.deepEqual(status.needs_data, ['V2-260: nguồn tự làm mới lịch chiếu CGV, Metiz, Galaxy phải được nối và xác minh']);
});

test('machine handoff rejects unknown versions, fixtures and malformed required collections', async () => {
 const schema = JSON.parse(await readFile(new URL('../config/danang-input.schema.json', import.meta.url), 'utf8'));
 const input = {...copy(), schema:'jayt-danang-input-v1', fixtureOnly:false};
 assert.equal(validateDanangInput(input), input);
 assert.equal(schema.properties.schema.const, input.schema);
 for (const bad of [null, false, {...input,schema:'unknown'}, {...input,fixtureOnly:true},
  {...input,rows:{}}, {...input,showtimes:null}, {...input,sources:{}}, {...input,preview:{}}]) {
  assert.throws(() => validateDanangInput(bad), /DANANG_HANDOFF_INVALID/);
 }
 const status = danangDataStatus(buildDanangFeed({rows:[],showtimes:[]}, {now}));
 assert.equal(status.status,'NEEDS_DATA');
 assert.equal(status.implementation,'DONE');
 assert.match(status.assumption,/GIẢ ĐỊNH/);
 assert.ok(['V2-249','V2-259','V2-260'].every(item => status.needs_data.some(need => need.includes(item))));
});

test('machine handoff renews only with new evidence across 24h; invalid handoff rolls back without extending expiry', async () => {
 const root = await mkdtemp(join(process.cwd(), '.tmp-danang-'));
 try {
  // Synthetic source responses exercise the live adapter without claiming live verification.
  const input = {...copy(), schema:'jayt-danang-input-v1', fixtureOnly:false};
  input.preview.fixtureOnly = false; input.sources = {sources:[]};
  for (const row of input.rows) row.source_url = 'https://verified.jayt43.com/menu';
  const hosts = {cgv:'cgv.vn',metiz:'metiz.vn',galaxy:'galaxycine.vn'};
  for (const row of input.showtimes) {
   row.source_url = row.booking_url = `https://${hosts[row.cinema_id]}/`;
  }
  const file = join(root,'state/inbox/danang-input.json');
  await mkdir(join(root,'state/inbox'),{recursive:true});
  await writeFile(file,JSON.stringify(input));
  const first = await runDanangJob({root,now});
  assert.deepEqual(first.coverage,{restaurants:60,cafes:40,cinemas:3});
  assert.equal(first.fixtureOnly,false);
  const tomorrow = now+86400000;
  assert.equal((await runDanangJob({root,now:tomorrow})).coverage.cinemas,0);
  for (const row of input.rows) {
   row.verified_at = new Date(Date.parse(row.verified_at)+86400000).toISOString();
   row.expires_at = new Date(Date.parse(row.expires_at)+86400000).toISOString();
  }
  for (const row of input.showtimes) {
   row.verified_at = new Date(Date.parse(row.verified_at)+86400000).toISOString();
   row.show_date = '2026-11-10';
  }
  await writeFile(file,JSON.stringify(input));
  const fresh = await runDanangJob({root,now:tomorrow});
  assert.deepEqual(fresh.coverage,{restaurants:60,cafes:40,cinemas:3});
  assert.ok(fresh.entertainment.films.every(row => row.nextShowtimes.every(time => Date.parse(time)>tomorrow)));
  await writeFile(file,JSON.stringify({...input,schema:'broken'}));
  const recovered = await runDanangJob({root,now:tomorrow+1});
  assert.deepEqual(recovered.coverage,fresh.coverage);
  assert.equal(recovered.ledger.records[0].expires_at,fresh.ledger.records[0].expires_at);
  assert.ok(recovered.outbox.some(row => row.code==='SOURCE_ROLLBACK'));
  const status = JSON.parse(await readFile(join(root,'state/V2-276.status.json'),'utf8'));
  assert.equal(status.rollback,true);
  assert.equal(status.status,'NEEDS_DATA','missing V2-249 evidence stays explicit despite full venue coverage');
  assert.ok(status.needs_data.some(row => row.includes('V2-249')));
 } finally { await rm(root,{recursive:true,force:true}); }
});
