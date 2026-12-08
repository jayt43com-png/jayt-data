import test from 'node:test';
import assert from 'node:assert/strict';
import {packPayload, unpackPayload} from '../lib/payload-compact.mjs';

const body = {snapshot: {a: 'đ'}, resolver: {links: []}, routes: [{goPath: '/go/1', aff_link: 'x', redirect_report: {r: 1}}, {goPath: '/go/2'}, {goPath: '/go/1', redirect_report: {r: 2}}], input: {books: ['sách']}};

test('nén rồi mở ra y nguyên, nén hai lần không đổi', () => {
 const packed = packPayload(body);
 assert.equal('input' in packed, false);
 assert.equal('redirect_report' in packed.routes[0], false);
 assert.equal(packed.routes[0].aff_link, 'x');
 assert.deepEqual(unpackPayload(packed), body);
 assert.equal(packPayload(packed), packed);
});
test('route và snapshot thêm sau khi nén vẫn còn; gói chưa nén đi y hệt', () => {
 const packed = packPayload(body);
 packed.routes.push({goPath: '/go/3'});
 assert.equal(unpackPayload(packed).routes.length, 4);
 assert.equal(unpackPayload(body), body);
});

test('09/12 dong D1 vuot nguong thi tu nen khi ghi, dung lai y nguyen; duoi nguong giu nguyen', async () => {
 const {d1PayloadText} = await import('../scripts/build-snapshot.mjs');
 const body = {snapshot: {a: 1}, resolver: {links: []}, routes: [{goPath: '/go/x', redirect_report: {results: ['y'.repeat(4000)]}}], input: {feeds: 'z'.repeat(9000)}};
 const small = d1PayloadText(body, 1e6), packed = d1PayloadText(body, 1000);
 assert.equal(small, JSON.stringify(body));
 assert.ok(packed.length < small.length / 4);
 assert.deepEqual(unpackPayload(JSON.parse(packed)), body);
});
