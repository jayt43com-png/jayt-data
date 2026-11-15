const MB = 1_000_000;

export function sizeReport(jsonText, { warnMB = 5.5, failMB = 7 } = {}) {
  let snapshot;
  try {
    snapshot = JSON.parse(jsonText);
  } catch (error) {
    throw new SyntaxError(`Invalid snapshot JSON: ${error.message}`);
  }
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new TypeError('Snapshot JSON must be an object');
  }
  const bytes = Buffer.byteLength(jsonText, 'utf8');
  const mb = bytes / MB;
  const top = Object.entries(snapshot)
    .map(([key, value]) => ({ key, bytes: Buffer.byteLength(JSON.stringify(value), 'utf8') }))
    .sort((a, b) => b.bytes - a.bytes || a.key.localeCompare(b.key))
    .slice(0, 3);
  return { bytes, mb, level: mb >= failMB ? 'fail' : mb >= warnMB ? 'warn' : 'ok', top };
}
