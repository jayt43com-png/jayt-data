import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildDailyPicks} from '../lib/daily-picks.mjs';
import {dailyPicksOutbox, reminderOutbox} from '../lib/notification-outbox.mjs';
import {sourceTime} from '../lib/data-window.mjs';

// Local input only, explicit output prefix. No tokens, cron, D1 or sender.
export async function runDailyPicks(inputFile, prefix, {now = Date.now(), channel} = {}) {
 const input = JSON.parse((await readFile(inputFile, 'utf8')).replace(/^\uFEFF/, ''));
 const result = buildDailyPicks(input, {now});
 const outbox = channel ? [...dailyPicksOutbox(result, {channel, now}),
  ...reminderOutbox(input, input.subscriptions ?? [], {channel, now, existing: input.existingOutbox ?? []})] : [];
 await writeFile(prefix + '.json', JSON.stringify(result.page, null, 2) + '\n', 'utf8');
 await writeFile(prefix + '.md', result.markdown, 'utf8');
 await writeFile(prefix + '.outbox.json', JSON.stringify(outbox, null, 2) + '\n', 'utf8');
 return {day: result.page.day, publication: result.page.publication, pending: outbox.length,
  missing: result.diagnostics.missing, rejected: result.diagnostics.rejected.length, sent: 0, databaseWrites: 0};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const [input, prefix, timestamp, channel, ...extra] = process.argv.slice(2);
  if (!input || !prefix || !timestamp || extra.length) throw Error('ARGUMENTS_INVALID');
  console.log(JSON.stringify(await runDailyPicks(input, prefix, {now: sourceTime(timestamp), channel})));
 } catch {
  console.error('Cách dùng: node scripts/daily-picks.mjs <input.json> <tiền-tố-đầu-ra> <giờ-ISO> [telegram|zalo|webpush]');
  process.exitCode = 1;
 }
}
