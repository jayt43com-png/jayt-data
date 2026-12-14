import {assertSnapshotSize} from '../lib/snapshot-size-budget.mjs';
import {assertSnapshotWrite, giuSanHut} from '../lib/snapshot-write-gate.mjs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, realpathSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {delimiter, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import {ghiPhu, donPhu} from '../lib/goi-phu.mjs';
import {HARD_PAYLOAD_BYTES} from '../lib/snapshot-regression-gate.mjs';

const DEFAULT_SNAPSHOT = 'state/cloud/site-snapshot.json';
const DEFAULT_WRANGLER_TOML = 'wrangler.toml';
const DEFAULT_TABLE = 'site_snapshot_current';
const TABLE_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function parsePublishArgs(argv = process.argv.slice(2)) {
 const out = {
  snapshotFile: DEFAULT_SNAPSHOT,
  database: '',
  wranglerConfig: DEFAULT_WRANGLER_TOML,
  table: DEFAULT_TABLE,
  rowId: 1,
  dryRun: false,
  skipSchemaProbe: false,
  requireEnvelope: false,
  transport: 'wrangler'
 };
 for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  const next = () => {
   if (i + 1 >= argv.length) throw new Error(`PUBLISH_ARG_MISSING_VALUE:${arg}`);
   i += 1;
   return argv[i];
  };
  if (arg === '--snapshot') out.snapshotFile = next();
  else if (arg === '--database') out.database = next();
  else if (arg === '--wrangler-config') out.wranglerConfig = next();
  else if (arg === '--table') out.table = next();
  else if (arg === '--row-id') {
   const parsed = Number(next());
   if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error('PUBLISH_INVALID_ROW_ID');
   out.rowId = parsed;
  } else if (arg === '--dry-run') out.dryRun = true;
  else if (arg === '--skip-schema-probe') out.skipSchemaProbe = true;
  else if (arg === '--require-envelope') out.requireEnvelope = true;
  else if (arg === '--transport') {
   const mode = next();
   if (mode !== 'wrangler' && mode !== 'd1-api') throw new Error(`PUBLISH_INVALID_TRANSPORT:${mode}`);
   out.transport = mode;
  } else throw new Error(`PUBLISH_UNKNOWN_ARG:${arg}`);
 }
 if (!TABLE_NAME_RE.test(out.table)) throw new Error(`PUBLISH_INVALID_TABLE:${out.table}`);
 return out;
}

export function resolveD1DatabaseTarget({database = '', env = process.env, wranglerToml = ''} = {}) {
 if (String(database ?? '').trim()) return String(database).trim();
 if (String(env?.CLOUDFLARE_D1_DATABASE ?? '').trim()) return String(env.CLOUDFLARE_D1_DATABASE).trim();
 const toml = String(wranglerToml ?? '');
 const blocks = toml.split(/^\s*\[\[d1_databases\]\]\s*$/m).slice(1).map(block => {
  const body = block.split(/^\s*\[/m)[0];
  return {
   databaseName: body.match(/^\s*database_name\s*=\s*"([^"]+)"/m)?.[1]?.trim() || '',
   databaseId: body.match(/^\s*database_id\s*=\s*"([^"]+)"/m)?.[1]?.trim() || '',
   binding: body.match(/^\s*binding\s*=\s*"([^"]+)"/m)?.[1]?.trim() || ''
  };
 }).filter(b => b.databaseName || b.binding || b.databaseId);
 const wantedId = String(env?.CLOUDFLARE_DATABASE_ID ?? '').trim();
 const matched = (wantedId && blocks.find(b => b.databaseId === wantedId)) || blocks[0];
 if (matched?.databaseName) return matched.databaseName;
 if (matched?.binding) return matched.binding;
 const directName = toml.match(/^\s*database_name\s*=\s*"([^"]+)"/m)?.[1]?.trim();
 if (directName) return directName;
 const directBinding = toml.match(/^\s*binding\s*=\s*"([^"]+)"/m)?.[1]?.trim();
 if (directBinding) return directBinding;
 return wantedId;
}

export function sqlQuote(value) {
 if (value === null || value === undefined) return 'NULL';
 if (typeof value === 'number') {
  if (!Number.isFinite(value)) throw new Error('D1_SQL_NON_FINITE_NUMBER');
  return String(value);
 }
 return `'${String(value).replace(/'/g, "''")}'`;
}

export function validateSnapshotObject(rawText) {
 const text = String(rawText ?? '').trim();
 if (!text) throw new Error('SNAPSHOT_EMPTY');
 let parsed;
 try { parsed = JSON.parse(text); }
 catch (err) { throw new Error(`SNAPSHOT_INVALID_JSON:${err?.message ?? err}`); }
 if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) {
  throw new Error('SNAPSHOT_INVALID_ROOT');
 }
 const payloadJson = JSON.stringify(parsed);
 const bytes = Buffer.byteLength(payloadJson, 'utf8');
 const sha256 = createHash('sha256').update(payloadJson, 'utf8').digest('hex');
 return {snapshot: parsed, payloadJson, bytes, sha256};
}

export function parseWranglerTableInfo(stdout) {
 const raw = String(stdout ?? '').trim();
 if (!raw) return null;
 let parsed = null;
 try { parsed = JSON.parse(raw); }
 catch {
  const start = raw.search(/[\[{]/);
  if (start < 0) return null;
  const close = raw[start] === '[' ? ']' : '}';
  const end = raw.lastIndexOf(close);
  if (end <= start) return null;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); }
  catch { return null; }
 }
 const batches = Array.isArray(parsed) ? parsed : [parsed];
 const rows = batches.flatMap(b => (Array.isArray(b?.results) ? b.results : []));
 const cols = rows
  .filter(r => r && typeof r.name === 'string' && TABLE_NAME_RE.test(r.name))
  .map(r => ({
   name: r.name,
   notnull: Number(r.notnull ?? 0),
   dflt_value: r.dflt_value ?? null,
   pk: Number(r.pk ?? 0)
  }));
 return cols.length ? cols : null;
}

export function buildSnapshotUpsertSql({
 table = DEFAULT_TABLE,
 rowId = 1,
 snapshot = {},
 payloadJson,
 sha256,
 bytes,
 columns = null,
 nowIso = new Date().toISOString()
} = {}) {
 if (!TABLE_NAME_RE.test(String(table ?? ''))) throw new Error(`PUBLISH_INVALID_TABLE:${table}`);
 if (!Number.isSafeInteger(rowId) || rowId < 1) throw new Error('PUBLISH_INVALID_ROW_ID');
 const jsonStr = String(payloadJson ?? '');
 if (!jsonStr) throw new Error('SNAPSHOT_EMPTY');
 const computedBytes = Number.isFinite(bytes) ? bytes : Buffer.byteLength(jsonStr, 'utf8');
 const computedSha = sha256 || createHash('sha256').update(jsonStr, 'utf8').digest('hex');
 const generatedAt = snapshot?.generatedAt ?? snapshot?.generated_at ?? snapshot?.updatedAt ?? nowIso;
 const version = String(snapshot?.version ?? snapshot?.schemaVersion ?? '1');

 const colNames = [];
 const colValues = [];
 if (!Array.isArray(columns) || columns.length === 0) {
  colNames.push('id', 'payload');
  colValues.push(sqlQuote(rowId), sqlQuote(jsonStr));
 } else {
  const names = new Set(columns.map(c => c.name));
  if (!names.has('id') || !names.has('payload')) {
   throw new Error(`D1_SCHEMA_MISSING_CORE_COLUMNS:${[...names].join(',')}`);
  }
  const known = {
   id: rowId,
   payload: jsonStr,
   updated_at: nowIso,
   published_at: nowIso,
   written_at: nowIso,
   synced_at: nowIso,
   generated_at: String(generatedAt),
   snapshot_at: String(generatedAt),
   built_at: String(generatedAt),
   created_at: nowIso,
   sha256: computedSha,
   payload_sha256: computedSha,
   checksum: computedSha,
   content_hash: computedSha,
   hash: computedSha,
   etag: computedSha,
   version,
   schema_version: version,
   source: 'github-actions-vong-du-lieu-cloud',
   publisher: 'github-actions-vong-du-lieu-cloud',
   bytes: computedBytes,
   payload_bytes: computedBytes,
   size_bytes: computedBytes
  };
  for (const col of columns) {
   if (Object.prototype.hasOwnProperty.call(known, col.name)) {
    colNames.push(col.name);
    colValues.push(sqlQuote(known[col.name]));
   } else if (Number(col.notnull) === 1 && (col.dflt_value === null || col.dflt_value === undefined)) {
    throw new Error(`D1_SCHEMA_UNSUPPORTED_REQUIRED_COLUMN:${col.name}`);
   }
  }
 }
 return {
  columnsUsed: colNames,
  sql: `INSERT OR REPLACE INTO ${table} (${colNames.join(', ')}) VALUES (${colValues.join(', ')});\n`
 };
}

export function resolveWranglerCommand({cwd = process.cwd(), env = process.env, existsSyncImpl = existsSync} = {}) {
 const binNames = process.platform === 'win32' ? ['wrangler.cmd', 'wrangler.exe', 'wrangler'] : ['wrangler'];
 for (const name of binNames) {
  const localBin = join(cwd, 'node_modules', '.bin', name);
  if (existsSyncImpl(localBin)) return {cmd: localBin, prefixArgs: []};
 }
 const pathDirs = String(env?.PATH ?? env?.Path ?? '').split(delimiter).filter(Boolean);
 for (const dir of pathDirs) {
  for (const name of binNames) {
   const candidate = join(dir, name);
   if (existsSyncImpl(candidate)) return {cmd: candidate, prefixArgs: []};
  }
 }
 return {cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', prefixArgs: ['--yes', 'wrangler']};
}

function defaultRunCmd(cmd, args, {cwd, env}) {
 return spawnSync(cmd, args, {
  cwd,
  env,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  shell: process.platform === 'win32' && /\.cmd$/i.test(cmd)
 });
}

function summarizeOutput(res, secretToRedact = '') {
 let text = `${res?.stderr ?? ''}\n${res?.stdout ?? ''}`.trim();
 if (secretToRedact) text = text.split(secretToRedact).join('[REDACTED]');
 return text.slice(0, 600).replace(/\s+/g, ' ');
}

export async function publishSnapshotToD1({
 snapshotFile = DEFAULT_SNAPSHOT,
 database = '',
 wranglerConfig = DEFAULT_WRANGLER_TOML,
 table = DEFAULT_TABLE,
 rowId = 1,
 dryRun = false,
 skipSchemaProbe = false,
 requireEnvelope = false,
 transport = 'wrangler',
 queryFn = null,
 env = process.env,
 cwd = process.cwd(),
 runCmd = defaultRunCmd,
 nowIso = new Date().toISOString()
} = {}) {
 const resolvedSnapshot = resolve(cwd, snapshotFile);
 const rawSnapshot = await readFile(resolvedSnapshot, 'utf8');
 let {snapshot, payloadJson, bytes, sha256} = validateSnapshotObject(rawSnapshot);
 if (requireEnvelope) {
  if (!snapshot?.snapshot || typeof snapshot.snapshot !== 'object' || !Array.isArray(snapshot.routes) || !snapshot?.resolver || typeof snapshot.resolver !== 'object') {
   throw new Error('D1_ENVELOPE_REQUIRED');
  }
  if (bytes > HARD_PAYLOAD_BYTES) {
   throw new Error(`D1_PAYLOAD_TOO_LARGE:${bytes}>${HARD_PAYLOAD_BYTES}`);
  }
 }
 const generatedAt = String(snapshot?.snapshot?.generatedAt ?? snapshot?.generatedAt ?? snapshot?.generated_at ?? snapshot?.updatedAt ?? nowIso);
 const routesCount = Array.isArray(snapshot?.routes) ? snapshot.routes.length : null;

 let wranglerToml = '';
 try { wranglerToml = await readFile(resolve(cwd, wranglerConfig), 'utf8'); }
 catch (err) { if (err?.code !== 'ENOENT') throw err; }

 const dbTarget = resolveD1DatabaseTarget({database, env, wranglerToml});
 if (!dbTarget) throw new Error('D1_DATABASE_REQUIRED');

 const apiToken = String(env?.CLOUDFLARE_API_TOKEN || env?.CLOUDFLARE_API_TOKEN_V3 || '').trim();
 const accountId = String(env?.CLOUDFLARE_ACCOUNT_ID || '').trim();
 if (!dryRun && (!apiToken || !accountId)) {
  throw new Error('D1_SECRET_MISSING');
 }

 if (transport === 'd1-api') {
  if (table !== DEFAULT_TABLE || rowId !== 1) throw new Error('D1_API_ONLY_SUPPORTS_DEFAULT_SNAPSHOT_ROW');
  if (dryRun) {
   return {ok: true, dryRun: true, transport, database: dbTarget, table, rowId, generatedAt, bytes, sha256, routesCount, columnsUsed: ['id', 'generated_at', 'payload']};
  }
  const databaseId = String(env?.CLOUDFLARE_DATABASE_ID || '').trim() || wranglerToml.match(/^\s*database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1] || '';
  const query = queryFn || (await import('./price-feed-job.mjs')).d1Client({
   ...env,
   CLOUDFLARE_ACCOUNT_ID: accountId,
   CLOUDFLARE_DATABASE_ID: databaseId,
   CLOUDFLARE_API_TOKEN_V3: apiToken
  });
  assertSnapshotSize(payloadJson);
  // 11/12 TĐH P0: cổng chung - cỡ <= trần, deal theo sàn / kệ Đà Nẵng / quán có giá không ít hơn dòng đang chạy.
  const cur = ((await query('SELECT payload FROM site_snapshot_current WHERE id = 1')).results || [])[0]?.payload;
  // 14/12 M1 (TĐH P0, luật 22): sàn hụt chỉ giữ món đã đăng của riêng sàn đó (còn hạn 24 giờ, máy kiểm không ẩn); sàn khác vẫn ghi mới.
  const curObj = typeof cur === 'string' ? JSON.parse(cur) : null, nextObj = JSON.parse(payloadJson), giu = curObj ? giuSanHut(nextObj, curObj) : {};
  if (Object.keys(giu).length) { console.error('GIU_SAN_HUT ' + JSON.stringify(giu)); payloadJson = JSON.stringify(nextObj); assertSnapshotSize(payloadJson); }
  assertSnapshotWrite({next: nextObj, nextText: payloadJson, current: curObj, currentText: cur, heHan: Object.fromEntries(Object.entries(giu).map(([p, x]) => [p, x.heHan]))}, 'publish-snapshot-d1');
  // 13/12 M2: gói đã tách thì khóa phụ phải có trước dòng gói; thiếu tệp phụ thì không ghi (vòng sau sẽ mất dữ liệu giữ lại).
  if (snapshot.phu) {
   let phu = null; try { phu = JSON.parse(await readFile(resolvedSnapshot + '.phu', 'utf8')); } catch {}
   if (phu?.generatedAt !== generatedAt) throw new Error('GOI_PHU_THIEU_TEP:' + snapshot.phu);
   await ghiPhu(query, phu);
  }
  const res = await query(SNAPSHOT_WRITE, [generatedAt, payloadJson]);
  const changes = Number(res?.meta?.changes ?? res?.changes ?? NaN);
  if (snapshot.phu && changes > 0) { try { await donPhu(query, [snapshot.phu, typeof cur === 'string' ? JSON.parse(cur).phu : null]); } catch (e) { console.error('GOI_PHU_DON_LOI ' + String(e?.code || e?.message || e).slice(0, 80)); } }
  return {ok: true, dryRun: false, transport, database: dbTarget, table, rowId, generatedAt, bytes, sha256, routesCount, changes: Number.isFinite(changes) ? changes : null, columnsUsed: ['id', 'generated_at', 'payload']};
 }

 const execEnv = {
  ...env,
  CI: 'true',
  ...(apiToken ? {CLOUDFLARE_API_TOKEN: apiToken} : {}),
  ...(accountId ? {CLOUDFLARE_ACCOUNT_ID: accountId} : {})
 };
 const wrangler = resolveWranglerCommand({cwd, env: execEnv});

 let columns = null;
 if (!dryRun && !skipSchemaProbe) {
  const probeArgs = [
   ...wrangler.prefixArgs,
   'd1', 'execute', dbTarget,
   '--remote', '--yes', '--json',
   '--command', `PRAGMA table_info(${table});`
  ];
  const probe = runCmd(wrangler.cmd, probeArgs, {cwd, env: execEnv});
  if (probe?.status === 0 && !probe?.error) {
   columns = parseWranglerTableInfo(probe.stdout);
  } else {
   console.error(`D1_SCHEMA_PROBE_WARN fallback=(id,payload) ${summarizeOutput(probe, apiToken)}`);
  }
 }

 const {columnsUsed, sql} = buildSnapshotUpsertSql({
  table,
  rowId,
  snapshot,
  payloadJson,
  sha256,
  bytes,
  columns,
  nowIso
 });

 if (dryRun) {
  return {ok: true, dryRun: true, database: dbTarget, table, rowId, bytes, sha256, columnsUsed, sql};
 }

 const tempDir = await mkdtemp(join(tmpdir(), 'jayt-d1-snap-'));
 const sqlFile = join(tempDir, 'upsert-site-snapshot.sql');
 try {
  await writeFile(sqlFile, sql, 'utf8');
  const execArgs = [
   ...wrangler.prefixArgs,
   'd1', 'execute', dbTarget,
   '--remote', '--yes',
   '--file', sqlFile
  ];
  const res = runCmd(wrangler.cmd, execArgs, {cwd, env: execEnv});
  if (res?.error || res?.status !== 0) {
   const detail = res?.error?.message ?? summarizeOutput(res, apiToken);
   throw new Error(`D1_PUBLISH_FAILED:exit=${res?.status ?? 'err'}:${detail}`);
  }
  return {ok: true, dryRun: false, database: dbTarget, table, rowId, bytes, sha256, columnsUsed};
 } finally {
  await rm(tempDir, {recursive: true, force: true});
 }
}

function isEntrypoint() {
 if (!process.argv[1]) return false;
 try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
 catch { return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)); }
}

if (isEntrypoint()) {
 try {
  const opts = parsePublishArgs(process.argv.slice(2));
  const summary = await publishSnapshotToD1(opts);
  const {sql: _omitSql, ...printable} = summary;
  console.log(JSON.stringify(printable));
 } catch (error) {
  console.error(`PUBLISH_SNAPSHOT_D1_ERROR ${error?.message ?? error}`);
  process.exitCode = 1;
 }
}
