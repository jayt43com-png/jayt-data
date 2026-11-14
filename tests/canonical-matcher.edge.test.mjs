import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {canonicalIdentity, canonicalGroupKey, matchCanonicalProducts} from '../lib/canonical-matcher.mjs';

const row = (id, extra = {}) => ({id, platform: 'tiki', source: 'fixture', observed_at: '2026-01-01T00:00:00Z', ...extra});
const valid = row('a', {brand: 'Acme', model: 'X1'});

async function mutant(before, after) {
 const file = new URL('../lib/canonical-matcher.mjs', import.meta.url);
 const source = await readFile(file, 'utf8');
 assert.ok(source.includes(before));
 const parser = new URL('../lib/spec-parser.mjs', import.meta.url).href;
 const copy = source.replace("'./spec-parser.mjs'", JSON.stringify(parser)).replace(before, after);
 return import(`data:text/javascript;base64,${Buffer.from(copy).toString('base64')}`);
}

test('identity: định danh hợp lệ và giá trị biên -> chuẩn hóa', () => {
 assert.deepEqual(canonicalIdentity(valid).base, ['model', 'acme', 'x1']);
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER]) {
  assert.equal(canonicalIdentity(row('a', {gtin: value})).key, null);
 }
});
test('identity: hai đầu vào sai -> báo lỗi', () => {
 assert.throws(() => canonicalIdentity(null), TypeError);
 assert.throws(() => canonicalIdentity(row('a', {specs: {}})), TypeError);
});
test('identity: đột biến ngưỡng tin cậy -> bị phát hiện', async () => {
 const changed = await mutant('confidence >= 0.9', 'confidence > 0.9');
 assert.throws(() => assert.deepEqual(changed.canonicalIdentity(valid).base, ['model', 'acme', 'x1']), assert.AssertionError);
});
test('group key: thiếu định danh và giá trị biên -> dùng khóa listing', () => {
 for (const id of ['', null, 0, -1, Number.MAX_SAFE_INTEGER]) {
  assert.equal(canonicalGroupKey(row(id)), JSON.stringify(['listing', 'tiki', id]));
 }
 assert.equal(canonicalGroupKey(valid), canonicalIdentity(valid).key);
});
test('group key: hai đầu vào sai -> báo lỗi', () => {
 assert.throws(() => canonicalGroupKey(null), TypeError);
 assert.throws(() => canonicalGroupKey(row('a', {specs: {}})), TypeError);
});
test('group key: đột biến nền tảng dự phòng -> bị phát hiện', async () => {
 const changed = await mutant("record.platform || record.domain || ''", "record.domain || ''");
 assert.throws(() => assert.equal(changed.canonicalGroupKey(row('a')), JSON.stringify(['listing', 'tiki', 'a'])), assert.AssertionError);
});
test('matcher: rỗng và khóa số biên -> giữ từng listing', () => {
 assert.deepEqual(matchCanonicalProducts([]), []);
 const rows = ['', null, 0, -1, Number.MAX_SAFE_INTEGER].map(id => row(id));
 const groups = matchCanonicalProducts(rows);
 assert.equal(groups.length, rows.length);
 assert.deepEqual(groups.flatMap(group => group.records), rows);
});
test('matcher: hai đầu vào sai -> báo lỗi', () => {
 assert.throws(() => matchCanonicalProducts(null), TypeError);
 assert.throws(() => matchCanonicalProducts([null]), TypeError);
});
test('matcher: đột biến điều kiện nhóm -> bị phát hiện', async () => {
 const changed = await mutant('if (!groups.has(key))', 'if (true)');
 const rows = [valid, row('b', {brand: 'Acme', model: 'X1'})];
 assert.deepEqual(matchCanonicalProducts(rows)[0].records, rows);
 assert.throws(() => assert.deepEqual(changed.matchCanonicalProducts(rows)[0].records, rows), assert.AssertionError);
});
