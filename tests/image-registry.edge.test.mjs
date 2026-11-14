import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {validateRegistryEntry, creditsFor} from '../lib/image-registry.mjs';

const now = Date.parse('2026-11-10T00:00:00Z');
const day = 86400000;
const good = {
 url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg',
 sourceUrl: 'https://commons.wikimedia.org/wiki/File:Photo.jpg',
 observedAt: new Date(now).toISOString(), license: 'CC BY 4.0', creator: 'An', aiGenerated: false,
 quality: {width: 480, height: 480, whiteRatio: .5, topBandRatio: 0, sharpness: 100,
  contentHash: 'a'.repeat(64), perceptualHash: '0123456789abcdef'}
};
const options = {now};

function checkAgeBoundary(validate) {
 const entry = {...good, observedAt: new Date(now - 30 * day).toISOString()};
 assert.equal(validate(entry, options).valid, true);
 assert.equal(validate({...entry, observedAt: new Date(now - 30 * day - 1).toISOString()}, options).valid, false);
}

function checkDedup(credits) {
 assert.deepEqual(credits([good, {...good}], options), credits([good], options));
}

async function mutant(before, after) {
 const url = new URL('../lib/image-registry.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.equal(source.split(before).length, 2, 'mutation target must be unique');
 source = source.replace(before, after).replace(/from '([^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

test('validateRegistryEntry: complete evidence -> valid', () => {
 assert.deepEqual(validateRegistryEntry(good, options), {valid: true, reasons: []});
});

test('validateRegistryEntry: empty, null and wrong input -> invalid', () => {
 for (const entry of [null, '', 0, -1, Number.MAX_VALUE, [], {}]) {
  assert.equal(validateRegistryEntry(entry, options).valid, false);
 }
});

test('validateRegistryEntry: missing source and creator -> respective errors', () => {
 for (const [field, reason] of [['sourceUrl', 'IMAGE_SOURCE_REQUIRED'], ['creator', 'IMAGE_CREATOR_REQUIRED']]) {
  const result = validateRegistryEntry({...good, [field]: ''}, options);
  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes(reason));
 }
});

test('validateRegistryEntry: observation age at and beyond boundary -> accepted then rejected', () => {
 checkAgeBoundary(validateRegistryEntry);
 for (const clock of [0, -1, Number.MAX_VALUE, null]) {
  assert.equal(validateRegistryEntry(good, {now: clock}).valid, false);
 }
});

test('creditsFor: valid CC evidence -> exact credit', () => {
 assert.deepEqual(creditsFor([good], options), [{url: good.url, sourceUrl: good.sourceUrl, creator: 'An',
  license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', title: '', attributionDisplay: 'info-icon'}]);
});

test('creditsFor: empty, null and wrong inputs -> no credits', () => {
 for (const input of [[], null, '', 0, -1, Number.MAX_VALUE, {}]) assert.deepEqual(creditsFor(input, options), []);
 assert.deepEqual(creditsFor([{...good, creator: ''}, {...good, sourceUrl: null}], options), []);
});

test('creditsFor: duplicates and large invalid batch -> preserve only valid unique credit', () => {
 checkDedup(creditsFor);
 assert.deepEqual(creditsFor([...Array(1000).fill(null), good, {...good}], options), creditsFor([good], options));
});

test('mutations: age comparison and deduplication -> contract detects both', async () => {
 const age = await mutant('now - observed > 30 * 86400000', 'now - observed >= 30 * 86400000');
 const duplicate = await mutant('if (!seen.has(key))', 'if (true)');
 checkAgeBoundary(validateRegistryEntry);
 checkDedup(creditsFor);
 assert.throws(() => checkAgeBoundary(age.validateRegistryEntry), assert.AssertionError);
 assert.throws(() => checkDedup(duplicate.creditsFor), assert.AssertionError);
});
