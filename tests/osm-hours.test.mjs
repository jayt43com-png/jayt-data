import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseOsmHours} from '../lib/osm-hours.mjs';
import {parseOpeningHours} from '../scripts/danang-osm-job.mjs';

const all = [0, 1, 2, 3, 4, 5, 6];
const item = (open, close, days = all, closes_next_day = false) => ({open, close, days, closes_next_day});
const cases = [
 ['giờ cũ: cả tuần', 'Mo-Su 07:00-22:30', [item('07:00', '22:30')]],
 ['giờ cũ: nhiều quy tắc', 'Mo-Fr 8:00-17:00; Sa 08:00-12:00', [item('08:00', '17:00', [1,2,3,4,5]), item('08:00', '12:00', [6])]],
 ['giờ cũ: qua đêm', '18:00-02:00', [item('18:00', '02:00', all, true)]],
 ['giờ cũ: luôn mở', '24/7', [item('00:00', '23:59')]],
 ['ngày lễ: bỏ PH off', 'Mo-Su 07:00-22:00; PH off', [item('07:00', '22:00')]],
 ['ngày lễ: chỉ PH off', 'PH off', null],
 ['ngày lễ: không bỏ quy tắc lạ', 'Mo 07:00-22:00; PH open', null],
 ['ngày lễ: nhiều PH off', 'PH off; Mo 07:00-22:00; PH off', [item('07:00', '22:00', [1])]],
 ['khoảng giờ: hai khoảng', 'Mo-Fr 07:00-11:00, 13:00-22:00', [item('07:00', '11:00', [1,2,3,4,5]), item('13:00', '22:00', [1,2,3,4,5])]],
 ['khoảng giờ: thiếu khoảng sau', 'Mo 07:00-11:00,', null],
 ['khoảng giờ: qua đêm', 'Mo 07:00-11:00, 22:00-02:00', [item('07:00', '11:00', [1]), item('22:00', '02:00', [1], true)]],
 ['khoảng giờ: nhiều khoảng sai', 'Mo 07:00-11:00, 25:00-26:00', null],
 ['nửa đêm: đóng 24 giờ', 'Mo 07:00-24:00', [item('07:00', '23:59', [1])]],
 ['nửa đêm: không mở 24 giờ', 'Mo 24:00-02:00', null],
 ['nửa đêm: phút không hợp lệ', 'Mo 07:00-24:01', null],
 ['nửa đêm: nhiều khoảng', 'Mo 00:00-12:00, 13:00-24:00', [item('00:00', '12:00', [1]), item('13:00', '23:59', [1])]],
 ['không đoán: mặt trời', 'Mo-Fr sunrise-sunset', null],
 ['không đoán: hẹn trước', 'Mo-Fr 08:00-17:00 "by appointment"', null],
 ['không đoán: tháng', 'Jan-Mar Mo-Fr 08:00-17:00', null],
 ['không đoán: tuần chẵn lẻ', 'week 02-52/2 Mo 08:00-17:00', null],
 ['không đoán: chuỗi rỗng', '', null],
 ['không đoán: null', null, null],
 ['không đoán: giờ bằng nhau', 'Mo 09:00-09:00', null],
 ['không đoán: giờ sai', 'Mo-Fr 25:00-26:00', null],
];
for (const [name, input, expected] of cases) test(`${name} -> kết quả đúng`, () => assert.deepEqual(parseOsmHours(input), expected));
test('giới hạn: nhiều quy tắc sai -> không trả kết quả một phần', () => assert.equal(parseOsmHours(Array(20).fill('Mo 08:00-17:00').join('; ') + '; sunrise-sunset'), null));

test('tương thích: ngữ pháp cũ và các giờ biên -> giữ nguyên đầu ra của job', () => {
 const selectors = ['', 'Mo ', 'Su ', 'Mo-Fr ', 'Fr-Mo ', 'Su-Tu ', 'Mo,We,Fr ', 'Mo-Fr,We,Su '];
 const spans = ['0:00-1:00', '7:00-07:00', '09:00-09:00', '23:59-00:00', '0:00-23:59', '8:00-11:00, 13:00-22:00'];
 for (const selector of selectors) for (const span of spans) {
  for (const suffix of ['', '; Sa 18:00-02:00', '; ;']) {
   const input = selector + span + suffix;
   assert.deepEqual(parseOsmHours(input), parseOpeningHours(input), input);
  }
 }
});

const edgeCases = [
 ['ngày lễ: quy tắc sau vẫn được kiểm', 'Mo 07:00-22:00; PH off; sunrise-sunset', null],
 ['ngày lễ: thiếu giờ thường', 'PH off; PH off', null],
 ['ngày lễ: khoảng trắng hai mép', '  Mo 07:00-22:00 ; PH off  ', [item('07:00', '22:00', [1])]],
 ['khoảng giờ: thiếu giờ đóng sau', 'Mo 07:00-11:00, 13:00-', null],
 ['khoảng giờ: quy tắc sau sai', 'Mo 07:00-11:00, 13:00-22:00; Tu 25:00-26:00', null],
 ['nửa đêm: mở đầu ngày', '00:00-24:00', [item('00:00', '23:59')]],
 ['nửa đêm: phút cuối ngày', '23:59-24:00', [item('23:59', '23:59')]],
 ['nửa đêm: hai đầu 24 giờ', '24:00-24:00', null],
 ['nửa đêm: không cho phép 24 giờ 60 phút', '07:00-24:60', null],
 ['không đoán: tháng sau quy tắc hợp lệ', 'Mo 07:00-22:00; Jan-Mar Tu 08:00-17:00', null],
 ['không đoán: tuần sau quy tắc hợp lệ', 'Mo 07:00-22:00; week 01-53/2 Tu 08:00-17:00', null],
 ['không đoán: hẹn sau quy tắc hợp lệ', 'Mo 07:00-22:00; by appointment', null],
 ['không đoán: đối tượng thay chuỗi', {text: '07:00-22:00'}, null],
];
for (const [name, input, expected] of edgeCases) test(`${name} -> kết quả đúng`, () => assert.deepEqual(parseOsmHours(input), expected));

test('giới hạn: đúng 200 và vượt một ký tự -> giữ mốc cũ', () => {
 const input = '07:00-22:00'.padEnd(200, ' ');
 assert.deepEqual(parseOsmHours(input), [item('07:00', '22:00')]);
 assert.equal(parseOsmHours(input + ' '), null);
});

test('giới hạn: nhiều quy tắc trong 200 ký tự -> kiểm đến quy tắc cuối', () => {
 const rules = Array(10).fill('Mo 07:00-22:00');
 assert.deepEqual(parseOsmHours(rules.join('; ')), rules.map(() => item('07:00', '22:00', [1])));
 assert.equal(parseOsmHours([...rules, 'sunrise-sunset'].join('; ')), null);
});

test('hàm thuần: sửa đầu ra trước -> lần gọi sau giữ đúng ngày giờ', () => {
 const input = 'Mo-Fr 07:00-11:00, 13:00-24:00; PH off';
 const first = parseOsmHours(input);
 first[0].days.push(0);
 first[1].close = '00:00';
 assert.deepEqual(parseOsmHours(input), [item('07:00', '11:00', [1,2,3,4,5]), item('13:00', '23:59', [1,2,3,4,5])]);
});
