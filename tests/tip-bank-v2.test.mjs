import test from 'node:test';
import assert from 'node:assert/strict';
import bank from '../data/copy/tip-bank-v2.json' with {type: 'json'};
import fixture from './fixtures/v2-346/tip-values.json' with {type: 'json'};
import {renderCopy, templateBank} from '../lib/copy-bank.mjs';
import {copyGate, viGate, lengthGate, validateCopy} from '../lib/copy-gate.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';

const ids = Array.from({length: 30}, (_, i) => 'tip-' + String(i + 1).padStart(2, '0'));
const placeholders = text => [...new Set([...text.matchAll(/\{(\w+)\}/gu)].map(match => match[1]))].sort();
const valuesFor = rule => Object.fromEntries(rule.fields.map(field => [field, fixture.values[field]]));
const accepted = text => copyGate(text) && viGate(text) && lengthGate(text, 'tip');
const banned = /Trong các deal đã kiểm|Xem điều kiện|chưa gồm phí vận chuyển|Ghé|Cân nhắc|Dành chút thời gian|[!]|\p{Extended_Pictographic}/iu;

test('ngân hàng: đủ 30 mục FABLE_K -> có bốn khóa và biến thể riêng', () => {
 assert.ok(ids.every(id => Object.hasOwn(bank, id)));
 for (const [id, rule] of Object.entries(bank)) {
  for (const key of ['template', 'fields', 'trigger', 'tones']) assert.ok(Object.hasOwn(rule, key), id + ':' + key);
  assert.ok(rule.template.length >= 3, id);
  assert.equal(new Set(rule.template).size, rule.template.length, id);
  assert.equal(new Set(rule.fields).size, rule.fields.length, id);
  assert.ok(rule.tones.length && rule.tones.every(tone => ['tiet-kiem', 'chot-nhanh'].includes(tone)), id);
  assert.ok(typeof rule.trigger === 'string' ? rule.trigger.length > 0 : Object.keys(rule.trigger).length > 0, id);
 }
});

for (const [id, rule] of Object.entries(bank)) {
 test(`${id}: đủ trường -> dựng mọi biến thể qua copyGate, viGate, tối đa 22 từ`, () => {
  assert.equal(templateBank('tip-v2:' + id), rule.template);
  for (const [variant, pattern] of rule.template.entries()) {
   assert.deepEqual(placeholders(pattern), [...rule.fields].sort());
   assert.ok(lengthGate(pattern, 'tip'), pattern);
   const text = renderCopy('tip-v2:' + id, variant, valuesFor(rule));
   assert.ok(accepted(text), text);
   assert.equal(banned.test(text), false, text);
   assert.equal(text.includes('{'), false);
  }
 });
 test(`${id}: thiếu từng trường hoặc null -> không dựng câu`, () => {
  for (let variant = 0; variant < rule.template.length; variant++) {
   for (const field of rule.fields) for (const absent of [undefined, null, '', 0]) {
    const values = {...valuesFor(rule), [field]: absent};
    assert.equal(renderCopy('tip-v2:' + id, variant, values), null);
   }
   assert.equal(renderCopy('tip-v2:' + id, variant, null), null);
   assert.equal(renderCopy('tip-v2:' + id, variant, {...valuesFor(rule), extra: 'khác'}), null);
  }
 });
 test(`${id}: biên chỉ số và số bằng 0 -> không chọn biến thể ngoài ngân hàng, không mặc định số`, () => {
  assert.equal(renderCopy('tip-v2:' + id, -1, valuesFor(rule)), null);
  assert.equal(renderCopy('tip-v2:' + id, rule.template.length, valuesFor(rule)), null);
  if (id === 'tip-29') {
   assert.deepEqual(rule.fields, []);
   assert.ok(rule.noNumberReason);
  } else {
   assert.ok(rule.numberFields.length > 0, id);
   assert.ok(rule.numberFields.every(field => rule.fields.includes(field) && /\d/u.test(fixture.values[field])), id);
   for (const variant of rule.template.keys()) {
    const values = valuesFor(rule);
    for (const field of rule.numberFields) values[field] = '0';
    const text = renderCopy('tip-v2:' + id, variant, values);
    assert.ok(text.includes('0'), text);
   }
  }
 });
 test(`${id}: biên tải và chữ quá dài -> cổng bắt lỗi, không chặn biến thể đúng`, () => {
  const valid = renderCopy('tip-v2:' + id, 0, valuesFor(rule));
  const corrupt = Array.from({length: 100}, () => valid + ' hoa hồng');
  assert.equal(corrupt.filter(accepted).length, 0);
  assert.equal([...corrupt, valid].filter(accepted).length, 1);
  assert.equal(accepted(valid + ' từ'.repeat(23)), false);
 });
}

test('hiểu biết mới: mỗi mẹo giá có tín hiệu ngoài giá thẻ -> không diễn lại mỗi giá hiện tại', () => {
 const insights = {
  'tip-01': 'saving', 'tip-02': 'gap', 'tip-03': 'days', 'tip-04': 'diff', 'tip-05': 'diff',
  'tip-06': 'diff', 'tip-07': 'min_spend', 'tip-08': 'expires_time', 'tip-09': 'max_saving',
  'tip-10': 'size_a', 'tip-11': 'unit_price', 'tip-12': 'per_person', 'tip-13': 'distance',
  'tip-14': 'minutes', 'tip-15': 'distance', 'tip-16': 'walk', 'tip-17': 'n', 'tip-18': 'variant_max',
  'tip-19': 'cap', 'tip-20': 'days', 'tip-21': 'rating', 'tip-22': 'n', 'tip-23': 'diff',
  'tip-24': 'sum', 'tip-25': 'date', 'tip-26': 'date', 'tip-27': 'price_week_ago',
  'tip-28': 'diff', 'tip-30': 'checked_time', platformCoupons: 'n'
 };
 for (const [id, field] of Object.entries(insights)) for (const variant of bank[id].template.keys()) {
  const original = renderCopy('tip-v2:' + id, variant, valuesFor(bank[id]));
  const changed = renderCopy('tip-v2:' + id, variant, {...valuesFor(bank[id]), [field]: '123.456'});
  assert.notEqual(original, changed, id);
  assert.ok(bank[id].numberFields.includes(field), id);
 }
 assert.deepEqual(Object.keys(bank).filter(id => bank[id].noNumberReason), ['tip-29']);
});

test('điều kiện mô tả: thiếu nguồn tương lai và phê duyệt -> giữ cờ khóa, đủ mốc biên', () => {
 for (const id of ['tip-17', 'tip-20', 'tip-22', 'tip-24']) assert.equal(bank[id].requiresFieldNotYetInSnapshot, true);
 assert.equal(bank['tip-22'].needsChairmanApproval, true);
 for (const [id, required] of [
  ['tip-02', ['gap > 0', 'gap <= basket * 0.2']],
  ['tip-03', ['price_min_30d.point_count >= 7', 'days == 30', 'same_item_variant_source == true']],
  ['tip-08', ['expires_at > now', 'expires_at - now < 6h']],
  ['tip-14', ['minutes > 0', 'minutes <= 60']],
  ['tip-22', ['chairman_approval == true', 'n >= copy_log.threshold']],
  ['tip-26', ["sale_calendar.granularity == 'day'"]],
  ['tip-30', ['snapshot_meta.generated_at <= now', 'now - snapshot_meta.generated_at <= 3h', 'page.check_label_count == 0']]
 ]) for (const expression of required) assert.ok(bank[id].trigger.includes(expression), id + ':' + expression);
});

test('nối dữ liệu: buildSnapshot đọc ngân hàng -> chỉ mẹo đang có trường mới được sinh', async () => {
 const input = await snapshotSample();
 for (const coupon of input.feeds.coupons.records) {
  delete coupon.product_url;
  Object.assign(coupon, {validation: 'PUBLISHED', scope: 'toan_san', not_before: new Date(now - 3600000).toISOString(),
   stop_display_at: new Date(now + 3600000).toISOString(), classification: {kind: 'AMOUNT', discount_value: 20000,
    minimum_spend: 0, all_categories: true, new_customer_only: false}});
 }
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const tips = snapshot.copy.tips.filter(tip => tip.template.startsWith('tip-v2:'));
 assert.ok(tips.length > 0);
 assert.ok(tips.every(tip => tip.template === 'tip-v2:platformCoupons'));
 assert.ok(tips.every(tip => Number(tip.values.n) > 0 && tip.values.max === '20.000đ' && !banned.test(tip.text)));
 assert.equal(validateCopy(snapshot.copy, {snapshot, links: input.links, now}), true);
 input.feeds.coupons.records = [];
 assert.deepEqual(buildSnapshot(input, {now, allowFixtures: true}).copy.tips.filter(tip => tip.template.startsWith('tip-v2:')), []);
});

test('kiểm đột biến: thay mẫu bằng giá thẻ hoặc câu cấm -> hợp đồng bắt được lỗi', () => {
 const patterns = bank['tip-04'].template;
 const original = patterns[0];
 try {
  patterns[0] = 'Giá {price_now}.';
  assert.throws(() => assert.deepEqual(placeholders(patterns[0]), [...bank['tip-04'].fields].sort()));
  patterns[0] = original + ' hoa hồng';
  assert.equal(accepted(renderCopy('tip-v2:tip-04', 0, valuesFor(bank['tip-04']))), false);
 } finally { patterns[0] = original; }
 assert.ok(accepted(renderCopy('tip-v2:tip-04', 0, valuesFor(bank['tip-04']))));
});
