/**
 * Reorder only the leading window, choosing the earliest eligible item.
 * Keep item references and each platform's relative order; never pull in the tail.
 * moves lists every changed position as zero-based original/final indexes.
 */
export function interleavePlatforms(items, {window = 8, maxRun = 2} = {}) {
  if (!Number.isInteger(window) || window < 0 || !Number.isInteger(maxRun) || maxRun < 1) {
    throw new RangeError('window must be nonnegative and maxRun must be positive integers');
  }
  const size = Math.min(window, items.length);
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
