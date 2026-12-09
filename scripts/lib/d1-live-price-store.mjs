// Lop doc/ghi Cloudflare D1 cho bang live_price va live_voucher (thuan Node ESM, 0 goi ngoai)
// Tuan thu gioi han 100 tham so SQL/cau lenh cua Cloudflare D1.

import { toIsoUtc } from './live-price-core.mjs';

export const D1_MAX_PARAMS = 100;

export const LIVE_PRICE_COLUMNS = Object.freeze([
  'session_id',
  'platform',
  'shop',
  'shop_name',
  'item',
  'item_name',
  'price',
  'voucher_code',
  'voucher_discount',
  'final_price',
  'voucher_scope',
  'prev_price',
  'in_stock',
  'source',
  'at',
]);

export const LIVE_VOUCHER_COLUMNS = Object.freeze([
  'session_id',
  'code',
  'platform',
  'shop',
  'scope',
  'discount_type',
  'discount_value',
  'max_discount',
  'min_spend',
  'stackable',
  'starts_at',
  'expires_at',
  'source',
  'updated_at',
]);

export function buildLivePriceInsertBatches(rows, requestedBatchSize = 6) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const maxSafeRows = Math.floor(D1_MAX_PARAMS / LIVE_PRICE_COLUMNS.length);
  const batchSize = Math.max(1, Math.min(requestedBatchSize, maxSafeRows));
  const placeholderRow = `(${LIVE_PRICE_COLUMNS.map(() => '?').join(', ')})`;
  const colList = LIVE_PRICE_COLUMNS.join(', ');

  const batches = [];
  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize);
    const params = [];
    for (const r of slice) {
      params.push(
        r.session_id,
        r.platform,
        r.shop,
        r.shop_name ?? null,
        r.item,
        r.item_name ?? null,
        r.price,
        r.voucher_code ?? null,
        r.voucher_discount ?? 0,
        r.final_price,
        r.voucher_scope ?? null,
        r.prev_price ?? null,
        r.in_stock ?? null,
        r.source,
        r.at
      );
    }
    const sql = `INSERT INTO live_price (${colList}) VALUES ${slice.map(() => placeholderRow).join(', ')}`;
    batches.push({ sql, params, rowCount: slice.length });
  }
  return batches;
}

export function buildLiveVoucherUpsertBatches(vouchers, updatedAtIso, requestedBatchSize = 6) {
  if (!Array.isArray(vouchers) || vouchers.length === 0) return [];
  const dedupedMap = new Map();
  for (const v of vouchers) {
    if (!v || !v.session_id || !v.code) continue;
    dedupedMap.set(`${v.session_id}::${v.code}`, v);
  }
  const unique = Array.from(dedupedMap.values());
  if (unique.length === 0) return [];

  const maxSafeRows = Math.floor(D1_MAX_PARAMS / LIVE_VOUCHER_COLUMNS.length);
  const batchSize = Math.max(1, Math.min(requestedBatchSize, maxSafeRows));
  const placeholderRow = `(${LIVE_VOUCHER_COLUMNS.map(() => '?').join(', ')})`;
  const colList = LIVE_VOUCHER_COLUMNS.join(', ');

  const batches = [];
  for (let i = 0; i < unique.length; i += batchSize) {
    const slice = unique.slice(i, i + batchSize);
    const params = [];
    for (const v of slice) {
      params.push(
        v.session_id,
        v.code,
        v.platform || 'unknown',
        v.shop ?? null,
        v.scope || 'live_only',
        v.discount_type === 'percent' ? 'percent' : 'fixed',
        Math.max(1, Math.round(Number(v.discount_value))),
        v.max_discount != null ? Math.round(Number(v.max_discount)) : null,
        Math.max(0, Math.round(Number(v.min_spend || 0))),
        v.stackable ? 1 : 0,
        toIsoUtc(v.starts_at ?? v.starts_at_ms),
        toIsoUtc(v.expires_at ?? v.expires_at_ms),
        v.source || 'voucher_pool',
        updatedAtIso
      );
    }
    const sql =
      `INSERT INTO live_voucher (${colList}) VALUES ${slice.map(() => placeholderRow).join(', ')} ` +
      `ON CONFLICT (session_id, code) DO UPDATE SET ` +
      `platform = excluded.platform, shop = excluded.shop, scope = excluded.scope, ` +
      `discount_type = excluded.discount_type, discount_value = excluded.discount_value, ` +
      `max_discount = excluded.max_discount, min_spend = excluded.min_spend, ` +
      `stackable = excluded.stackable, starts_at = excluded.starts_at, ` +
      `expires_at = excluded.expires_at, source = excluded.source, updated_at = excluded.updated_at ` +
      `WHERE live_voucher.scope IS NOT excluded.scope ` +
      `OR live_voucher.discount_type IS NOT excluded.discount_type ` +
      `OR live_voucher.discount_value IS NOT excluded.discount_value ` +
      `OR live_voucher.max_discount IS NOT excluded.max_discount ` +
      `OR live_voucher.min_spend IS NOT excluded.min_spend ` +
      `OR live_voucher.stackable IS NOT excluded.stackable ` +
      `OR live_voucher.expires_at IS NOT excluded.expires_at`;
    batches.push({ sql, params, rowCount: slice.length });
  }
  return batches;
}

export function buildRecentPricesQuery(sessionIds, sinceIso) {
  if (!Array.isArray(sessionIds) || !sinceIso) return [];
  const uniqueIds = [...new Set(sessionIds.map((s) => String(s || '').trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const maxIdsPerQuery = D1_MAX_PARAMS - 1;
  const queries = [];
  for (let i = 0; i < uniqueIds.length; i += maxIdsPerQuery) {
    const chunk = uniqueIds.slice(i, i + maxIdsPerQuery);
    const placeholders = chunk.map(() => '?').join(', ');
    const sql =
      `SELECT session_id, shop, item, price, final_price, voucher_code, in_stock, at ` +
      `FROM live_price WHERE session_id IN (${placeholders}) AND at >= ? ORDER BY at DESC`;
    queries.push({ sql, params: [...chunk, sinceIso] });
  }
  return queries;
}

export function createD1LivePriceStore({
  accountId,
  databaseId,
  apiToken,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
} = {}) {
  if (!accountId || !databaseId || !apiToken) {
    throw new Error('Thieu cau hinh D1 (CF_ACCOUNT_ID, CF_D1_DATABASE_ID, CF_API_TOKEN)');
  }
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;

  async function executeQuery(sql, params = []) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sql, params }),
        signal: controller.signal,
      });
      const text = await res.text();
      let payload = null;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
      if (!res.ok || !payload || payload.success !== true) {
        const msg =
          payload?.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
        throw new Error(`D1 query that bai: ${msg}`);
      }
      const first = Array.isArray(payload.result) ? payload.result[0] : null;
      return {
        results: Array.isArray(first?.results) ? first.results : [],
        rowsRead: Number(first?.meta?.rows_read || 0),
        rowsWritten: Number(first?.meta?.rows_written || 0),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchRecentLatestMap(sessionIds, sinceIso) {
    const queries = buildRecentPricesQuery(sessionIds, sinceIso);
    const map = new Map();
    let rowsRead = 0;
    for (const q of queries) {
      const res = await executeQuery(q.sql, q.params);
      rowsRead += res.rowsRead;
      for (const row of res.results) {
        const key = `${row.session_id}::${row.shop}::${row.item}`;
        if (!map.has(key)) {
          map.set(key, {
            price: Number(row.price),
            final_price: Number(row.final_price),
            voucher_code: row.voucher_code ?? null,
            in_stock: row.in_stock != null ? Number(row.in_stock) : null,
            at: row.at,
          });
        }
      }
    }
    return { map, rowsRead };
  }

  async function writeLivePrices(rows) {
    const batches = buildLivePriceInsertBatches(rows);
    let rowsWritten = 0;
    for (const b of batches) {
      const res = await executeQuery(b.sql, b.params);
      rowsWritten += res.rowsWritten || b.rowCount;
    }
    return { rowsWritten, statements: batches.length };
  }

  async function writeLiveVouchers(vouchers, updatedAtIso) {
    const batches = buildLiveVoucherUpsertBatches(vouchers, updatedAtIso);
    let rowsWritten = 0;
    for (const b of batches) {
      const res = await executeQuery(b.sql, b.params);
      rowsWritten += res.rowsWritten;
    }
    return { rowsWritten, statements: batches.length };
  }

  return {
    executeQuery,
    fetchRecentLatestMap,
    writeLivePrices,
    writeLiveVouchers,
  };
}
