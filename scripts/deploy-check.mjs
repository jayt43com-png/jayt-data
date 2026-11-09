import {readFile, writeFile, mkdir, access} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// V2-271: offline pre-deploy gate. No network, no keys, no deploy.
const CONFIGS = [
 {file: 'wrangler.toml', name: 'jayt-data', crons: ['0 23 * * *', '0 11 * * *']},
 {file: 'wrangler.health.toml', name: 'jayt-health', crons: ['*/5 * * * *']}
];

const need = (condition, code) => { if (!condition) throw Error(code); };
const value = (text, key) => text.match(new RegExp('^' + key + '\\s*=\\s*"([^"]*)"', 'm'))?.[1] ?? null;

export function parseWrangler(text) {
 const crons = text.match(/^crons\s*=\s*\[([^\]]*)\]/m)?.[1].match(/"([^"]+)"/g)?.map(item => item.slice(1, -1)) ?? [];
 const ids = [...text.matchAll(/database_id\s*=\s*"([^"]+)"/g)].map(match => match[1]);
 return {name: value(text, 'name'), main: value(text, 'main'), crons, databaseIds: ids,
  hasD1Binding: /binding\s*=\s*"JAYT_DATA_DB"/.test(text)};
}

// Patterns for real credentials, not for the names of secrets.
const SECRET_PATTERNS = [/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/, /\bcfut_[A-Za-z0-9]{20,}/, /\bcfat_[A-Za-z0-9]{20,}/,
 /\bghp_[A-Za-z0-9]{30,}/, /\bgithub_pat_[A-Za-z0-9_]{30,}/, /(?:api[_-]?token|secret|password)\s*[:=]\s*['"][A-Za-z0-9_\-]{24,}['"]/i];

export function secretFindings(text) {
 return SECRET_PATTERNS.filter(pattern => pattern.test(text)).length;
}

export async function checkDeploy({root = '.', files = []} = {}) {
 const report = {schema: 'jayt-deploy-check-v1', workers: [], scannedFiles: 0, secretFindings: 0, network: 'FORBIDDEN', deploys: 0};
 for (const config of CONFIGS) {
  const parsed = parseWrangler(await readFile(root + '/' + config.file, 'utf8'));
  need(parsed.name === config.name, 'WORKER_NAME_CHANGED:' + config.file);
  need(parsed.main && await access(root + '/' + parsed.main).then(() => true, () => false), 'WORKER_ENTRY_MISSING:' + config.file);
  need(JSON.stringify(parsed.crons) === JSON.stringify(config.crons), 'CRON_CHANGED:' + config.file);
  need(parsed.hasD1Binding && parsed.databaseIds.length === 1, 'D1_BINDING_INVALID:' + config.file);
  const module = (await import(pathToFileURL(root + '/' + parsed.main).href)).default;
  need(typeof module?.scheduled === 'function', 'SCHEDULED_HANDLER_MISSING:' + config.file);
  report.workers.push({name: parsed.name, main: parsed.main, crons: parsed.crons, scheduled: true});
 }
 const scan = ['wrangler.toml', 'wrangler.health.toml', ...files];
 for (const file of scan) {
  report.scannedFiles++;
  report.secretFindings += secretFindings(await readFile(root + '/' + file, 'utf8'));
 }
 need(report.secretFindings === 0, 'SECRET_IN_SOURCE');
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const extra = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
  const report = await checkDeploy({files: extra});
  await mkdir('state/cloud-deploy', {recursive: true});
  await writeFile('state/cloud-deploy/dry-run.json', JSON.stringify({...report, status: 'PASS'}, null, 1) + '\n');
  console.log('Deploy check PASS:', report.workers.map(worker => worker.name + ' [' + worker.crons.join(' | ') + ']').join('; '));
 } catch (error) {
  console.error('Deploy check FAIL:', /^[A-Z_:.a-z-]+$/.test(error?.message || '') ? error.message : 'UNEXPECTED');
  process.exitCode = 1;
 }
}
