// Da Nang events job (local files only): state/inbox/events/latest.json -> newest posts file -> event windows extracted from the text ->
// state/out/venue-events.json {events, dropped, per_week}. No network, no D1. The display gate downstream shows name + date + source link only (no content licence).
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {eventsFromPosts} from '../lib/venue-events.mjs';

export async function runVenueEventsJob({inboxDir = 'state/inbox/events', outFile = 'state/out/venue-events.json', now = Date.now()} = {}) {
 let report;
 try {
  const latest = JSON.parse((await readFile(join(inboxDir, 'latest.json'), 'utf8')).replace(/^\uFEFF/, ''));
  const file = JSON.parse((await readFile(join(inboxDir, latest.file), 'utf8')).replace(/^\uFEFF/, ''));
  const out = eventsFromPosts(file.posts, {now});
  report = {schema: 'jayt-venue-events-v1', as_of: new Date(now).toISOString(), source: file.source, readAt: file.readAt, rights: file.rights, ...out, status: out.kept ? 'READY' : 'NEEDS_DATA'};
 } catch (error) {
  report = {schema: 'jayt-venue-events-v1', as_of: new Date(now).toISOString(), events: [], dropped: {}, kept: 0, input: 0, per_week: {}, status: 'NEEDS_DATA', reason: 'VENUE_EVENTS_INBOX_MISSING_OR_INVALID'};
 }
 await mkdir(dirname(outFile), {recursive: true});
 await writeFile(outFile, JSON.stringify(report, null, 1) + '\n');
 return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const r = await runVenueEventsJob();
 console.log(JSON.stringify({status: r.status, input: r.input, kept: r.kept, dropped: r.dropped, per_week: r.per_week}));
 if (r.status !== 'READY') process.exitCode = 2;
}