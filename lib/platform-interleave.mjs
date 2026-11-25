/**
 * Reorder the leading window, choosing the earliest eligible item.
 * Keep item references and each platform's relative order; pull from the tail only when
 * maxPerPlatform is finite and needed to meet the per-platform quota.
 * moves lists every changed position as zero-based original/final indexes.
 */
export function interleavePlatforms(items, {window = 8, maxRun = 2, maxPerPlatform = Infinity} = {}) {
  if (
    !Number.isInteger(window) || window < 0 ||
    !Number.isInteger(maxRun) || maxRun < 1 ||
    (maxPerPlatform !== Infinity && (!Number.isInteger(maxPerPlatform) || maxPerPlatform < 1))
  ) {
    throw new RangeError('window must be nonnegative and maxRun/maxPerPlatform must be positive integers');
  }
  const size = Math.min(window, items.length);
  if (maxPerPlatform === Infinity) {
    const pending = items.slice(0, size).map((item, from) => ({item, from}));
    const ordered = [];
    let previous;
    let run = 0;
    while (pending.length) {
      let index = 0;
      if (run >= maxRun && pending[0].item?.platform === previous) {
        const alternative = pending.findIndex(entry => entry.item?.platform !== previous);
        if (alternative !== -1) index = alternative;
      }
      const entry = pending.splice(index, 1)[0];
      if (ordered.length && entry.item?.platform === previous) run += 1;
      else { previous = entry.item?.platform; run = 1; }
      ordered.push(entry);
    }
    return {
      items: [...ordered.map(entry => entry.item), ...items.slice(size)],
      moves: ordered.flatMap((entry, to) => entry.from === to ? [] : [{from: entry.from, to}]),
    };
  }
  const pool = items.map((item, from) => ({item, from}));
  const ordered = [];
  const counts = new Map();
  let previous;
  let run = 0;
  while (ordered.length < size && pool.length) {
    const underQuota = entry => (counts.get(entry.item?.platform) ?? 0) < maxPerPlatform;
    const breaksRun = entry => !(run >= maxRun && entry.item?.platform === previous);
    let index = pool.findIndex(entry => underQuota(entry) && breaksRun(entry));
    if (index === -1) index = pool.findIndex(underQuota);
    if (index === -1) index = pool.findIndex(breaksRun);
    if (index === -1) index = 0;
    const entry = pool.splice(index, 1)[0];
    const platform = entry.item?.platform;
    counts.set(platform, (counts.get(platform) ?? 0) + 1);
    if (ordered.length && platform === previous) run += 1;
    else { previous = platform; run = 1; }
    ordered.push(entry);
  }
  const combined = [...ordered, ...pool];
  return {
    items: combined.map(entry => entry.item),
    moves: combined.flatMap((entry, to) => entry.from === to ? [] : [{from: entry.from, to}]),
  };
}
