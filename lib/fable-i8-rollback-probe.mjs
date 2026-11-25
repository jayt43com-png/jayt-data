import {sourceTime} from './data-window.mjs';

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

function isHealthyProdDeployment(item) {
 if (!isPlainObject(item)) return false;
 if (item.environment !== 'production') return false;
 if (item.latest_stage?.name !== 'deploy' || item.latest_stage?.status !== 'success') return false;
 if (item.is_skipped !== false) return false;
 if (typeof item.short_id !== 'string' || !item.short_id.trim()) return false;
 if (typeof item.url !== 'string' || !item.url.includes(item.short_id)) return false;
 return true;
}

/**
 * Chấm tiêu chí I8 mốc lùi bản production từ JSON deployment Cloudflare Pages chỉ-đọc.
 * Hỗ trợ hai chế độ: 'anchor' (mặc định) và 'previous'.
 */
export function probeI8Rollback({deployments, project, anchorId, mode = 'anchor', now, thresholds} = {}) {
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

 const items = isPlainObject(deployments) && Array.isArray(deployments.items) ? deployments.items : null;
 const empty = !isPlainObject(deployments) || !isPlainObject(project) || !Array.isArray(items) || items.length === 0;
 if (empty) addReason('DAU_VAO_RONG');

 const provenance = collectProvenance([deployments, project], nowMs, maxAgeMs);
 if (provenance.hasMissingSource) addReason('THIEU_NGUON');
 if (provenance.isStale) addReason('SO_DO_CU');

 const targetId = typeof anchorId === 'string' ? anchorId.trim() : '';
 const canonicalId = isPlainObject(project) && typeof project.canonical_deployment_id === 'string'
  ? project.canonical_deployment_id.trim()
  : '';

 let anchor = null;
 let anchorShortId = null;
 let isCanonical = false;
 let stageStr = null;
 let previousOkId = null;

 if (!empty) {
  anchor = targetId ? items.find(item => item?.id === targetId) ?? null : null;
  if (!anchor) {
   addReason('KHONG_THAY_MOC');
  } else {
   anchorShortId = typeof anchor.short_id === 'string' ? anchor.short_id : null;
   const stName = anchor.latest_stage?.name ?? 'unknown';
   const stStatus = anchor.latest_stage?.status ?? 'unknown';
   stageStr = `${stName}:${stStatus}`;

   if (anchor.environment !== 'production') addReason('KHONG_PHAI_PROD');
   if (stName !== 'deploy' || stStatus !== 'success') {
    addReason(`STAGE_${stName}_${stStatus}`);
   }
   if (anchor.is_skipped !== false) addReason('BI_SKIP');
   if (
    typeof anchor.short_id !== 'string' ||
    !anchor.short_id.trim() ||
    typeof anchor.url !== 'string' ||
    !anchor.url.includes(anchor.short_id)
   ) {
    addReason('URL_LECH');
   }
   isCanonical = Boolean(canonicalId && anchor.id === canonicalId);
   if (!isCanonical) addReason('KHONG_PHAI_CANONICAL');
  }

  if (mode === 'previous') {
   const canonicalItem = canonicalId ? items.find(item => item?.id === canonicalId) ?? anchor : anchor;
   const canonicalCreatedMs = canonicalItem ? parseIsoTime(canonicalItem.created_on) : NaN;
   const candidates = items
    .filter(item => {
     if (!isHealthyProdDeployment(item)) return false;
     if (canonicalId && item.id === canonicalId) return false;
     if (anchor && item.id === anchor.id) return false;
     const createdMs = parseIsoTime(item.created_on);
     if (!Number.isFinite(createdMs) || !Number.isFinite(canonicalCreatedMs)) return false;
     return createdMs < canonicalCreatedMs;
    })
    .sort((a, b) => parseIsoTime(b.created_on) - parseIsoTime(a.created_on));

   if (candidates.length > 0) {
    previousOkId = candidates[0].id;
   } else {
    addReason('KHONG_CO_BAN_LUI');
   }
  } else if (mode !== 'anchor') {
   addReason(`MODE_SAI:${String(mode)}`);
  }
 }

 return {
  criterion: 'I8',
  status: reasons.length === 0 ? 'PASS' : 'FAIL',
  score_or_metric: {
   anchor_short_id: anchorShortId,
   is_canonical: isCanonical,
   stage: stageStr,
   previous_ok_id: previousOkId
  },
  reasons,
  source: provenance.source,
  observed_at: provenance.observed_at
 };
}
