'use strict';
const DIMENSIONS = ['voucherOnCard', 'realDeepDeals', 'choice', 'interaction', 'liveliness'];
const MARKETS = ['shopee', 'tiktokshop', 'lazada'];
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const score = value => Number.isFinite(value) && value >= 0 && value <= 100;

function evaluateRound(round = {}) {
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
  const result = evaluateRound(JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(result)); process.exitCode = result.ok ? 0 : 1;
 } catch { console.error('ROUND_MISSING_OR_INVALID'); process.exitCode = 1; }
}
module.exports = {DIMENSIONS, MARKETS, evaluateRound};
