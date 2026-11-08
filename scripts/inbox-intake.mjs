import {readFile, writeFile, readdir, mkdir, rename, open, unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, join, relative, isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseInboxCsv} from '../lib/importers/inbox-csv.mjs';
import {createChannelAdapter, NOTIFICATION_CHANNELS} from '../lib/notification-outbox.mjs';

const DAY = 86400000;
const folders = {shopee: 'shopee-affiliate', lazada: 'lazaffiliate'};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const dayAt = now => new Date(now + 7 * 3600000).toISOString().slice(0, 10);

// Monday/Thursday, 08:00 Vietnam; a missed run catches up once in the same slot.
export function reminderSlot(now) {
 const local = new Date(now + 7 * 3600000), day = local.getUTCDay();
 let daysBack = day >= 4 ? day - 4 : day >= 1 ? day - 1 : 3;
 let slot = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysBack, 1);
 if (slot > now) slot -= (day === 1 ? 4 : 3) * DAY;
 return slot;
}

export async function loadInboxRecords(file = 'state/inbox/status.json', {optional = true} = {}) {
 try {
  const state = JSON.parse(await readFile(file, 'utf8'));
  if (state.schema !== 'jayt-inbox-v1' || !Array.isArray(state.records)) throw Error('INBOX_STATE_INVALID');
  return state.records;
 } catch (error) { if (optional && error.code === 'ENOENT') return []; throw error; }
}

async function readState(file) {
 try {
  const state = JSON.parse(await readFile(file, 'utf8'));
  if (state.schema !== 'jayt-inbox-v1' || !Array.isArray(state.records) || !state.processed || !state.latestExports || !Array.isArray(state.outbox)) throw Error('INBOX_STATE_INVALID');
  return state;
 } catch (error) {
  if (error.code !== 'ENOENT') throw error;
  return {schema: 'jayt-inbox-v1', records: [], processed: {}, latestExports: {}, outbox: []};
 }
}

async function atomicJson(file, value) {
 const temporary = file + '.tmp';
 await writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
 await rename(temporary, file);
}

export async function runInboxIntake({root = 'state/inbox', dryRun = false, now = Date.now(), channel = 'telegram'} = {}) {
 if (!Number.isFinite(now) || !NOTIFICATION_CHANNELS.includes(channel)) throw Error('INBOX_OPTIONS_INVALID');
 const absolute = resolve(root), within = relative(process.cwd(), absolute);
 if (within === '..' || within.startsWith('..' + '\\') || within.startsWith('../') || isAbsolute(within)) throw Error('INBOX_OUTSIDE_WORKSPACE');
 const stateFile = join(absolute, 'status.json');
 let lock;
 if (!dryRun) {
  await mkdir(absolute, {recursive: true});
  lock = await open(join(absolute, '.intake.lock'), 'wx');
 }
 try {
  const state = await readState(stateFile), files = [], moves = [], rejected = [];
  let added = 0, duplicates = 0;
  const byId = new Map(state.records.map(record => [record.id, record]));
  for (const [platform, folder] of Object.entries(folders)) {
   let names;
   try { names = await readdir(join(absolute, folder), {withFileTypes: true}); }
   catch (error) { if (error.code !== 'ENOENT') throw error; names = []; }
   for (const entry of names.filter(entry => entry.isFile() && /\.csv$/i.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = entry.name, file = join(absolute, folder, name), bytes = await readFile(file);
    const hash = digest(bytes), key = platform + ':' + hash;
    const archiveName = `${folder}-${hash}-${name}`;
    moves.push({file, destination: join(absolute, 'done', archiveName)});
    if (state.processed[key]) { duplicates++; files.push({file: folder + '/' + name, status: 'ALREADY_IMPORTED', newRecords: 0}); continue; }
    let parsed;
    try { parsed = parseInboxCsv(bytes, {platform, source: name, now}); }
    catch (error) { parsed = {records: [], held: [{status: 'HELD', source: name, row: null, reason: error.message}], latestExport: null}; }
    const audit = {file: folder + '/' + name, hash, newRecords: 0, rejected: parsed.held.length,
     encoding: parsed.encoding, bom: parsed.bom, delimiter: parsed.delimiter, version: parsed.version};
    for (const record of parsed.records) {
     const prior = byId.get(record.id);
     if (prior && prior.observedAt >= record.observedAt) {
      parsed.held.push({status: 'HELD', source: name, row: record.source.row, reason: 'DUPLICATE_PRODUCT'}); continue;
     }
     byId.set(record.id, record); added++; audit.newRecords++;
    }
    audit.rejected = parsed.held.length;
    if (parsed.latestExport && (!state.latestExports[platform] || parsed.latestExport > state.latestExports[platform])) state.latestExports[platform] = parsed.latestExport;
    // Include platform and hash: identical filenames must never overwrite another rejection log.
    rejected.push({file: join(absolute, 'rejected', archiveName + '.jsonl'), rows: parsed.held});
    state.processed[key] = {...audit, importedAt: new Date(now).toISOString()}; files.push(audit);
   }
  }
  state.records = [...byId.values()];
  state.updatedAt = new Date(now).toISOString();
  state.channels = Object.fromEntries(Object.keys(folders).map(platform => [platform, {
   latestExport: state.latestExports[platform] ?? null,
   flags: !state.latestExports[platform] || now - Date.parse(state.latestExports[platform]) > 4 * DAY ? ['INBOX_STALE'] : []
  }]));
  state.flags = Object.values(state.channels).some(row => row.flags.length) ? ['INBOX_STALE'] : [];
  const slot = reminderSlot(now), slotId = new Date(slot).toISOString();
  const stale = Object.entries(state.channels).filter(([, row]) => row.flags.length).map(([platform]) => platform);
  if (stale.length) {
   const id = digest('inbox-stale:' + slotId);
   if (!state.outbox.some(row => row.id === id)) state.outbox.push({id, type: 'inbox_stale', channel, status: 'pending',
    day: dayAt(slot), recipient_day_key: null, created_at: new Date(now).toISOString(), expires_at: new Date(slot + 4 * DAY).toISOString(),
    content: {schema: 'jayt-inbox-reminder-v1', recipient: 'Tổng Điều Hành', slot: slotId, platforms: stale,
     message: 'CSV quá 4 ngày hoặc chưa có: tải bản xuất mới từ tài khoản affiliate và thả vào state/inbox.', schedule: 'Thứ hai và thứ năm, 08:00 Asia/Ho_Chi_Minh'}});
  }
  // V2-241 adapter remains a stub. No send invocation, token, SQL or network.
  const adapter = createChannelAdapter(channel);
  state.adapter = {channel: adapter.channel, enabled: adapter.enabled};
  if (!dryRun) {
   await mkdir(join(absolute, 'rejected'), {recursive: true});
   await mkdir(join(absolute, 'done'), {recursive: true});
   for (const log of rejected) await writeFile(log.file, log.rows.map(row => JSON.stringify(row)).join('\n') + (log.rows.length ? '\n' : ''));
   // Commit records/hash/outbox together before archiving; a retry can finish moves without reimporting.
   await atomicJson(stateFile, state);
   for (const move of moves) await rename(move.file, move.destination);
  }
  return {status: state.flags.length ? 'INBOX_STALE' : 'READY_OFFLINE', dryRun, newRecords: added, duplicateFiles: duplicates, files, state};
 } finally {
  if (lock) { await lock.close(); await unlink(join(absolute, '.intake.lock')); }
 }
}

export function argumentsFor(args) {
 const options = {};
 for (let i = 0; i < args.length; i++) {
  const flag = args[i];
  if (flag === '--dry-run' && !options.dryRun) { options.dryRun = true; continue; }
  const key = {'--root': 'root', '--now': 'now', '--channel': 'channel'}[flag], value = args[++i];
  if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('INBOX_ARGUMENT_INVALID');
  options[key] = key === 'now' ? Date.parse(value) : value;
 }
 return options;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runInboxIntake(argumentsFor(process.argv.slice(2)));
  process.stdout.write(JSON.stringify({status: result.status, newRecords: result.newRecords, duplicateFiles: result.duplicateFiles, dryRun: result.dryRun, files: result.files}) + '\n');
 } catch (error) { process.stderr.write('INBOX_INTAKE_FAILED: ' + error.message + '\n'); process.exitCode = 1; }
}
