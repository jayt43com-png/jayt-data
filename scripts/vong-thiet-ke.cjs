'use strict';

const {nonempty, json, args, output} = require('../lib/autonomy-input.cjs');

const DIMENSIONS = ['vouchersOnCard', 'realDeepDeals', 'choice', 'interaction', 'liveness'];
const PLATFORMS = ['shopee', 'tiktokshop', 'lazada'];
const LABELS = ['Voucher ngay trên thẻ', 'Deal sâu thật', 'Nhiều lựa chọn', 'Tương tác', 'Cảm giác sống'];
const validScore = score => Number.isFinite(score) && score >= 0 && score <= 100;

function distanceTable(dimensions) {
 return DIMENSIONS.map(dimension => {
  const row = dimensions?.find(row => row.dimension === dimension);
  const score = row?.jayt?.score;
  const competitors = PLATFORMS.map(platform => row?.[platform]?.score);
  return {dimension, gap: validScore(score) ? 100 - score : null,
   competitorGap: validScore(score) && competitors.every(validScore) ? Math.max(0, ...competitors.map(value => value - score)) : null};
 });
}

function prepareRound(round) {
 const distanceTo100 = distanceTable(round.dimensions);
 const priorities = [...distanceTo100].sort((a, b) => (b.competitorGap ?? 100) - (a.competitorGap ?? 100) ||
  (b.gap ?? 100) - (a.gap ?? 100));
 return {...round, distanceTo100, next10: priorities.flatMap(({dimension, gap, competitorGap}) => {
  const index = DIMENSIONS.indexOf(dimension);
  return [
  {dimension, owner: 'Argon', action: `Đối chiếu ${LABELS[index].toLowerCase()} với ba sàn bằng nguồn và giờ kiểm mới.`,
   acceptance: 'Có bằng chứng cho JayT, Shopee, TikTok Shop và Lazada trên cùng thang điểm.'},
  {dimension, owner: 'Tổng Điều Hành', action: `Giao nâng cấp ${LABELS[index].toLowerCase()}: còn ${gap ?? 'chưa đo'} điểm tới 100, kém sàn ${competitorGap ?? 'chưa đo'} điểm.`,
   acceptance: 'Gắn mã sổ ý tưởng, BACKLOG, phép thử chân dung khách; chấm lại đạt 100 và không kém cả ba sàn, có nguồn và giờ kiểm.'},
 ];
 })};
}

function checkRound(round, now = Date.now()) {
 if (!Number.isFinite(now)) throw Error('VALID_CHECK_TIME_REQUIRED');
 const errors = [];
 if (!['REVIEW', 'CONTINUE', 'COMPLETE', 'DONE'].includes(round.status)) errors.push('ROUND_STATUS_REQUIRED');
 const dimensions = Array.isArray(round.dimensions) ? round.dimensions : [];
 if (dimensions.length !== 5 || new Set(dimensions.map(row => row.dimension)).size !== 5) errors.push('FIVE_COMMERCIAL_DIMENSIONS_REQUIRED');
 for (const dimension of DIMENSIONS) {
  const row = dimensions.find(row => row.dimension === dimension);
  for (const platform of ['jayt', ...PLATFORMS]) {
   const evidence = row?.[platform];
   const checkedAt = Date.parse(evidence?.checkedAt);
   if (!validScore(evidence?.score) || !nonempty(evidence?.evidence) || !Number.isFinite(checkedAt) || checkedAt > now || now - checkedAt > 24 * 60 * 60 * 1000) errors.push(`COMPARISON_REQUIRED:${dimension}:${platform}`);
  }
 }
 const expected = distanceTable(dimensions);
 if (!Array.isArray(round.distanceTo100) || round.distanceTo100.length !== 5 ||
     expected.some(row => !round.distanceTo100.some(actual => actual.dimension === row.dimension && actual.gap === row.gap && actual.competitorGap === row.competitorGap))) errors.push('DISTANCE_TO_100_REQUIRED');
 if (!Array.isArray(round.next10) || round.next10.length !== 10 ||
     new Set(round.next10.map(item => item.action)).size !== 10 ||
     DIMENSIONS.some(dimension => !round.next10.some(item => item.dimension === dimension)) ||
     round.next10.some(item => !DIMENSIONS.includes(item.dimension) || !nonempty(item.action) || !nonempty(item.owner) || !nonempty(item.acceptance))) errors.push('TEN_NEXT_ACTIONS_REQUIRED');
 if (round.selfReview?.reference !== 'BO_LOC_TINH_TE_JAYT.md' || !nonempty(round.selfReview?.evidence)) errors.push('ARGON_SELF_REVIEW_REQUIRED');
 const eligible = expected.every(row => row.gap === 0 && row.competitorGap === 0);
 if (['COMPLETE', 'DONE'].includes(round.status) && (!eligible || errors.length)) errors.push('Q10_COMPLETION_FORBIDDEN');
 return {ok: !errors.length, status: errors.length ? 'HELD' : eligible ? 'ELIGIBLE_FOR_CHAIR_REVIEW' : 'CONTINUE',
  minimum85Passed: dimensions.length === 5 && DIMENSIONS.every(key => (dimensions.find(row => row.dimension === key)?.jayt?.score ?? 0) >= 85),
  distanceTo100: expected, next10: round.next10 || [], errors};
}

if (require.main === module) {
 try {
  const options = args();
  const input = json(options.input || 'state/autonomy/design-round.json');
  const round = input.round || input;
  const prepared = options.prepare ? prepareRound(round) : round;
  const result = checkRound(prepared, options.now ? Date.parse(options.now) : Date.now());
  output(options.prepare ? {...result, round: prepared} : result, options);
 } catch (error) { console.error('Q10_GATE: ' + error.message); process.exitCode = 1; }
}

module.exports = {DIMENSIONS, PLATFORMS, distanceTable, prepareRound, checkRound};
