// CDX-08 is offline only. There is deliberately no fallback to global fetch.
import {freshTime} from './importers/shopee-csv-importer.mjs';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export function fixtureHttp(responses) {
 return {fixtureOnly: true, async get(url) {
  if (!Object.hasOwn(responses, url)) throw Error('FIXTURE_RESPONSE_MISSING');
  return structuredClone(responses[url]);
 }};
}

export async function readFixtureJson(http, url, now) {
 if (http?.fixtureOnly !== true || typeof http.get !== 'function') throw Error('MOCK_HTTP_REQUIRED');
 const response = await http.get(url, {method: 'GET', redirect: 'manual'});
 if (response?.status !== 200) throw Error('SOURCE_HTTP_INVALID');
 if (!/^application\/json(?:\s*;|$)/i.test(response.headers?.['content-type'] || '')) throw Error('SOURCE_CONTENT_TYPE_INVALID');
 const observed_at = freshTime(response.observed_at, now);
 if (!observed_at) throw Error('SOURCE_TIME_INVALID');
 const body = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
 if (typeof body !== 'string' || Buffer.byteLength(body) > 4 * 1024 * 1024) throw Error('SOURCE_BODY_INVALID');
 return {data: JSON.parse(body), observed_at};
}

export const plain = value => typeof value === 'string' ? value
 .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
 .replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim() : '';

export function offlineResult(job, records, held) {
 return {job, status: records.length ? 'READY_OFFLINE' : 'HELD', publication: 'HELD_FIXTURE',
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED', writes: 0, records, held};
}

// The command line can replay only a local fixture bundle, never a live URL.
export async function fixtureCli(moduleUrl, run, args = process.argv.slice(2)) {
 if (!process.argv[1] || moduleUrl !== pathToFileURL(process.argv[1]).href) return;
 try {
  if (args.length !== 2 || args[0] !== '--fixture') throw Error('FIXTURE_ARGUMENT_REQUIRED');
  const input = JSON.parse((await readFile(args[1], 'utf8')).replace(/^\uFEFF/, ''));
  if (input.fixtureOnly !== true || typeof input.now !== 'string') throw Error('FIXTURE_BUNDLE_INVALID');
  const result = await run({...input, now: Date.parse(input.now), http: fixtureHttp(input.responses)});
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.status === 'HELD' ? 2 : 0;
 } catch { process.stderr.write('OFFLINE_FIXTURE_JOB_FAILED\n'); process.exitCode = 1; }
}
