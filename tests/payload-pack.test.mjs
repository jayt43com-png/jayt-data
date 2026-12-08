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
