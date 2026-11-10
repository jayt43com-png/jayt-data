import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// FABLE_E #7/#10: monitoring that needs no chat and no personal machine. Runs in GitHub Actions every 2 hours and
// fails (so alert-failures opens an Issue / Telegram message) when the PUBLISHED snapshot is older than MAX_AGE_HOURS
// or missing. Read-only: one SELECT on D1.
const run = promisify(execFile);
export const MAX_AGE_HOURS = 4;

export function judge({generatedAt, now = Date.now(), maxAgeHours = MAX_AGE_HOURS, tableExists = true}) {
 if (!tableExists) return {status: 'FAIL', code: 'SNAPSHOT_TABLE_MISSING', age_hours: null};
 const time = typeof generatedAt === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(generatedAt) ? Date.parse(generatedAt) : NaN;
 if (!Number.isFinite(time)) return {status: 'FAIL', code: 'SNAPSHOT_MISSING', age_hours: null};
 if (time > now + 5 * 60000) return {status: 'FAIL', code: 'SNAPSHOT_FROM_FUTURE', age_hours: null};
 const age = Math.max(0, (now - time) / 3600000);
 return {status: age <= maxAgeHours ? 'PASS' : 'FAIL', code: age <= maxAgeHours ? 'FRESH' : 'SNAPSHOT_STALE', age_hours: Math.round(age * 100) / 100, generated_at: new Date(time).toISOString()};
}

async function d1(sql) {
 const {stdout} = await run('npx', ['--yes', 'wrangler@' + (process.env.WRANGLER_VERSION || '4.20.0'), 'd1', 'execute', 'jayt-data', '--remote', '--json',
  '--config', 'wrangler.toml', '--command', sql], {maxBuffer: 4e6});
 return JSON.parse(stdout)?.[0]?.results ?? [];
}

async function live() {
 const tables = await d1("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'site_snapshot_current'");
 if (!tables.length) return judge({tableExists: false});
 const rows = await d1('SELECT generated_at FROM site_snapshot_current WHERE id = 1');
 return judge({generatedAt: rows[0]?.generated_at});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 let result;
 try { result = process.argv[2] === '--live' ? await live() : (() => { throw Error('MODE_REQUIRED'); })(); }
 catch (error) { result = {status: 'FAIL', code: 'FRESHNESS_CHECK_ERROR', age_hours: null, error: String(error?.message ?? error).split('\n')[0].replace(/(?:bearer|token)\s+\S+/ig, '***').slice(0, 160)}; }
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/freshness.json', JSON.stringify({schema: 'jayt-freshness-v1', at: new Date().toISOString(), max_age_hours: MAX_AGE_HOURS, ...result}, null, 1) + '\n');
 console.log('Freshness', result.status, result.code, result.age_hours ?? '', result.error ?? '');
 process.exitCode = result.status === 'PASS' ? 0 : 1;
}