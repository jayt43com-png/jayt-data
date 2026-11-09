// Anonymous coupon events: no visitor identity, IP, cookie or arbitrary text.
export const VOTE_TYPES = ['report_dead', 'used_success'];
export const COUPON_VOTES_READ = `SELECT id, coupon_id, platform, type, created_at
 FROM coupon_votes WHERE created_at >= ? AND created_at <= ? ORDER BY created_at, id LIMIT 100001`;
export const COUPON_VOTE_WRITE = `INSERT OR IGNORE INTO coupon_votes
 (id, coupon_id, platform, type, created_at) VALUES (?, ?, ?, ?, ?)`;

export async function readCouponVotes(query, {now = Date.now()} = {}) {
 const result = await query(COUPON_VOTES_READ, [new Date(now - 7200000).toISOString(), new Date(now).toISOString()]);
 if (!Array.isArray(result?.results) || result.results.length > 100000) throw Error('COUPON_VOTES_UNAVAILABLE');
 return {events: result.results};
}
