import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DAY, expandRecurringEvents} from '../lib/recurring-events.mjs';
import {now, rule, exceptions} from '../fixtures/entertainment.sample.mjs';

const expand = (rules = [rule], changes = [], at = now) =>
 expandRecurringEvents({rules, exceptions: changes, fixtureOnly: true}, {now: at});

test('lịch định kỳ: dữ liệu hợp lệ -> sinh đúng thời gian và nguồn', () => {
 const result = expand();
 assert.equal(result.records[0].starts_at, '2027-01-01T14:00:00.000Z');
 assert.equal(result.records[0].source_url, rule.source_url);
 assert.deepEqual(result.window, {from: '2026-12-30', through: '2027-01-12', timezone: 'Asia/Ho_Chi_Minh'});
});

test('lịch định kỳ: thiếu nguồn hoặc trùng mã -> giữ lại, không phát lịch', () => {
 const invalid = {...rule, source_url: ''};
 for (const rules of [[invalid], [rule, {...rule}]]) {
  const result = expand(rules);
  assert.deepEqual(result.records, []);
  assert.equal(result.held.filter(row => row.reason === 'RULE_OR_EVIDENCE_INVALID').length, rules.length);
 }
});

test('hạn bằng chứng: sát và đúng hạn -> chỉ nhận trước ranh giới', () => {
 const deadline = Date.parse(rule.expires_at);
 const daily = {...rule, days: [0, 1, 2, 3, 4, 5, 6], start_time: '07:29', end_time: '08:00'};
 const before = expand([daily], [], deadline - 1);
 assert.ok(before.records.some(row => row.expires_at === rule.expires_at.replace('Z', '.000Z')));
 const at = expand([daily], [], deadline);
 assert.deepEqual(at.records, []);
 assert.equal(at.held[0].reason, 'RULE_OR_EVIDENCE_INVALID');
});

test('ngoại lệ: đổi giờ hợp lệ và ngoại lệ trùng -> chỉ phát giờ có chứng cứ', () => {
 const changed = expand([rule], [exceptions[1]]).records.find(row => row.date === exceptions[1].date);
 assert.equal(changed.starts_at, '2027-01-02T13:00:00.000Z');
 assert.equal(changed.source_url, exceptions[1].source_url);
 const duplicate = expand([rule], [exceptions[1], exceptions[1]]);
 assert.equal(duplicate.records.some(row => row.date === exceptions[1].date), false);
 assert.ok(duplicate.held.some(row => row.date === exceptions[1].date && row.reason === 'EXCEPTION_OR_EVIDENCE_INVALID'));
});

test('tải lỗi: nhiều quy tắc sai và một quy tắc đúng -> vẫn xử lý quy tắc đúng', () => {
 const bad = Array.from({length: 50}, (_, i) => ({...rule, id: `bad-${i}`, days: []}));
 const result = expand([...bad, rule]);
 assert.equal(result.held.filter(row => row.reason === 'RULE_OR_EVIDENCE_INVALID').length, bad.length);
 assert.deepEqual(result.records, expand().records);
 assert.deepEqual(expand([], []).records, []);
 assert.throws(() => expandRecurringEvents({rules: null}, {now}), /RECURRING_INPUT_INVALID/);
});
