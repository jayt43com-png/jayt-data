import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {attachAffiliateRoutes, routeCandidates, selectAffiliateRoutes, applyAffiliateRoutes,
 affiliateRedirect} from '../lib/affiliate-routes.mjs';

// Adapted from V2-296: exercise only pure functions, never refresh HTTP or /go handlers.
const options = {now, fixtureOnly: true};
const DAY = 86400000;
async function sample() {
 const input = await snapshotSample();
 const entry = input.links.find(link => link.platform === 'shopee');
 const primary = {...structuredClone(entry), priority: 1, provider: 'ACCESSTRADE'};
 const aff_link = 'https://s.shopee.vn/TESTONLY1';
 const affiliateEvidence = {provider: 'SHOPEE_AFFILIATE', account: 'tritran7', issuedLink: aff_link};
 const fallback = {...structuredClone(entry), priority: 2, provider: 'SHOPEE_AFFILIATE', aff_link, affiliateEvidence};
 const result = fallback.redirect_report.results[0];
 Object.assign(result, {start_url: aff_link, affiliateEvidence});
 result.steps[0].url = aff_link;
 entry.affiliateRoutes = [primary, fallback];
 return {input, entry, primary, fallback};
}
function assertSelected(result, entry, route, status) {
 assert.equal(result.selectedPriority, route.priority);
 assert.equal(result.routeStatus, status);
 assert.equal(result.aff_link, route.aff_link);
 assert.equal(result.goPath, entry.goPath);
 assert.equal(result.destination_url, entry.destination_url);
 assert.deepEqual(result.redirect_report, route.redirect_report);
 assert.deepEqual(result.affiliateEvidence, route.affiliateEvidence);
 assert.deepEqual(result.affiliateRoutes, entry.affiliateRoutes);
}

test('selection: verified primary -> AccessTrade with unchanged evidence and input', async () => {
 const {input, entry, primary} = await sample(), before = structuredClone(input);
 const result = selectAffiliateRoutes(input.links, options);
 assertSelected(result.links.find(link => link.goPath === entry.goPath), entry, primary, 'PRIMARY');
 assert.deepEqual(result.channels.find(channel => channel.channel === 'shopee'),
  {channel: 'shopee', primaryFailed: false, primary: 1, fallback: 0, held: 0});
 assert.deepEqual(input, before);
});

for (const [name, breakGate] of [
 ['held status', route => {route.status = 'held';}],
 ['HTTP 500', route => {route.redirect_report.results[0].http_status = 500;}],
 ['HTTP 403', route => {route.redirect_report.results[0].http_status = 403;}],
 ['missing tracking', route => {route.redirect_report.results[0].final_url = route.destination_url;}],
 ['missing capture', route => {delete route.redirect_report;}],
 ['revoked campaign', route => {route.publication = 'HELD_CAMPAIGN_REVOKED';}]
]) test(`selection: primary ${name} -> verified direct fallback`, async () => {
 const {entry, primary, fallback} = await sample(); breakGate(primary);
 const result = selectAffiliateRoutes([entry], options);
 assertSelected(result.links[0], entry, fallback, 'FALLBACK');
 assert.deepEqual(result.channels, [{channel: 'shopee', primaryFailed: true, primary: 0, fallback: 1, held: 0}]);
});

test('selection: gate recovers after fallback -> primary and both captures retained', async () => {
 const {entry, primary, fallback} = await sample();
 primary.status = 'held';
 const switched = selectAffiliateRoutes([entry], options).links[0];
 assertSelected(switched, entry, fallback, 'FALLBACK');
 const recoveredInput = structuredClone(switched);
 recoveredInput.affiliateRoutes[0].status = 'verified';
 const recovered = selectAffiliateRoutes([recoveredInput], options).links[0];
 assertSelected(recovered, recoveredInput, recoveredInput.affiliateRoutes[0], 'PRIMARY');
 assert.equal(switched.affiliateRoutes[0].status, 'held');
});

for (const [name, recoverGate, expectedPriority] of [
 ['missing capture', route => {delete route.redirect_report;}, 2],
 ['expired capture', route => {route.redirect_report.checked_at = new Date(now - 7 * DAY).toISOString();}, 2],
 ['revoked campaign', route => {route.publication = 'HELD_CAMPAIGN_REVOKED';}, 2],
 ['fresh verified capture', () => {}, 1]
]) test(`recovery: primary marked verified with ${name} -> priority ${expectedPriority} without mutation`, async () => {
 const {entry, primary, fallback} = await sample();
 primary.status = 'held';
 const switched = selectAffiliateRoutes([entry], options).links[0];
 assertSelected(switched, entry, fallback, 'FALLBACK');
 const recoveredInput = structuredClone(switched);
 recoveredInput.affiliateRoutes[0].status = 'verified';
 recoverGate(recoveredInput.affiliateRoutes[0]);
 const before = structuredClone(recoveredInput);
 const freeze = value => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.values(value).forEach(freeze);
  Object.freeze(value);
 };
 freeze(recoveredInput);
 const result = selectAffiliateRoutes([recoveredInput], options);
 assertSelected(result.links[0], recoveredInput, recoveredInput.affiliateRoutes[expectedPriority - 1],
  expectedPriority === 1 ? 'PRIMARY' : 'FALLBACK');
 assert.equal(result.channels[0].primaryFailed, expectedPriority !== 1);
 assert.deepEqual(recoveredInput, before);
 assert.deepEqual(selectAffiliateRoutes([recoveredInput], options), result);
});

test('selection: one failure -> whole marketplace switches, other marketplace stays primary', async () => {
 const {input, entry, primary} = await sample();
 const second = JSON.parse(JSON.stringify(entry).replaceAll('900001', '900002').replaceAll('TESTONLY1', 'TESTONLY2'));
 second.goPath += '-second';
 primary.status = 'held'; input.links.push(second);
 const result = selectAffiliateRoutes(input.links, options);
 for (const link of result.links.filter(link => link.platform === 'shopee')) assert.equal(link.selectedPriority, 2);
 for (const link of result.links.filter(link => link.platform !== 'shopee')) assert.equal(link.selectedPriority, 1);
 assert.deepEqual(result.channels.find(channel => channel.channel === 'shopee'),
  {channel: 'shopee', primaryFailed: true, primary: 0, fallback: 2, held: 0});
});

test('selection: no fallback receipt -> keep another healthy primary with explicit reason', async () => {
 const {entry, primary} = await sample();
 const healthy = {...structuredClone(primary), goPath: entry.goPath + '-healthy'};
 primary.status = 'held';
 const result = selectAffiliateRoutes([entry, healthy], options).links[1];
 assert.equal(result.selectedPriority, 1);
 assert.equal(result.aff_link, healthy.aff_link);
 assert.equal(result.routeReason, 'MISSING_VERIFIED_FALLBACK');
});

for (const [name, mutate] of [
 ['wrong owner', route => {route.affiliateEvidence.account = 'wrong';}],
 ['missing receipt', route => {delete route.affiliateEvidence;}],
 ['unwrapped URL', route => {route.aff_link = route.destination_url;}],
 ['other product', route => {route.destination_url += '-wrong';}],
 ['other marketplace', route => {route.destination_url = 'https://tiki.vn/TESTONLY';}],
 ['provider mismatch', route => {route.provider = 'LAZAFFILIATE';}],
 ['missing capture', route => {delete route.redirect_report;}],
 ['future capture', route => {route.redirect_report.checked_at = new Date(now + 1).toISOString();}],
 ['expiry boundary', route => {route.redirect_report.checked_at = new Date(now - 7 * DAY).toISOString();}],
 ['revoked campaign', route => {route.publication = 'HELD_CAMPAIGN_REVOKED';}]
]) test(`selection: fallback ${name} -> held with evidence retained`, async () => {
 const {entry, primary, fallback} = await sample();
 primary.status = 'held'; mutate(fallback);
 const result = selectAffiliateRoutes([entry], options).links[0];
 assert.equal(result.selectedPriority, null);
 assert.equal(result.routeStatus, 'HELD');
 assert.equal(result.status, 'held');
 assert.equal(result.routeReason, 'NO_VERIFIED_ROUTE');
 assert.equal(result.goPath, entry.goPath);
 assert.deepEqual(result.affiliateRoutes, entry.affiliateRoutes);
});

test('selection: capture one millisecond before expiry -> fallback accepted', async () => {
 const {entry, primary, fallback} = await sample(); primary.status = 'held';
 fallback.redirect_report.checked_at = new Date(now - 7 * DAY + 1).toISOString();
 assertSelected(selectAffiliateRoutes([entry], options).links[0], entry, fallback, 'FALLBACK');
});

test('selection: fixture evidence in live mode -> all routes held', async () => {
 const {entry} = await sample();
 assert.equal(selectAffiliateRoutes([entry], {now}).links[0].selectedPriority, null);
});

test('selection: empty batch -> empty links and channels', () => {
 assert.deepEqual(selectAffiliateRoutes([], options), {links: [], channels: []});
});

test('selection: twenty failed entries -> retain every held result and receipt', async () => {
 const {entry} = await sample();
 for (const route of entry.affiliateRoutes) route.status = 'held';
 const links = Array.from({length: 20}, (_, i) => ({...structuredClone(entry), goPath: entry.goPath + '-' + i}));
 const result = selectAffiliateRoutes(links, options);
 assert.equal(result.links.length, links.length);
 assert.equal(result.channels[0].held, links.length);
 result.links.forEach((link, i) => {
  assert.equal(link.selectedPriority, null);
  assert.deepEqual(link.affiliateRoutes, links[i].affiliateRoutes);
 });
});

test('selection: twenty failures then healthy entry -> continue and account for every route', async () => {
 const {entry} = await sample();
 const failed = structuredClone(entry);
 failed.affiliateRoutes.forEach(route => {route.status = 'held';});
 const links = Array.from({length: 20}, (_, i) => ({...structuredClone(failed), goPath: entry.goPath + '-' + i}));
 links.push(entry);
 const before = structuredClone(links), result = selectAffiliateRoutes(links, options);
 assertSelected(result.links.at(-1), entry, entry.affiliateRoutes[1], 'FALLBACK');
 assert.deepEqual(result.channels, [{channel: 'shopee', primaryFailed: true, primary: 0, fallback: 1, held: links.length - 1}]);
 assert.equal(result.links.length, links.length);
 assert.deepEqual(links, before);
});

for (const [name, mutate, counts] of [
 ['healthy primary', () => {}, [1, 0, 0]],
 ['failed primary', primary => {primary.status = 'held';}, [0, 1, 0]],
 ['missing fallback receipt', (primary, fallback) => {primary.status = 'held'; delete fallback.affiliateEvidence;}, [0, 0, 1]],
 ['capture expiry boundary', (primary, fallback) => {
  primary.status = 'held'; fallback.redirect_report.checked_at = new Date(now - 7 * DAY).toISOString();
 }, [0, 0, 1]]
]) test(`report: ${name} -> snapshot exposes exact channel counts without changing routes`, async () => {
 const {input, entry, primary, fallback} = await sample(); mutate(primary, fallback);
 const before = structuredClone(input);
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(snapshot.affiliateChannels.find(channel => channel.channel === entry.platform), {
  channel: entry.platform, primaryFailed: counts[0] === 0, primary: counts[0], fallback: counts[1], held: counts[2]
 });
 assert.deepEqual(input, before);
});

test('candidates: unsorted priorities -> ordered routes bound to original go path', async () => {
 const {entry} = await sample(); entry.affiliateRoutes.reverse();
 const routes = routeCandidates(entry);
 assert.deepEqual(routes.map(route => route.priority), [1, 2]);
 assert.ok(routes.every(route => route.goPath === entry.goPath && route.destination_url === entry.destination_url));
});

for (const priority of [1, 2]) test(`receipts: revoked priority ${priority} -> never resurrect from stale duplicate`, async () => {
 const {entry} = await sample(), stale = structuredClone(entry.affiliateRoutes[priority - 1]);
 entry.affiliateRoutes[priority - 1].publication = 'HELD_CAMPAIGN_REVOKED';
 const attached = attachAffiliateRoutes([entry], [stale])[0];
 assert.ok(!routeCandidates(attached).some(route => route.aff_link === stale.aff_link));
 assert.ok(attached.affiliateRoutes.some(route => route.aff_link === stale.aff_link && route.publication === 'HELD_CAMPAIGN_REVOKED'));
});

test('receipts: exact issued product -> attached fallback without modifying input', async () => {
 const {entry, fallback} = await sample(); delete entry.affiliateRoutes;
 const before = structuredClone(entry);
 const attached = attachAffiliateRoutes([entry], [fallback])[0];
 assert.deepEqual(entry, before);
 assert.deepEqual(routeCandidates(attached).map(route => route.priority), [1, 2]);
 assert.deepEqual(attached.affiliateRoutes[1].affiliateEvidence, fallback.affiliateEvidence);
});

for (const [name, change] of [
 ['other product', receipt => {receipt.destination_url += '-wrong';}],
 ['other platform', receipt => {receipt.platform = 'tiki';}]
]) test(`receipts: ${name} -> no fallback attached`, async () => {
 const {entry, fallback} = await sample(); delete entry.affiliateRoutes; change(fallback);
 assert.deepEqual(routeCandidates(attachAffiliateRoutes([entry], [fallback])[0]).map(route => route.priority), [1]);
});

test('receipts: competing priority -> reject both rather than select arbitrary receipt', async () => {
 const {entry, fallback} = await sample(); delete entry.affiliateRoutes;
 const duplicate = {...structuredClone(fallback), aff_link: 'https://s.shopee.vn/TESTONLY2'};
 assert.deepEqual(routeCandidates(attachAffiliateRoutes([entry], [fallback, duplicate])[0]).map(route => route.priority), [1]);
});

for (const priority of [1, 2]) test(`receipts: revoked issued priority ${priority} -> exact replacement keeps revocation evidence`, async () => {
 const {entry} = await sample(), before = structuredClone(entry);
 const stale = structuredClone(entry.affiliateRoutes[priority - 1]);
 const revoked = {...structuredClone(stale), publication: 'HELD_CAMPAIGN_REVOKED'};
 const replacement = {...structuredClone(stale), aff_link: stale.aff_link + (priority === 1 ? '&sub_id=TESTONLY-reissued' : 'REISSUED')};
 const receipts = [stale, revoked, replacement], receiptBefore = structuredClone(receipts);
 for (const issued of [receipts, [...receipts].reverse()]) {
  const attached = attachAffiliateRoutes([entry], issued)[0];
  assert.equal(routeCandidates(attached).find(route => route.priority === priority).aff_link, replacement.aff_link);
  assert.ok(!routeCandidates(attached).some(route => route.aff_link === stale.aff_link));
  assert.deepEqual(attached.affiliateRoutes.find(route => route.aff_link === stale.aff_link), revoked);
 }
 assert.deepEqual(entry, before);
 assert.deepEqual(receipts, receiptBefore);
});

test('receipts: missing issued record -> no fabricated fallback', async () => {
 const {entry} = await sample(); delete entry.affiliateRoutes;
 const attached = attachAffiliateRoutes([entry], [null, undefined])[0];
 assert.deepEqual(routeCandidates(attached).map(route => route.priority), [1]);
 assert.equal(selectAffiliateRoutes([attached], options).links[0].aff_link, entry.aff_link);
});

test('receipts: twenty conflicting fallbacks -> primary retained without arbitrary receipt', async () => {
 const {entry, fallback} = await sample(); delete entry.affiliateRoutes;
 const receipts = Array.from({length: 20}, (_, i) => ({...structuredClone(fallback), aff_link: fallback.aff_link + i}));
 const attached = attachAffiliateRoutes([entry], receipts)[0];
 assert.deepEqual(routeCandidates(attached).map(route => route.priority), [1]);
 assert.equal(selectAffiliateRoutes([attached], options).links[0].routeStatus, 'PRIMARY');
});

test('apply: fallback selected -> rewrite matching records, preserve source and be idempotent', async () => {
 const {input, entry, primary, fallback} = await sample(); primary.status = 'held';
 const row = {product_url: entry.destination_url, affiliate_url: primary.aff_link,
  publicLinks: {source: primary.aff_link}, affiliateEvidence: primary.affiliateEvidence};
 input.records = [row, {...row, product_url: entry.destination_url + '-other'}];
 const before = structuredClone(input), result = applyAffiliateRoutes(input, options);
 assert.equal(result.records[0].affiliate_url, fallback.aff_link);
 assert.equal(result.records[0].publicLinks.source, fallback.aff_link);
 assert.deepEqual(result.records[0].affiliateEvidence, fallback.affiliateEvidence);
 assert.deepEqual(result.records[1], input.records[1]);
 assert.equal(result.records[0].product_url, entry.destination_url);
 assert.deepEqual(applyAffiliateRoutes(result, options), result);
 assert.deepEqual(input, before);
});

test('apply: no routes or receipts -> return legacy input unchanged', async () => {
 const {input, entry} = await sample(); delete entry.affiliateRoutes;
 assert.equal(applyAffiliateRoutes(input, options), input);
});

test('apply: fixture issued receipt -> attach only in fixture mode', async () => {
 const {entry, fallback} = await sample(); delete entry.affiliateRoutes; entry.status = 'held';
 const input = {links: [entry], issuedLinks: [fallback]};
 assert.equal(applyAffiliateRoutes(input, {now}), input);
 assert.equal(applyAffiliateRoutes(input, options).links[0].selectedPriority, 2);
});

for (const ua of ['', 'Mozilla/5.0 iPhone Zalo', 'Mozilla/5.0 Android Chrome', 'Mozilla/5.0 Android Zalo'])
 test(`redirect helper: ${ua || 'default agent'} without receipt -> unchanged HTTPS tracking`, () => {
  const link = 'https://go.isclix.com/deep_link/7056405346456083290?aff_sid=a%2Fb&sub_id=x&sub_id=y';
  const result = affiliateRedirect(link, ua);
  assert.equal(result.status, 302);
  assert.equal(result.headers.Location, link);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.method, 'HTTPS_REDIRECT');
 });

test('redirect helper: verified Android WebView -> issued URL preserved in browser intent', async () => {
 const {entry, primary} = await sample();
 const result = affiliateRedirect(primary.aff_link, 'Android Zalo', {...options, entry});
 assert.equal(result.method, 'ANDROID_INTENT');
 assert.ok(result.headers.Location.startsWith('intent://' + primary.aff_link.slice(8) + '#Intent;'));
 assert.ok(result.headers.Location.endsWith('S.browser_fallback_url=' + encodeURIComponent(primary.aff_link) + ';end'));
});

for (const url of ['http://example.com', 'javascript:alert(1)', 'https://user:pass@example.com', 'https://example.com:8443'])
 test(`redirect helper: unsafe ${url} -> reject`, () => {
  assert.throws(() => affiliateRedirect(url), /INVALID_AFFILIATE_REDIRECT/);
 });

test('selection: omitted provider -> use primary receipt provider', async () => {
 const {entry, primary} = await sample(); delete primary.provider;
 assertSelected(selectAffiliateRoutes([entry], options).links[0], entry, primary, 'PRIMARY');
});

for (const [name, change] of [
 ['mismatched provider', route => {route.provider = 'SHOPEE_AFFILIATE';}],
 ['direct evidence', (route, fallback) => {route.affiliateEvidence = fallback.affiliateEvidence;}],
 ['unknown provider', route => {route.provider = 'UNKNOWN';}]
]) test('selection: primary ' + name + ' -> verified fallback', async () => {
 const {entry, primary, fallback} = await sample(); change(primary, fallback);
 assertSelected(selectAffiliateRoutes([entry], options).links[0], entry, fallback, 'FALLBACK');
});

test('selection: null provider -> use primary receipt provider', async () => {
 const {entry, primary} = await sample(); primary.provider = null;
 assertSelected(selectAffiliateRoutes([entry], options).links[0], entry, primary, 'PRIMARY');
});

for (const [name, offset, status] of [
 ['checked now', 0, 'PRIMARY'],
 ['future capture', 1, 'FALLBACK'],
 ['expiry boundary', -7 * DAY, 'FALLBACK'],
 ['one millisecond before expiry', -7 * DAY + 1, 'PRIMARY']
]) test(`selection: primary ${name} -> ${status} with original receipts`, async () => {
 const {entry, primary, fallback} = await sample();
 primary.redirect_report.checked_at = new Date(now + offset).toISOString();
 const before = structuredClone(entry);
 assertSelected(selectAffiliateRoutes([entry], options).links[0], entry, status === 'PRIMARY' ? primary : fallback, status);
 assert.deepEqual(entry, before);
});

test('selection: twenty provider mismatches then healthy entry -> preserve every result and receipt', async () => {
 const {entry} = await sample();
 const failed = structuredClone(entry);
 failed.affiliateRoutes.forEach(route => {route.provider = 'UNKNOWN';});
 const links = Array.from({length: 20}, (_, i) => ({...structuredClone(failed), goPath: entry.goPath + '-' + i}));
 links.push(entry);
 const before = structuredClone(links), result = selectAffiliateRoutes(links, options);
 assert.equal(result.links.length, links.length);
 assert.equal(result.channels[0].held, links.length - 1);
 result.links.slice(0, -1).forEach((link, i) => {
  assert.equal(link.selectedPriority, null);
  assert.deepEqual(link.affiliateRoutes, links[i].affiliateRoutes);
 });
 assertSelected(result.links.at(-1), entry, entry.affiliateRoutes[1], 'FALLBACK');
 assert.deepEqual(links, before);
});
