import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildGeoIndex} from '../lib/geo-index.mjs';

export {buildGeoIndex};

export function runGeoIndexJob(options = {}) {
  const root = options.root || fileURLToPath(new URL('../', import.meta.url));
  const venues = buildGeoIndex({ root });
  const outDir = join(root, 'data/venues');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'geo-index.json');
  writeFileSync(outPath, JSON.stringify(venues, null, 2) + '\n', 'utf8');
  venues.venues = venues;
  venues.count = venues.length;
  venues.path = outPath;
  return venues;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = runGeoIndexJob();
  console.log(`[geo-index-job] Built ${res.length} venues into ${res.path}`);
}

export default runGeoIndexJob;
