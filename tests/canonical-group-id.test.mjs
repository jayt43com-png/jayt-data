import assert from 'node:assert/strict';
import {test} from 'node:test';
import {canonicalGroupId} from '../lib/canonical-group-id.mjs';

const row = (name, extra = {}) => ({id: 'x:' + name, platform: 'cellphones', name, ...extra});
test('same product on two platforms gets the same id (brand + literal model code)', () => {
 const a = canonicalGroupId(row('Tủ chăm sóc quần áo thông minh LG 5 móc be 2024 (SC5MBR80H)'));
 const b = canonicalGroupId(row('LG Styler SC5MBR80H tủ chăm sóc quần áo', {platform: 'tiki'}));
 assert.match(a.canonical_group_id, /^cg_[0-9a-f]{12}$/); assert.equal(a.canonical_group_id, b.canonical_group_id);
 assert.deepEqual(Object.keys(a.canonical_group_basis).sort(), ['brand', 'matched_by', 'model', 'spec']);
});
test('different storage capacity -> different id', () => {
 const a = canonicalGroupId(row('Điện thoại Samsung SM-S928B 256GB')), b = canonicalGroupId(row('Điện thoại Samsung SM-S928B 512GB'));
 assert.notEqual(a.canonical_group_id, b.canonical_group_id);
});
test('accented and unaccented titles give the same id', () => {
 assert.equal(canonicalGroupId(row('Máy giặt Hitachi BD-90GV')).canonical_group_id, canonicalGroupId(row('May giat HITACHI BD-90GV')).canonical_group_id);
});
test('no model code -> absent with a reason, never a guessed id', () => {
 const none = canonicalGroupId(row('Dây đeo cổ tay máy ảnh PGYTECH'));
 assert.deepEqual(none, {canonical_group_id: null, canonical_group_reason: 'THIEU_BRAND_HOAC_MA_MODEL'});
 assert.equal(canonicalGroupId(row('Máy giặt SC5MBR80H')).canonical_group_id, null); // model without a brand
});
test('explicit brand/model fields win over the title; a GTIN is a literal identifier too', () => {
 assert.equal(canonicalGroupId(row('x', {brand: 'LG', model: 'SC5MBR80H'})).canonical_group_basis.matched_by, 'brand_model_fields');
 assert.equal(canonicalGroupId(row('x', {gtin13: '4006381333931'})).canonical_group_basis.matched_by, 'gtin');
});
test('ambiguous input (two different model codes in one title) -> absent', () => {
 assert.equal(canonicalGroupId(row('LG SC5MBR80H và LG SC5MBR90H')).canonical_group_id, null);
});
test('deterministic: two runs give identical output and the input is not mutated', () => {
 const input = row('Tủ lạnh LG GR-X257BG'), copy = structuredClone(input);
 assert.deepEqual(canonicalGroupId(input), canonicalGroupId(input)); assert.deepEqual(input, copy);
});
