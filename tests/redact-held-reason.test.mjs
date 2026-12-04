import test from 'node:test';
import assert from 'node:assert/strict';
import {redactHeldReason} from '../lib/redact-held-reason.mjs';

const BS = String.fromCharCode(92);

test('dương: giữ mã lỗi và lý do đọc được', () => {
 assert.equal(redactHeldReason(new Error('SNAPSHOT_REGISTRY_MISMATCH: routes lệch 2 mục')), 'SNAPSHOT_REGISTRY_MISMATCH: routes lệch 2 mục');
 assert.equal(redactHeldReason(new Error('BUNDLE_GO_ROUTE_MISSING')), 'BUNDLE_GO_ROUTE_MISSING');
});

test('âm: che token, bearer, khóa, query URL, thư mục người dùng, thư mục nội bộ, chuỗi dài', () => {
 const home = 'C:' + BS + 'Users' + BS + 'jayt' + BS + 'AppData' + BS + 'x.json';
 const out = redactHeldReason(new Error('fetch https://api.example.com/v1/feed?token=SECRET123 lỗi; Authorization: Bearer abc.DEF-9 ; apiKey=K777; file ' + home));
 for (const leak of ['SECRET123', 'abc.DEF-9', 'K777', 'jayt']) assert.ok(!out.includes(leak), leak);
 const dir = redactHeldReason(new Error('đọc C:' + BS + 'OPC' + BS + 'lan' + BS + 'jobs' + BS + 'status.json'));
 assert.equal(dir, 'đọc <dir>/status.json');
 assert.ok(!redactHeldReason(new Error('id ' + 'a1'.repeat(20))).includes('a1a1a1'));
});

test('biên: null/undefined/chuỗi, nhiều dòng, giới hạn 400 ký tự, che trước khi cắt', () => {
 assert.equal(redactHeldReason(null), '');
 assert.equal(redactHeldReason(undefined), '');
 assert.equal(redactHeldReason('boom'), 'boom');
 assert.equal(redactHeldReason(new Error('a\nb\r\nc')), 'a b c');
 assert.equal(redactHeldReason(new Error('x'.repeat(1000))).length, 400);
 const out = redactHeldReason(new Error('x'.repeat(390) + ' token=ABCDEFGHIJ1234567890'));
 assert.ok(!out.includes('ABCDE'));
});
