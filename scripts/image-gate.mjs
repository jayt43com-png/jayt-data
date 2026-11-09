import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {gateFeedImages} from '../lib/feed-image-gate.mjs';
import {gateAutoImages} from '../lib/image-auto-gate.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const [selectionFile, inputFile] = process.argv.slice(2);
  if (!selectionFile || !inputFile || process.argv.length !== 4) throw Error('IMAGE_GATE_ARGUMENT_INVALID');
  const selection = JSON.parse(await readFile(selectionFile, 'utf8')), input = JSON.parse(await readFile(inputFile, 'utf8'));
  const auto = input.schema === 'jayt-image-harvest-v1';
  const terms = auto ? undefined : await readFile('state/out/campaign-image-terms.json', 'utf8').then(JSON.parse).catch(() => null);
  const result = (auto ? gateAutoImages : gateFeedImages)(selection.registry ?? selection, input, {terms});
  process.stdout.write(JSON.stringify(result) + '\n');
  if (result.status !== 'PASS') process.exitCode = 2;
 } catch { process.stderr.write('IMAGE_GATE_FAILED\n'); process.exitCode = 1; }
}
