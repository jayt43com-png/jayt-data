import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// FABLE_E #5: stop a workflow at its FIRST step when a required variable is empty, naming it (never printing a value).
export function checkManifest(manifest, job, env) {
 const spec = manifest?.jobs?.[job];
 if (!spec) return {status: 'FAIL', missing: [], optional_missing: [], error: 'JOB_NOT_IN_MANIFEST'};
 const empty = name => typeof env[name] !== 'string' || !env[name].trim();
 return {status: spec.required.some(empty) ? 'FAIL' : 'PASS', missing: spec.required.filter(empty), optional_missing: (spec.optional ?? []).filter(empty)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const job = process.argv[2];
 const result = checkManifest(JSON.parse(await readFile(new URL('../config/secrets-manifest.json', import.meta.url), 'utf8')), job, process.env);
 if (result.status === 'PASS') console.log('Env manifest PASS for ' + job + (result.optional_missing.length ? ' (optional not set: ' + result.optional_missing.join(', ') + ')' : ''));
 else console.error('Env manifest FAIL for ' + job + ': missing required ' + (result.missing.join(', ') || result.error));
 process.exitCode = result.status === 'PASS' ? 0 : 1;
}