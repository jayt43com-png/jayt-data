import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readCrossSellPicks, selectCrossSell} from '../lib/cross-sell.mjs';
import {sampleNow as now, sampleMarketplaceFeed} from '../fixtures/coffee-cross-sell.sample.mjs';

async function mutated(from, to) {
 const url = new URL('../lib/cross-sell.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 assert.ok(source.includes(from));
 const copy = source.replace(from, to).replace("'./marketplace-deals.mjs'", JSON.stringify(new URL('./marketplace-deals.mjs', url).href));
 return import('data:text/javascript;base64,' + Buffer.from(copy).toString('base64'));
}

async function withFile(run) {
 const dir = await mkdtemp(join(tmpdir(), 'cross-sell-edge-'));
 try { await run(join(dir, 'picks.json'), dir); }
 finally { await rm(dir, {recursive: true, force: true}); }
}

test('readCrossSellPicks: JSON values including boundaries -> preserved', async () => withFile(async file => {
 for (const value of [null, 0, -1, Number.MAX_SAFE_INTEGER, '', [], {}]) {
  await writeFile(file, '\ufeff' + JSON.stringify(value));
  assert.deepEqual(await readCrossSellPicks(file), value);
 }
}));

test('readCrossSellPicks: absent and invalid JSON -> null', async () => withFile(async file => {
 assert.equal(await readCrossSellPicks(file), null);
 for (const input of ['', '{']) {
  await writeFile(file, input);
  assert.equal(await readCrossSellPicks(file), null);
 }
}));

test('readCrossSellPicks: invalid path and directory -> errors propagate', async () => withFile(async (_file, dir) => {
 await assert.rejects(readCrossSellPicks(null), {code: 'ERR_INVALID_ARG_TYPE'});
 await assert.rejects(readCrossSellPicks(dir), error => error.code !== 'ENOENT' && !(error instanceof SyntaxError));
}));

test('readCrossSellPicks: mutation suppressing all errors -> caught', async () => {
 const mutant = await mutated("error.code === 'ENOENT' || error instanceof SyntaxError", 'true');
 await assert.rejects(async () => assert.rejects(mutant.readCrossSellPicks(null), {code: 'ERR_INVALID_ARG_TYPE'}), assert.AssertionError);
});

test('selectCrossSell: empty feed -> insufficient, no records', () => {
 for (const feed of [[], {records: []}, {records: [null]}]) {
  const result = selectCrossSell(feed, 'books', {now});
  assert.deepEqual(result.records, []);
  assert.equal(result.status, 'INSUFFICIENT_VERIFIED_DEALS');
 }
});

test('selectCrossSell: invalid contexts -> explicit error', () => {
 for (const context of ['', null, 0, -1, Number.MAX_SAFE_INTEGER, 'toString', 'unknown']) {
  assert.throws(() => selectCrossSell([], context, {now}), /CROSS_SELL_CONTEXT_INVALID/);
 }
});

test('selectCrossSell: malformed feeds -> held or error', () => {
 for (const records of [0, -1, Number.MAX_SAFE_INTEGER, 'bad', {}]) {
  const result = selectCrossSell({records}, 'books', {now});
  assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'MARKETPLACE_FEED_INVALID');
 }
 assert.throws(() => selectCrossSell(null, 'books', {now}), TypeError);
});

test('selectCrossSell: valid fixture and invalid picks -> safe selection', () => {
 const feed = sampleMarketplaceFeed();
 const expected = selectCrossSell(feed, 'coffee_work', {now});
 assert.equal(expected.status, 'READY_OFFLINE');
 assert.ok(expected.records.length > 0);
 for (const picks of [null, 0, -1, Number.MAX_SAFE_INTEGER, '', {}, {schema: 'wrong', contexts: {coffee_work: []}}]) {
  assert.deepEqual(selectCrossSell(feed, 'coffee_work', {now, picks}).records, expected.records);
 }
});

test('selectCrossSell: mutation of selection limit -> caught', async () => {
 const mutant = await mutated('selected.length < 3', 'selected.length < 0');
 const verify = select => assert.equal(select(sampleMarketplaceFeed(), 'coffee_work', {now}).status, 'READY_OFFLINE');
 verify(selectCrossSell);
 assert.throws(() => verify(mutant.selectCrossSell), assert.AssertionError);
});
