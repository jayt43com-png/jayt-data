import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compactPayloadBody} from '../lib/payload-compact.mjs';

const size = value => Buffer.byteLength(JSON.stringify(value));
const body = () => ({
 snapshot: {schema: 's', shelves: [{id: 'deals', items: [{id: 'a'}]}], copyFields: {items: Array.from({length: 50}, (_v, i) => ({itemId: 'x' + i, saving: i}))},
  basketFiller: {a: null, b: {codes: [1]}, c: null}, groupBuyOffer: {a: null, b: null}},
 routes: [{goPath: '/go/snapshot-a'}], resolver: {links: [{goPath: '/go/snapshot-a', redirect_report: {results: [{source_url: 'https://x.test/a', destination_url: 'https://x.test/a?utm_source=1&junk=' + 'z'.repeat(500)}]}}], catalog: []}, input: {books: []}
});
const slim = link => ({...link, redirect_report: {...link.redirect_report, results: link.redirect_report.results.map(row => ({...row, destination_url: row.destination_url.split('&junk')[0]}))}});

test('copyFields (server-side only, never served) leaves the published payload', () => {
 const out = compactPayloadBody(body(), {slimLink: slim});
 assert.equal('copyFields' in out.snapshot, false); assert.ok(size(out) < size(body()));
});
test('null entries of id->offer maps are dropped, real offers stay; an all-null map becomes {}', () => {
 const out = compactPayloadBody(body(), {slimLink: slim});
 assert.deepEqual(out.snapshot.basketFiller, {b: {codes: [1]}}); assert.deepEqual(out.snapshot.groupBuyOffer, {});
});
test('resolver links are slimmed like the routes: same keys, same result count, shorter destination', () => {
 const out = compactPayloadBody(body(), {slimLink: slim}), link = out.resolver.links[0];
 assert.deepEqual(Object.keys(link).sort(), ['goPath', 'redirect_report']); assert.equal(link.redirect_report.results.length, 1);
 assert.ok(link.redirect_report.results[0].destination_url.length < 60);
});
test('everything else is kept as is, the input is not mutated, and a second pass changes nothing', () => {
 const input = body(), copy = structuredClone(input), once = compactPayloadBody(input, {slimLink: slim});
 assert.deepEqual(input, copy); assert.deepEqual(once.routes, input.routes); assert.deepEqual(once.resolver.catalog, input.resolver.catalog); assert.deepEqual(once.input, input.input);
 assert.deepEqual(compactPayloadBody(once, {slimLink: slim}), once);
});
test('a body without resolver, input or the optional maps does not throw', () => {
 assert.deepEqual(compactPayloadBody({snapshot: {schema: 's'}, routes: []}, {slimLink: slim}), {snapshot: {schema: 's'}, routes: []});
});

test('item.sparkline (read by no screen; the detail keeps the same series as price_series) leaves the published shelves, other item fields stay', () => {
 const input = body(); input.snapshot.shelves = [{id: 'deals', items: [{id: 'a', priceVnd: 5, sparkline: [{price_vnd: 5}]}, {id: 'b', priceVnd: 6}]}, {id: 'empty'}];
 const out = compactPayloadBody(input, {slimLink: slim});
 assert.deepEqual(out.snapshot.shelves, [{id: 'deals', items: [{id: 'a', priceVnd: 5}, {id: 'b', priceVnd: 6}]}, {id: 'empty'}]);
 assert.ok(input.snapshot.shelves[0].items[0].sparkline);
});