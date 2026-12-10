import {readFile, writeFile, mkdir, rename, copyFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {d1Client} from './price-feed-job.mjs';
import {trafficDay, trafficSnapshot} from '../lib/traffic.mjs';

export async function runTrafficSnapshot({query, now = Date.now(), outputFile = 'state/out/traffic-snapshot.json'} = {}) {
 const control = (await query('SELECT enabled, started_at, rows_used FROM traffic_control WHERE id = 1')).results[0];
 if (control?.enabled !== 1 || !Number.isSafeInteger(control.rows_used) || control.rows_used < 0 || control.rows_used > 1000000) throw Error('TRAFFIC_NOT_COLLECTING');
 const oldest = trafficDay(now - 34 * 86400000);
 await query('DELETE FROM traffic_daily WHERE day < ?', [oldest]);
 // Bound all D1 rows, not only this feature. Never delete another pipeline's data.
 const tables = (await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'")).results;
 let total = 0;
 // 11/12 M1: COUNT(*) moi bang moi gio doc ~930.000 dong/ngay (deal_feed, deal_history, prices...). Chi dem day du luc 00h UTC; gio khac dung so lan dem truoc (<= 26 gio).
 let prev = null; try { prev = JSON.parse(await readFile(outputFile, 'utf8')); } catch {}
 const prevRows = prev?.storage?.databaseRows, prevAt = Date.parse(prev?.storage?.countedAt || '');
 const reuse = process.env.JAYT_TRAFFIC_COUNT_DAILY === '1' && new Date(now).getUTCHours() !== 0 && Number.isSafeInteger(prevRows) && now - prevAt < 26 * 3600000;
 if (reuse) total = prevRows;
 for (const {name} of reuse ? [] : tables) {
  if (!/^[a-zA-Z0-9_]+$/.test(name)) throw Error('TRAFFIC_TABLE_NAME_INVALID');
  const count = (await query(`SELECT COUNT(*) AS n FROM "${name}"`)).results[0]?.n;
  if (!Number.isSafeInteger(count) || count < 0) throw Error('D1_ROW_COUNT_INVALID');
  total += count;
 }
 if (total >= 3500000) throw Error('D1_ROW_BUDGET_EXCEEDED');
 const rows = [];
 let cursor = ['', '', '', '', '', ''];
 for (;;) {
  const page = (await query(`SELECT day, kind, platform, item, source, device, total FROM traffic_daily
   WHERE day >= ? AND (day, kind, platform, item, source, device) > (?, ?, ?, ?, ?, ?)
   ORDER BY day, kind, platform, item, source, device LIMIT 2000`, [oldest, ...cursor])).results;
  rows.push(...page);
  if (page.length < 2000) break;
  const last = page.at(-1); cursor = ['day', 'kind', 'platform', 'item', 'source', 'device'].map(key => last[key]);
 }
 const snapshot = trafficSnapshot(rows, {now, startedAt: control.started_at});
 snapshot.storage = {databaseRows: total, countedAt: reuse ? prev.storage.countedAt : new Date(now).toISOString(), analyticsRows: rows.length, analyticsLimit: 1000000, databaseLimit: 3500000};
 // A failed read/gate never overwrites the last accepted file. Keep one local
 // previous version as well; Actions caches both for recovery across runs.
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile + '.tmp', JSON.stringify(snapshot) + '\n');
 try { await copyFile(outputFile, outputFile + '.previous'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 await rename(outputFile + '.tmp', outputFile);
 return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const config = await readFile('wrangler.toml', 'utf8');
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1],
   CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN});
  await runTrafficSnapshot({query});
 } catch { console.error('TRAFFIC_SNAPSHOT_HELD'); process.exitCode = 1; }
}
