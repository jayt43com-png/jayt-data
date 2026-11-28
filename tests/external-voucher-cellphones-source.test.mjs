import assert from 'node:assert/strict';
import {test} from 'node:test';
import {importExternalVouchers} from '../lib/vouchers/external-voucher-importer.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');

// Official pages read 2026-11-28, not synthetic voucher/redirect evidence:
// https://cellphones.com.vn/danh-sach-khuyen-mai lists promotions, not public codes.
// https://cellphones.com.vn/sforum/khuyen-mai-combo-san-pham-apple states:
// "Khach hang dang nhap vao website/app de nhan ma" (diacritics omitted).
// No actual shareable code, voucher id or absolute expiry is published there.
test('CellphoneS missing/unreadable feed returns an official acquisition path without creating offers', () => {
 for (const feed of [{}, {data: 'invalid json'}, {format: 'csv', csv: 'id,code\n"unclosed'}]) {
  const result = importExternalVouchers({sources: [{provider: 'CELLPHONES', ...feed}]});
  assert.deepEqual(result.records, []);
  assert.deepEqual(result.hubs, []);
  assert.deepEqual(result.held, []);
  assert.equal(result.sourceErrors.length, 1);
  const {source, reason, recovery} = result.sourceErrors[0];
  assert.equal(source, 0);
  assert.ok(reason);
  assert.equal(recovery.method, 'MANUAL_OFFICIAL_CAPTURE');
  assert.equal(recovery.source_url, 'https://cellphones.com.vn/danh-sach-khuyen-mai');
  assert.equal(recovery.instructions_url, 'https://cellphones.com.vn/sforum/khuyen-mai-combo-san-pham-apple');
  const steps = recovery.steps.join(' ');
  assert.match(steps, /sign in.*Smember/);
  assert.match(steps, /never pool account-bound vouchers/);
  assert.match(steps, /source_url, source and observed_at/);
  assert.match(steps, /state\/inbox\/external-vouchers\.json under provider CELLPHONES/);
  assert.match(steps, /verified affiliate link/);
  assert.match(steps, /leave data empty/);
 }
});

test('CellphoneS recovery leaves an empty official capture empty and preserves subsequent sources', () => {
 const captured = {provider: 'CELLPHONES', source: 'https://cellphones.com.vn/danh-sach-khuyen-mai',
  observed_at: '2026-11-28T03:00:00Z', data: []};
 assert.deepEqual(importExternalVouchers({sources: [captured]}),
  {records: [], hubs: [], held: [], sourceErrors: []});
 const result = importExternalVouchers({sources: [
  {provider: 'CELLPHONES'}, {provider: 'UNKNOWN'}, captured
 ]});
 assert.deepEqual(result.records, []);
 assert.deepEqual(result.hubs, []);
 assert.deepEqual(result.held, []);
 assert.deepEqual(result.sourceErrors.map(error => error.source), [0, 1]);
 assert.ok(result.sourceErrors[0].recovery);
 assert.deepEqual(result.sourceErrors[1], {source: 1, reason: 'EXTERNAL_VOUCHER_PROVIDER_INVALID'});
});
