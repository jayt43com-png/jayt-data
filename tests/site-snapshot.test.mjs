import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSnapshot, runBuildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot, currentSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import {interfaceErrors, runSnapshotGate} from '../scripts/snapshot-gate.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import {renderSnapshot} from '../snapshot-render-demo.js';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {selectDeals} from '../scripts/deal-selector.mjs';
import {couponMultiSample, sampleNow} from '../fixtures/coupon-multi.sample.mjs';

const copy = value => structuredClone(value);
test('current repo builds offline; all shelves exist and missing data stays explicit', async () => {
 const snapshot = buildSnapshot(await snapshotInputs());
 assert.deepEqual(snapshot.shelves.map(s => s.id), Object.keys(SHELVES));
 assert.equal(validateSnapshot(snapshot, schema).status, 'PASS');
 for (const shelf of snapshot.shelves.filter(s => !s.items.length)) assert.ok(shelf.emptyReason);
 assert.equal(snapshot.shelves.at(-1).items.length, 0);
});
test('normalized catalog uses V2-267 order; feeds project without raw outbound links', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 assert.ok(snapshot.shelves[0].items.length);
 assert.deepEqual(snapshot.shelves[0].items.map(item => item.id), selectDeals(input.catalog, {now, allowFixtures: true}).ranking.map(row => row.platform + ':' + row.id));
 for (const id of Object.keys(SHELVES).filter(id => id !== 'my-cabinet')) {
  assert.ok(snapshot.shelves.find(s => s.id === id).items.length, id);
 }
 assert.ok(snapshot.shelves.some(s => s.items.some(item => item.goPath)));
 assert.ok(!JSON.stringify(snapshot).includes('go.isclix.com'));
 assert.throws(() => buildSnapshot(input, {now}), /FIXTURE_FORBIDDEN/);
 const nested = copy(input); delete nested.fixtureOnly; delete nested.catalog.fixtureOnly;
 assert.throws(() => buildSnapshot(nested, {now}), /FIXTURE_FORBIDDEN/);
});
test('schema, honesty and affiliate gates reject mutations', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const check = s => validateSnapshot(s, schema, {now, links: input.links, allowFixtures: true}).status;
 for (const mutate of [
  s => { s.shelves.pop(); }, s => { s.shelves[0].items[0].priceVnd = -1; },
  s => { s.shelves[0].items[0].source.checkedAt = '2026-11-07T04:01:00Z'; },
  s => { s.shelves[0].items[0].expiresAt = '2026-11-07T03:00:00Z'; },
  s => { s.shelves[0].items[0].goPath = 'https://shopee.vn/TESTONLY'; },
  s => { s.shelves[0].items[0].source.goPath = '/go/UNREGISTERED'; },
  s => { s.shelves[0].items[0].href = 'https://tiki.vn/TESTONLY'; },
  s => { s.shelves[0].items[0].rank = 1.5; },
  s => { s.shelves[0].items[0].title = '<script>bad</script>'; }
 ]) { const changed = copy(snapshot); mutate(changed); assert.equal(check(changed), 'FAIL'); }
 assert.ok(schemaErrors({...snapshot, unexpected: true}, schema).length);
 const badLinks = copy(input.links); for (const link of badLinks) link.redirect_report.results[0].final_url = link.destination_url;
 const held = buildSnapshot({...input, links: badLinks}, {now, allowFixtures: true});
 assert.ok(held.shelves.flatMap(s => s.items).every(item => item.goPath === null && item.status === 'NEEDS_AFFILIATE'));
 const expired = buildSnapshot(input, {now: now + 80 * 3600000, allowFixtures: true});
 assert.ok(expired.shelves.every(s => !s.items.length));
});
test('V2-253/266 local inbox normalizes all voucher platforms without emitting unverified links', () => {
 const data = buildSnapshot({couponInput: couponMultiSample()}, {now: sampleNow, allowFixtures: true});
 const shelves = data.shelves.filter(shelf => shelf.id.startsWith('vouchers-'));
 assert.equal(shelves.length, 5);
 for (const shelf of shelves) {
  assert.ok(shelf.items.length);
  assert.ok(shelf.items.every(item => item.code && item.terms && item.goPath === null && item.status === 'NEEDS_AFFILIATE'));
 }
});
test('runtime endpoint rejects fixtures, unsupported methods and expires data without network', async () => {
 const data = buildSnapshot({}), req = path => new Request('https://jayt.local' + path);
 assert.equal(snapshotFetch(req('/studio-api/snapshot'), {data, routes: []}).status, 200);
 assert.equal(snapshotFetch(new Request(req('/studio-api/snapshot'), {method: 'POST'}), {data, routes: []}).status, 405);
 assert.equal(snapshotFetch(req('/unrelated'), {data, routes: []}), null);
 const fixture = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
 assert.equal(snapshotFetch(req('/studio-api/snapshot'), {data: fixture, routes: [], now}).status, 503);
 assert.ok(currentSnapshot(fixture, {now}).shelves.every(s => !s.items.length));
});
test('go handler resolves only the registered affiliate, then rejects expired or altered evidence', async () => {
 const input = await snapshotSample(), data = buildSnapshot(input, {now, allowFixtures: true});
 // Simulate host captures entirely in memory; never write these synthetic artifacts.
 data.fixtureOnly = false;
 const routes = copy(input.links).map(link => ({...link, fixtureOnly: false,
  redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 const path = data.shelves.flatMap(s => s.items).find(item => item.goPath)?.goPath;
 const request = new Request('https://jayt.local' + path);
 const response = snapshotFetch(request, {data, routes, now});
 assert.equal(response.status, 302);
 assert.equal(response.headers.get('Location'), routes.find(link => link.goPath === path).aff_link);
 assert.equal(snapshotFetch(request, {data, routes, now: now + 100 * 3600000}).status, 410);
 for (const route of routes) route.redirect_report.results[0].final_url = route.destination_url;
 assert.equal(snapshotFetch(request, {data, routes, now}).status, 410);
});
test('interface gate accepts demo and rejects embedded products and bare links', async () => {
 const html = await readFile('snapshot-render-demo.html', 'utf8'), js = await readFile('snapshot-render-demo.js', 'utf8');
 assert.deepEqual(interfaceErrors(html, js), []);
 assert.ok(interfaceErrors(html + '<a href="https://shopee.vn/TESTONLY">Mua</a>', js).length);
 assert.ok(interfaceErrors(html, js + '\nconst items = [{title: "Nhúng cứng", priceVnd: 1000}];').length);
 assert.ok(interfaceErrors(html, js.replace('action.href = item.goPath', 'action.href = item.source.label')).length);
 assert.ok(interfaceErrors(html, js.replace("'/studio-api/snapshot'", "'/another-api'")).length);
});
class Element {
 constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; }
 append(...children) { this.children.push(...children); }
 replaceChildren(...children) { this.children = children; }
}
test('same renderer renders every shelf, new snapshot content and cabinet ids', async () => {
 const previous = globalThis.document; globalThis.document = {createElement: tag => new Element(tag)};
 try {
  const target = new Element('div'), data = buildSnapshot({});
  renderSnapshot(data, target); assert.equal(target.children.length, 14);
  const fixture = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
  assert.throws(() => renderSnapshot(fixture, target, {now}), /INVALID/);
  const sample = fixture.shelves[0].items[0];
  const next = copy(data);
  for (const shelf of next.shelves) if (shelf.id !== 'my-cabinet') shelf.items = [{...sample, title: 'Nội dung đổi từ snapshot', goPath: null, status: 'NEEDS_AFFILIATE'}];
  renderSnapshot(next, target, {now, savedIds: [sample.id]});
  assert.equal(target.children.length, 14);
  for (const section of target.children) assert.ok(section.children.some(child => child.tag === 'article'));
  renderSnapshot(next, target, {now: now + 100 * 3600000});
  assert.ok(target.children.every(section => !section.children.some(child => child.tag === 'article')));
 } finally { globalThis.document = previous; }
});
test('CLI artifact and source reconciliation gate pass', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-snapshot-'));
 try {
  const snapshotFile = join(dir, 'snapshot.json'), routesFile = join(dir, 'routes.json');
  await runBuildSnapshot({input: {}, outputFile: snapshotFile, routesFile});
  assert.equal((await runSnapshotGate({snapshotFile, routesFile, input: {}})).interface, 'PASS');
  const edited = JSON.parse(await readFile(snapshotFile, 'utf8'));
  edited.shelves[0].title = 'Nội dung sửa trực tiếp trong snapshot';
  await writeFile(snapshotFile, JSON.stringify(edited));
  await assert.rejects(runSnapshotGate({snapshotFile, routesFile, input: {}}), /SOURCE_MISMATCH/);
 } finally { await rm(dir, {recursive: true, force: true}); }
});
