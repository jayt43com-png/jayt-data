import {sourceTime} from './data-window.mjs';

export const REQUIRED_WIDTHS = Object.freeze([375, 768, 1024, 1280]);
export const ARGON_CRITERIA_COUNT = 3;
export const ARGON_MIN_RATIO = 0.8;
export const MAX_AGE_HOURS = 72;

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

function normalizeShot(raw) {
 if (!isPlainObject(raw)) return null;
 const width = raw.width ?? raw.w;
 const theme = typeof raw.theme === 'string' ? raw.theme.trim().toLowerCase() : 'light';
 const kind = typeof raw.kind === 'string'
  ? raw.kind.trim().toLowerCase()
  : raw.dialog === true
   ? 'dialog'
   : 'page';
 const bytes = raw.bytes;
 return {
  width: typeof width === 'number' && Number.isFinite(width) ? width : NaN,
  theme,
  kind,
  bytes: typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : 0
 };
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
 * Chấm tiêu chí I10 phiếu nghiệm thu cuối từ manifest 4 khổ, Argon 3 tiêu chí, và Opus trên snapshot live.
 */
export function probeI10Signoff({manifest, argon, opus, now, thresholds} = {}) {
 const requiredWidths = Array.isArray(thresholds?.REQUIRED_WIDTHS ?? thresholds?.requiredWidths)
  ? (thresholds.REQUIRED_WIDTHS ?? thresholds.requiredWidths)
  : REQUIRED_WIDTHS;
 const criteriaCount = finiteNumber(
  thresholds?.ARGON_CRITERIA_COUNT ?? thresholds?.argonCriteriaCount ?? thresholds?.argon_criteria_count,
  ARGON_CRITERIA_COUNT
 );
 const minRatio = finiteNumber(
  thresholds?.ARGON_MIN_RATIO ?? thresholds?.argonMinRatio ?? thresholds?.argon_min_ratio,
  ARGON_MIN_RATIO
 );
 const maxAgeHours = finiteNumber(
  thresholds?.MAX_AGE_HOURS ?? thresholds?.maxAgeHours ?? thresholds?.max_age_hours,
  MAX_AGE_HOURS
 );
 const nowMs = parseNow(now);
 const maxAgeMs = maxAgeHours * HOUR_MS;

 const reasons = [];
 const addReason = code => {
  if (!reasons.includes(code)) reasons.push(code);
 };

 const rawShots = isPlainObject(manifest)
  ? (Array.isArray(manifest.shots) ? manifest.shots : Array.isArray(manifest.anh) ? manifest.anh : null)
  : null;
 const rawCriteria = isPlainObject(argon) && Array.isArray(argon.criteria) ? argon.criteria : null;

 const emptyManifest = !isPlainObject(manifest) || !Array.isArray(rawShots) || rawShots.length === 0;
 const emptyArgon = !isPlainObject(argon) || !Array.isArray(rawCriteria) || rawCriteria.length === 0;
 const emptyOpus = !isPlainObject(opus);

 if (emptyManifest || emptyArgon || emptyOpus) addReason('DAU_VAO_RONG');

 const provenance = collectProvenance([manifest, argon, opus], nowMs, maxAgeMs);
 if (provenance.hasMissingSource) addReason('THIEU_NGUON');
 if (provenance.isStale) addReason('SO_DO_CU');

 const shots = Array.isArray(rawShots) ? rawShots.map(normalizeShot).filter(Boolean) : [];
 const presentWidths = [];

 if (!emptyManifest) {
  for (const width of requiredWidths) {
   const okWidth = shots.some(
    shot => shot.width === width && shot.theme === 'light' && shot.kind === 'page' && shot.bytes > 0
   );
   if (okWidth) presentWidths.push(width);
   else addReason(`THIEU_KHO_${width}`);
  }
 }

 const argonRatios = [];
 if (!emptyArgon) {
  if (rawCriteria.length !== criteriaCount) addReason('ARGON_SAI_SO_TIEU_CHI');
  for (const item of rawCriteria) {
   const id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : 'unknown';
   const score = item?.score;
   const max = item?.max;
   if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    typeof max !== 'number' ||
    !Number.isFinite(max) ||
    max <= 0
   ) {
    argonRatios.push({id, ratio: null});
    addReason(`ARGON_THAP:${id}`);
    continue;
   }
   const ratio = Math.round((score / max) * 10000) / 10000;
   argonRatios.push({id, ratio});
   if (score / max < minRatio) addReason(`ARGON_THAP:${id}`);
  }
 }

 let opusVerdict = null;
 if (!emptyOpus) {
  opusVerdict = typeof opus.verdict === 'string' ? opus.verdict : 'UNKNOWN';
  if (opusVerdict !== 'PASS') addReason(`OPUS_${opusVerdict}`);
  const openItems = Array.isArray(opus.open) ? opus.open : [];
  for (const item of openItems) {
   if (item?.sev === 'P0' || item?.sev === 'P1') {
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : 'unknown';
    addReason(`MO_${item.sev}:${id}`);
   }
  }
 }

 const manifestCommit = isPlainObject(manifest) && typeof (manifest.commit ?? manifest.studio) === 'string'
  ? (manifest.commit ?? manifest.studio).trim()
  : '';
 const argonCommit = isPlainObject(argon) && typeof argon.commit === 'string' ? argon.commit.trim() : '';
 const opusCommit = isPlainObject(opus) && typeof (opus.snapshot_commit ?? opus.commit) === 'string'
  ? (opus.snapshot_commit ?? opus.commit).trim()
  : '';

 let unifiedCommit = null;
 if (!emptyManifest && !emptyArgon && !emptyOpus) {
  if (!manifestCommit || !argonCommit || !opusCommit || manifestCommit !== argonCommit || argonCommit !== opusCommit) {
   addReason('LECH_COMMIT');
  } else {
   unifiedCommit = manifestCommit;
  }
 }

 const widthsOk = !emptyManifest && presentWidths.length === requiredWidths.length;

 return {
  criterion: 'I10',
  status: reasons.length === 0 ? 'PASS' : 'FAIL',
  score_or_metric: {
   widths_ok: widthsOk,
   argon: argonRatios,
   opus_verdict: opusVerdict,
   commit: unifiedCommit
  },
  reasons,
  source: provenance.source,
  observed_at: provenance.observed_at
 };
}
