const PLATFORM_ALIASES = Object.freeze({
 tikivn: 'tiki',
 tiktok: 'tiktokshop',
 'tiktok shop': 'tiktokshop',
 'tiktok-shop': 'tiktokshop',
 tiktok_cps: 'tiktokshop',
 cellphones_cps: 'cellphones',
 lazaffiliate: 'lazada'
});

const finiteNonNegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const finitePositive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

function normalizePlatform(record) {
 const raw = record?.platform ?? record?.merchant ?? record?.san ?? record?.partner ?? '';
 const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
 return PLATFORM_ALIASES[key] ?? key;
}

function normalizeCode(record) {
 const raw = record?.code ?? record?.coupon_code ?? record?.coupons?.[0]?.coupon_code;
 if (typeof raw !== 'string') return '';
 return raw.replace(/\s+/gu, '').toUpperCase();
}

function normalizeShopId(record) {
 const raw = record?.shop_id;
 if (raw === null || raw === undefined) return '';
 return String(raw).trim();
}

function normalizeExpiresAt(record) {
 const raw = record?.expires_at ?? record?.end_time ?? record?.end_date;
 if (raw === null || raw === undefined) return '';
 if (raw instanceof Date) {
  const ms = raw.getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
 }
 if (typeof raw !== 'string') return '';
 const trimmed = raw.trim();
 if (!trimmed) return '';
 const ms = Date.parse(trimmed);
 return Number.isFinite(ms) ? new Date(ms).toISOString() : trimmed;
}

function completenessScore(record) {
 const c = record?.classification && typeof record.classification === 'object' ? record.classification : null;
 const minSpend = record?.min_spend ?? record?.minimum_spend ?? record?.min_spend_vnd ?? c?.minimum_spend;
 const discountValue = record?.discount_value ?? c?.discount_value;
 const discountPct = record?.discount_percentage ?? c?.discount_percentage;
 const maxDiscount = record?.max_discount ?? record?.max_value ?? record?.max_discount_vnd ?? c?.max_value;
 let score = 0;
 if (finiteNonNegative(minSpend)) score += 1;
 if (finitePositive(discountValue)) score += 1;
 if (finitePositive(discountPct)) score += 1;
 if (finitePositive(maxDiscount)) score += 1;
 return score;
}

function fetchedTime(record) {
 // observed_at is an observation time, not the feed fetch time used to break ties.
 const raw = record?.fetched_at;
 if (raw instanceof Date) {
  const ms = raw.getTime();
  return Number.isFinite(ms) ? ms : -Infinity;
 }
 if (typeof raw === 'number') return Number.isFinite(raw) ? raw : -Infinity;
 if (typeof raw !== 'string' || !raw.trim()) return -Infinity;
 const ms = Date.parse(raw);
 return Number.isFinite(ms) ? ms : -Infinity;
}

function recordId(record) {
 return record?.voucher_id ?? record?.id ?? null;
}

/**
 * Gộp các bản ghi coupon thô trùng nhau theo khóa (sàn, code chuẩn hóa, shop_id, expires_at).
 * Ưu tiên giữ bản có min_spend/giá trị giảm đầy đủ nhất, nếu bằng nhau giữ bản có fetched_at mới nhất.
 * Không sửa đổi bất kỳ trường nào của bản ghi được giữ.
 */
export function dedupeVouchers(records) {
 if (!Array.isArray(records)) throw new TypeError('RECORDS_INPUT_INVALID');
 if (records.length === 0) return {kept: [], dropped: [], ly_do: []};

 const kept = [];
 const dropped = [];
 const ly_do = [];
 const groups = new Map();

 for (const record of records) {
  if (!record || typeof record !== 'object') {
   kept.push(record);
   continue;
  }
  const code = normalizeCode(record);
  if (!code) {
   kept.push(record);
   continue;
  }
  const key = JSON.stringify([
   normalizePlatform(record),
   code,
   normalizeShopId(record),
   normalizeExpiresAt(record)
  ]);
  const entry = {record, score: completenessScore(record), fetched: fetchedTime(record)};
  const group = groups.get(key);
  if (!group) {
   const slot = kept.length;
   kept.push(record);
   groups.set(key, {key, code, slot, members: [entry]});
  } else {
   group.members.push(entry);
  }
 }

 for (const group of groups.values()) {
  if (group.members.length === 1) continue;
  let winner = group.members[0];
  for (let i = 1; i < group.members.length; i++) {
   const candidate = group.members[i];
   if (
    candidate.score > winner.score ||
    (candidate.score === winner.score && candidate.fetched > winner.fetched)
   ) {
    winner = candidate;
   }
  }
  kept[group.slot] = winner.record;
  const keptId = recordId(winner.record);
  for (const member of group.members) {
   if (member === winner) continue;
   const winnerBy =
    winner.score > member.score
     ? 'completeness'
     : winner.fetched > member.fetched
      ? 'fetched_at'
      : 'first_seen';
   dropped.push(member.record);
   ly_do.push({
    key: group.key,
    dropped_id: recordId(member.record),
    kept_id: keptId,
    code: group.code,
    reason: 'DUPLICATE_VOUCHER',
    winner_by: winnerBy
   });
  }
 }

 return {kept, dropped, ly_do};
}
