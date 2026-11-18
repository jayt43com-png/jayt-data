const platforms = ['shopee', 'lazada', 'tiki', 'tiktokshop'];

// Results use {platform, key, ok, why}; thresholds are fractions by platform.
export function summarize(results, thresholds = {}) {
 return platforms.map(platform => {
  const byKey = new Map();
  for (const result of results) {
   if (result?.platform !== platform || typeof result.key !== 'string' || !result.key.trim()) continue;
   const previous = byKey.get(result.key);
   if (!previous || (previous.ok === true && result.ok !== true)) byKey.set(result.key, result);
  }
  const entries = [...byKey.values()];
  const dead = entries.filter(entry => entry.ok !== true).map(entry => ({
   key: entry.key, why: typeof entry.why === 'string' && entry.why.trim() ? entry.why : 'unknown'
  }));
  const total = entries.length;
  const ok = total - dead.length;
  const rate = total ? Math.round(ok / total * 1000) / 1000 : 0;
  const threshold = thresholds[platform] ?? 0.95;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new RangeError('Invalid threshold');
  return {platform, total, ok, dead, okRate: rate, passed: total > 0 && rate >= threshold};
 });
}
