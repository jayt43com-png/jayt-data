import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {shortenTitle, titleShortGate, titleShortenerGate} from '../lib/title-shortener.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-353/titles.json', import.meta.url), 'utf8'));

test('title_short: source excerpts through buildSnapshot -> ordered words, original title retained', async () => {
 assert.ok(fixture.cases.filter(row => row.source_ref !== 'V2-353 task example').length >= 12);
 const input = await snapshotSample();
 for (const {title} of fixture.cases) {
  const next = structuredClone(input);
  // Fixture merchant status exercises publication without live brand evidence.
  next.books.records[0].title = title;
  next.books.records[0].is_official = true;
  const output = buildSnapshot(next, {now, allowFixtures: true});
  const item = output.shelves.find(s => s.id === 'books').items[0];
  assert.equal(item.title, title);
  assert.equal(item.title_short, shortenTitle(title));
  assert.ok(item.title_short.length <= 60);
  assert.ok(!/…|\.{3}/u.test(item.title_short));
  const original = title.match(/[^\s/]+/gu);
  let index = 0;
  for (const word of item.title_short.match(/[^\s/]+/gu)) {
   index = original.indexOf(word, index);
   assert.ok(index >= 0, word);
   index++;
  }
  assert.deepEqual(schemaErrors(output, schema), []);
  assert.equal(titleShortenerGate(output), true);
  assert.ok(!validateSnapshot(output, schema, {now, allowFixtures: true}).errors.includes('TITLE_SHORT_GATE'));
  item.title_short += ' TESTONLY_ADDED_WORD';
  assert.equal(titleShortenerGate(output), false, 'output mutation must be caught');
  item.title_short = 'TESTONLY_ADDED_WORD';
  assert.ok(validateSnapshot(output, schema, {now, allowFixtures: true}).errors.includes('TITLE_SHORT_GATE'));
 }
});

test('brand: repeated names -> first spelling retained without deleting ordinary repetitions', () => {
 assert.equal(shortenTitle('UGREEN Củ sạc Ugreen 20W UGREEN'), 'UGREEN Củ sạc 20W');
 assert.equal(shortenTitle('Tai nghe không dây nghe nhạc'), 'Tai nghe không dây nghe nhạc');
 assert.equal(shortenTitle('Anker Anker Anker'), 'Anker');
 assert.equal(shortenTitle('Điện thoại Samsung Samsung Galaxy'), 'Điện thoại Samsung Galaxy');
});

test('models: slash list -> first model, compatibility wording only from source', () => {
 assert.equal(shortenTitle('Ốp iPhone 18 Pro Max/17 Pro Max/16 Pro Max'), 'Ốp iPhone 18 Pro Max');
 assert.equal(shortenTitle('Ốp iPhone 18 Pro Max / iPhone 17 Pro Max và dòng tương thích'), 'Ốp iPhone 18 Pro Max và dòng tương thích');
 assert.equal(shortenTitle('Ốp iPhone 18 Pro Max'), 'Ốp iPhone 18 Pro Max');
 assert.equal(shortenTitle('Ốp Đen/Trắng VN/A'), 'Ốp Đen/Trắng VN/A');
});

test('models: unknown suffix or longer number -> source model tokens retained', () => {
 for (const title of ['Ốp iPhone 18 Pro Max/17 Pro Maxx', 'Ốp iPhone 16/17T',
  'Ốp iPhone 16/2024', 'Ốp iPhone 16/17 UltraX', 'Ốp iPhone 16/17-Plus',
  'Ốp iPhone 16/17.5', 'Ốp iPhone 16/17_Pro']) {
  assert.equal(shortenTitle(title), title);
  assert.equal(titleShortGate(title, shortenTitle(title)), true);
 }
 assert.equal(shortenTitle('Ốp iPhone 16/17 Pro Max và dòng tương thích'), 'Ốp iPhone 16 và dòng tương thích');
});

test('models: punctuation in source identifier -> snapshot retains full title and short field', async () => {
 const input = await snapshotSample();
 for (const title of ['Ốp iPhone 16/17-Plus', 'Ốp iPhone 16/17.5', 'Ốp iPhone 16/17_Pro',
  'Ốp iPhone 16/17 Pro Max']) {
  const next = structuredClone(input);
  next.books.records[0].title = title;
  next.books.records[0].is_official = true;
  const output = buildSnapshot(next, {now, allowFixtures: true});
  const item = output.shelves.find(s => s.id === 'books').items[0];
  assert.equal(item.title, title);
  assert.equal(item.title_short, title.endsWith('Pro Max') ? 'Ốp iPhone 16' : title);
  assert.equal(titleShortenerGate(output), true);
  assert.deepEqual(schemaErrors(output, schema), []);
 }
});

test('brand: compound identifier -> retained rather than partially deleted', () => {
 for (const title of ['Tai nghe UGREEN UGREEN-X', 'Sạc Anker Anker2',
  'Ốp Apple AppleCare', 'Samsung Samsung-Galaxy']) {
  assert.equal(shortenTitle(title), title);
  assert.equal(titleShortGate(title, shortenTitle(title)), true);
 }
});

test('length: missing, 60/61 characters, Unicode, indivisible token -> safe omission or whole words', () => {
 for (const value of [undefined, null, 0, '', '   ', 'a'.repeat(61)]) assert.equal(shortenTitle(value), undefined);
 assert.equal(shortenTitle('a'.repeat(60)), 'a'.repeat(60));
 assert.equal(shortenTitle('a'.repeat(59) + ' b'), 'a'.repeat(59));
 assert.equal(shortenTitle('  Sách   tiếng Việt có dấu  '), 'Sách tiếng Việt có dấu');
 assert.equal(shortenTitle('Sách … tiếng Việt'), undefined);
});

test('gate: added/reordered/partial/overlong words -> rejection, old snapshot field optional', () => {
 assert.equal(titleShortGate('Sách tiếng Việt', 'Sách Việt'), true);
 for (const short of ['Sách rẻ', 'Việt Sách', 'Sách ti', 'Sách Sách', 'Sách…', 'a'.repeat(61), ''])
  assert.equal(titleShortGate('Sách tiếng Việt', short), false, short);
 assert.equal(titleShortenerGate({shelves: [{items: [{title: 'Sách'}]}]}), true);
 assert.equal(titleShortenerGate({shelves: [{items: [{title: 'Sách', title_short: 'Sách rẻ'}]}]}), false);
});

test('schema: new field -> valid string only, reject too long and unsafe text', () => {
 const definition = schema.$defs.item.properties.title_short;
 assert.deepEqual(schemaErrors('Sách tiếng Việt', definition, schema), []);
 for (const value of ['', null, 12, 'a'.repeat(61), '<script>', 'Sách…'])
  assert.ok(schemaErrors(value, definition, schema).length);
});

test('load: thousands of repeated brands/models -> deterministic bounded output, no mutation', () => {
 const title = 'UGREEN '.repeat(4000) + 'Ốp iPhone 18 Pro Max/17 Pro Max/16 Pro Max';
 assert.equal(shortenTitle(title), 'UGREEN Ốp iPhone 18 Pro Max');
 assert.equal(titleShortGate(title, shortenTitle(title)), true);
 assert.deepEqual([undefined, '', null].map(shortenTitle), [undefined, undefined, undefined]);
});

test('mutation: change 60-character boundary -> boundary assertion catches the fault', async () => {
 const source = await readFile(new URL('../lib/title-shortener.mjs', import.meta.url), 'utf8');
 const broken = source.replace("].join(' ').length > 60", "].join(' ').length > 59");
 assert.notEqual(broken, source);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 assert.throws(() => assert.equal(mutant.shortenTitle('a'.repeat(60)), 'a'.repeat(60)), assert.AssertionError);
});
