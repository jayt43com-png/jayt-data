import {mkdir, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sourceTime} from '../lib/data-window.mjs';
import {CLOUD_JOBS} from '../lib/cloud-job-runtime.mjs';

const HOUR_MS = 3600000;
export const STALE_HOURS = 3;
export const DEAD_HOURS = 6;
export const SCHEMA = 'jayt-source-freshness-v1';

const SEVERITY_RANK = {DEAD: 0, STALE: 1, FRESH: 2};
const SUCCESS_STATUSES = new Set(['PUBLISHED', 'SNAPSHOT_WRITTEN', 'READY_OFFLINE', 'READY', 'OK', 'FRESH', 'AVAILABLE']);
const HTTP_403_RE = /\b403\b|HTTP_403|FORBIDDEN/i;

function parseClock(value) {
 if (value instanceof Date) {
  const ms = value.getTime();
  if (!Number.isFinite(ms)) throw Error('SOURCE_FRESHNESS_CLOCK_INVALID');
  return ms;
 }
 if (typeof value === 'number') {
  if (!Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) throw Error('SOURCE_FRESHNESS_CLOCK_INVALID');
  return value;
 }
 const ms = sourceTime(value);
 if (!Number.isFinite(ms)) throw Error('SOURCE_FRESHNESS_CLOCK_INVALID');
 return ms;
}

function roundHours(ms) {
 return Math.round((ms / HOUR_MS) * 100) / 100;
}

function cleanText(value) {
 return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function toPosix(value) {
 return typeof value === 'string' ? value.replace(/\\/g, '/') : value;
}

function extractError(raw) {
 if (!raw || typeof raw !== 'object') return null;
 const direct = raw.lastError ?? raw.last_error ?? raw.error;
 if (typeof direct === 'string' && direct.trim()) return direct.trim();
 if (direct && typeof direct === 'object') {
  const parts = [direct.code, direct.reason, direct.message, direct.status].filter(v => v !== undefined && v !== null && String(v).trim());
  if (parts.length) return parts.join(': ');
 }
 const status = cleanText(raw.status);
 if (status && !SUCCESS_STATUSES.has(status) && status !== 'DEFERRED') {
  const reason = cleanText(raw.reason) ?? cleanText(raw.source_status);
  return reason ? `${status}: ${reason}` : status;
 }
 return null;
}

function isHttp403(errorText) {
 return typeof errorText === 'string' && HTTP_403_RE.test(errorText);
}

export function classifySourceFreshness(entry, {now = Date.now(), staleHours = STALE_HOURS, deadHours = DEAD_HOURS} = {}) {
 const at = parseClock(now);
 if (!Number.isFinite(staleHours) || staleHours <= 0 || !Number.isFinite(deadHours) || deadHours <= staleHours) {
  throw Error('SOURCE_FRESHNESS_THRESHOLD_INVALID');
 }
 if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw Error('SOURCE_FRESHNESS_ENTRY_INVALID');
 const id = cleanText(entry.id ?? entry.name ?? entry.job ?? entry.source_id);
 if (!id) throw Error('SOURCE_FRESHNESS_ID_INVALID');

 const rawSuccess = entry.lastSuccessAt ?? entry.last_success_at ?? null;
 const lastError = extractError(entry);
 const provenance = cleanText(entry.source ?? entry.stateFile) ?? `source:${id}`;
 const observedAt = cleanText(entry.observed_at) && Number.isFinite(sourceTime(entry.observed_at))
  ? entry.observed_at
  : new Date(at).toISOString();

 const staleMs = staleHours * HOUR_MS;
 const deadMs = deadHours * HOUR_MS;

 let status = 'DEAD';
 let ageMs = null;
 let ageHours = null;
 let reason = 'MISSING_LAST_SUCCESS_AT';
 let normalizedSuccessAt = null;

 if (rawSuccess !== null && rawSuccess !== undefined && rawSuccess !== '') {
  const parsed = sourceTime(rawSuccess);
  if (!Number.isFinite(parsed)) {
   reason = 'INVALID_LAST_SUCCESS_AT';
  } else if (parsed > at) {
   reason = 'FUTURE_LAST_SUCCESS_AT';
   normalizedSuccessAt = new Date(parsed).toISOString();
  } else {
   normalizedSuccessAt = new Date(parsed).toISOString();
   ageMs = at - parsed;
   ageHours = roundHours(ageMs);
   if (ageMs > deadMs) {
    status = 'DEAD';
    reason = 'EXCEEDED_DEAD_THRESHOLD';
   } else if (ageMs > staleMs) {
    status = 'STALE';
    reason = 'EXCEEDED_STALE_THRESHOLD';
   } else {
    status = 'FRESH';
    reason = 'WITHIN_FRESH_THRESHOLD';
   }
  }
 }

 const over3h = ageMs === null ? true : ageMs > staleMs;
 const has403 = isHttp403(lastError);

 return {
  id,
  status,
  ageHours,
  ageMs,
  lastSuccessAt: normalizedSuccessAt,
  lastError,
  reason,
  over3h,
  has403,
  source: provenance,
  observed_at: observedAt
 };
}

function normalizeSourceList(input) {
 if (Array.isArray(input)) return input;
 if (!input || typeof input !== 'object') throw Error('SOURCE_FRESHNESS_INPUT_INVALID');
 if (Array.isArray(input.sources)) return input.sources;
 if (input.sources && typeof input.sources === 'object') {
  return Object.entries(input.sources).map(([id, value]) => ({id, ...(value && typeof value === 'object' ? value : {})}));
 }
 if (input.jobs && typeof input.jobs === 'object') {
  return Object.entries(input.jobs).map(([id, value]) => ({id, ...(value && typeof value === 'object' ? value : {})}));
 }
 throw Error('SOURCE_FRESHNESS_INPUT_INVALID');
}

function evaluateSnapshot(snapshot, {snapshotSource = null, now, staleHours, deadHours}) {
 const generatedAtRaw = snapshot && typeof snapshot === 'object' ? (snapshot.generatedAt ?? snapshot.generated_at ?? null) : null;
 const provenance = cleanText(snapshotSource ?? snapshot?.source) ?? 'snapshot:missing';
 const observedAt = new Date(now).toISOString();
 if (generatedAtRaw === null || generatedAtRaw === undefined || generatedAtRaw === '') {
  return {
   generatedAt: null,
   ageHours: null,
   status: 'UNKNOWN',
   over3h: true,
   reason: 'MISSING_SNAPSHOT_GENERATED_AT',
   source: provenance,
   observed_at: observedAt
  };
 }
 const parsed = sourceTime(generatedAtRaw);
 if (!Number.isFinite(parsed) || parsed > now) {
  return {
   generatedAt: cleanText(generatedAtRaw),
   ageHours: null,
   status: 'UNKNOWN',
   over3h: true,
   reason: !Number.isFinite(parsed) ? 'INVALID_SNAPSHOT_GENERATED_AT' : 'FUTURE_SNAPSHOT_GENERATED_AT',
   source: provenance,
   observed_at: observedAt
  };
 }
 const ageMs = now - parsed;
 const ageHours = roundHours(ageMs);
 const status = ageMs > deadHours * HOUR_MS ? 'DEAD' : ageMs > staleHours * HOUR_MS ? 'STALE' : 'FRESH';
 return {
  generatedAt: new Date(parsed).toISOString(),
  ageHours,
  status,
  over3h: ageMs > staleHours * HOUR_MS,
  reason: status === 'DEAD' ? 'EXCEEDED_DEAD_THRESHOLD' : status === 'STALE' ? 'EXCEEDED_STALE_THRESHOLD' : 'WITHIN_FRESH_THRESHOLD',
  source: provenance,
  observed_at: new Date(parsed).toISOString()
 };
}

export function buildSourceFreshnessReport(sourcesInput, {
 snapshot = null,
 snapshotSource = null,
 now = Date.now(),
 staleHours = STALE_HOURS,
 deadHours = DEAD_HOURS
} = {}) {
 const at = parseClock(now);
 const list = normalizeSourceList(sourcesInput);
 const seen = new Set();
 const classified = [];
 for (const item of list) {
  const row = classifySourceFreshness(item, {now: at, staleHours, deadHours});
  if (seen.has(row.id)) throw Error('SOURCE_FRESHNESS_DUPLICATE_ID:' + row.id);
  seen.add(row.id);
  classified.push(row);
 }

 classified.sort((a, b) => {
  const sevDiff = SEVERITY_RANK[a.status] - SEVERITY_RANK[b.status];
  if (sevDiff !== 0) return sevDiff;
  const ageA = a.ageMs === null ? Infinity : a.ageMs;
  const ageB = b.ageMs === null ? Infinity : b.ageMs;
  if (ageA !== ageB) return ageB - ageA;
  return a.id.localeCompare(b.id, 'en');
 });

 const sources = classified.map(({ageMs, has403, ...row}, index) => ({
  rank: index + 1,
  ...row,
  ...(has403 ? {http403: true} : {})
 }));

 const dead = sources.filter(row => row.status === 'DEAD').length;
 const stale = sources.filter(row => row.status === 'STALE').length;
 const fresh = sources.filter(row => row.status === 'FRESH').length;
 const over3h = sources.filter(row => row.over3h).length;
 const withError = sources.filter(row => row.lastError !== null).length;
 const sourcesWith403 = sources.filter(row => row.http403).map(row => row.id);

 const escalate = [];
 if (sources.length === 0) escalate.push('ZERO_SOURCES');
 if (dead > 0) escalate.push(`DEAD_SOURCES:${dead}`);
 if (sourcesWith403.length > 0) escalate.push(`HTTP_403:${sourcesWith403.join(',')}`);

 const overallStatus = sources.length === 0 ? 'EMPTY' : dead > 0 ? 'DEAD' : stale > 0 ? 'STALE' : 'FRESH';
 const snapshotInfo = evaluateSnapshot(snapshot, {snapshotSource, now: at, staleHours, deadHours});

 return {
  schema: SCHEMA,
  source: 'scripts/source-freshness-report.mjs',
  observed_at: new Date(at).toISOString(),
  thresholds: {staleHours, deadHours},
  snapshot: snapshotInfo,
  summary: {
   total: sources.length,
   dead,
   stale,
   fresh,
   over3h,
   withError,
   worstSource: sources[0]?.id ?? null,
   status: overallStatus
  },
  escalate,
  sources
 };
}

async function readJsonOptional(file) {
 try {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
 } catch (error) {
  if (error.code === 'ENOENT') return null;
  throw error;
 }
}

function newestIso(values) {
 let bestMs = -Infinity;
 let bestIso = null;
 for (const value of values) {
  const ms = sourceTime(value);
  if (Number.isFinite(ms) && ms > bestMs) {
   bestMs = ms;
   bestIso = new Date(ms).toISOString();
  }
 }
 return bestIso;
}

export async function discoverRepoSources({root = '.', snapshotFile, sourcesFile} = {}) {
 const inputFiles = [];

 let snapshot = null;
 let snapshotSource = null;
 const snapshotCandidates = snapshotFile
  ? [snapshotFile]
  : [
   join(root, 'state/cloud/site-snapshot.json'),
   join(root, 'state/out/snapshot-live.json'),
   join(root, 'state/site-snapshot.json')
  ];
 for (const candidate of snapshotCandidates) {
  const data = await readJsonOptional(candidate);
  if (data !== null) {
   snapshot = data;
   snapshotSource = `${toPosix(candidate)}#generatedAt`;
   inputFiles.push(candidate);
   break;
  }
  if (snapshotFile) throw Error('SOURCE_FRESHNESS_SNAPSHOT_MISSING');
 }

 if (sourcesFile) {
  const raw = await readJsonOptional(sourcesFile);
  if (raw === null) throw Error('SOURCE_FRESHNESS_SOURCES_MISSING');
  inputFiles.push(sourcesFile);
  const list = normalizeSourceList(raw).map((entry, idx) => ({
   ...entry,
   source: cleanText(entry?.source) ?? `${toPosix(sourcesFile)}#sources[${idx}]`
  }));
  return {sources: list, snapshot, snapshotSource, inputFiles};
 }

 const byId = new Map();
 const upsert = entry => {
  if (!entry?.id) return;
  const prev = byId.get(entry.id);
  if (!prev) { byId.set(entry.id, entry); return; }
  const prevMs = sourceTime(prev.lastSuccessAt);
  const nextMs = sourceTime(entry.lastSuccessAt);
  if (!Number.isFinite(prevMs) && Number.isFinite(nextMs) || (Number.isFinite(nextMs) && nextMs > prevMs)) {
   byId.set(entry.id, {...prev, ...entry, lastError: entry.lastError ?? prev.lastError});
  } else if (!prev.lastError && entry.lastError) {
   byId.set(entry.id, {...prev, lastError: entry.lastError});
  }
 };

 // 1. Cloud job runtime state (state/cloud/status.json + state/cloud/results/*.json)
 const cloudStatusFile = join(root, 'state/cloud/status.json');
 const cloudStatus = await readJsonOptional(cloudStatusFile);
 if (cloudStatus && typeof cloudStatus === 'object') {
  inputFiles.push(cloudStatusFile);
  const jobNames = new Set([...CLOUD_JOBS, ...Object.keys(cloudStatus.jobs ?? {})]);
  try {
   const files = await readdir(join(root, 'state/cloud/results'));
   for (const file of files) {
    if (file.endsWith('.json') && !file.endsWith('-gates.json')) jobNames.add(file.slice(0, -5));
   }
  } catch (error) {
   if (error.code !== 'ENOENT') throw error;
  }
  for (const job of jobNames) {
   const jobState = cloudStatus.jobs?.[job] ?? null;
   const resultFile = join(root, 'state/cloud/results', job + '.json');
   const jobResult = await readJsonOptional(resultFile);
   if (jobResult) inputFiles.push(resultFile);
   const succeeded = jobState
    ? (!jobState.failed && SUCCESS_STATUSES.has(jobState.status))
    : Boolean(jobResult && SUCCESS_STATUSES.has(jobResult.status));
   const lastSuccessAt = jobState?.lastSuccessAt ?? jobState?.last_success_at ??
    jobResult?.lastSuccessAt ?? jobResult?.last_success_at ??
    (succeeded ? (jobResult?.observed_at ?? jobResult?.checked_at ?? cloudStatus.checked_at ?? null) : null);
   const lastError = cleanText(jobState?.lastError ?? jobState?.last_error) ??
    cleanText(jobResult?.lastError ?? jobResult?.last_error) ??
    extractError(jobResult) ?? extractError(jobState) ??
    (!succeeded ? extractError({status: jobState?.status ?? jobResult?.status ?? cloudStatus.status, reason: jobResult?.reason ?? cloudStatus.reason, last_error: cloudStatus.last_error}) : null);
   upsert({
    id: `cloud:${job}`,
    lastSuccessAt,
    lastError,
    source: `${toPosix(cloudStatusFile)}#jobs.${job}`,
    observed_at: cloudStatus.checked_at ?? undefined
   });
  }
 }

 // 2. Feed jobs state (state/feed-jobs.status.json)
 const feedJobsFile = join(root, 'state/feed-jobs.status.json');
 const feedJobs = await readJsonOptional(feedJobsFile);
 if (feedJobs && typeof feedJobs === 'object') {
  inputFiles.push(feedJobsFile);
  for (const row of feedJobs.sources ?? []) {
   if (!cleanText(row?.job)) continue;
   const ok = SUCCESS_STATUSES.has(row.status);
   upsert({
    id: `feed:${row.job}`,
    lastSuccessAt: row.lastSuccessAt ?? row.last_success_at ?? (ok ? (row.last_observed_at ?? feedJobs.prepared_at ?? null) : null),
    lastError: extractError(row),
    source: `${toPosix(feedJobsFile)}#sources.${row.job}`,
    observed_at: feedJobs.prepared_at ?? undefined
   });
  }
 }

 // 3. Books feed state (state/books.status.json)
 const booksFile = join(root, 'state/books.status.json');
 const books = await readJsonOptional(booksFile);
 if (books && typeof books === 'object') {
  inputFiles.push(booksFile);
  const available = (books.candidates ?? []).filter(row => row?.status === 'AVAILABLE');
  const lastSuccessAt = books.lastSuccessAt ?? books.last_success_at ??
   newestIso(available.map(row => row.observed_at ?? row.confirmed_at));
  const lastError = books.lastError ?? books.last_error ??
   (books.stats?.failed > 0 ? `BOOKS_FAILED:${books.stats.failed}` : (!available.length ? 'BOOKS_NO_AVAILABLE_CANDIDATES' : null));
  upsert({
   id: 'books-tiki',
   lastSuccessAt,
   lastError,
   source: `${toPosix(booksFile)}#candidates`,
   observed_at: lastSuccessAt ?? undefined
  });
 }

 // 4. Multi-platform coupon state (state/coupon-multi.status.json)
 const couponMultiFile = join(root, 'state/coupon-multi.status.json');
 const couponMulti = await readJsonOptional(couponMultiFile);
 if (couponMulti && typeof couponMulti === 'object') {
  inputFiles.push(couponMultiFile);
  for (const row of couponMulti.platforms ?? []) {
   if (!cleanText(row?.platform)) continue;
   upsert({
    id: `coupon:${row.platform}`,
    lastSuccessAt: row.lastSuccessAt ?? row.last_success_at ?? row.last_observed_at ?? null,
    lastError: extractError(row),
    source: `${toPosix(couponMultiFile)}#platforms.${row.platform}`,
    observed_at: couponMulti.prepared_at ?? undefined
   });
  }
 }

 // 5. Published source health (state/out/source-health.json)
 const sourceHealthFile = join(root, 'state/out/source-health.json');
 const sourceHealth = await readJsonOptional(sourceHealthFile);
 if (sourceHealth && typeof sourceHealth === 'object') {
  inputFiles.push(sourceHealthFile);
  for (const row of sourceHealth.sources ?? []) {
   if (!cleanText(row?.platform)) continue;
   const ok = row.status === 'OK' || (row.records ?? 0) > 0;
   upsert({
    id: `deal:${row.platform}`,
    lastSuccessAt: row.lastSuccessAt ?? row.last_success_at ?? (ok ? (sourceHealth.generated_at ?? null) : null),
    lastError: row.status === 'OK' ? null : extractError(row),
    source: `${toPosix(sourceHealthFile)}#sources.${row.platform}`,
    observed_at: sourceHealth.generated_at ?? undefined
   });
  }
 }

 // 6. Price history health (state/out/price-history-health.json)
 const priceHistoryFile = join(root, 'state/out/price-history-health.json');
 const priceHistory = await readJsonOptional(priceHistoryFile);
 if (priceHistory && typeof priceHistory === 'object') {
  inputFiles.push(priceHistoryFile);
  upsert({
   id: 'price-history',
   lastSuccessAt: priceHistory.ok ? (priceHistory.as_of ?? null) : null,
   lastError: priceHistory.ok ? null : (priceHistory.lastError ?? 'PRICE_HISTORY_UNHEALTHY'),
   source: `${toPosix(priceHistoryFile)}#as_of`,
   observed_at: priceHistory.as_of ?? undefined
  });
 }

 // 7. Entertainment status files (state/entertainment/events.status.json, films.status.json)
 for (const [kind, fileRel, emptyCode] of [
  ['events', 'state/entertainment/events.status.json', 'NO_FRESH_EVENTS'],
  ['films', 'state/entertainment/films.status.json', 'NO_FRESH_FILMS']
 ]) {
  const entFile = join(root, fileRel);
  const ent = await readJsonOptional(entFile);
  if (ent && typeof ent === 'object') {
   inputFiles.push(entFile);
   const pubOk = SUCCESS_STATUSES.has(ent.publication ?? ent.status);
   const hasFresh = Number.isFinite(ent.fresh) ? ent.fresh > 0 : pubOk;
   const lastSuccessAt = ent.lastSuccessAt ?? ent.last_success_at ?? (pubOk && hasFresh ? (ent.prepared_at ?? null) : null);
   const lastError = cleanText(ent.lastError ?? ent.last_error) ??
    (!hasFresh ? (cleanText(ent.cinema_block) ?? emptyCode) : (!pubOk ? extractError(ent) : null));
   upsert({
    id: `entertainment:${kind}`,
    lastSuccessAt,
    lastError,
    source: `${toPosix(entFile)}#prepared_at`,
    observed_at: ent.prepared_at ?? undefined
   });
  }
 }

 return {sources: [...byId.values()], snapshot, snapshotSource, inputFiles};
}

export async function runSourceFreshnessReport({
 root = '.',
 snapshotFile,
 sourcesFile,
 outputFile = 'state/source-freshness.json',
 now = Date.now(),
 staleHours = STALE_HOURS,
 deadHours = DEAD_HOURS,
 dryRun = false
} = {}) {
 const {sources, snapshot, snapshotSource, inputFiles} = await discoverRepoSources({root, snapshotFile, sourcesFile});
 if (!dryRun && inputFiles.some(file => resolve(file) === resolve(outputFile))) {
  throw Error('SOURCE_FRESHNESS_OUTPUT_OVERWRITES_INPUT');
 }
 const report = buildSourceFreshnessReport(sources, {snapshot, snapshotSource, now, staleHours, deadHours});
 if (!dryRun) {
  await mkdir(dirname(outputFile), {recursive: true});
  const tmpFile = `${outputFile}.tmp`;
  await writeFile(tmpFile, JSON.stringify(report, null, 1) + '\n');
  await rename(tmpFile, outputFile);
 }
 return report;
}

function parseCliArgs(args) {
 const options = {};
 const seen = new Set();
 const valueFlags = {
  '--root': 'root',
  '--snapshot': 'snapshotFile',
  '--sources': 'sourcesFile',
  '--output': 'outputFile',
  '--now': 'now'
 };
 for (let i = 0; i < args.length; i++) {
  const flag = args[i];
  if (seen.has(flag)) throw Error('SOURCE_FRESHNESS_ARGUMENT_INVALID');
  seen.add(flag);
  if (flag === '--dry-run') { options.dryRun = true; continue; }
  const key = valueFlags[flag];
  const value = args[++i];
  if (!key || !value || value.startsWith('--')) throw Error('SOURCE_FRESHNESS_ARGUMENT_INVALID');
  options[key] = value;
 }
 return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = parseCliArgs(process.argv.slice(2));
  const report = await runSourceFreshnessReport(options);
  console.log(JSON.stringify({
   schema: report.schema,
   observed_at: report.observed_at,
   snapshot: {generatedAt: report.snapshot.generatedAt, ageHours: report.snapshot.ageHours, status: report.snapshot.status},
   summary: report.summary,
   escalate: report.escalate
  }));
  if (report.escalate.length > 0) {
   console.error(`LEO_THANG ${report.escalate.join(' ')} worst=${report.summary.worstSource ?? 'none'}`);
   process.exitCode = 1;
  }
 } catch (error) {
  console.error(`LEO_THANG ${error.message}`);
  process.exitCode = 1;
 }
}
