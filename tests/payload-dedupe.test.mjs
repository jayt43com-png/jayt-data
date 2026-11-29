import test from 'node:test';
import assert from 'node:assert/strict';
import {compactPayloadBody, hydrateResolverLinks, dedupeResolverEvidence} from '../lib/payload-compact.mjs';
import {slimLink} from '../scripts/build-snapshot.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';

const report = id => ({schema: 'jayt-redirect-evidence-v1', checked_at: '2026-11-29T10:00:00.000Z', channel: 'tiki', mode: 'HOST', fixtureOnly: false, results: [{source_url: 'https://tiki.vn/p' + id, steps: [{url: 'a' + id, status: 302, location: 'b' + id}]}]});
const link = (id, extra = {}) => ({goPath: '/go/snapshot-' + id, platform: 'tiki', destination_url: 'https://tiki.vn/p' + id, aff_link: 'https://go.isclix.com/x' + id, status: 'verified', fixtureOnly: false, redirect_report: report(id), ...extra});

test('identical evidence is shipped once and hydrates back to the same links', () => {
 const routes = [link('1'), link('2'), link('3')], resolverLinks = [link('1'), link('2'), link('9')];
 const body = compactPayloadBody({snapshot: {}, routes, resolver: {links: resolverLinks}});
 assert.equal(body.resolver.links[0].redirect_report, undefined);
 assert.equal(body.resolver.links[0].redirect_report_from, 'routes');
 assert.deepEqual(body.resolver.links[2], resolverLinks[2]);
 assert.deepEqual(hydrateResolverLinks(body.resolver.links, body.routes).map(slimLink), resolverLinks.map(slimLink));
 assert.ok(JSON.stringify(body).length < JSON.stringify({routes, resolver: {links: resolverLinks}}).length);
});
test('differing evidence is kept; a missing route never invents evidence', () => {
 const out = dedupeResolverEvidence([link('1', {redirect_report: report('other')})], [link('1')]);
 assert.ok(out[0].redirect_report);
 const orphan = hydrateResolverLinks([{goPath: '/go/snapshot-7', redirect_report_from: 'routes'}], []);
 assert.equal(orphan[0].redirect_report, undefined);
 assert.equal(orphan[0].redirect_report_from, undefined);
});