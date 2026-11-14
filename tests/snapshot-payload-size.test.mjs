import test from 'node:test';
import assert from 'node:assert/strict';
import {slimLink, slimDestination, payloadSizes, PAYLOAD_WARN_BYTES, PAYLOAD_MAX_BYTES} from '../scripts/build-snapshot.mjs';
import {retainedInput} from '../scripts/cloud-feed-jobs.mjs';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';
import {snapshotSample} from '../fixtures/site-snapshot.sample.mjs';

test('slimDestination giữ đúng các tham số cổng cần, bỏ phần còn lại', () => {
 const src = 'https://tiki.vn/sach-a-p1.html?spid=62673';
 const dest = src + '&utm_source=accesstrade&utm_medium=tiki-aff&utm_campaign=XYZ&atnct1=aaa&tclid=bbb&deepLink=tikivn%3A%2F%2Fx&af_siteid=7056405346456083290&junk=1#frag';
 const out = new URL(slimDestination(dest, src));
 assert.deepEqual([...out.searchParams.keys()].sort(), ['af_siteid', 'spid', 'utm_medium', 'utm_source']);
 assert.equal(out.hash, ''); assert.equal(out.pathname, '/sach-a-p1.html');
 assert.equal(slimDestination('not a url', src), 'not a url');
});
test('slimLink: redirectResultPass cho kết quả giống hệt trước và sau, trên mọi liên kết mẫu', async () => {
 const input = await snapshotSample(); let checked = 0;
 for (const link of input.links) {
  const slim = slimLink(link), channel = link.redirect_report.channel;
  assert.equal(redirectResultPass(slim.redirect_report.results[0], channel), redirectResultPass(link.redirect_report.results[0], channel)); checked++;
 }
 assert.ok(checked > 0);
 assert.equal(slimLink({platform: 'x'}).platform, 'x');
});
test('slimLink: chuỗi Tiki/CellphoneS ngắn vẫn qua cổng với destination_url đã rút gọn; đột biến: thiếu utm_source -> cổng từ chối', () => {
 const src = 'https://tiki.vn/p1.html?spid=1';
 const result = {source_url: src, start_url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=x', final_url: 'https://ti.ki/add/ABC?x=1', status: 'PASS', http_status: 200,
  destination_url: src + '&utm_source=accesstrade&utm_medium=tiki-aff&atnct1=long&tclid=long',
  steps: [{url: 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=x', status: 302, location: 'https://click.accesstrade.vn/internal_cl.php?a=1'},
   {url: 'https://click.accesstrade.vn/internal_cl.php?a=1', status: 302, location: 'https://ti.ki/add/ABC?x=1'}, {url: 'https://ti.ki/add/ABC?x=1', status: 200, location: null}]};
 const base = {destination_url: 'https://tiki.vn/', redirect_report: {channel: 'tiki', results: [result]}};
 const verdict = r => redirectResultPass(slimLink({...base, redirect_report: {...base.redirect_report, results: [r]}}).redirect_report.results[0], 'tiki');
 assert.equal(verdict(result), redirectResultPass(result, 'tiki'));
 const broken = {...result, destination_url: src + '&atnct1=long'};
 assert.equal(verdict(broken), redirectResultPass(broken, 'tiki')); assert.equal(redirectResultPass(slimLink({...base, redirect_report: {results: [broken]}}).redirect_report.results[0], 'tiki'), false);
});
test('payloadSizes: tổng theo thành phần, cảnh báo ở 4,5MB, quá 5,5MB báo OVER_LIMIT', () => {
 const blob = bytes => ({text: 'x'.repeat(bytes)});
 assert.equal(payloadSizes({snapshot: blob(1000)}).level, 'OK');
 assert.equal(payloadSizes({snapshot: blob(PAYLOAD_WARN_BYTES + 100)}).level, 'WARN');
 const over = payloadSizes({snapshot: blob(PAYLOAD_MAX_BYTES), resolver: blob(100)});
 assert.equal(over.level, 'OVER_LIMIT'); assert.ok(over.parts.resolver > 100 && over.parts.snapshot > PAYLOAD_MAX_BYTES);
});
test('retainedInput: gắn lại links và catalog từ resolver; không có cờ -> giữ nguyên', () => {
 const payload = {resolver: {links: [{goPath: '/go/a'}], catalog: [{id: 'r1'}, {id: 'r2'}]}, input: {linksFromResolver: true, catalog: {schema: 'x', priceObservations: [], recordsFromResolver: true}}};
 const out = retainedInput(payload);
 assert.deepEqual(out.links, [{goPath: '/go/a'}]); assert.deepEqual(out.catalog.records.map(r => r.id), ['r1', 'r2']); assert.equal(out.catalog.recordsFromResolver, undefined);
 const plain = {input: {catalog: {records: [{id: 'z'}]}}}; assert.equal(retainedInput(plain), plain.input); assert.equal(retainedInput({}), undefined);
});
