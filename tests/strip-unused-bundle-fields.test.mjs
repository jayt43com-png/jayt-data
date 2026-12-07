import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stripUnusedBundleFields, writeRouteRedirectReports} from '../lib/strip-unused-bundle-fields.mjs';

const mau = () => ({
 generatedAt: '2026-12-07T13:00:00.000Z',
 routes: [
  {goPath: '/go/a', aff_link: 'https://go.isclix.com/deep_link/v6/x/y?url_enc=a', destination_url: 'https://tiki.vn/p1.html', redirect_report: {results: [{status: 302}]}},
  {goPath: '/go/b', aff_link: 'https://go.isclix.com/deep_link/v6/x/y?url_enc=b', destination_url: 'https://shopee.vn/p2', redirect_report: null},
  {goPath: '/go/c', aff_link: 'https://go.isclix.com/deep_link/v6/x/y?url_enc=c', destination_url: 'https://lazada.vn/p3'}
 ],
 snapshot: {
  shelves: [{id: 'deals', items: [{id: 1}, {id: 2}]}, {id: 'books', items: [{id: 3}]}],
  copyFields: {shelves: [{shelfId: 'deals', lead: 'x', nearest_alternative: {id: 9}}, {shelfId: 'books', lead: 'y'}]},
  voucherHub: {vouchers: [{voucher_id: 'v1'}]}
 },
 liveDealsMulti: [{id: 1}],
 liveCouponsMulti: [{id: 'c1'}]
});

test('bỏ redirect_report khỏi mọi route, giữ link mua và số route', () => {
 const goc = mau();
 const {bundle, redirectReports, stats} = stripUnusedBundleFields(goc);
 assert.equal(bundle.routes.length, 3);
 assert.ok(bundle.routes.every(r => !('redirect_report' in r)));
 assert.deepEqual(bundle.routes.map(r => [r.goPath, r.aff_link, r.destination_url]), goc.routes.map(r => [r.goPath, r.aff_link, r.destination_url]));
 assert.equal(stats.strippedRedirectReports, 2);
 assert.equal(stats.routesWithReport, 1);
 assert.equal(redirectReports.routes[0].redirect_report.results[0].status, 302);
 assert.equal(redirectReports.totalRoutes, 3);
});

test('bỏ nearest_alternative, giữ chữ kệ và số món, số mã', () => {
 const goc = mau();
 const {bundle, stats} = stripUnusedBundleFields(goc);
 assert.ok(bundle.snapshot.copyFields.shelves.every(s => !('nearest_alternative' in s)));
 assert.deepEqual(bundle.snapshot.copyFields.shelves.map(s => [s.shelfId, s.lead]), [['deals', 'x'], ['books', 'y']]);
 assert.equal(stats.strippedNearestAlternatives, 1);
 assert.deepEqual(bundle.snapshot.shelves.map(s => [s.id, s.items.length]), [['deals', 2], ['books', 1]]);
 assert.equal(bundle.snapshot.voucherHub.vouchers.length, 1);
 assert.equal(bundle.liveDealsMulti.length, 1);
 assert.equal(bundle.liveCouponsMulti.length, 1);
});

test('không đổi gói gốc (không sửa tại chỗ)', () => {
 const goc = mau();
 const truoc = JSON.stringify(goc);
 stripUnusedBundleFields(goc);
 assert.equal(JSON.stringify(goc), truoc);
});

test('biên: gói rỗng, thiếu routes, thiếu copyFields', () => {
 assert.equal(stripUnusedBundleFields(null).bundle, null);
 const {bundle, redirectReports} = stripUnusedBundleFields({snapshot: {shelves: []}});
 assert.equal(redirectReports, null);
 assert.equal('routes' in bundle, false);
 assert.deepEqual(bundle.snapshot, {shelves: []});
});

test('ghi tệp phụ đầy đủ, đọc lại được', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'strip-'));
 const {redirectReports} = stripUnusedBundleFields(mau());
 const f = await writeRouteRedirectReports(join(dir, 'a', 'r.json'), redirectReports);
 const back = JSON.parse(await readFile(f, 'utf8'));
 assert.equal(back.routes.length, 3);
 await assert.rejects(() => writeRouteRedirectReports('', redirectReports));
});
