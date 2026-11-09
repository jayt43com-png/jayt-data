import {readFile, mkdir, writeFile, appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {pagesGates} from './pages-gates.mjs';
import {notify} from './notify-telegram.mjs';

const need = (ok, code) => { if (!ok) throw Error(code); };
const sha = deployment => deployment?.deployment_trigger?.metadata?.commit_hash;
const valid = deployment => typeof deployment?.id === 'string' && /^[a-zA-Z0-9-]+$/.test(deployment.id) &&
 /^[a-f0-9]{40}$/i.test(sha(deployment) ?? '') && deployment.environment === 'production' && deployment.latest_stage?.status === 'success';
const pass = checks => checks?.smoke === 'PASS' && checks?.purchase === 'PASS';

export function cloudflare(env, fetchImpl = globalThis.fetch) {
 need(/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID ?? '') && env.CLOUDFLARE_API_TOKEN, 'CLOUDFLARE_CONFIG_MISSING');
 return async (project, suffix = '', method = 'GET') => {
  need(/^jayt-[a-z0-9-]+$/.test(project), 'PROJECT_INVALID');
  const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/${project}${suffix}`, {
   method, redirect: 'error', signal: AbortSignal.timeout(10000), headers: {Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN}
  });
  need(response.ok, 'CLOUDFLARE_HTTP_FAILED');
  const body = await response.json(); need(body.success === true, 'CLOUDFLARE_API_FAILED');
  return body.result;
 };
}

// The preview project has its own production alias: the same Pages rollback API
// is exercised there, without touching the jayt-studio project or jayt43.com.
export async function guardPages({project, deploymentId, expectedSha, previousDeploymentId, previousSha, drill = false, api, gates = pagesGates,
 now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), record = async () => {}, telegram = notify}) {
 need(project === (drill ? 'jayt-studio-preview' : 'jayt-studio'), 'PROJECT_MODE_FORBIDDEN');
 need(/^[a-f0-9]{40}$/i.test(expectedSha ?? '') && /^[a-zA-Z0-9-]+$/.test(deploymentId ?? ''), 'DEPLOYMENT_IDENTITY_REQUIRED');
 const started = now(), state = {schema: 'jayt-pages-rollback-v1', mode: drill ? 'PREVIEW_DRILL' : 'PRODUCTION',
  project, status: 'CHECKING', startedAt: new Date(started).toISOString(), deploymentId,
  beforeSha: expectedSha, afterSha: null, previousSha: null, rollbackId: null, checks: null, recovery: null};
 try {
  const info = await api(project), current = info.canonical_deployment;
  need(valid(current) && current.id === deploymentId && sha(current) === expectedSha, 'DEPLOYMENT_SUPERSEDED_OR_INVALID');
  const base = drill ? 'https://jayt-studio-preview.pages.dev' : 'https://jayt43.com';
  // Capture these BEFORE deploying. Sorting build history can select a version
  // that was already rolled back for being broken, rather than the serving one.
  need(/^[a-zA-Z0-9-]+$/.test(previousDeploymentId ?? '') && /^[a-f0-9]{40}$/i.test(previousSha ?? ''), 'PREVIOUS_DEPLOYMENT_MISSING');
  const previous = await api(project, `/deployments/${previousDeploymentId}`);
  need(valid(previous) && previous.id === previousDeploymentId && previous.id !== current.id && sha(previous) === previousSha &&
   Date.parse(previous.created_on) < Date.parse(current.created_on), 'PREVIOUS_DEPLOYMENT_INVALID');
  state.previousSha = sha(previous); state.rollbackId = previous.id;
  await record(state);
  need(now() - started < 30000, 'BASELINE_LOOKUP_TOO_SLOW');
  try { state.checks = await gates(base); }
  catch { state.checks = {smoke: 'FAIL', purchase: 'FAIL'}; }
  if (drill) { need(pass(state.checks), 'DRILL_BASELINE_FAILED'); state.checks = {...state.checks, purchase: 'FAIL', injected: true}; }
  if (pass(state.checks)) { state.status = 'PASS'; state.afterSha = expectedSha; }
  else {
   // Re-read immediately before mutation; a newer deployment must never be undone.
   const latest = (await api(project)).canonical_deployment;
   need(latest?.id === current.id && sha(latest) === expectedSha, 'DEPLOYMENT_SUPERSEDED');
   state.status = 'ROLLING_BACK'; await record(state);
   await api(project, `/deployments/${previous.id}/rollback`, 'POST');
   const deadline = started + 120000;
   let recovered = false;
   while (now() < deadline) {
    const active = (await api(project)).canonical_deployment;
    if (active?.id === previous.id && sha(active) === sha(previous)) { recovered = true; state.afterSha = sha(active); break; }
    need(active?.id === current.id, 'RECOVERY_SUPERSEDED');
    await sleep(2000);
   }
   need(recovered, 'ROLLBACK_NOT_CONFIRMED');
   state.recovery = await gates(base);
   need(pass(state.recovery), 'RECOVERY_GATE_FAILED');
   state.status = 'ROLLED_BACK';
  }
 } catch (error) {
  state.status = 'FAILED';
  state.reason = /^[A-Z_]+$/.test(error.message ?? '') ? error.message : 'UNEXPECTED_FAILURE';
 }
 state.finishedAt = new Date(now()).toISOString(); state.elapsedMs = now() - started;
 if (state.status === 'ROLLED_BACK' && state.elapsedMs >= 180000) { state.status = 'FAILED'; state.reason = 'ROLLBACK_OVER_THREE_MINUTES'; }
 await record(state);
 if (state.status !== 'PASS') {
  const prefix = drill ? 'JayT DIỄN TẬP' : 'JayT';
  const message = `${prefix}: ${state.status === 'ROLLED_BACK' ? 'đã quay lại bản trước' : 'quay lại bản trước LỖI'} · đường mua ${state.checks?.purchase ?? 'CHƯA KIỂM'}, smoke ${state.checks?.smoke ?? 'CHƯA KIỂM'} · SHA ${state.beforeSha} → ${state.afterSha ?? 'chưa xác nhận'} · ${Math.ceil(state.elapsedMs / 1000)} giây${state.reason ? ' · ' + state.reason : ''}`;
  state.telegram = (await telegram(message)).status;
  await record(state);
 }
 return state;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const env = process.env, api = cloudflare(env);
  if (process.argv.includes('--capture')) {
   const previous = (await api('jayt-studio')).canonical_deployment;
   need(valid(previous) && env.GITHUB_OUTPUT, 'PREVIOUS_DEPLOYMENT_INVALID');
   await appendFile(env.GITHUB_OUTPUT, `previous_deployment_id=${previous.id}\nprevious_sha=${sha(previous)}\n`);
   process.exit(0);
  }
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  const drill = env.PAGES_DRILL === 'true';
  const project = drill ? 'jayt-studio-preview' : 'jayt-studio';
  if (!drill && env.GITHUB_EVENT_NAME === 'deployment_status') {
   need(event.deployment_status?.state === 'success' && /^(production|Production)$/.test(event.deployment?.environment ?? '') &&
    event.deployment?.ref === env.GITHUB_DEFAULT_BRANCH && event.deployment?.production_environment !== false, 'DEPLOYMENT_EVENT_FORBIDDEN');
  }
  const deploymentId = env.PAGES_DEPLOYMENT_ID || event.deployment?.payload?.cloudflare_deployment_id ||
   (!drill && env.GITHUB_EVENT_NAME === 'deployment_status' ? (await api(project)).canonical_deployment?.id : undefined);
  const expectedSha = env.PAGES_EXPECTED_SHA || event.deployment?.sha;
  const previousDeploymentId = env.PAGES_PREVIOUS_DEPLOYMENT_ID || event.deployment?.payload?.previous_deployment_id;
  const previousSha = env.PAGES_PREVIOUS_SHA || event.deployment?.payload?.previous_sha;
  await mkdir('state/cloud-deploy/pages', {recursive: true});
  const record = async state => {
   await writeFile('state/cloud-deploy/pages/pages-rollback.json', JSON.stringify(state, null, 1) + '\n');
   if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `${state.mode}: ${state.status} · SHA ${state.beforeSha} → ${state.afterSha ?? 'chưa xác nhận'}\n`);
  };
  const state = await guardPages({project, deploymentId, expectedSha, previousDeploymentId, previousSha, drill, api, record});
  console.log('Pages guard:', state.status, 'Telegram:', state.telegram ?? 'NOT_NEEDED');
  process.exitCode = state.status === 'PASS' || (drill && state.status === 'ROLLED_BACK' && state.telegram === 'SENT') ? 0 : 1;
 } catch { console.error('Pages guard: CONFIG_OR_EVENT_FAILED'); process.exitCode = 1; }
}
