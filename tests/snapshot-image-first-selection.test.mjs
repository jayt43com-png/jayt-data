import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {restrictToImageProven} from '../scripts/build-snapshot.mjs';

const catalog = {schema: 'x', priceObservations: [{id: 'a'}], records: [{id: 'cp:1', product_id: 'p1', platform: 'cellphones'}, {id: 'tk:2', product_id: 'p2', platform: 'tiki'}, {id: 'cp:3', product_id: 'p3', platform: 'cellphones'}]};
const harvest = {items: [{id: 'cp:1', kind: 'deal'}, {id: 'p3', kind: 'deal'}, {id: 'tk:2', kind: 'book'}]};

test('keeps only records whose id or product_id has a proven DEAL picture; books never count; other catalog fields untouched', () => {
 const out = restrictToImageProven(catalog, harvest);
 assert.deepEqual(out.records.map(row => row.id), ['cp:1', 'cp:3']);
 assert.deepEqual(out.priceObservations, catalog.priceObservations); assert.equal(out.schema, 'x');
 assert.equal(catalog.records.length, 3, 'input is not mutated');
});
test('no deal pictures in the harvest, or a catalog without a records array -> returned unchanged (never an empty selection by accident)', () => {
 assert.equal(restrictToImageProven(catalog, {items: [{id: 'x', kind: 'book'}]}), catalog);
 const odd = {batches: []}; assert.equal(restrictToImageProven(odd, harvest), odd);
});
test('build-snapshot selects the extra deal tiers from the image-proven catalog and keeps the 500k tier', async () => {
 const source = await readFile(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
 assert.match(source, /restrictToImageProven\(catalog, input\.imageHarvest\)/);
 assert.match(source, /\[500000, 60\]/); assert.match(source, /\[undefined, deepTopN\]/); assert.match(source, /DEAL_TOP_N_PER_PLATFORM\) \|\| 120/);
});