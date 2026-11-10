import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {visitor48h} from '../lib/visitor48h.mjs';
import {visitor48hSample, sampleDayStart} from '../fixtures/visitor-48h.sample.mjs';

export async function runVisitor48h({
 snapshotFile = 'src/site-snapshot.json',
 outputFile = 'state/out/visitor-48h-live.json',
 dayStart = sampleDayStart,
 useSample = false
} = {}) {
 let snapshot = {};
 if (useSample) {
  snapshot = visitor48hSample();
 } else {
  try {
   const content = await readFile(resolve(snapshotFile), 'utf8');
   snapshot = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
   snapshot = {};
  }
 }

 const result = visitor48h(dayStart, snapshot);

 if (outputFile) {
  const fullPath = resolve(outputFile);
  await mkdir(dirname(fullPath), {recursive: true});
  await writeFile(fullPath, JSON.stringify(result, null, 1) + '\n');
 }

 return result;
}

export async function buildStaticVisitor48hMilestones() {
 // 1. Live snapshot (0/8 slots on current unverified data)
 const liveResult = await runVisitor48h({
  snapshotFile: 'src/site-snapshot.json',
  outputFile: 'state/out/visitor-48h-live.json',
  dayStart: sampleDayStart,
  useSample: false
 });

 // 2. Milestone Sample 1 (2026-11-10 -> 6/8 slots filled)
 const sample1Result = await runVisitor48h({
  outputFile: 'state/out/visitor-48h-sample1.json',
  dayStart: sampleDayStart,
  useSample: true
 });

 // 3. Milestone Sample 2 (2026-11-14 -> 6/8 slots filled)
 const sample2Result = await runVisitor48h({
  outputFile: 'state/out/visitor-48h-sample2.json',
  dayStart: '2026-11-14',
  useSample: true
 });

 return {liveResult, sample1Result, sample2Result};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const {liveResult, sample1Result} = await buildStaticVisitor48hMilestones();
  console.log(`Live filled: ${liveResult.totalSlotsFilled}/8 slots; Sample filled: ${sample1Result.totalSlotsFilled}/8 slots`);
 } catch (error) {
  console.error('VISITOR_48H_BUILD_FAILED', error);
  process.exitCode = 1;
 }
}
