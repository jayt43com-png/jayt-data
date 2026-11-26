import {sourceTime} from './data-window.mjs';

export const REQUIRED_WIDTHS = Object.freeze([375, 768, 1024, 1280]);
export const MIN_FRAME_SCORE = 8.0;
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

function normalizeCommit(record) {
 if (!isPlainObject(record)) return '';
 const raw = record.commit ?? record.studio ?? record.sha ?? '';
 return typeof raw === 'string' ? raw.trim() : '';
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
 const file = typeof raw.file === 'string' ? raw.file.trim() : '';
 return {
  width: typeof width === 'number' && Number.isFinite(width) ? width : NaN,
  theme,
  kind,
  bytes: typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : 0,
  file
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
 * Chấm tiêu chí I1 từ manifest.json của bộ ảnh chuẩn 4 khổ và frame-diem.json.
 * Hàm thuần, không chụp ảnh, không gọi mạng, không dùng fs.
 */
export function probeI1Visual({manifest, frameScores, now, thresholds} = {}) {
 const requiredWidths = Array.isArray(thresholds?.REQUIRED_WIDTHS ?? thresholds?.requiredWidths)
  ? (thresholds.REQUIRED_WIDTHS ?? thresholds.requiredWidths)
  : REQUIRED_WIDTHS;
 const minFrameScore = finiteNumber(
  thresholds?.MIN_FRAME_SCORE ?? thresholds?.minFrameScore ?? thresholds?.min_frame_score,
  MIN_FRAME_SCORE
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
 const rawFrames = isPlainObject(frameScores) && Array.isArray(frameScores.frames)
  ? frameScores.frames
  : null;

 const emptyManifest = !isPlainObject(manifest) || !Array.isArray(rawShots) || rawShots.length === 0;
 const emptyFrames = !isPlainObject(frameScores) || !Array.isArray(rawFrames) || rawFrames.length === 0;
 if (emptyManifest || emptyFrames) addReason('DAU_VAO_RONG');

 const provenance = collectProvenance([manifest, frameScores], nowMs, maxAgeMs);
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

 const dark375 = !emptyManifest && shots.some(
  shot => shot.width === 375 && shot.theme === 'dark' && shot.kind === 'page' && shot.bytes > 0
 );
 if (!emptyManifest && !dark375) addReason('THIEU_DARK_375');

 const dialog = !emptyManifest && shots.some(shot => shot.kind === 'dialog' && shot.bytes > 0);
 if (!emptyManifest && !dialog) addReason('THIEU_DIALOG');

 let minScore = null;
 if (!emptyFrames) {
  for (const frame of rawFrames) {
   const label = typeof frame?.file === 'string' && frame.file.trim()
    ? frame.file.trim()
    : typeof frame?.id === 'string' && frame.id.trim()
     ? frame.id.trim()
     : 'unknown';
   const score = frame?.score;
   if (typeof score !== 'number' || !Number.isFinite(score)) {
    addReason(`DIEM_THAP:${label}`);
    continue;
   }
   if (minScore === null || score < minScore) minScore = score;
   if (score < minFrameScore) addReason(`DIEM_THAP:${label}`);
  }
 }

 if (isPlainObject(manifest) && isPlainObject(frameScores) && !emptyManifest && !emptyFrames) {
  const c1 = normalizeCommit(manifest);
  const c2 = normalizeCommit(frameScores);
  if (!c1 || !c2 || c1 !== c2) addReason('LECH_COMMIT');
 }

 const widthsOk = !emptyManifest && presentWidths.length === requiredWidths.length;

 return {
  criterion: 'I1',
  status: reasons.length === 0 ? 'PASS' : 'FAIL',
  score_or_metric: {
   widths_ok: widthsOk,
   dark375,
   dialog,
   min_score: minScore
  },
  reasons,
  source: provenance.source,
  observed_at: provenance.observed_at
 };
}
