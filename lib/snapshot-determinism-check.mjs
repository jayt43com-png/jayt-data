/**
 * Compare JSON snapshots without changing either input. Object keys are visited
 * in sorted order; array positions remain significant. Missing subtrees and
 * type changes each count once, at their first differing path (root is $).
 * ignore replaces the default build-clock keys. Entries are property names at
 * any depth or exact rooted paths, e.g. "$.metadata.generated_at".
 */
export function compareSnapshotRuns(a, b, {ignore = ['generated_at', 'generatedAt']} = {}) {
 if (!Array.isArray(ignore) || ignore.some(key => typeof key !== 'string' || !key))
  throw new TypeError('ignore must be an array of non-empty strings');
 const ignored = new Set(ignore), diff_paths = [];
 const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
 const childPath = (path, key) => /^[A-Za-z_$][\w$]*$/.test(key)
  ? path + '.' + key : path + '[' + JSON.stringify(key) + ']';
 const skip = (key, path) => ignored.has(key) || ignored.has(path);
 function walk(left, right, path) {
  if (left === right) return;
  const type = typeOf(left);
  if (type !== typeOf(right) || (type !== 'object' && type !== 'array')) {
   diff_paths.push(path); return;
  }
  if (type === 'array') {
   for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const next = path + '[' + index + ']';
    if (ignored.has(next)) continue;
    if (index >= left.length || index >= right.length) diff_paths.push(next);
    else walk(left[index], right[index], next);
   }
   return;
  }
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  for (const key of keys) {
   const next = childPath(path, key);
   if (skip(key, next)) continue;
   if (!Object.hasOwn(left, key) || !Object.hasOwn(right, key)) diff_paths.push(next);
   else walk(left[key], right[key], next);
  }
 }
 walk(a, b, '$');
 return {equal: diff_paths.length === 0, diff_paths, diff_count: diff_paths.length};
}
