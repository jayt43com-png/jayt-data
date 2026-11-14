import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

// Freshness alarm for the deal shelf: the newest checked_at among deals must be <= 6 hours old.
// Reads only the local snapshot file (no D1). Exit 2 = stale (feed-jobs writes a NEEDS line).
export const MAX_AGE_HOURS = 6;
export function dealFreshness(snapshot, {now = Date.now(), maxAgeHours = MAX_AGE_HOURS} = {}) {
 const items = snapshot?.shelves?.find(shelf => shelf.id === 'deals')?.items ?? [];
 const times = items.map(item => Date.parse(item.source?.checkedAt)).filter(Number.isFinite);
 const newest = times.length ? Math.max(...times) : null, oldest = times.length ? Math.min(...times) : null;
 const ageHours = newest === null ? null : Math.round((now - newest) / 360000) / 10;
 const withImage = items.filter(item => item.image && item.media?.src).length;
 const under500k = items.filter(item => Number.isFinite(item.priceVnd) && item.priceVnd <= 500000).length;
 return {status: newest === null ? 'EMPTY' : ageHours > maxAgeHours ? 'STALE' : 'FRESH', maxAgeHours, deals: items.length, withImage, under500k,
  newestCheckedAt: newest === null ? null : new Date(newest).toISOString(), oldestCheckedAt: oldest === null ? null : new Date(oldest).toISOString(), ageHours,
  snapshotGeneratedAt: snapshot?.generatedAt ?? null, checkedAt: new Date(now).toISOString()};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const snapshot = JSON.parse((await readFile('state/cloud/site-snapshot.json', 'utf8')).replace(/^﻿/, ''));
  const report = dealFreshness(snapshot);
  await mkdir(dirname('state/out/deal-freshness.json'), {recursive: true});
  await writeFile('state/out/deal-freshness.json', JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify(report));
  if (report.status !== 'FRESH') process.exitCode = 2;
 } catch (error) { console.error('DEAL_FRESHNESS_FAILED', error.message); process.exitCode = 1; }
}
