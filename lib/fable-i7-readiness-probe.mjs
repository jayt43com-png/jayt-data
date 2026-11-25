import {sourceTime} from './data-window.mjs';

export const REQUIRED_STEPS = Object.freeze(['golive-integ', 'diem-q10', 'golive-blocks']);
export const RATE_PATH = '/studio-api/';
export const MAX_AGE_HOURS = 72;
export const REQUIRE_PROD_POST = true;

const HOUR_MS = 3600000;

function isPlainObject(value) {
 return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasSource(value) {
 if (typeof value === 'string') return value.trim().length > 0;
 return isPlainObject(value) && Object.keys(value).length > 0;
}

function parseIsoTime(value) {
 if (typeof value !== 'string') return NaN;
 const trimmed = value.trim().replace(/(\.\d{3})\d+(Z|[+-]\d{2}:\d{2})$/, '$1$2');
 return sourceTime(trimmed);
}

function parseNow(now) {
 if (now === undefined || now === null) return Date.now();
 if (typeof now === 'number') return Number.isFinite(now) ? now : NaN;
 if (now instanceof Date) return Number.isFinite(now.getTime()) ? now.getTime() : NaN;
 if (typeof now === 'string') return parseIsoTime(now);
 return NaN;
}

function finiteNumber(value, fallback) {
 return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function collectProvenance(records, nowMs, maxAgeMs) {
 let hasMissingSource = false;
 let isStale = false;
 const sources = [];
 const observedList = [];

 for (const record of records) {
  if (!isPlainObject(record)) {
   hasMissingSource = true;
   continue;
  }
  const okSource = hasSource(record.source);
  const parsedTime = parseIsoTime(record.observed_at);
  if (!okSource || !Number.isFinite(parsedTime) || !Number.isFinite(nowMs) || parsedTime > nowMs) {
   hasMissingSource = true;
   continue;
  }
  sources.push(record.source);
  observedList.push({raw: record.observed_at, ms: parsedTime});
  if (nowMs - parsedTime > maxAgeMs) isStale = true;
 }

 const uniqueSources = [];
 for (const src of sources) {
  const key = typeof src === 'string' ? src : JSON.stringify(src);
  if (!uniqueSources.some(item => (typeof item === 'string' ? item : JSON.stringify(item)) === key)) {
   uniqueSources.push(src);
  }
 }
 const source = uniqueSources.length === 0
  ? null
  : uniqueSources.length === 1
   ? uniqueSources[0]
   : uniqueSources.every(item => typeof item === 'string')
    ? uniqueSources.join('; ')
    : uniqueSources;
 const oldest = observedList.length
  ? observedList.reduce((min, cur) => (cur.ms < min.ms ? cur : min))
  : null;

 return {
  hasMissingSource,
  isStale,
  source,
  observed_at: oldest ? oldest.raw : null
 };
}

/**
 * Chấm tiêu chí I7 độ sẵn sàng phát hành từ prelive, cf-security và review bảo mật.
 * Bước bắt buộc bị SKIP tính là FAIL. Hỗ trợ REQUIRE_PROD_POST=false ở giai đoạn trước chữ "lên".
 */
export function probeI7Readiness({prelive, cfSecurity, review, now, thresholds} = {}) {
 const requiredSteps = Array.isArray(thresholds?.REQUIRED_STEPS ?? thresholds?.requiredSteps)
  ? (thresholds.REQUIRED_STEPS ?? thresholds.requiredSteps)
  : REQUIRED_STEPS;
 const ratePath = typeof (thresholds?.RATE_PATH ?? thresholds?.ratePath) === 'string'
  ? (thresholds.RATE_PATH ?? thresholds.ratePath)
  : RATE_PATH;
 const maxAgeHours = finiteNumber(
  thresholds?.MAX_AGE_HOURS ?? thresholds?.maxAgeHours ?? thresholds?.max_age_hours,
  MAX_AGE_HOURS
 );
 const requireProdPost = typeof (thresholds?.REQUIRE_PROD_POST ?? thresholds?.requireProdPost ?? thresholds?.require_prod_post) === 'boolean'
  ? (thresholds.REQUIRE_PROD_POST ?? thresholds.requireProdPost ?? thresholds.require_prod_post)
  : REQUIRE_PROD_POST;

 const nowMs = parseNow(now);
 const maxAgeMs = maxAgeHours * HOUR_MS;

 const reasons = [];
 const addReason = code => {
  if (!reasons.includes(code)) reasons.push(code);
 };

 const hasPrelive = isPlainObject(prelive);
 const hasCf = isPlainObject(cfSecurity);
 const hasReview = isPlainObject(review);

 if (!hasPrelive || !hasCf || !hasReview) addReason('DAU_VAO_RONG');

 const provenance = collectProvenance([prelive, cfSecurity, review], nowMs, maxAgeMs);
 if (provenance.hasMissingSource) addReason('THIEU_NGUON');
 if (provenance.isStale) addReason('SO_DO_CU');

 let stepsPass = 0;
 let postRunOk = false;

 if (hasPrelive) {
  if (prelive.exit_code !== 0) addReason('EXIT_KHAC_0');

  const stepsArr = Array.isArray(prelive.steps) ? prelive.steps : [];
  const stepMap = new Map();
  for (const step of stepsArr) {
   if (typeof step?.name === 'string' && step.name.trim()) {
    stepMap.set(step.name.trim(), step.status);
   }
  }

  for (const reqName of requiredSteps) {
   if (!stepMap.has(reqName)) {
    addReason(`BUOC_SKIP:${reqName}`);
    continue;
   }
   const st = stepMap.get(reqName);
   if (st === 'PASS') {
    stepsPass += 1;
   } else if (st === 'SKIP') {
    addReason(`BUOC_SKIP:${reqName}`);
   } else {
    addReason(`BUOC_FAIL:${reqName}`);
   }
  }

  postRunOk = requireProdPost
   ? prelive.post_run === true
   : (prelive.post_run === true || prelive.preview_post_run === true);
  if (!postRunOk) addReason('CHUA_POST');
 }

 let openP0P1 = 0;
 let reviewVerdict = null;
 let reviewCleanPass = false;

 if (hasReview) {
  reviewVerdict = typeof review.verdict === 'string' ? review.verdict : 'UNKNOWN';
  const openItems = Array.isArray(review.open) ? review.open : [];
  for (const item of openItems) {
   if (item?.sev === 'P0' || item?.sev === 'P1') {
    openP0P1 += 1;
   }
  }
  reviewCleanPass = reviewVerdict === 'PASS' && openP0P1 === 0;
 }

 let b1 = null;
 let b2 = false;
 let b3 = false;

 if (hasCf) {
  b1 = cfSecurity.b1_ai_scrapers ?? null;
  b2 = cfSecurity.b2_bot_fight === true;

  if (b1 !== 'block') addReason('B1_SAI');
  if (!b2) addReason('B2_TAT');

  const rules = Array.isArray(cfSecurity.b3_rate_rules) ? cfSecurity.b3_rate_rules : [];
  const hasCfRateRule = rules.some(rule => rule?.path_prefix === ratePath && rule?.enabled !== false);
  const workerLimiter = cfSecurity.worker_rate_limiter;
  const hasWorkerLimiter = !requireProdPost && reviewCleanPass && (
   cfSecurity.worker_rate_limit === true ||
   (isPlainObject(workerLimiter) && workerLimiter.enabled === true && workerLimiter.path_prefix === ratePath)
  );
  b3 = hasCfRateRule || hasWorkerLimiter;
  if (!b3) addReason('B3_THIEU_RATE');
 }

 if (hasReview) {
  if (reviewVerdict !== 'PASS') {
   addReason(`REVIEW_${reviewVerdict}`);
  }
  const openItems = Array.isArray(review.open) ? review.open : [];
  for (const item of openItems) {
   if (item?.sev === 'P0' || item?.sev === 'P1') {
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : 'unknown';
    addReason(`MO_${item.sev}:${id}`);
   }
  }
 }

 return {
  criterion: 'I7',
  status: reasons.length === 0 ? 'PASS' : 'FAIL',
  score_or_metric: {
   steps_pass: stepsPass,
   b1,
   b2,
   b3,
   review_verdict: reviewVerdict,
   open_p0p1: openP0P1,
   post_run: postRunOk
  },
  reasons,
  source: provenance.source,
  observed_at: provenance.observed_at
 };
}
