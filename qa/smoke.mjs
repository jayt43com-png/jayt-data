import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {loadTools, runGate, printReport, defaultConfigPath} from './studio-gate.mjs';

export async function main(args = process.argv.slice(2), env = process.env) {
 const allowMinor = args.includes('--allow-minor');
 const rest = args.filter(arg => arg !== '--allow-minor');
 if (rest.length > 1 || rest.some(arg => arg.startsWith('--'))) throw Error('Cách chạy: node qa/smoke.mjs [URL] [--allow-minor]');
 const baseUrl = rest[0] || env.JAYT_PREVIEW_URL;
 if (!baseUrl) throw Error('NEEDS_DATA: cần URL bản xem thử qua JAYT_PREVIEW_URL hoặc đối số URL.');
 const config = JSON.parse(await readFile(env.JAYT_GATE_CONFIG || defaultConfigPath, 'utf8'));
 const report = await runGate({baseUrl, config, allowMinor, tools: await loadTools(env)});
 printReport(report);
 return report.status === 'FAIL' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 main().then(code => { process.exitCode = code; }).catch(error => {
  console.error('STUDIO_GATE FAIL: ' + error.message);
  process.exitCode = 1;
 });
}
