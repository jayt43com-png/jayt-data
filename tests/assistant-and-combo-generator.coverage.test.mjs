import test from 'node:test';
import assert from 'node:assert/strict';
import {generateAssistant, currentAssistant, assistantErrors, mealSlot, distanceKm} from '../lib/assistant-and-combo-generator.mjs';
import {assistantSample, config} from '../fixtures/assistant-combos.sample.mjs';

const now = Date.parse('2026-11-09T11:45:00+07:00');
const options = {now, fixtureOnly: true, config};
const setup = async () => { const input = await assistantSample(now); return {input, output: generateAssistant(input, options)}; };

test('meal slot: exact transitions use Vietnam local time', () => {
 for (const [clock, expected] of [['04:59','khuya'], ['05:00','sang'], ['09:59','sang'], ['10:00','trua'], ['13:59','trua'], ['14:00','chieu'], ['17:59','chieu'], ['18:00','khuya']])
  assert.equal(mealSlot(Date.parse(`2026-11-09T${clock}:00+07:00`)), expected);
});
test('distance: same point is zero and distance is symmetric', () => {
 const a = {lat: 16.05, lng: 108.2}, b = {lat: 16.06, lng: 108.21};
 assert.equal(distanceKm(a, a), 0);
 assert.ok(distanceKm(a, b) > 0);
 assert.ok(Math.abs(distanceKm(a, b) - distanceKm(b, a)) < 1e-9);
});
test('input: empty and large invalid product lists yield empty budgets', () => {
 for (const products of [[], Array.from({length: 2000}, () => ({name: '<invalid>', stock: 0}))]) {
  const result = generateAssistant({products}, options);
  assert.ok(Object.values(result.budgets).every(cell => cell.status === 'EMPTY' && cell.answer === null));
  assert.deepEqual(result.tonight, []);
 }
 assert.throws(() => generateAssistant({}, {now: NaN}), /ASSISTANT_CLOCK_INVALID/);
});
test('product: valid price and affiliate action survive; stock and name gates reject invalid records', async () => {
 const {input, output} = await setup();
 assert.equal(output.budgets[100000].answer.finalPriceVnd, 70000);
 for (const change of [x => { x.products[0].stock = 0; }, x => { x.products[0].in_stock = false; }, x => { x.products[0].name = '<bad>'; }, x => { x.products[0].expires_at = new Date(now).toISOString(); }]) {
  const copy = structuredClone(input); change(copy);
  assert.ok(Object.values(generateAssistant(copy, options).budgets).every(cell => cell.answer === null));
 }
});
test('runtime: exact expiry, missing affiliate and forbidden fixture clear answers', async () => {
 const {input, output} = await setup();
 const opts = {now, links: input.links, allowFixtures: true, config};
 assert.equal(currentAssistant(output, opts).budgets[100000].status, 'READY');
 for (const changed of [{...opts, now: Date.parse(output.expiresAt)}, {...opts, links: []}, {...opts, allowFixtures: false}])
  assert.ok(Object.values(currentAssistant(output, changed).budgets).every(cell => cell.answer === null));
 assert.equal(output.budgets[100000].status, 'READY');
});
test('gate: exact budget arithmetic and combo limit detect mutations', async () => {
 const {input, output} = await setup(), opts = {now, links: input.links, allowFixtures: true, config};
 assert.deepEqual(assistantErrors(output, opts), []);
 const wrongPrice = structuredClone(output); wrongPrice.budgets[100000].answer.finalPriceVnd++;
 assert.ok(assistantErrors(wrongPrice, opts).includes('BUDGET_ARITHMETIC'));
 const tooMany = structuredClone(output); tooMany.tonight.push(structuredClone(tooMany.tonight[0]));
 assert.ok(assistantErrors(tooMany, opts).includes('COMBO_LIMIT'));
});

test('budget: missing coupons and affiliate links reject otherwise valid products', async () => {
 const {input} = await setup();
 for (const key of ['coupons', 'links']) {
  const copy = structuredClone(input); copy[key] = [];
  assert.ok(Object.values(generateAssistant(copy, options).budgets).every(cell => cell.answer === null));
 }
});
test('budget: exact limit accepts final price and smaller limit rejects it', async () => {
 const {input} = await setup();
 const result = generateAssistant(input, options);
 assert.equal(result.budgets[100000].answer.finalPriceVnd, 70000);
 const altered = structuredClone(result);
 altered.budgets[100000].answer.finalPriceVnd = 100001;
 assert.ok(assistantErrors(altered, {now, links: input.links, allowFixtures: true, config}).includes('BUDGET_ARITHMETIC'));
});
test('runtime: future generation time clears previously ready results without mutating input', async () => {
 const {input, output} = await setup();
 const future = structuredClone(output); future.generatedAt = new Date(now + 1).toISOString();
 const result = currentAssistant(future, {now, links: input.links, allowFixtures: true, config});
 assert.equal(result.budgets[100000].reason, 'EXPIRED_OR_ACTION_HELD');
 assert.equal(future.budgets[100000].status, 'READY');
});
import {readFile} from 'node:fs/promises';

async function mutatedModule(before, after) {
 const path = new URL('../lib/assistant-and-combo-generator.mjs', import.meta.url);
 let source = await readFile(path, 'utf8');
 assert.equal(source.split(before).length, 2, 'mutation target must be unique');
 source = source.replace(before, after).replace(/from '(\.\/[^']+)'/g, (_, relative) => `from '${new URL(relative, path).href}'`);
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('mutation: changing the 10:00 meal boundary is caught', async () => {
 const mutant = await mutatedModule("hour >= 10 && hour < 14", "hour > 10 && hour < 14");
 const atBoundary = Date.parse('2026-11-09T10:00:00+07:00');
 assert.equal(mealSlot(atBoundary), 'trua');
 assert.throws(() => assert.equal(mutant.mealSlot(atBoundary), 'trua'), assert.AssertionError);
});
test('mutation: accepting expired bundle at the boundary is caught', async () => {
 const mutant = await mutatedModule('Date.parse(bundle.expiresAt) <= now', 'Date.parse(bundle.expiresAt) < now');
 const {input, output} = await setup();
 const opts = {now: Date.parse(output.expiresAt), links: input.links, allowFixtures: true, config};
 output.budgets[100000].answer.expiresAt = new Date(opts.now + 60000).toISOString();
 assert.equal(currentAssistant(output, opts).budgets[100000].status, 'EMPTY');
 assert.throws(() => assert.equal(mutant.currentAssistant(output, opts).budgets[100000].status, 'EMPTY'), assert.AssertionError);
});
