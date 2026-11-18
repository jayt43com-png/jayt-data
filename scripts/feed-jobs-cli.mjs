import {runFeedJobs} from './feed-jobs.mjs';
import {sourceTime} from '../lib/data-window.mjs';

try {
 const args = process.argv.slice(2), options = {jobs: []}, keys = {'--input': 'inputFile', '--status-file': 'statusFile', '--log-file': 'logFile', '--now': 'now', '--evidence-dir': 'evidenceDir'};
 for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dry-run') { options.dryRun = true; continue; }
  if (args[i] === '--fable') { options.fable = true; continue; }
  if (args[i] === '--fable-execute') { options.dryRun = false; continue; }
  if (args[i] === '--job') { options.jobs.push(args[++i]); continue; }
  const key = keys[args[i]], value = args[++i];
  if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('FEED_JOBS_ARGUMENT_INVALID');
  options[key] = key === 'now' ? sourceTime(value) : value;
 }
 const result = await runFeedJobs(options);
 process.stdout.write(JSON.stringify({mode: result.mode, publication: result.publication, sources: result.sources, buckets: result.buckets, cleanup: result.cleanup}) + '\n');
} catch { process.stderr.write('FEED_JOBS_FAILED\n'); process.exitCode = 1; }
