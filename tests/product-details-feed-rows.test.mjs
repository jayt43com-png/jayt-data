import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {buildProductDetails} from '../lib/product-details.mjs';
import {detailSample, now} from './fixtures/V2-316/detail.sample.mjs';

// 21/11: feed rows (CellphoneS) have no `category`, and their price observations carry the affiliate link as source_url. Both used to drop the
// product from productDetails (0 details in the live snapshot): the category now comes from the title, history matches either URL.
const prepare = async mutate => {
 const input = await detailSample(), item = input.catalog.records[0];
 mutate(input, item);
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 return {input, item, output: buildProductDetails(snapshot, {...input.catalog, links: input.links, now})};
};
test('a row without category gets one from its title and still has a detail', async () => {
 const {item, output} = await prepare((_input, row) => { row.category = null; row.name = 'Máy giặt LG cửa trước 9kg'; });
 const detail = output.find(row => row.itemId === item.platform + ':' + item.id);
 assert.ok(detail, 'detail exists'); assert.equal(detail.category, 'may giat');
});
test('observations whose source_url is the affiliate link still build the price series', async () => {
 const {item, output} = await prepare((input, row) => { for (const point of input.catalog.priceObservations) point.source_url = row.aff_link; });
 const detail = output.find(row => row.itemId === item.platform + ':' + item.id);
 assert.ok(detail?.price_series?.length >= 7);
});
test('a row with neither category nor a recognisable title has no detail (no invented category)', async () => {
 const {item, output} = await prepare((_input, row) => { row.category = null; row.name = 'Zzz Qqq 123'; });
 assert.equal(output.some(row => row.itemId === item.platform + ':' + item.id), false);
});
