import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const CACHE_VERSION = 1;
const DEFAULT_DIR = fileURLToPath(new URL('../state/hash-cache/', import.meta.url));
const need = (ok, code) => { if (!ok) throw Error(code); };
function canonical(value) {
 if (Array.isArray(value)) return value.map(canonical);
 if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
 return value;
}
export function contentHash(record) {
 // Collection time is not a content change. Source timestamps, expiry and
 // every other source field remain significant; never renew D1 freshness.
 const {observed_at, run_id, discountEvidence, ...content} = record;
 if (discountEvidence) {
  const {observedAt, ...proof} = discountEvidence;
  content.discountEvidence = proof;
 }
 return createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex');
}

export async function openLocalDelta({jobName, scope = '', records, stateDir = DEFAULT_DIR, dryRun = false, retainMissing = false, removedIds = [], hashFor = contentHash, sourceRefreshMs = null}) {
 need(/^[a-z0-9][a-z0-9.-]*$/.test(jobName), 'DELTA_JOB_NAME_INVALID');
 const dir = stateDir instanceof URL ? fileURLToPath(stateDir) : stateDir;
 const path = join(dir, jobName + '.json'), lockPath = path + '.lock';
 let lock;
 if (!dryRun) {
  await mkdir(dir, {recursive: true});
  try { lock = await open(lockPath, 'wx'); } catch (error) {
   if (error.code !== 'EEXIST') throw error;
   // A run killed by its timeout leaves the lock file behind; the locked window is only the D1 write, so a lock older than 10 minutes is orphaned.
   let orphaned = false;
   try { orphaned = Date.now() - (await stat(lockPath)).mtimeMs > 600000; } catch { /* released meanwhile */ }
   if (!orphaned) throw Error('DELTA_JOB_LOCKED');
   await rm(lockPath, {force: true});
   try { lock = await open(lockPath, 'wx'); } catch (again) { if (again.code === 'EEXIST') throw Error('DELTA_JOB_LOCKED'); throw again; }
  }
 }
 const close = async () => { if (lock) { await lock.close(); lock = null; await rm(lockPath); } };
 try {
  let cache = null;
  try { cache = JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw Error('DELTA_CACHE_INVALID'); }
  if (cache) {
   need(cache.version === CACHE_VERSION && Array.isArray(cache.recent) && cache.recent.length > 0 && cache.recent.length <= 7
    && cache.recent.every(r => Number.isSafeInteger(r.total_rows) && r.total_rows > 0 && Number.isSafeInteger(r.selected_rows) && r.selected_rows >= 0 && r.selected_rows <= 5000)
    && cache.entries && typeof cache.entries === 'object' && !Array.isArray(cache.entries), 'DELTA_CACHE_INVALID');
   for (const entry of Object.values(cache.entries)) need(entry && /^[a-f0-9]{64}$/.test(entry.content_hash)
    && (entry.last_price === null || Number.isSafeInteger(entry.last_price) && entry.last_price > 0)
    && Number.isFinite(Date.parse(entry.last_observed_at)), 'DELTA_CACHE_INVALID');
   // A cache from another database must never suppress publication.
   if (cache.scope !== scope) cache = null;
  }
  const prior = cache?.entries || {}, next = Object.create(null), changed = [], prices = [], seen = new Set();
  if (retainMissing) Object.assign(next, prior);
  for (const record of records) {
   const id = String(record.id ?? record.product_id ?? '');
   need(id && !seen.has(id), 'DELTA_DUPLICATE_OR_MISSING_ID'); seen.add(id);
   const hash = hashFor(record), old = Object.hasOwn(prior, id) ? prior[id] : null;
   const price = record.price_vnd ?? null;
   need(price === null || Number.isSafeInteger(price) && price > 0, 'DELTA_PRICE_INVALID');
   need(Number.isFinite(Date.parse(record.observed_at)), 'DELTA_OBSERVED_AT_INVALID');
   const refresh = old?.published_expires_at && Date.parse(old.published_expires_at) <= Date.parse(record.observed_at)
    // 16/12 M1: with a hash that ignores the source clock, republish once the stored source time is old and the source has a newer one.
    || sourceRefreshMs !== null && !!old && record.source_updated_at !== old.published_source_at
     && !(Date.parse(record.observed_at) - Date.parse(old.published_source_at) < sourceRefreshMs);
   const dirty = !old || old.content_hash !== hash || refresh;
   if (dirty) changed.push(record);
   if (price !== null && (!old || old.last_price !== price)) prices.push(record);
   next[id] = {content_hash: hash, last_price: price, last_observed_at: record.observed_at,
    published_expires_at: dirty ? record.expires_at ?? null : old.published_expires_at ?? null,
    ...(sourceRefreshMs === null ? {} : {published_source_at: dirty ? record.source_updated_at ?? null : old.published_source_at ?? null})};
  }
  for (const id of removedIds) {
   need(!seen.has(id), 'DELTA_REMOVED_ID_IN_RECORDS');
   delete next[id];
  }
  const removed = [...new Set([...removedIds, ...(retainMissing ? [] : Object.keys(prior).filter(id => !seen.has(id)))])];
  const persist = async value => {
   need(!dryRun, 'DELTA_DRY_RUN_COMMIT_FORBIDDEN');
   const temporary = path + '.' + randomUUID() + '.tmp';
   try {
    await writeFile(temporary, JSON.stringify(value) + '\n', {flag: 'wx'});
    await rename(temporary, path);
   } finally { await rm(temporary, {force: true}); }
  };
  return {initial: !cache, recent: cache?.recent, runId: cache?.publication_run_id, changed, prices, removed, close,
   reject(record) {
    const id = String(record.id ?? record.product_id ?? '');
    if (Object.hasOwn(prior, id)) next[id] = prior[id]; else delete next[id];
   },
   async invalidateRemoved() {
    // Persist before DELETE: a later failure (or process exit) must not leave
    // deleted rows looking published. Keep all other hashes and baselines.
    if (!cache || !removed.length) return;
    const entries = {...prior};
    for (const id of removed) delete entries[id];
    await persist({...cache, entries});
   },
   async commit(recent, publicationRunId = cache?.publication_run_id) {
    await persist({version: CACHE_VERSION, scope, publication_run_id: publicationRunId, entries: next, recent: recent.slice(0, 7)});
   }
  };
 } catch (error) { await close(); throw error; }
}

const COUPON_COLUMNS = ['id', 'code', 'merchant', 'title', 'description', 'minimum_spend', 'discount_value', 'discount_percentage', 'max_value', 'source_url', 'affiliate_url', 'scope', 'shop_id', 'observed_at', 'expires_at', 'expiry_known', 'run_id'];
// 16/12 M1 (TĐH P0, D1 free plan: 100,000 rows written a day; deal_feed alone took 23,844 in 17 h because source_updated_at moves on every feed).
// deal_feed shows only these columns; the source clock alone rewrites a row at most once a day (readers accept 3 days).
export const DEAL_SOURCE_REFRESH_MS = 24 * 3600000;
export const dealRowHash = record => contentHash(Object.fromEntries([...DEAL_COLUMNS.filter(c => !['source_updated_at', 'observed_at', 'run_id'].includes(c)), 'is_deal'].map(c => [c, record[c] ?? null])));
const DEAL_COLUMNS = ['domain', 'product_id', 'merchant', 'name', 'category', 'price_vnd', 'listing_price_vnd', 'discount_rate', 'campaign', 'promotion', 'image', 'affiliate_url', 'source_updated_at', 'observed_at', 'run_id'];
// 16/12 M1 (TĐH: INSERT deal_feed 8.280 dòng ghi sáng nay, mỗi lệnh 3 dòng gồm 2 chỉ mục): chốt ngay trong D1, món không đổi cột khách thấy
// và giờ đọc lưu chưa quá 1 ngày thì KHÔNG ghi lại, dù người ghi có bộ nhớ hash hay không (máy mới, cache mất, hai máy cùng ghi).
// Không bớt món: món mới vẫn INSERT; món đổi giá/tên/ảnh/link vẫn ghi; quá 1 ngày vẫn làm mới (Worker nhận 3 ngày).
export const DEAL_UPSERT_WHERE = ' WHERE ' + ['merchant', 'name', 'category', 'price_vnd', 'listing_price_vnd', 'discount_rate', 'campaign', 'promotion', 'image', 'affiliate_url'].map(c => 'deal_feed.' + c + ' IS NOT excluded.' + c).join(' OR ')
 + " OR julianday(excluded.observed_at) - julianday(deal_feed.observed_at) >= 1";
export async function publishFeedDelta(delta, query, {kind, runId}) {
 need(kind === 'coupon' || kind === 'deal', 'DELTA_KIND_INVALID');
 const coupon = kind === 'coupon', columns = coupon ? COUPON_COLUMNS : DEAL_COLUMNS;
 const keys = coupon ? ['id'] : ['domain', 'product_id'];
 const upsert = rows => `INSERT INTO ${coupon ? 'coupon_feed_shopee' : 'deal_feed'} (${columns.join(', ')}) VALUES ${Array.from({length: rows}, () => '(' + columns.map(() => '?').join(', ') + ')').join(', ')}
 ON CONFLICT (${keys.join(', ')}) DO UPDATE SET ${columns.filter(c => !keys.includes(c)).map(c => c + ' = excluded.' + c).join(', ')}${coupon ? '' : DEAL_UPSERT_WHERE}`;
 const sql = upsert(1), values = record => columns.map(c => c === 'run_id' ? runId : typeof record[c] === 'boolean' ? Number(record[c]) : record[c] ?? null);
 if (coupon) {
  // 10/12 M2: mỗi mã một lượt gọi D1 làm coupon-shopee chạy hết 25 phút và một lỗi TRANSPORT giữ cả job.
  // Gộp nhiều dòng một lệnh, dưới trần 100 tham số của D1; id trùng trong một lệnh sẽ lỗi nên giữ bản cuối.
  const per = Math.max(1, Math.floor(100 / columns.length)), rows = [...new Map(delta.changed.map(r => [r.id, r])).values()];
  for (let i = 0; i < rows.length; i += per) { const part = rows.slice(i, i + per); await query(upsert(part.length), part.flatMap(values)); }
  for (let i = 0; i < delta.removed.length; i += 90) { const ids = delta.removed.slice(i, i + 90); await query(`DELETE FROM coupon_feed_shopee WHERE id IN (${ids.map(() => '?').join(', ')}) AND merchant = 'shopee'`, ids); }
  return;
 }
 for (const record of delta.changed) {
  if (!coupon && delta.prices.includes(record)) {
   // A failed upsert can leave history committed. Compare the latest price,
   // independent of retry timestamps/run IDs; a later price reversal still records.
   await query(`INSERT INTO deal_history (domain, product_id, price_vnd, discount_rate, observed_at, run_id)
    SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS
    (SELECT 1 FROM deal_feed WHERE domain = ? AND product_id = ? AND price_vnd = ?)
    AND COALESCE((SELECT price_vnd FROM deal_history WHERE domain = ? AND product_id = ? ORDER BY id DESC LIMIT 1), 0) != ?`,
   [record.domain, record.product_id, record.price_vnd, record.discount_rate, record.observed_at, runId, record.domain, record.product_id, record.price_vnd,
    record.domain, record.product_id, record.price_vnd]);
  }
  await query(sql, values(record));
 }
}

// The catalog owner supplies its real item_id; legacy deal product ids are not
// catalog ids. Never invent a catalog row or guess a foreign-key mapping.
export function priceObservationStatements(delta, itemIdFor = record => record.item_id) {
 return delta.prices.flatMap(record => {
  const itemId = itemIdFor(record);
  if (!itemId) return [];
  return [{sql: `INSERT INTO price_observations (item_id, variant_key, price_vnd, listing_price_vnd, observed_at, source_kind, source_url)
   VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (item_id, variant_key, observed_at, source_kind) DO NOTHING`,
  params: [itemId, record.variant_key ?? '', record.price_vnd, record.listing_price_vnd ?? null, record.observed_at, record.source_kind, record.source_url]}];
 });
}
