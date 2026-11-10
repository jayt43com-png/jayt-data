// Shared live command boundary; the CLI retains its failure recording and exit code.
// Inject the runner so this boundary never imports the CLI that is awaiting it.
export async function runLiveCommand(options, runLive) {
 const result = await runLive(options);
 console.log('Cloud feed status:', result.status, 'snapshot:', result.publication, result.reason ?? '');
 return result;
}
