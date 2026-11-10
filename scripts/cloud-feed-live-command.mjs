import {runLive} from './cloud-feed-jobs.mjs';

// Shared live command boundary; the CLI retains its failure recording and exit code.
export async function runLiveCommand(options) {
 const result = await runLive(options);
 console.log('Cloud feed status:', result.status, 'snapshot:', result.publication, result.reason ?? '');
 return result;
}
