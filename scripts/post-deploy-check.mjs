import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const run = promisify(execFile);
const HOME = 'https://jayt43.com/';
const MAX_AGE_MS = 12 * 60000; // cron runs every 5 minutes

// jayt-health has no HTTP route (it answers 404 by design), so liveness means:
// the public site answers 200 AND the Worker cron wrote a fresh health_state row.
export function judge({homeStatus, rows, now}) {
 const row = rows?.find(item => item.monitor === 'jayt43.com');
 const checked = row?.checked_at ? Date.parse(row.checked_at) : NaN;
 const cronFresh = Number.isFinite(checked) && checked <= now + 60000 && now - checked <= MAX_AGE_MS;
 const checks = [
  {id: 'site_home_200', ok: homeStatus === 200},
  {id: 'health_cron_fresh', ok: cronFresh}
 ];
 return {status: checks.every(check => check.ok) ? 'PASS' : 'FAIL', checks,
  health_signature: row ? (row.signature ?? null) : null, checked_at: row?.checked_at ?? null};
}

async function live() {
 const response = await fetch(HOME, {redirect: 'manual', signal: AbortSignal.timeout(10000)});
 const {stdout} = await run('npx', ['--yes', 'wrangler@' + (process.env.WRANGLER_VERSION || '4.20.0'), 'd1', 'execute', 'jayt-data',
  '--remote', '--json', '--config', 'wrangler.health.toml', '--command', 'SELECT monitor, signature, checked_at FROM health_state'], {maxBuffer: 4e6});
 const rows = JSON.parse(stdout)?.[0]?.results ?? [];
 // Keep the observed facts in the result: a bare false is undiagnosable from the cloud log.
 const result = judge({homeStatus: response.status, rows, now: Date.now()});
 return {...result, observed: {home_status: response.status, home_location: response.headers.get('location') ?? null, health_rows: rows.length}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try { result = process.argv[2] === '--live' ? await live() : (() => { throw Error('MODE_REQUIRED'); })(); }
 catch (error) { result = {status: 'FAIL', checks: [{id: 'post_deploy_check', ok: false}], observed: {error: String(error?.message ?? error).split('\n')[0].replace(/(?:bearer|token)\s+\S+/ig, '***').slice(0, 200)}}; }
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/post-deploy.json', JSON.stringify({schema: 'jayt-post-deploy-v1', at: new Date().toISOString(), ...result}, null, 1) + '\n');
 console.log('Post-deploy', result.status, result.checks.map(check => check.id + '=' + check.ok).join(' '), JSON.stringify(result.observed ?? {}));
 process.exitCode = result.status === 'PASS' ? 0 : 1;
}
