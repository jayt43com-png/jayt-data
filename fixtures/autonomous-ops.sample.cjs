'use strict';
const {DIMENSIONS, MARKETS} = require('../scripts/vong-thiet-ke.cjs');

function fixture() {
 const now = Date.parse('2026-11-09T12:00:00Z');
 const time = offset => new Date(now + offset).toISOString();
 const ideas = Array.from({length: 5}, (_, index) => ({id: 'TEST-' + (index + 1), status: 'CHƯA CÓ',
  owner: 'Dữ liệu', assignment: 'Codex V2-' + (901 + index), notes: 'ARGON: phân tích giả lập chỉ dùng kiểm thử'}));
 const backlog = ideas.map((idea, index) => ({id: 'V2-' + (901 + index), status: 'READY',
  brief: 'Tuân thủ SO_Y_TUONG_CHU_TICH.md, mục: ' + idea.id + '\n' +
   'Chân dung: CHAN_DUNG_KHACH_JAYT.md\nTự động: máy sinh dữ liệu; chạy trên mây; có cổng và quay lui.'}));
 const progress = {generatedAt: time(0), items: backlog.map(task => ({id: task.id, assignee: 'TESTONLY-Codex',
  assignedAt: time(-3600000), updatedAt: time(-60000), dueAt: time(3600000)}))};
 const accounts = ['test-a', 'test-b', 'test-c'].map(id => ({id, status: 'idle', remainingTasks: 2,
  checkedAt: time(0), quotaExpiresAt: time(3600000)}));
 const round = {argonScore: 85, complete: false, selfReview: 'TESTONLY: tự soi giả lập',
  commercial: DIMENSIONS.map(dimension => ({dimension, jayt: 85, evidence: 'TESTONLY: ảnh giả lập JayT',
   benchmarks: Object.fromEntries(MARKETS.map(market => [market, {score: 90, evidence: 'TESTONLY: ảnh giả lập ' + market}]))})),
  distanceTo100: DIMENSIONS.map(dimension => ({dimension, score: 85, gap: 15})),
  next10: Array.from({length: 10}, (_, index) => ({id: 'TESTONLY-' + index, dimension: DIMENSIONS[index % 5],
   action: 'Cải thiện theo bằng chứng giả lập ' + index, acceptance: 'Có ảnh đối chiếu giả lập', owner: 'TESTONLY-Argon'}))};
 return {fixtureOnly: true, now, ideas, backlog, progress, accounts, round,
  snapshot: {schema: 'site-snapshot-v1', generatedAt: time(0), fixtureOnly: true, shelves: [{id: 'TESTONLY', items: [{id: 'TESTONLY-evidence'}]}]}};
}
module.exports = {fixture};
