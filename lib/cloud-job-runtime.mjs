import {readFile, writeFile, appendFile, mkdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {diagnose} from './safe-diagnostic.mjs';

export const CLOUD_JOBS = ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'price-job', 'coupon-snapshot', 'deal-selector', 'venue-source', 'sale-source'];
const ROOT = 'state/cloud';
const need = (ok, code) => { if (!ok) throw Error(code); };
const save = (file, value) => writeFile(file, JSON.stringify(value, null, 1) + '\n');
async function optional(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw Error('CLOUD_STATE_INVALID'); }
}

// 11/12 M1: 20 phút vẫn cắt (48550470346, 48590116280 cổng chặn Shopee 31->0, D1 không được làm mới từ 12:05 UTC) -> TẮT trần mặc định (0); M2 làm job nhanh hơn rồi mới bật lại.
// 10/12 M1: 10 phút cắt mất món Shopee của shop (coupon-shopee gom cả shop items) -> cổng snapshot chặn Shopee 31->0 (48541966387, vòng 45,5 phút); nới 20 phút.
// 10/12 M1: trần thời gian từng job (vòng mây <= 60 phút). coupon-shopee lỗi D1 TRANSPORT từng giữ ~20 phút rồi vẫn HELD.
export const JOB_BUDGET_MS = Object.freeze({'coupon-shopee': Number(process.env.JAYT_COUPON_SHOPEE_BUDGET_MS ?? 0)});
const withBudget = (promise, ms) => !(ms > 0) ? promise : Promise.race([promise, new Promise(resolve => { const t = setTimeout(() => resolve({status: 'HELD', reason: 'JOB_TIME_BUDGET'}), ms); t.unref?.(); })]);
export async function runCloudJobs(handlers, {root = ROOT, now = Date.now(), concurrency = 3, peakLight = false, budgets = JOB_BUDGET_MS} = {}) {
 need(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 4, 'CLOUD_CONCURRENCY_INVALID');
 await mkdir(join(root, 'results'), {recursive: true});
 await mkdir(join(root, 'outbox'), {recursive: true});
 const previous = await optional(join(root, 'status.json'));
 await writeFile(join(root, 'jobs.log'), '');
 const jobs = {};
 let checkpoint = Promise.resolve();
 const run = async job => {
  await rm(join(root, 'results', job + '-gates.json'), {force: true});
  let result, diagnostic;
  // Peak-light (V2-300): only the coupon snapshot and the 100-SKU price check run; heavy collectors are deferred, never failed.
  try { result = peakLight && !['coupon-snapshot', 'price-job'].includes(job) ? {status: 'DEFERRED', reason: 'PEAK_LIGHT_SCAN'} : await withBudget(handlers[job](), budgets?.[job]); }
  catch (error) {
   const diag = diagnose(error);
   diagnostic = diag && typeof diag === 'object' ? diag : {};
   const safeCode = /^[A-Z]+(?:_[A-Z]+)+$/.test(error?.message ?? '') ? error.message
    : /^E[A-Z]{2,31}$/.test(error?.code ?? '') ? error.code : undefined;
   result = {status: 'HELD', reason: 'CLOUD_JOB_FAILED', ...(safeCode ? {error_code: safeCode} : {}), ...diagnostic};
  }
  const missingSource = result?.status === 'NEEDS_DATA' &&
   (job === 'venue-source' && result.reason === 'VENUE_SOURCE_MISSING' || job === 'sale-source' && result.reason === 'SALE_SOURCE_MISSING');
  const failed = !missingSource && !['PUBLISHED', 'SNAPSHOT_WRITTEN', 'READY_OFFLINE', 'DEFERRED'].includes(result?.status);
  const consecutiveFailures = failed ? (previous?.jobs?.[job]?.consecutiveFailures ?? 0) + 1 : 0;
  // Persist only fixed status/counters in logs; never raw exceptions, tokens or API bodies.
  jobs[job] = {status: result?.status === 'LOCAL_ONLY' ? 'LOCAL_ONLY' : failed ? 'HELD' : result.status, consecutiveFailures, failed};
  await save(join(root, 'results', job + '.json'), result);
  // Checkpoint every completed job before snapshot assembly can fail.
  checkpoint = checkpoint.then(() => save(join(root, 'status.json'), {schema: 'jayt-cloud-feed-jobs-v1', checked_at: new Date(now).toISOString(), jobs: {...jobs}, status: 'RUNNING'}));
  await checkpoint;
  const log = {...(diagnostic ?? {}),
   ...(result?.error_code && /^[A-Z0-9_]{1,100}$/.test(result.error_code) ? {error_code: result.error_code} : {}),
   at: new Date(now).toISOString(), job, ...jobs[job],
   removed: result?.guard?.removed ?? result?.price_check?.held ?? 0,
   ...(/^[A-Z0-9_]{1,100}$/.test(result?.reason ?? '') ? {reason: result.reason} : {})};
  await appendFile(join(root, 'jobs.log'), JSON.stringify(log) + '\n');
  console.log(JSON.stringify(log));
  if (consecutiveFailures === 2) await save(join(root, 'outbox', job + '.json'), {
   item: 'V2-268', job, at: new Date(now).toISOString(), consecutiveFailures,
   message: 'Job lỗi hai lần liên tiếp. Xem artifact, kiểm nguồn và quyền API; không bỏ khóa HELD.'
  });
 };
 const independent = CLOUD_JOBS.filter(job => job !== 'deal-selector');
 if (peakLight) independent.splice(0, independent.length, 'coupon-snapshot', 'price-job', ...independent.filter(job => !['coupon-snapshot', 'price-job'].includes(job)));
 let cursor = 0;
 const workers = await Promise.allSettled(Array.from({length: peakLight ? 1 : concurrency}, async () => {
  while (cursor < independent.length) await run(independent[cursor++]);
 }));
 const rejected = workers.find(result => result.status === 'rejected');
 if (rejected) throw rejected.reason;
 // The selector reads the completed writers' result files and accepted batches.
 await run('deal-selector');
 const result = {schema: 'jayt-cloud-feed-jobs-v1', checked_at: new Date(now).toISOString(), jobs: Object.fromEntries(CLOUD_JOBS.map(job => [job, jobs[job]])),
  status: Object.values(jobs).some(job => job.failed) ? 'HELD' : 'READY'};
 const temporary = join(root, 'status.tmp');
 await save(temporary, result);
 const {rename} = await import('node:fs/promises');
 await rename(temporary, join(root, 'status.json'));
 return result;
}

export async function recordCloudFailure(error, {root = ROOT, now = Date.now()} = {}) {
 await mkdir(join(root, 'results'), {recursive: true});
 const previous = await optional(join(root, 'status.json'));
 const reason = error?.cloudPhase === 'snapshot' ? 'CLOUD_SNAPSHOT_FAILED' :
  error?.cloudPhase === 'collection' ? 'CLOUD_COLLECTION_FAILED' : 'CLOUD_SETUP_FAILED';
 const jobs = {...previous?.jobs};
 for (const job of CLOUD_JOBS) {
  // A failed later attempt must never replace a completed result or its counters.
  if (jobs[job]) continue;
  const existing = await optional(join(root, 'results', job + '.json'));
  if (existing) { jobs[job] = {status: existing.status, failed: !['PUBLISHED', 'READY_OFFLINE', 'SNAPSHOT_WRITTEN'].includes(existing.status), consecutiveFailures: 0}; continue; }
  const result = {status: 'HELD', reason};
  await save(join(root, 'results', job + '.json'), result);
  jobs[job] = {status: 'HELD', failed: true, consecutiveFailures: 1};
 }
 const result = {...previous, schema: 'jayt-cloud-feed-jobs-v1', checked_at: new Date(now).toISOString(),
  jobs, status: 'HELD', reason, last_error: diagnose(error)};
 await save(join(root, 'status.json'), result);
 await appendFile(join(root, 'jobs.log'), JSON.stringify({at: result.checked_at, reason, ...diagnose(error)}) + '\n');
 return result;
}

