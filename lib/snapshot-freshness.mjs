const HOUR = 60 * 60 * 1000;

// A published timestamp, when present, cannot make an older snapshot newer.
export function freshness(snapshot, now, {maxHours = 4} = {}) {
  const parse = value => typeof value === 'string' && value.trim() ? Date.parse(value) : NaN;
  const generated = parse(snapshot?.generatedAt);
  const published = snapshot?.published == null ? generated : parse(snapshot.published);
  const current = now instanceof Date ? now.getTime() : parse(now);
  if (![generated, published, current].every(Number.isFinite) || !Number.isFinite(maxHours) || maxHours <= 0) {
    return {ageMin: null, level: 'expired', reason: 'invalid or missing timestamp or limit'};
  }
  if (generated > current || published > current) {
    return {ageMin: null, level: 'expired', reason: 'future timestamp'};
  }
  const age = current - Math.min(generated, published);
  return {ageMin: age / 60000, level: age <= maxHours * HOUR ? 'ok' : age < 2 * maxHours * HOUR ? 'stale' : 'expired'};
}
