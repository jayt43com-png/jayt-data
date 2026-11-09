import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

// V2-274 backup helpers. No network, no D1: they work on exported files only.

// Newest `keep` backup releases stay; everything else named backup-* is deleted.
export function pickDeletions(releases, keep = 8) {
 const backups = releases.filter(release => /^backup-\d{4}-\d{2}-\d{2}(?:-\d+)?$/.test(release.tagName))
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.tagName < b.tagName ? 1 : -1));
 return backups.slice(keep).map(release => release.tagName);
}

// Loads a `wrangler d1 export` SQL file into a throw-away in-memory SQLite and
// compares what it finds with what the dump itself declares.
export function restoreCheck(sql, {minTables = 1} = {}) {
 const declared = [...sql.matchAll(/^CREATE TABLE (?:IF NOT EXISTS )?["`]?([A-Za-z0-9_]+)["`]?/gim)].map(match => match[1]);
 const inserts = new Map();
 for (const match of sql.matchAll(/^INSERT INTO ["`]?([A-Za-z0-9_]+)["`]?/gim)) inserts.set(match[1], (inserts.get(match[1]) ?? 0) + 1);
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(sql);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(row => row.name);
  const missing = declared.filter(name => !tables.includes(name));
  const mismatched = [];
  const counts = {};
  for (const name of tables) {
   counts[name] = db.prepare('SELECT COUNT(*) AS n FROM "' + name.replaceAll('"', '""') + '"').get().n;
   // One INSERT statement per row is how D1 exports rows; a lower count means lost data.
   if (inserts.has(name) && counts[name] < inserts.get(name)) mismatched.push(name);
  }
  const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
  const ok = declared.length >= minTables && !missing.length && !mismatched.length && integrity === 'ok';
  return {status: ok ? 'PASS' : 'FAIL', tables: tables.length, declared: declared.length, missing, mismatched, counts, integrity};
 } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const [mode, file, out] = process.argv.slice(2);
 try {
  if (mode !== 'restore-check' || !file) throw Error('ARGUMENTS_INVALID');
  const result = restoreCheck(await readFile(file, 'utf8'));
  if (out) await writeFile(out, JSON.stringify({schema: 'jayt-restore-check-v1', ...result}, null, 1) + '\n');
  console.log('Restore check', result.status, JSON.stringify({tables: result.tables, rows: Object.values(result.counts).reduce((a, b) => a + b, 0)}));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
 } catch {
  console.error('Restore check FAIL: dump could not be loaded');
  process.exitCode = 1;
 }
}
