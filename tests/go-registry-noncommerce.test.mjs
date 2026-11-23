import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, access} from 'node:fs/promises';
import {buildNoncommerceRecord, eventRecords, listingRecords, auditGoParams, LISTING_LABEL} from '../lib/go-registry-noncommerce.mjs';

const event = (extra = {}) => ({kind: 'info', block: 'danang-events', platform: 'local', goPath: '/go/snapshot-ab12cd34', destination_url: 'https://danangfantasticity.com/su-kien/a', title: 'Lễ hội ánh sáng', ...extra});
const listing = (extra = {}) => ({kind: 'listing', block: 'shopee-listings', platform: 'shopee', goPath: '/go/snapshot-ef56ab78', destination_url: 'https://shopee.vn/product/1/2', title: 'Ốp lưng', label: LISTING_LABEL, ...extra});

test('event with an allowed host -> valid info record with b and p in the go url', () => {
 const r = buildNoncommerceRecord(event());
 assert.equal(r.ok, true); assert.equal(r.record.kind, 'info');
 assert.equal(r.record.go_url, '/go/snapshot-ab12cd34?b=danang-events&p=local');
 assert.equal('label' in r.record, false);
});
test('event with a host outside the list is blocked; subdomain tricks too', () => {
 for (const destination_url of ['https://evil.example/su-kien', 'https://danangfantasticity.com.evil.example/x', 'https://sub.danangfantasticity.com/x'])
  assert.deepEqual(buildNoncommerceRecord(event({destination_url})), {ok: false, reason: 'HOST_NOT_ALLOWED'});
});
test('Shopee listing needs the LISTING_NOT_DEAL label and never carries a deal price label', () => {
 assert.equal(buildNoncommerceRecord(listing()).record.label, 'LISTING_NOT_DEAL');
 assert.deepEqual(buildNoncommerceRecord(listing({label: 'DEAL'})), {ok: false, reason: 'LISTING_LABEL_REQUIRED'});
 assert.deepEqual(buildNoncommerceRecord(listing({label: undefined})), {ok: false, reason: 'LISTING_LABEL_REQUIRED'});
 assert.deepEqual(buildNoncommerceRecord(event({title: 'Deal sốc cuối tuần'})), {ok: false, reason: 'PRICE_CLAIM_ON_INFO'});
});
test('a record missing b or p is blocked, as is a bad goPath', () => {
 assert.deepEqual(buildNoncommerceRecord(event({block: ''})), {ok: false, reason: 'PARAM_B_MISSING'});
 assert.deepEqual(buildNoncommerceRecord(event({block: undefined})), {ok: false, reason: 'PARAM_B_MISSING'});
 assert.deepEqual(buildNoncommerceRecord(event({platform: '  '})), {ok: false, reason: 'PARAM_P_MISSING'});
 for (const goPath of [undefined, '/go/', 'go/abc123', 'https://x.test/go/abc123']) assert.equal(buildNoncommerceRecord(event({goPath})).reason, 'GOPATH_INVALID');
});
test('javascript:, http: and credentials in the destination are blocked', () => {
 for (const destination_url of ['javascript:alert(1)', 'http://danangfantasticity.com/x', 'https://user:pw@danangfantasticity.com/x', 'not a url', undefined])
  assert.equal(buildNoncommerceRecord(event({destination_url})).reason, 'DESTINATION_NOT_HTTPS');
});
test('listingRecords keeps only LISTING rows and reports why others were held; eventRecords counts held reasons', () => {
 const rows = [{priceKind: 'LISTING', url: 'https://shopee.vn/product/1/2', title: 'A', id: 'a'}, {priceKind: 'DEAL', url: 'https://shopee.vn/product/1/3', title: 'B', id: 'b'}, {dealEligible: false, url: 'http://shopee.vn/x', title: 'C', id: 'c'}];
 const out = listingRecords(rows, {goPathOf: row => '/go/snapshot-' + row.id + 'abcd'});
 assert.equal(out.records.length, 1); assert.deepEqual(out.held, {NOT_A_LISTING_ROW: 1, DESTINATION_NOT_HTTPS: 1});
 const ev = eventRecords([{title: 'X', goPath: '/go/snapshot-aaaa1111', source_url: 'https://danangfantasticity.com/a'}, {title: 'Y', goPath: null, source_url: 'https://danangfantasticity.com/b'}]);
 assert.equal(ev.records.length, 1); assert.deepEqual(ev.held, {GOPATH_INVALID: 1});
});
test('auditGoParams: every item with a goPath has a block and a source; one without a platform is reported', () => {
 const ok = {shelves: [{id: 'deals', items: [{id: 'a', platform: 'tiki', goPath: '/go/snapshot-aaaa1111'}, {id: 'n', platform: 'tiki', goPath: null}]}]};
 assert.deepEqual(auditGoParams(ok), {items_with_go: 1, missing_b_or_p: 0, missing: []});
 const bad = {shelves: [{id: 'deals', items: [{id: 'a', goPath: '/go/snapshot-aaaa1111'}]}]};
 assert.equal(auditGoParams(bad).missing_b_or_p, 1);
});
test('real snapshot on this machine: 100% of items with goPath have b and p (skipped when no snapshot file)', async t => {
 const file = new URL('../state/cloud/site-snapshot.json', import.meta.url);
 try { await access(file); } catch { return t.skip('no snapshot on this checkout'); }
 const report = auditGoParams(JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, '')));
 assert.equal(report.missing_b_or_p, 0, JSON.stringify(report.missing.slice(0, 3)));
});
