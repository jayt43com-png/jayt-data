// Local SQLite only. No credentials, HTTP, deployment or production data.
import {DatabaseSync} from 'node:sqlite';

export const D1_LIMITS = Object.freeze({parameters: 100, sqlBytes: 100000,
 requestBytes: 1000000, statements: 100, restSingleEnvelope: true});
const response = (status, body) => ({status, json: async () => body});
const failed = (status, code, message) => response(status, {success: false, errors: [{code, message}]});

export class D1Sim {
 constructor({schema = '', limits = {}} = {}) {
  this.db = new DatabaseSync(':memory:');
  this.db.exec('PRAGMA foreign_keys = ON');
  this.db.exec(schema);
  this.limits = {...D1_LIMITS, ...limits};
  this.requests = []; this.faults = []; this.resetMetrics();
 }
 resetMetrics() { this.metrics = {requests: 0, statements: 0, rows_read: 0, rows_written: 0, errors7400: 0}; }
 inject({status = 400, code = 7500, message = 'injected failure', times = 1, match = () => true, afterCommit = false} = {}) {
  this.faults.push({status, code, message, times, match, afterCommit});
 }
 // SQLite's JS API has no SQLITE_STMTSTATUS_FULLSCAN_STEP or D1 billing meter.
 // rows_read is a conservative query-plan estimate, not Cloudflare telemetry.
 // Each scan counts its table cardinality; indexed probes count at least one row.
 reads(sql, params, results) {
  let count = 0;
  const plans = this.db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params);
  const branches = plans.some(row => /MULTI-INDEX OR/.test(row.detail)) ? plans.filter(row => /\bSEARCH\b/.test(row.detail)).length : 1;
  for (const row of plans) {
   if (/\bSCAN (?:\d+ )?CONSTANT ROW/.test(row.detail)) continue;
   const scan = row.detail.match(/\bSCAN (\w+)/), search = /\bSEARCH\b/.test(row.detail);
   if (scan) {
    const table = scan[1];
    const known = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table);
    count += known ? this.db.prepare('SELECT COUNT(*) n FROM "' + table + '"').get().n : Math.max(1, results.length);
   } else if (search) count += Math.max(1, Math.ceil(results.length / branches));
  }
  return count;
 }
 triggerReads(sql) {
  const target = sql.match(/^\s*INSERT INTO (\w+)/i)?.[1];
  if (!target) return 0;
  const triggers = this.db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = ?").all(target);
  let count = 0;
  // Include reads hidden inside publication triggers and their JSON views.
  // Correlated indexed lookups are budgeted once per candidate per reference.
  for (const trigger of triggers) {
   const references = [...trigger.sql.matchAll(/\b(?:FROM|JOIN)\s+(\w+)/gi)].map(m => m[1]);
   const cardinality = name => {
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type IN ('table','view')").get(name)) return 0;
    return this.db.prepare('SELECT COUNT(*) n FROM "' + name + '"').get().n;
   };
   const candidates = Math.max(1, ...references.filter(name => name.endsWith('_candidates')).map(cardinality));
   for (const name of references) count += Math.max(candidates, cardinality(name));
  }
  return count;
 }
 fetch = async (_url, {body}) => {
  this.metrics.requests++;
  const reject = (status, code, message) => { if (code === 7400) this.metrics.errors7400++; return failed(status, code, message); };
  let payload;
  try { payload = JSON.parse(body); } catch { return reject(400, 7400, 'invalid JSON'); }
  const batch = Array.isArray(payload) ? payload : [payload];
  const bytes = Buffer.byteLength(body);
  this.requests.push({bytes, statements: batch.length, parameters: batch.map(q => q?.params?.length ?? 0)});
  if (Array.isArray(payload) && this.limits.restSingleEnvelope) return reject(400, 7400, 'REST query requires an object envelope');
  if (!batch.length || batch.length > this.limits.statements) return reject(400, 7400, 'too many statements');
  if (bytes > this.limits.requestBytes) return reject(413, 7400, 'request too large');
  if (batch.some(q => !q || typeof q.sql !== 'string' || !Array.isArray(q.params) || q.params.length > this.limits.parameters || Buffer.byteLength(q.sql) > this.limits.sqlBytes)) return reject(400, 7400, 'query exceeds D1 limits');
  const fault = this.faults.find(f => f.times > 0 && batch.some(f.match));
  if (fault && !fault.afterCommit) { fault.times--; return reject(fault.status, fault.code, fault.message); }
  let reads = 0;
  const before = this.db.prepare('SELECT total_changes() n').get().n;
  try {
   this.db.exec('BEGIN');
   const result = batch.map(({sql, params}) => {
    this.metrics.statements++;
    const statement = this.db.prepare(sql);
    // prepare() silently ignores trailing SQL. Fail closed rather than reporting
    // success for a request whose later statements were never executed.
    if (sql.slice(statement.sourceSQL.length).replace(/--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\//g, '').trim()) throw Error('SIM_COMPOUND_SQL_UNSUPPORTED');
    const statementBefore = this.db.prepare('SELECT total_changes() n').get().n;
    const hiddenReads = this.triggerReads(sql);
    const results = statement.columns().length ? statement.all(...params) : [];
    // changes() must be captured before EXPLAIN of a write resets SQLite's
    // last-statement metadata. total_changes includes its trigger side effects.
    if (statement.columns().length) {
     const changes = this.db.prepare('SELECT changes() n').get().n;
     const written = this.db.prepare('SELECT total_changes() n').get().n - statementBefore;
     const statementReads = this.reads(sql, params, results) + hiddenReads;
     reads += statementReads;
     return {success: true, results, meta: {changes: written ? changes : 0, rows_read: statementReads, rows_written: written}};
    }
    const statementReads = this.reads(sql, params, results) + hiddenReads;
    reads += statementReads;
    statement.run(...params);
    const written = this.db.prepare('SELECT total_changes() n').get().n - statementBefore;
    const changes = written ? this.db.prepare('SELECT changes() n').get().n : 0;
    return {success: true, results, meta: {changes, rows_read: statementReads, rows_written: written}};
   });
   this.db.exec('COMMIT');
   this.metrics.rows_read += reads;
   this.metrics.rows_written += this.db.prepare('SELECT total_changes() n').get().n - before;
   if (fault) { fault.times--; return reject(fault.status, fault.code, fault.message); }
   return response(200, {success: true, result});
  } catch (error) {
   this.db.exec('ROLLBACK');
   return reject(400, 7500, error.message);
  }
 };
 close() { this.db.close(); }
}
