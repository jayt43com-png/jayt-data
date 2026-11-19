import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {checkCouponValue} from '../lib/coupon-value-sanity.mjs';
import {funnelInputRecords} from '../scripts/voucher-shelf-funnel.mjs';

const fixed = Object.freeze({discount_type: 'fixed', discount_value: 20_000, min_spend: 100_000,
 source: 'fixture', observed_at: '2026-11-17T00:00:00Z', expires_at: '2026-11-18T00:00:00Z'});
const percent = {...fixed, discount_type: 'percent', discount_value: 10, max_discount: 30_000};
const pass = {ok: true, reasons: []};
const reject = (...reasons) => ({ok: false, reasons});
const equalMinimum = {...fixed, min_spend: fixed.discount_value};

const cases = [
 ['giảm tiền: 20.000đ trên đơn 100.000đ -> đạt', fixed, pass],
 ['giảm tiền: 50.000đ trên đơn 30.000đ -> loại', {...fixed, discount_value: 50_000, min_spend: 30_000}, reject('DISCOUNT_EXCEEDS_MIN_SPEND')],
 ['giảm tiền: loại có khoảng trắng, giảm hơn mức chi 1đ -> loại', {...fixed, discount_type: ' fixed ', min_spend: 19_999}, reject('DISCOUNT_EXCEEDS_MIN_SPEND')],
 ['giảm tiền: bằng mức chi tối thiểu -> đạt', equalMinimum, pass],
 ['giảm tiền: mức chi tối thiểu bằng 0 -> đạt', {...fixed, min_spend: 0}, pass],
 ['phần trăm: 10% có trần -> đạt', percent, pass],
 ['phần trăm: 0% -> loại', {...percent, discount_value: 0}, reject('PERCENT_OUT_OF_RANGE')],
 ['phần trăm: 101% -> loại', {...percent, discount_value: 101}, reject('PERCENT_OUT_OF_RANGE')],
 ['phần trăm: loại có khoảng trắng, 101% -> loại', {...percent, discount_type: ' percent ', discount_value: 101}, reject('PERCENT_OUT_OF_RANGE')],
 ['phần trăm: loại có khoảng trắng, đúng 100% -> đạt', {...percent, discount_type: ' percent ', discount_value: 100}, pass],
 ['phần trăm: thiếu giá trị -> loại', {...percent, discount_value: undefined}, reject('PERCENT_OUT_OF_RANGE')],
 ['phần trăm: đúng 1% -> đạt', {...percent, discount_value: 1}, pass],
 ['phần trăm: đúng 100% trên mức chi 1đ -> đạt', {...percent, discount_value: 100, min_spend: 1}, pass],
 ['mức chi: âm -> loại', {...fixed, min_spend: -1}, reject('MIN_SPEND_OUT_OF_RANGE')],
 ['mức chi: 200 triệu đồng -> loại', {...fixed, min_spend: 200_000_000}, reject('MIN_SPEND_OUT_OF_RANGE')],
 ['mức chi: đúng 100 triệu đồng -> đạt', {...fixed, min_spend: 100_000_000}, pass],
 ['mức chi: vượt 100 triệu đồng đúng 1đ -> loại', {...fixed, min_spend: 100_000_001}, reject('MIN_SPEND_OUT_OF_RANGE')],
 ['mức chi: chưa biết -> giữ nguyên', {...fixed, min_spend: null}, pass],
 ['trần giảm: âm -> loại', {...percent, max_discount: -1}, reject('NEGATIVE_MAX_DISCOUNT')],
 ['trần giảm: bằng 0 -> đạt', {...percent, max_discount: 0}, pass],
 ['loại giảm: vắng mặt -> loại', {...fixed, discount_type: undefined}, reject('MISSING_DISCOUNT_TYPE')],
 ['loại giảm: bản ghi null -> loại', null, reject('MISSING_DISCOUNT_TYPE')],
 ['loại giảm: chuỗi trắng -> loại', {...fixed, discount_type: ' '}, reject('MISSING_DISCOUNT_TYPE')],
 ['loại giảm: miễn phí vận chuyển -> đạt kiểm giá trị', {...fixed, discount_type: 'freeship', min_spend: 1}, pass],
 ['hạn: giữ nguyên hạn nguồn khi kiểm số tiền', {...fixed, expires_at: '2020-01-01T00:00:00Z'}, pass],
];
for (const [name, coupon, expected] of cases) {
 test(name, () => assert.deepEqual(checkCouponValue(Object.freeze(coupon)), expected));
}

test('tải: nhiều mã sai đồng thời -> đủ lý do cho từng mã và giữ mã hợp lệ cuối', () => {
 const bad = {...percent, discount_value: 101, min_spend: -1, max_discount: -1};
 const missingType = {...bad, discount_type: undefined};
 const excessiveFixed = {...fixed, discount_value: 50_000, min_spend: 30_000};
 const batch = [bad, missingType, excessiveFixed];
 const expectedBatch = [
  reject('PERCENT_OUT_OF_RANGE', 'MIN_SPEND_OUT_OF_RANGE', 'NEGATIVE_MAX_DISCOUNT'),
  reject('MISSING_DISCOUNT_TYPE', 'MIN_SPEND_OUT_OF_RANGE', 'NEGATIVE_MAX_DISCOUNT'),
  reject('DISCOUNT_EXCEEDS_MIN_SPEND'),
 ];
 const repeat = values => Array.from({length: 250}, () => values).flat();
 const records = [...repeat(batch), fixed];
 const result = records.map(checkCouponValue);
 assert.deepEqual(result.pop(), pass);
 assert.deepEqual(result, repeat(expectedBatch));
});

test('feed thô đã lưu: AccessTrade Shopee -> đếm mã đạt và loại theo sàn, theo lý do', async t => {
 const capture = JSON.parse(await readFile(new URL('./fixtures/real/at-shopee-freeship-rows.json', import.meta.url), 'utf8'));
 const records = funnelInputRecords({data: capture.rows});
 const report = {};
 for (const {platform, classification, expires_at} of records) {
  const kind = classification.kind;
  const result = checkCouponValue({discount_type: kind === 'AMOUNT' ? 'fixed' : kind?.toLowerCase(),
   discount_value: kind === 'PERCENT' ? classification.discount_percentage : classification.discount_value,
   min_spend: classification.minimum_spend, max_discount: classification.max_value, expires_at});
  const counts = report[platform] ??= {ok: 0, excluded: 0, reasons: {}};
  if (result.ok) counts.ok++;
  else counts.excluded++;
  for (const reason of result.reasons) counts.reasons[reason] = (counts.reasons[reason] ?? 0) + 1;
 }
 const {ok, excluded, reasons} = report.shopee;
 assert.equal(ok + excluded, capture.rows.reduce((count, row) => count + row.coupons.length, 0));
 assert.ok(ok > 0 && excluded > 0);
 assert.deepEqual(reasons, {MISSING_DISCOUNT_TYPE: excluded});
 t.diagnostic(JSON.stringify(report));
});

test('đột biến: đổi giảm > mức chi thành >= -> ca đúng ngưỡng bắt được lỗi', async () => {
 const original = await readFile(new URL('../lib/coupon-value-sanity.mjs', import.meta.url), 'utf8');
 const mutated = original.replace('discount_value > min_spend', 'discount_value >= min_spend');
 const {checkCouponValue: checkMutant} = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
 assert.throws(() => assert.deepEqual(checkMutant(equalMinimum), pass), {code: 'ERR_ASSERTION'});
});
