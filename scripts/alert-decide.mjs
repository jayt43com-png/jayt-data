import {pathToFileURL} from 'node:url';

// V2-274: pure decision for failure alerts. `runs` is newest first, as `gh run list` returns it.
// Cancelled and skipped runs say nothing about health and are ignored.
export function decideAlert(runs, {threshold = 2} = {}) {
 const decisive = runs.filter(run => run.conclusion === 'success' || run.conclusion === 'failure');
 if (!decisive.length) return 'NONE';
 if (decisive[0].conclusion === 'success') return 'CLOSE';
 const streak = decisive.findIndex(run => run.conclusion === 'success');
 const failures = streak === -1 ? decisive.length : streak;
 return failures >= threshold ? 'OPEN' : 'NONE';
}

export const alertTitle = workflow => '[alert] ' + String(workflow).replace(/[\r\n]+/g, ' ').slice(0, 80) + ' lỗi liên tiếp';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 // stdin: JSON array from `gh run list --json conclusion`; stdout: OPEN | CLOSE | NONE
 let input = '';
 for await (const chunk of process.stdin) input += chunk;
 try { console.log(decideAlert(JSON.parse(input))); } catch { console.log('NONE'); }
}
