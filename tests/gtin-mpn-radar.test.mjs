import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isValidGtin,
  extractGtins,
  extractMpns,
  extractVariant,
  evaluateEligibility,
  analyzeCatalog,
} from '../scripts/gtin-mpn-radar.mjs';

const now = Date.parse('2026-12-28T08:20:00Z');
const freshIso = new Date(now - 5 * 60 * 1000).toISOString();
const staleIso = new Date(now - 30 * 60 * 1000).toISOString();

test('CACHE28-08-1: isValidGtin validates real GS1 check digits and rejects random 13-digit IDs', () => {
  assert.equal(isValidGtin('4006381333931'), true); // valid EAN-13
  assert.equal(isValidGtin('036000291452'), true);  // valid UPC-A
  assert.equal(isValidGtin('1234567890123'), false); // invalid check digit
  assert.equal(isValidGtin('0000000000000'), false);
  assert.deepEqual(extractGtins({ name: 'Logitech B100 4006381333931', product_id: '1729662766149' }), ['4006381333931']);
});

test('CACHE28-08-2: extractMpns & extractVariant separate spec tokens and multi-capacity variants', () => {
  const m = extractMpns({ brand: 'Logitech', name: 'Chuột có dây Logitech B100 1000dpi USB đen' });
  assert.ok(m.fromName.includes('b100'));
  assert.ok(!m.fromName.includes('1000dpi'));
  const v1 = extractVariant({ name: 'Nước hoa Omnia 50ml chính hãng' });
  const v2 = extractVariant({ name: 'Nước hoa Omnia 100ml chính hãng' });
  assert.notEqual(v1.variantKey, v2.variantKey);
  const vMulti = extractVariant({ name: 'Nước hoa Omnia 50ml - 100ml' });
  assert.equal(vMulti.multiCapacity, true);
});

test('CACHE28-08-3: strictly separates candidates from price-eligible groups', () => {
  const rows = [
    // Valid 2-platform GTIN match with exact same variant and fresh verified price
    {
      id: 'c1', platform: 'CellphoneS', brand: 'Logitech', name: 'Chuột Logitech B100 đen',
      gtin: '4006381333931', priceVnd: 80000,
      sourceUrl: 'https://cellphones.com.vn/chuot-logitech-b100.html',
      stock_left: 5, stock_read_at: freshIso, stock_source: 'https://cellphones.com.vn/chuot-logitech-b100.html',
      verifiedAt: freshIso, verifiedBasis: 'trang-san',
    },
    {
      id: 't1', platform: 'Tiki', brand: 'Logitech', name: 'Chuột Logitech B100 đen',
      gtin: '4006381333931', priceVnd: 77000,
      sourceUrl: 'https://tiki.vn/chuot-logitech-b100-p356188.html',
      stock_left: 3, stock_read_at: freshIso, stock_source: 'https://tiki.vn/chuot-logitech-b100-p356188.html',
      verifiedAt: freshIso, verifiedBasis: 'trang-san',
    },
    // Same MPN across Shopee & Lazada, BUT stale stock / missing verification -> candidate ONLY, NOT eligibleGroup
    {
      id: 's1', platform: 'Shopee', brand: 'Logitech', name: 'Bàn phím Logitech K120 đen',
      priceVnd: 120000, sourceUrl: 'https://shopee.vn/product/12345/678910',
      stock_left: 2, stock_read_at: staleIso, stock_source: 'https://shopee.vn/product/12345/678910',
    },
    {
      id: 'l1', platform: 'Lazada', brand: 'Logitech', name: 'Bàn phím Logitech K120 đen',
      priceVnd: 115000, sourceUrl: 'https://www.lazada.vn/products/k120-i123456.html',
    },
    // Ambiguous variant (50ml vs 100ml) -> candidate ONLY, NOT eligibleGroup
    {
      id: 's2', platform: 'Shopee', brand: 'Bvlgari', name: 'Nước hoa Omnia X100 50ml',
      priceVnd: 99000, sourceUrl: 'https://shopee.vn/product/12345/678911',
      stock_left: 1, stock_read_at: freshIso, stock_source: 'https://shopee.vn/product/12345/678911',
      verifiedAt: freshIso, verifiedBasis: 'trang-san',
    },
    {
      id: 'l2', platform: 'Lazada', brand: 'Bvlgari', name: 'Nước hoa Omnia X100 100ml',
      priceVnd: 199000, sourceUrl: 'https://www.lazada.vn/products/omnia-i123457.html',
      stock_left: 1, stock_read_at: freshIso, stock_source: 'https://www.lazada.vn/products/omnia-i123457.html',
      verifiedAt: freshIso, verifiedBasis: 'trang-san',
    },
  ];
  const report = analyzeCatalog(rows, now);
  assert.equal(report.scanned, 6);
  assert.equal(report.eligibleCount, 4);
  assert.equal(report.candidateOnlyCount, 2);
  assert.equal(report.gtinCandidates.length, 1);
  assert.equal(report.mpnCandidates.length, 3); // logitech|b100, logitech|k120, bvlgari|x100
  assert.equal(report.eligibleGroups.length, 1); // deduped: GTIN preferred over MPN for c1+t1
  assert.equal(report.eligibleGroups[0].matchType, 'gtin');
  assert.equal(report.eligibleGroups[0].bestPrice.platform, 'Tiki');
  assert.equal(report.eligibleGroups[0].bestPrice.priceVnd, 77000);
});

test('CACHE28-08-4: evaluateEligibility rejects out-of-stock, expired, and mismatched stock_source', () => {
  const base = {
    platform: 'Tiki', priceVnd: 100000,
    sourceUrl: 'https://tiki.vn/item-p123456.html',
    stock_left: 2, stock_read_at: freshIso, stock_source: 'https://tiki.vn/item-p123456.html',
    verifiedAt: freshIso, verifiedBasis: 'trang-san',
  };
  assert.equal(evaluateEligibility(base, now).eligible, true);
  assert.equal(evaluateEligibility({ ...base, stock_left: 0 }, now).eligible, false);
  assert.equal(evaluateEligibility({ ...base, stock_source: 'https://tiki.vn/other-p999.html' }, now).eligible, false);
  assert.equal(evaluateEligibility({ ...base, expires_at: new Date(now - 1000).toISOString() }, now).eligible, false);
});
test('skincare words are not colors and coral is distinct', () => {
  const colors = name => extractVariant({name}).specs.filter(x => x.startsWith('c:'));
  assert.deepEqual(colors('Kem dưỡng trắng da 50ml'), []);
  assert.deepEqual(colors('Serum dưỡng trắng 30ml'), []);
  assert.deepEqual(colors('Bình 490ml màu kem'), ['c:kem']);
  assert.deepEqual(colors('LocknLock LHC3275 490ml Coral'), ['c:coral']);
  assert.deepEqual(colors('Bình giữ nhiệt san hô'), ['c:coral']);
});
