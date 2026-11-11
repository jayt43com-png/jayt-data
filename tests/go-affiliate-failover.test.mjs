import test from 'node:test';
import assert from 'node:assert/strict';
import {generateAssistant} from '../lib/assistant-and-combo-generator.mjs';
import {goAffiliateLink} from '../lib/affiliate-routes.mjs';
import {assistantSample, config} from '../fixtures/assistant-combos.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {resolverFetch} from '../src/resolver.js';
import {snapshotFetch} from '../src/snapshot.js';

// V2-442: /go chooses the affiliate network at click time. When the primary network fails its gate, the click still redirects through the
// verified fallback network (no 410, no lost commission). Offline: no network, no D1.
globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const now = Date.parse('2026-11-09T11:45:00+07:00');
const FALLBACK = 'https://s.shopee.vn/FAILOVER01';

async function setup() {
 const input = await assistantSample(now), bundle = generateAssistant(input, {now, fixtureOnly: true, config});
 bundle.fixtureOnly = false; bundle.tonight = [];
 const entry = structuredClone(input.links[0]);
 const live = route => { route.fixtureOnly = false; route.redirect_report.fixtureOnly = false; route.redirect_report.mode = 'HOST'; return route; };
 live(entry);
 const primary = {...structuredClone(entry), priority: 1, provider: 'ACCESSTRADE'};
 const fallback = live({...structuredClone(entry), priority: 2, provider: entry.platform === 'lazada' ? 'LAZAFFILIATE' : 'SHOPEE_AFFILIATE', aff_link: FALLBACK});
 const evidence = {provider: fallback.provider, account: 'tritran7', issuedLink: FALLBACK};
 fallback.affiliateEvidence = evidence;
 Object.assign(fallback.redirect_report.results[0], {start_url: FALLBACK, affiliateEvidence: evidence});
 fallback.redirect_report.results[0].steps[0].url = FALLBACK;
 entry.affiliateRoutes = [primary, fallback];
 return {entry, primary, fallback, data: {...buildSnapshot({}, {now}), assistantCombos: bundle}};
}
const go = (entry, data, at = now) => snapshotFetch(new Request('https://jayt43.com' + entry.goPath), {data, routes: [entry], now: at});

test('healthy primary: /go redirects through the primary network', async () => {
 const {entry, primary, data} = await setup();
 const response = await go(entry, data);
 assert.equal(response.status, 302);
 assert.equal(response.headers.get('Location'), primary.aff_link);
});

for (const [name, breakGate] of [
 ['HTTP 500', route => {route.redirect_report.results[0].http_status = 500;}],
 ['missing tracking', route => {route.redirect_report.results[0].final_url = route.destination_url;}],
 ['missing capture', route => {delete route.redirect_report;}],
 ['held status', route => {route.status = 'held';}],
 ['revoked campaign', route => {route.publication = 'HELD_CAMPAIGN_REVOKED';}]
]) test(`primary network ${name}: /go still redirects, through the verified fallback`, async () => {
 const {entry, primary, fallback, data} = await setup();
 breakGate(entry.affiliateRoutes[0]);
 const response = await go(entry, data);
 assert.equal(response.status, 302, 'the click is not dropped');
 assert.equal(response.headers.get('Location'), fallback.aff_link, 'commission goes through the fallback network');
 assert.notEqual(response.headers.get('Location'), primary.aff_link);
});

test('both networks fail: /go answers 410, never an unverified link', async () => {
 const {entry, data} = await setup();
 for (const route of entry.affiliateRoutes) route.redirect_report.results[0].http_status = 500;
 assert.equal((await go(entry, data)).status, 410);
});

test('package expiry still wins over a valid fallback', async () => {
 const {entry, data} = await setup();
 assert.equal((await go(entry, data, now + 2 * 3600000)).status, 410);
});

test('entry without affiliateRoutes keeps its single route (no behaviour change)', async () => {
 const {entry, data} = await setup();
 const plain = {...entry}; delete plain.affiliateRoutes;
 const response = await go(plain, data);
 assert.equal(response.status, 302);
 assert.equal(response.headers.get('Location'), plain.aff_link);
 assert.equal(goAffiliateLink(plain, [plain], {now})?.aff_link, plain.aff_link);
});

test('/go/resolver-: stored link with a failed primary also falls back', async () => {
 const {entry, fallback} = await setup();
 entry.goPath = '/go/resolver-11111111-2222-3333-4444-555555555555';
 entry.affiliateRoutes[0].redirect_report.results[0].http_status = 500;
 const db = {prepare: () => ({bind: () => ({first: async () => ({expires_at: now + 3600000, payload: JSON.stringify(entry)})})})};
 const response = await resolverFetch(new Request('https://jayt43.com' + entry.goPath), {JAYT_DATA_DB: db}, {now});
 assert.equal(response.status, 302);
 assert.equal(response.headers.get('Location'), fallback.aff_link);
});

