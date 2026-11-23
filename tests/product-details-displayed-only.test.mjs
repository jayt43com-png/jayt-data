import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {buildProductDetails} from '../lib/product-details.mjs';
import {detailSample, now} from './fixtures/V2-316/detail.sample.mjs';

// 21/11: "similar" and "platform_prices" used to point at ANY catalog listing, so every detail dragged more /go routes (and their redirect evidence)
// into the routes and resolver tables (payload 6.1 -> 7.6 MB). They may now only point at items that are on a displayed shelf.
test('similar / platform_prices only reference items that are displayed in the snapshot', async () => {
 const input = await detailSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const shown = new Set(snapshot.shelves.filter(shelf => ['deals', 'books', 'quick-picks'].includes(shelf.id)).flatMap(shelf => shelf.items.map(item => item.id)));
 const output = buildProductDetails(snapshot, {...input.catalog, links: input.links, now});
 assert.ok(output.length > 0);
 for (const detail of output) for (const row of [...detail.platform_prices, ...detail.similar]) assert.ok(shown.has(row.itemId), row.itemId);
});
test('removing an item from the displayed shelves removes it from every other detail', async () => {
 const input = await detailSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const before = buildProductDetails(snapshot, {...input.catalog, links: input.links, now});
 const victim = before.flatMap(detail => detail.similar).map(row => row.itemId)[0];
 if (!victim) return;
 for (const shelf of snapshot.shelves) shelf.items = shelf.items.filter(item => item.id !== victim);
 const after = buildProductDetails(snapshot, {...input.catalog, links: input.links, now});
 assert.equal(after.some(detail => detail.similar.some(row => row.itemId === victim) || detail.platform_prices.some(row => row.itemId === victim)), false);
});

test('an extra catalog listing that is on no shelf never appears in a detail, even with a verified link', async () => {
 const input = await detailSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const first = input.catalog.records[0], link = input.links.find(row => row.destination_url === first.product_url);
 assert.ok(link, 'fixture link');
 const extra = {...structuredClone(first), id: first.id + '-EXTRA', product_url: first.product_url + '?extra=1', aff_link: first.aff_link + '&extra=1'};
 const extraLink = {...structuredClone(link), goPath: link.goPath + '-extra', destination_url: extra.product_url, aff_link: extra.aff_link};
 const output = buildProductDetails(snapshot, {records: [...input.catalog.records, extra], priceObservations: input.catalog.priceObservations, links: [...input.links, extraLink], now});
 const extraId = extra.platform + ':' + extra.id;
 assert.equal(output.some(detail => detail.platform_prices.some(row => row.itemId === extraId) || detail.similar.some(row => row.itemId === extraId)), false);
});