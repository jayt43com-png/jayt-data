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

const MARKETS = ['shopee', 'tiktokshop', 'lazada'];
const score = value => Number.isFinite(value) && value >= 0 && value <= 100;

function evaluateRound(round = {}) {
 // Normalize the original operations contract to the shared five dimension names.
 const dimension = value => ({voucherOnCard: 'vouchersOnCard', liveliness: 'liveness'}[value] || value);
 round = {...round, commercial: round.commercial?.map(row => ({...row, dimension: dimension(row.dimension)})),
  distanceTo100: round.distanceTo100?.map(row => ({...row, dimension: dimension(row.dimension)})),
  next10: round.next10?.map(row => ({...row, dimension: dimension(row.dimension)}))};
 const errors = [], distanceTo100 = [];
 if (!nonempty(round.selfReview)) errors.push('ARGON_SELF_REVIEW_MISSING');
 if (!score(round.argonScore) || round.argonScore < 85) errors.push('ARGON_MINIMUM_85');
 if (!Array.isArray(round.commercial) || round.commercial.length !== 5) errors.push('COMMERCIAL_FIVE_REQUIRED');
 for (const dimension of DIMENSIONS) {
  const rows = (round.commercial || []).filter(row => row.dimension === dimension);
  const row = rows[0];
  if (rows.length !== 1 || !score(row?.jayt)) { errors.push('DIMENSION_MISSING_OR_INVALID:' + dimension); continue; }
  if (!nonempty(row.evidence)) errors.push('JAYT_EVIDENCE_MISSING:' + dimension);
  for (const market of MARKETS) {
   if (!score(row.benchmarks?.[market]?.score) || !nonempty(row.benchmarks?.[market]?.evidence)) errors.push('BENCHMARK_MISSING:' + dimension + ':' + market);
  }
  distanceTo100.push({dimension, score: row.jayt, gap: 100 - row.jayt});
 }
 if (!Array.isArray(round.distanceTo100) || round.distanceTo100.length !== 5 || DIMENSIONS.some(dimension => {
  const provided = round.distanceTo100?.filter(row => row.dimension === dimension) || [];
  const expected = distanceTo100.find(row => row.dimension === dimension);
  return provided.length !== 1 || !expected || provided[0].gap !== expected.gap || provided[0].score !== expected.score;
 })) errors.push('DISTANCE_TO_100_MISSING_OR_INCORRECT');
 if (!Array.isArray(round.next10) || round.next10.length !== 10 ||
  new Set(round.next10.map(task => task.id)).size !== 10 || round.next10.some(task =>
   !nonempty(task.id) || !DIMENSIONS.includes(task.dimension) || !nonempty(task.action) || !nonempty(task.acceptance) || !nonempty(task.owner))) errors.push('NEXT_10_REQUIRED');
 const atTarget = distanceTo100.length === 5 && distanceTo100.every(row => row.gap === 0) &&
  (round.commercial || []).every(row => MARKETS.every(market => score(row.benchmarks?.[market]?.score) && row.jayt >= row.benchmarks[market].score));
 if (round.complete === true && !atTarget) errors.push('Q10_TARGET_NOT_REACHED');
 return {ok: errors.length === 0, complete: errors.length === 0 && atTarget,
  distanceTo100, next10: round.next10 || [], errors};
}

if (require.main === module) {
 try {
  if (process.argv[2] && !process.argv[2].startsWith('--')) {
   const result = evaluateRound(json(process.argv[2]));
   output(result, {});
   return;
  }
  const options = args();
  const input = json(options.input || 'state/autonomy/design-round.json');
  const round = input.round || input;
  const prepared = options.prepare ? prepareRound(round) : round;
  const result = checkRound(prepared, options.now ? Date.parse(options.now) : Date.now());
  output(options.prepare ? {...result, round: prepared} : result, options);
 } catch (error) { console.error('Q10_GATE: ' + error.message); process.exitCode = 1; }
}

module.exports = {DIMENSIONS, PLATFORMS, distanceTable, prepareRound, checkRound, MARKETS, evaluateRound};
