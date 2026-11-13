import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateAssistant} from '../lib/assistant-and-combo-generator.mjs';
import {attachFallbackRoutes} from '../lib/affiliate-routes.mjs';
import {assistantSample, config} from '../fixtures/assistant-combos.sample.mjs';
import {snapshotSample, now as fixtureNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {snapshotFetch} from '../src/snapshot.js';

// V2-442 pipeline: feed/registry + verified fallback receipts -> build (attachFallbackRoutes) -> payload stored in a fake D1 row -> /go.
// Offline: no network, no real D1.
globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const now = Date.parse('2026-11-09T11:45:00+07:00');
const FALLBACK = 'https://s.shopee.vn/PIPELINE01';

function receipt(entry) {
 const fallback = {...structuredClone(entry), priority: 2, provider: 'SHOPEE_AFFILIATE', aff_link: FALLBACK};
 const proof = {provider: 'SHOPEE_AFFILIATE', account: 'tritran7', issuedLink: FALLBACK};
 fallback.affiliateEvidence = proof;
 Object.assign(fallback.redirect_report.results[0], {start_url: FALLBACK, affiliateEvidence: proof});
 fallback.redirect_report.results[0].steps[0].url = FALLBACK;
 return fallback;
}
const fakeD1 = payload => ({prepare: sql => ({first: async () => sql === SNAPSHOT_READ ? {payload: JSON.stringify(payload)} : null})});

test('registry entries gain affiliateRoutes from a verified receipt; /go from the stored D1 row fails over', async () => {
 const sample = await assistantSample(now), bundle = generateAssistant(sample, {now, fixtureOnly: true, config});
 bundle.fixtureOnly = false; bundle.tonight = [];
 const entry = structuredClone(sample.links[0]);
 entry.fixtureOnly = false; entry.redirect_report.fixtureOnly = false; entry.redirect_report.mode = 'HOST';
 const source = receipt(entry); source.fixtureOnly = false; source.redirect_report.fixtureOnly = false; source.redirect_report.mode = 'HOST';
 const built = attachFallbackRoutes({links: [entry, {...structuredClone(sample.links[1])}]}, [source]);
 assert.equal(built.links[0].affiliateRoutes.length, 2, 'primary + fallback');
 assert.deepEqual(built.links[0].affiliateRoutes.map(route => route.priority), [1, 2]);
 assert.equal(built.links[1].affiliateRoutes, undefined, 'entry without a receipt is untouched');
 const data = {...buildSnapshot({}, {now}), assistantCombos: bundle};
 // What D1 stores: JSON round trip of {snapshot, routes}.
 const stored = JSON.parse(JSON.stringify({snapshot: data, routes: [built.links[0]]}));
 const request = new Request('https://jayt43.com' + entry.goPath);
 const healthy = await snapshotFetch(request, {db: fakeD1(stored), now});
 assert.equal(healthy.status, 302);
 assert.equal(healthy.headers.get('Location'), entry.aff_link, 'healthy primary keeps AccessTrade');
 stored.routes[0].affiliateRoutes[0].redirect_report.results[0].http_status = 500; // primary network breaks
 const failed = await snapshotFetch(request, {db: fakeD1(stored), now});
 assert.equal(failed.status, 302, 'the click still redirects');
 assert.equal(failed.headers.get('Location'), FALLBACK, 'commission goes through the verified direct network');
 stored.routes[0].affiliateRoutes[1].redirect_report.results[0].http_status = 500; // both break
 assert.equal((await snapshotFetch(request, {db: fakeD1(stored), now})).status, 410);
});

test('no receipts, fixtures and unverified receipts leave the registry unchanged', async () => {
 const sample = await assistantSample(now), entry = sample.links[0];
 const input = {links: [entry]};
 assert.equal(attachFallbackRoutes(input, []), input);
 assert.equal(attachFallbackRoutes(input, null), input);
 const source = receipt(entry);
 assert.equal(attachFallbackRoutes(input, [source]).links[0].affiliateRoutes, undefined, 'fixture receipts are ignored outside fixture builds');
 const noCapture = {...source, fixtureOnly: false}; delete noCapture.redirect_report;
 assert.equal(attachFallbackRoutes(input, [noCapture]), input, 'a receipt without its own redirect capture is ignored');
});

test('runBuildSnapshot wires the receipts file/input into the published routes', async () => {
 const input = await snapshotSample(), dir = await mkdtemp(join(tmpdir(), 'jayt-failover-'));
 try {
  const shopee = input.links.find(link => link.platform === 'shopee');
  assert.ok(shopee, 'fixture has a Shopee entry');
  input.affiliateRouteSources = [receipt(shopee)];
  await runBuildSnapshot({input, now: fixtureNow, allowFixtures: true, root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json')});
  const routes = JSON.parse(await readFile(join(dir, 'routes.json'), 'utf8'));
  const withRoutes = routes.filter(link => Array.isArray(link.affiliateRoutes) && link.affiliateRoutes.some(route => route.priority === 2));
  assert.ok(withRoutes.length >= 1, 'a published route carries its fallback');
  assert.ok(withRoutes.every(link => link.platform === 'shopee'));
 } finally { await rm(dir, {recursive: true, force: true}); }
});
