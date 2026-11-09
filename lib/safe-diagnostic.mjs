// Cloud logs are the only place a scheduled run can be diagnosed, yet raw exceptions can echo tokens or provider text.
// This keeps only facts that cannot carry a secret: the error class, an UPPER_SNAKE code if the message starts with one,
// and the first repository stack frame as repo-relative file:line. Never the message text.
const CODE = /^[A-Z][A-Z0-9_]{3,59}/;
export function diagnose(error) {
 const message = String(error?.message ?? '');
 const frame = String(error?.stack ?? '').split('\n').map(line => line.match(/(?:file:\/\/\/|\()?(?:[A-Za-z]:)?[^()\s]*?\/((?:scripts|lib|src)\/[\w./-]+\.m?js):(\d+):\d+/)).find(Boolean);
 return {
  error_class: String(error?.name ?? 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'Error',
  error_code: message.match(CODE)?.[0] ?? null,
  error_at: frame ? frame[1] + ':' + frame[2] : null,
  error_cause_class: error?.cause ? String(error.cause?.name ?? 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) : null
 };
}