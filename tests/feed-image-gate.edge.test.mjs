import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gateFeedImages} from '../lib/feed-image-gate.mjs';
import {pickFeedImages} from '../lib/image-picker.mjs';

const now = Date.parse('2026-11-08T01:00:00Z');
const source = JSON.parse(await readFile(new URL('../fixtures/image-picker/feed.json', import.meta.url), 'utf8'));
const input = {...source, products: [source.products[0]]};
const registry = pickFeedImages(input.products, {now, fixtureOnly: true}).registry;
const run = (r = registry, i = input) => gateFeedImages(r, i, {now});
const has = (result, reason) => result.failures.some(f => f.reason === reason || f.reasons?.includes(reason));

test('inventaire: fixture valide -> PASS avec publication retenue', () => {
 const result = run();
 assert.equal(result.status, 'PASS');
 assert.equal(result.publication, 'HELD');
 assert.equal(result.checked, registry.images.length);
});
test('schéma: deux entrées incorrectes -> HELD', () => {
 assert.ok(has(run(null), 'IMAGE_REGISTRY_SCHEMA_INVALID'));
 assert.ok(has(run(registry, {...input, schema: 'incorrect'}), 'IMAGE_REGISTRY_SCHEMA_INVALID'));
});
test('contenu vide ou nul: aucune image utilisable -> HELD', () => {
 assert.ok(has(run({...registry, images: []}, {...input, products: []}), 'NO_FEED_IMAGE_RECORDS'));
 assert.ok(has(run({...registry, images: [null]}), 'IMAGE_REGISTRY_SCHEMA_INVALID'));
 assert.ok(has(run(registry, {...input, products: null}), 'IMAGE_REGISTRY_SCHEMA_INVALID'));
});
test('limites de charge: maximum admis, dépassement retenu', () => {
 const product = {...input.products[0], images: []};
 for (const [count, invalid] of [[200, false], [201, true], [10000, true]]) {
  assert.equal(has(run(registry, {...input, products: Array.from({length: count}, () => product)}), 'IMAGE_REGISTRY_SCHEMA_INVALID'), invalid);
 }
 for (const [count, invalid] of [[20, false], [21, true]]) {
  assert.equal(has(run(registry, {...input, products: [{...product, images: Array(count).fill('x')}]}), 'IMAGE_REGISTRY_SCHEMA_INVALID'), invalid);
 }
});
test('score: nombres finis aux bornes -> acceptés, valeurs invalides -> retenues', () => {
 for (const score of [0, -1, Number.MAX_VALUE]) {
  const altered = structuredClone(registry); altered.images[0].quality.score = score;
  assert.equal(has(run(altered), 'IMAGE_QUALITY_INVALID'), false);
 }
 for (const score of [null, '0', Infinity]) {
  const altered = structuredClone(registry); altered.images[0].quality.score = score;
  assert.ok(has(run(altered), 'IMAGE_QUALITY_INVALID'));
 }
});
test('mutation: seuil des produits modifié sur une copie -> le contrôle détecte le défaut', async () => {
 const url = new URL('../lib/feed-image-gate.mjs', import.meta.url);
 const code = await readFile(url, 'utf8');
 const mutated = code.replace('input.products.length > 200', 'input.products.length >= 200')
  .replace("'./campaign-image-terms.mjs'", JSON.stringify(new URL('../lib/campaign-image-terms.mjs', import.meta.url).href))
  .replace("'./image-picker.mjs'", JSON.stringify(new URL('../lib/image-picker.mjs', import.meta.url).href));
 assert.notEqual(mutated, code);
 const {gateFeedImages: broken} = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
 const boundary = {...input, products: Array.from({length: 200}, () => ({...input.products[0], images: []}))};
 const contract = gate => assert.equal(has(gate(registry, boundary, {now}), 'IMAGE_REGISTRY_SCHEMA_INVALID'), false);
 contract(gateFeedImages);
 assert.throws(() => contract(broken), assert.AssertionError);
});
