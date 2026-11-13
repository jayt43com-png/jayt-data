import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as guard from '../lib/truth-and-affiliate-guard.mjs';

// Synthetic inline fixtures keep the change in one file. No D1 or network client.
const now = Date.parse('2026-11-12T05:00:00Z');
const day = 86400000, iso = value => new Date(value).toISOString();
const config = {publisherId: '123', channels: {
 shopee: {domain: 'shopee.vn', campaignId: '456', affiliateAccount: 'fixture-account',
  campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED', api: 'AVAILABLE'},
 lazaffiliate: {domain: 'lazada.vn', memberId: 'fixture-member',
  campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'}
}};
const options = {now, config};
const destination = 'https://shopee.vn/fixture';
const aff = 'https://go.isclix.com/deep_link/123/456?url=' + encodeURIComponent(destination);
const record = {id: 'fixture', platform: 'shopee', product_url: destination, aff_link: aff,
 source: 'fixture', observed_at: iso(now)};
const venue = {name: 'Quán thử, Đà Nẵng', price: 1, currency: 'VND', unit: 'ly',
 source: 'fixture', source_url: 'https://fixture.invalid/menu', observed_at: iso(now),
 expires_at: iso(now + day), valid_from: iso(now), valid_until: iso(now + day)};
const venueResult = (patch, expected) => assert.deepEqual(guard.guardVenueFact({...venue, ...patch}, {now}), expected);
const published = {status: 'PUBLISHED', reason: null};
const manual = reason => ({status: 'NEEDS_MANUAL', reason});
const stale = {status: 'STALE', reason: 'SOURCE_OR_PRICE_EXPIRED'};
function held(patch, reason) {
 const result = guard.guardRecord({...record, ...patch}, options);
 assert.equal(result.status, 'HELD');
 assert.deepEqual(result.reasons, [reason]);
 return result;
}

test('venue price: positive safe integer boundaries -> PUBLISHED', () => {
 for (const price of [1, 25000, Number.MAX_SAFE_INTEGER]) venueResult({price}, published);
});
test('venue shape: empty, missing and malformed values -> NEEDS_MANUAL', () => {
 for (const fact of [undefined, null, '', [], {}, false, 0]) {
  assert.deepEqual(guard.guardVenueFact(fact, {now}), manual('PRICE_NAME_OR_SOURCE_MISSING'));
 }
 for (const patch of [{name: ''}, {name: ' \t'}, {name: 1}, {unit: ''}, {unit: null},
  {currency: 'USD'}, {currency: null}, {source_url: 'http://fixture.invalid/menu'},
  {source_url: 'https://user:pass@fixture.invalid/menu'}, {source_url: 'https://fixture.invalid:444/menu'},
  {source_url: 'https://fixture.invalid/menu#fragment'}]) venueResult(patch, manual('PRICE_NAME_OR_SOURCE_MISSING'));
 for (const price of [undefined, null, 0, -1, 0.5, '25000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 10n]) {
  venueResult({price}, manual('PRICE_NAME_OR_SOURCE_MISSING'));
 }
});
test('venue applicability: invalid dates and nonpositive intervals -> APPLICABILITY_UNKNOWN', () => {
 for (const value of [null, '', '2026-02-30T00:00:00Z', '2026-11-12T05:00:00', Infinity]) {
  venueResult({valid_from: value}, manual('APPLICABILITY_UNKNOWN'));
  venueResult({valid_until: value}, manual('APPLICABILITY_UNKNOWN'));
 }
 for (const valid_until of [iso(now), iso(now - 1)]) venueResult({valid_until}, manual('APPLICABILITY_UNKNOWN'));
});
test('venue window: start, expiry and seven-day TTL boundaries -> exact status', () => {
 venueResult({valid_from: iso(now - day), valid_until: iso(now + 1)}, published);
 venueResult({valid_from: iso(now - day), valid_until: iso(now)}, stale);
 venueResult({valid_from: iso(now + 1)}, manual('PRICE_NOT_STARTED'));
 venueResult({observed_at: iso(now - 7 * day + 1)}, published);
 venueResult({observed_at: iso(now - 7 * day)}, stale);
 for (const patch of [{observed_at: iso(now + 1)}, {observed_at: null}, {expires_at: null},
  {expires_at: iso(now)}, {expires_at: iso(now - 1)}]) venueResult(patch, stale);
 venueResult({valid_from: '2026/11/12 12:00'}, published);
});
test('record shape and guard clock: malformed values -> explicit held reason', () => {
 for (const value of [null, undefined, [], '', 0, true]) {
  assert.deepEqual(guard.guardRecord(value, options), {status: 'HELD', reasons: ['INVALID_RECORD'], details: []});
 }
 for (const clock of [NaN, Infinity, -Infinity, '0', null]) {
  assert.deepEqual(guard.guardRecord(record, {...options, now: clock}),
   {status: 'HELD', reasons: ['INVALID_GUARD_CLOCK'], details: []});
 }
 held({aff_link: ''}, 'MISSING_AFF_LINK');
 held({platform: 'unknown'}, 'UNKNOWN_CHANNEL');
 held({merchant: 'lazaffiliate'}, 'CHANNEL_DECLARATION_MISMATCH');
 held({domain: 'lazada.vn'}, 'CHANNEL_DOMAIN_MISMATCH');
});
test('affiliate wrapper: exact ownership, campaign and query -> AVAILABLE or specific HELD', () => {
 assert.deepEqual(guard.guardRecord(record, options), {status: 'AVAILABLE', reasons: [], details: []});
 for (const [link, reason] of [
  [aff.replace('go.isclix.com', 'evilgo.isclix.com'), 'UNWRAPPED_AFF_LINK'],
  [aff.replace('/123/', '/124/'), 'AFFILIATE_OWNERSHIP_UNVERIFIED'],
  [aff.replace('/456?', '/457?'), 'AFFILIATE_CAMPAIGN_MISMATCH'],
  [aff + '&url=' + encodeURIComponent(destination), 'INVALID_AFF_LINK'],
  [aff + '&extra=1', 'INVALID_AFF_LINK'],
  [aff.replace('https:', 'http:'), 'INVALID_AFF_LINK'],
  [aff.replace(encodeURIComponent(destination), encodeURIComponent(destination + '/other')), 'AFFILIATE_DESTINATION_MISMATCH']
 ]) held({aff_link: link}, reason);
 assert.deepEqual(held({publicLinks: {source: destination}}, 'UNWRAPPED_AFF_LINK').details,
  [{code: 'UNWRAPPED_AFF_LINK', field: 'publicLinks.source'}]);
 assert.equal(guard.guardRecord({...record, aff_link: '/go/fixture'},
  {...options, goRoutes: {'/go/fixture': aff}}).status, 'AVAILABLE');
 held({aff_link: '/go/fixture'}, 'UNVERIFIED_GO_PATH');
});
test('short links: exact receipt, host and path -> ownership verified offline only', () => {
 for (const [platform, link, proof] of [
  ['shopee', 'https://s.shopee.vn/Fixture', {provider: 'SHOPEE_AFFILIATE', account: 'fixture-account'}],
  ['lazaffiliate', 'https://s.lazada.vn/s.Fixture', {provider: 'LAZAFFILIATE', memberId: 'fixture-member'}]
 ]) {
  const base = {platform, aff_link: link, affiliateEvidence: {...proof, issuedLink: link}};
  assert.equal(guard.guardRecord(base, options).status, 'AVAILABLE');
  assert.deepEqual(guard.guardRecord({...base, affiliateEvidence: null}, options).reasons,
   [platform === 'shopee' ? 'UNWRAPPED_AFF_LINK' : 'AFFILIATE_OWNERSHIP_UNVERIFIED']);
  for (const patch of [{affiliateEvidence: {...proof, issuedLink: link + 'x'}},
   {affiliateEvidence: {...base.affiliateEvidence, account: 'wrong', memberId: 'wrong'}}]) {
   assert.deepEqual(guard.guardRecord({...base, ...patch}, options).reasons, ['AFFILIATE_OWNERSHIP_UNVERIFIED']);
  }
  for (const bad of [link + '?x=1', link + '/', link.replace('https://s.', 'https://evil.s.'), link + '/extra']) {
   assert.deepEqual(guard.guardRecord({...base, aff_link: bad,
    affiliateEvidence: {...proof, issuedLink: bad}}, options).reasons, ['AFFILIATE_OWNERSHIP_UNVERIFIED']);
  }
 }
});
test('metric proof: exact value and three-day boundary -> preserved zero or held', () => {
 const withStock = (value, at = now) => ({...record, stock: value, fieldEvidence: {
  stock: {value, source_url: destination, observed_at: iso(at)}}});
 assert.equal(guard.guardRecord(withStock(0, now - 3 * day), options).status, 'AVAILABLE');
 for (const at of [now - 3 * day - 1, now + 1]) {
  assert.deepEqual(guard.guardRecord(withStock(0, at), options).reasons, ['UNSOURCED_STOCK']);
 }
 for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, '0']) {
  assert.deepEqual(guard.guardRecord(withStock(value), options).reasons, ['INVALID_STOCK']);
 }
 const mismatched = withStock(0);
 mismatched.fieldEvidence.stock.value = -0;
 assert.deepEqual(guard.guardRecord(mismatched, options).reasons, ['UNSOURCED_STOCK']);
 held({stock: 0}, 'UNSOURCED_STOCK');
});
test('feed: empty and large mixed batches -> stable indexes, ids and no input mutation', () => {
 assert.deepEqual(guard.guardFeed([], options), {status: 'AVAILABLE', checked: 0, held: []});
 const rows = Array.from({length: 2048}, (_, i) => i % 2 ? {...record, id: `fixture-${i}`} : null);
 const before = structuredClone(rows), result = guard.guardFeed(rows, options);
 assert.equal(result.status, 'HELD');
 assert.equal(result.checked, rows.length);
 assert.equal(result.held.length, rows.filter(row => row === null).length);
 assert.deepEqual(result.held.map(row => [row.index, row.id]),
  rows.flatMap((row, i) => row === null ? [[i, i]] : []));
 assert.ok(result.held.every(row => row.reasons[0] === 'INVALID_RECORD'));
 assert.deepEqual(rows, before);
 const allBad = guard.guardFeed(rows.filter(row => row === null), options);
 assert.equal(allBad.held.length, allBad.checked);
});
test('tracking and hops: exact evidence and allowed host -> boolean result', () => {
 for (const [query, found] of [['af_siteid=123', true], ['af_siteid=124', false],
  ['uls_trackid=fixture', true], ['uls_trackid=%20', false], ['utm_source=an_fixture&utm_medium=affiliate', true],
  ['utm_source=fixture&utm_medium=affiliate', false], ['af_siteid=123&af_siteid=123', false], ['', false]]) {
  assert.equal(guard.affiliateTracking(destination + '?' + query, config).found, found, query);
 }
 for (const [url, expected] of [[destination, true], ['https://shopee.vn/cart', false],
  ['https://shopee.vn/LOGIN/next', false], ['https://shopee.vn/cartoon', true],
  ['https://evilshopee.vn/fixture', false], ['http://shopee.vn/fixture', false], ['', false]]) {
  assert.equal(guard.affiliateHopAllowed(url, 'shopee', config), expected, url);
 }
});

const final = destination + '?af_siteid=123';
const redirect = {status: 'PASS', source_url: destination, start_url: aff, final_url: final, http_status: 200,
 steps: [{url: aff, status: 302, location: final}, {url: final, status: 200}]};
test('redirect evidence: connected tracked chain -> true; broken or empty chain -> false', () => {
 assert.equal(guard.redirectResultPass(redirect, 'shopee', config), true);
 for (const value of [null, {}, {...redirect, status: 'FAIL'}, {...redirect, http_status: 300},
  {...redirect, final_url: destination}, {...redirect, source_url: destination + '/other'},
  {...redirect, steps: []}, {...redirect, steps: Array(9).fill(redirect.steps[0])},
  {...redirect, steps: [{...redirect.steps[0], status: 200}, redirect.steps[1]]},
  {...redirect, steps: [{...redirect.steps[0], location: destination}, redirect.steps[1]]},
  {...redirect, steps: [redirect.steps[0], {...redirect.steps[1], location: final}]},
  {...redirect, page_check: 'BLOCKED_OR_LOGIN'}]) {
  assert.equal(guard.redirectResultPass(value, 'shopee', config), false);
 }
});
test('redirect warnings: seven-day evidence boundary -> advisory, never publication permission', () => {
 const report = {schema: 'jayt-redirect-evidence-v1', channel: 'shopee', mode: 'HOST',
  fixtureOnly: false, checked_at: iso(now - 7 * day), results: [redirect]};
 const status = reports => guard.redirectEvidenceWarnings(reports, options);
 const accepted = status([report]);
 assert.equal(accepted.blocksPublication, false);
 assert.deepEqual(accepted.channels.find(row => row.channel === 'shopee'),
  {channel: 'shopee', warning: false, reason: null, checked_at: report.checked_at});
 for (const patch of [{checked_at: iso(now - 7 * day - 1)}, {checked_at: iso(now + 1)},
  {checked_at: 'invalid'}, {fixtureOnly: true}, {mode: 'FIXTURE'}, {results: []},
  {results: [redirect, {...redirect, status: 'FAIL'}]}, {results: Array(4).fill(redirect)}]) {
  const result = status([{...report, ...patch}]);
  assert.equal(result.status, 'WARNING');
  assert.equal(result.blocksPublication, false);
  assert.equal(result.channels.find(row => row.channel === 'shopee').warning, true);
 }
 assert.ok(status([]).channels.every(row => row.warning && row.checked_at === null));
 const latest = {...report, checked_at: iso(now)};
 assert.equal(status([report, latest]).channels[0].checked_at, latest.checked_at);
});

// Real source mutations, imported in memory: no production edits or temporary files.
async function mutant(before, after) {
 const url = new URL('../lib/truth-and-affiliate-guard.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2, 'mutation must change exactly one condition');
 const changed = source.replace(before, after).replace(/from '([^']+)'/g,
  (match, path) => path.startsWith('.') ? `from '${new URL(path, url).href}'` : match);
 return import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
}
test('mutation expiry: relaxing <= now to < now -> boundary assertion fails', async () => {
 const expired = {...venue, valid_from: iso(now - day), valid_until: iso(now)};
 const contract = api => assert.deepEqual(api.guardVenueFact(expired, {now}), stale);
 contract(guard);
 const changed = await mutant('until <= now', 'until < now');
 assert.throws(() => contract(changed), {code: 'ERR_ASSERTION'});
});
test('mutation host: accepting a hostname suffix -> spoofed wrapper assertion fails', async () => {
 const spoofed = {...record, aff_link: aff.replace('go.isclix.com', 'evilgo.isclix.com')};
 const contract = api => assert.deepEqual(api.guardRecord(spoofed, options).reasons, ['UNWRAPPED_AFF_LINK']);
 contract(guard);
 const changed = await mutant("link.hostname !== 'go.isclix.com'", "!link.hostname.endsWith('go.isclix.com')");
 assert.throws(() => contract(changed), {code: 'ERR_ASSERTION'});
});
