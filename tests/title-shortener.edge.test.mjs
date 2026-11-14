import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {titleShortGate, shortenTitle, titleShortenerGate} from '../lib/title-shortener.mjs';

const snapshot = (title, title_short) => ({shelves: [{items: [{title, title_short}]}]});
async function mutant(before, after) {
 const source = await readFile(new URL('../lib/title-shortener.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before), 'mutation target must exist');
 const changed = source.replace(before, after);
 assert.notEqual(changed, source);
 return import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
}

test('titleShortGate: ordered source words -> accepted', () => {
 assert.equal(titleShortGate('Sach tieng Viet', 'Sach Viet'), true);
});
test('titleShortGate: empty and non-string values -> rejected', () => {
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER, {}, []]) {
  assert.equal(titleShortGate(value, 'a'), false);
  assert.equal(titleShortGate('a', value), false);
 }
});
test('titleShortGate: invalid excerpts and length boundary -> rejected', () => {
 assert.equal(titleShortGate('a b', 'b a'), false);
 assert.equal(titleShortGate('a b', 'c'), false);
 assert.equal(titleShortGate('a'.repeat(60), 'a'.repeat(60)), true);
 assert.equal(titleShortGate('a'.repeat(61), 'a'.repeat(61)), false);
});
test('titleShortGate: mutated length boundary -> contract catches error', async () => {
 const copy = await mutant('short.length > 60', 'short.length >= 60');
 assert.throws(() => assert.equal(copy.titleShortGate('a'.repeat(60), 'a'.repeat(60)), true), assert.AssertionError);
});

test('shortenTitle: repeated brand -> first occurrence retained', () => {
 assert.equal(shortenTitle('Anker Anker cable'), 'Anker cable');
});
test('shortenTitle: empty and wrong types -> omitted', () => {
 for (const value of ['', '  ', null, 0, -1, Number.MAX_SAFE_INTEGER, {}, []]) {
  assert.equal(shortenTitle(value), undefined);
 }
});
test('shortenTitle: word length boundary -> whole words only', () => {
 assert.equal(shortenTitle('a'.repeat(60)), 'a'.repeat(60));
 assert.equal(shortenTitle('a'.repeat(61)), undefined);
 assert.equal(shortenTitle('a'.repeat(59) + ' b'), 'a'.repeat(59));
 assert.equal(shortenTitle('bad ... title'), undefined);
});
test('shortenTitle: mutated truncation boundary -> contract catches error', async () => {
 const copy = await mutant("join(' ').length > 60", "join(' ').length >= 60");
 assert.throws(() => assert.equal(copy.shortenTitle('a'.repeat(60)), 'a'.repeat(60)), assert.AssertionError);
});

test('titleShortenerGate: valid and optional short title -> accepted', () => {
 assert.equal(titleShortenerGate(snapshot('a b', 'a')), true);
 assert.equal(titleShortenerGate(snapshot('a', undefined)), true);
 assert.equal(titleShortenerGate({shelves: []}), true);
});
test('titleShortenerGate: empty and primitive snapshots -> empty shelves accepted', () => {
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER]) {
  assert.equal(titleShortenerGate(value), true);
 }
});
test('titleShortenerGate: invalid excerpt and malformed shelves -> rejected or throws', () => {
 assert.equal(titleShortenerGate(snapshot('a', 'b')), false);
 assert.equal(titleShortenerGate(snapshot(null, 'a')), false);
 assert.throws(() => titleShortenerGate({shelves: {}}), TypeError);
 assert.throws(() => titleShortenerGate({shelves: [{items: null}]}), TypeError);
});
test('titleShortenerGate: mutated quantifier -> contract catches error', async () => {
 const copy = await mutant('(snapshot?.shelves ?? []).every(', '(snapshot?.shelves ?? []).some(');
 assert.throws(() => assert.equal(copy.titleShortenerGate({shelves: []}), true), assert.AssertionError);
});
