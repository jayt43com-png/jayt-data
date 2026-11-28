import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {generateCopy, coverageGate} from '../scripts/copy-engine.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, schemaErrors, snapshotRegistry} from '../lib/site-snapshot.mjs';
import {copyGate, currentHero, lengthGate} from '../lib/copy-gate.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const fact = JSON.parse(await readFile(new URL('./fixtures/V2-11098/morning.json', import.meta.url), 'utf8'));
const morning = Date.parse(fact.observed_at), hour = 3600000;
const title = 'Đáng tiền sáng nay', neutral = 'Mỗi ngày chọn đáng tiền.';
function fixture(clock = morning) {
 const goPath = '/go/snapshot-fixture';
 return {generatedAt: new Date(clock).toISOString(), fixtureOnly: true,
  shelves: [{id: 'deals', title: 'Món vừa túi tiền', items: [{id: 'fixture', title: 'Món kiểm thử',
   status: 'AVAILABLE', platform: 'shopee', priceVnd: fact.price_vnd, goPath,
   source: {label: fact.source, checkedAt: new Date(clock).toISOString(), goPath}, expiresAt: fact.expires_at}]}]};
}
function build(snapshot = fixture(), clock = morning) {
 const copy = generateCopy({}, {snapshot, now: clock});
 assert.equal(coverageGate(copy, snapshot).status, 'PASS');
 return copy;
}

test('GC-01: món mới có nguồn và đường mua -> hero công khai đúng chữ, qua cổng copy', () => {
 const copy = build();
 assert.equal(copy.hero, title);
 assert.equal(copy.meta.checked_label, 'Kiểm lúc 08:00');
 assert.equal(copyGate(copy.hero), true);
 assert.equal(lengthGate(copy.hero, 'hero.line'), true);
});

test('GC-01: thiếu nguồn, giá hoặc đường mua -> giữ hero trung tính và các hành động cũ', () => {
 for (const mutate of [item => delete item.source, item => delete item.source.label,
  item => delete item.source.checkedAt, item => delete item.priceVnd, item => item.priceVnd = 0,
  item => item.status = 'HELD', item => item.goPath = 'https://shopee.vn/unwrapped',
  item => item.source.goPath = '/go/snapshot-other']) {
  const snapshot = fixture(); mutate(snapshot.shelves[0].items[0]);
  assert.equal(build(snapshot).hero, neutral);
 }
 const snapshot = fixture(); snapshot.shelves[0].items = [];
 const copy = build(snapshot);
 assert.equal(copy.hero, neutral);
 assert.equal(copy.states.deals.empty, 'Món vừa túi tiền hôm nay chưa đủ món đáng chọn.');
 assert.equal(copy.buttons.open, 'Mở sàn');
});

test('GC-01: ranh giới 06 giờ, 11 giờ và độ mới ba giờ -> đúng tiêu đề theo giờ Việt Nam', () => {
 for (const [clock, expected] of [[morning - 2 * hour - 1, neutral], [morning - 2 * hour, title],
  [morning + 3 * hour - 1, title], [morning + 3 * hour, neutral]])
  assert.equal(build(fixture(clock), clock).hero, expected);
 for (const [age, expected] of [[3 * hour, title], [3 * hour + 1, neutral], [-1, neutral], [24 * hour, neutral]]) {
  const snapshot = fixture(); snapshot.shelves[0].items[0].source.checkedAt = new Date(morning - age).toISOString();
  assert.equal(build(snapshot).hero, expected);
 }
 const snapshot = fixture(); snapshot.shelves[0].items[0].expiresAt = fact.observed_at;
 assert.equal(build(snapshot).hero, neutral);
});

test('GC-01: nhiều món sai và tất cả lỗi -> vẫn chọn món thật, giữ nhánh rỗng', () => {
 const snapshot = fixture(), valid = structuredClone(snapshot.shelves[0].items[0]);
 snapshot.shelves[0].items = Array.from({length: 500}, (_, i) => ({...valid, id: 'bad-' + i, priceVnd: 0}));
 assert.equal(build(structuredClone(snapshot)).hero, neutral);
 snapshot.shelves[0].items.push(valid);
 assert.equal(build(snapshot).hero, title);
});

test('GC-01: build-snapshot và đọc API -> giữ chữ có nguồn, bỏ chữ sáng sau 11 giờ', async () => {
 const clock = now - hour, input = await snapshotSample(), snapshot = buildSnapshot(input, {now: clock, allowFixtures: true});
 assert.equal(snapshot.copy.hero, title);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 snapshot.fixtureOnly = false;
 // Exercise the production read path using offline redirect fixtures only.
 const links = snapshotRegistry(input.links.map(link => ({...link, fixtureOnly: false,
  redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}})));
 assert.equal(currentSnapshot(snapshot, {now: clock, links}).copy.hero, title);
 const response = await snapshotFetch(new Request('https://jayt43.com/studio-api/snapshot'),
  {now: clock, data: snapshot, routes: links});
 assert.equal(response.status, 200);
 assert.equal((await response.json()).copy.hero, title);
 assert.equal(currentSnapshot(snapshot, {now, links}).copy.hero, neutral);
 const empty = structuredClone(snapshot); empty.shelves.find(shelf => shelf.id === 'deals').items = [];
 assert.equal(currentSnapshot(empty, {now: clock, links}).copy.hero, neutral);
 assert.equal(currentSnapshot(snapshot, {now: clock, links: []}).copy.hero, neutral);
 assert.equal(snapshot.copy.hero, title);
});

test('GC-01: cố ý bỏ mốc kết thúc buổi sáng -> test phát hiện tiêu đề sai', async () => {
 const moduleUrl = new URL('../lib/copy-gate.mjs', import.meta.url);
 const source = (await readFile(moduleUrl, 'utf8')).replace('hour >= 6 && hour < 11', 'hour >= 6')
  .replace(/from '([^']+)'/g, (_, path) => 'from ' + JSON.stringify(new URL(path, moduleUrl).href));
 const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
 const clock = morning + 3 * hour, snapshot = fixture(clock);
 assert.equal(currentHero(snapshot, {now: clock}), neutral);
 const child = spawnSync(process.execPath, ['--input-type=module', '-e',
  `import {currentHero} from ${JSON.stringify(url)}; import assert from 'node:assert/strict';
   assert.equal(currentHero(${JSON.stringify(snapshot)}, {now: ${clock}}), ${JSON.stringify(neutral)});`], {encoding: 'utf8'});
 assert.equal(child.status, 1);
 assert.match(child.stderr, /ERR_ASSERTION/);
});
