// quet-khoa.mjs (12/12 M1, TĐH): cổng quét khóa TRƯỚC mọi lệnh đưa tệp ra kho công khai (artifact, release).
// Gốc: state-seed.tgz công khai chứa .tmp-cloud-private-*/collector.env có ACCESSTRADE_API_TOKEN.
// Chỉ in TÊN TỆP + loại dấu hiệu; không bao giờ in giá trị. Đọc cả bên trong .gz/.tgz/.zip.
// Dùng: node scripts/quet-khoa.mjs <đường dẫn...>   hoặc env NOP_PATHS (mỗi dòng một mẫu như upload-artifact).
// Thoát: 0 sạch, 1 có khóa, 2 không đọc được (coi như chưa quét, không cho đưa lên).
import {readFileSync, readdirSync, statSync, existsSync} from 'node:fs';
import {join, resolve, basename} from 'node:path';
import {gunzipSync, inflateRawSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';

const MAX_DEPTH = 4;
const BAD_NAME = [
 [/(^|\/)\.tmp-cloud-private-[^/]*(\/|$)/, 'THU_MUC_TAM_CO_KHOA'],
 [/(^|\/)(\.env(\.(?!example$|sample$)[\w.-]+)?|[\w.-]+\.env|\.dev\.vars)$/, 'TEP_ENV'],
 [/(^|\/)([^/]+\.(dpapi|pem|p12|pfx)|id_(rsa|ed25519))$/, 'TEP_KHOA']
];
const BAD_TEXT = [
 [/^(?:export\s+)?[A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY)[ \t]*=[ \t]*["']?[A-Za-z0-9_\-.:/+=]{16,}/m, 'DONG_ENV_CO_GIA_TRI'],
 [/\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/, 'TELEGRAM_BOT'],
 [/\bcfut_[A-Za-z0-9]{20,}/, 'CLOUDFLARE'],
 [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/, 'GITHUB'],
 [/\bAIza[0-9A-Za-z_-]{35}\b/, 'GOOGLE'],
 [/(?<![\w\-/%.])sk-(?:(?:proj|svcacct|ant)-[A-Za-z0-9_-]{32,}|[A-Za-z0-9]{40,})/, 'SK_KEY'],
 [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'PRIVATE_KEY'],
 [/authorization["']?\s*[:=]\s*["']?(?:bearer|token|basic)\s+[A-Za-z0-9_\-.+/=]{20,}/i, 'AUTHORIZATION'],
 [/["'](?:api|access|bot|auth|user|refresh|client|app)_?(?:token|key|secret)["']\s*:\s*["'][A-Za-z0-9_\-.]{24,}["']/i, 'JSON_KHOA']
];

/** Giá trị khóa đang có trong môi trường của bước (và tệp ACCESSTRADE_ENV_FILE): so khớp nguyên văn. */
export function knownValues(env = process.env) {
 const out = new Set();
 // Bỏ chữ giữ chỗ (không có chữ số, vd. giá trị giả trên máy nhà): khóa thật luôn có chữ số.
 const add = (k, v) => { if (/(TOKEN|SECRET|PASSWORD|API_KEY|OFFER_KEY|AUTH_JSON)/.test(k) && String(v || '').trim().length >= 12 && /\d/.test(v)) out.add(String(v).trim()); };
 for (const [k, v] of Object.entries(env)) add(k, v);
 const f = env.ACCESSTRADE_ENV_FILE;
 if (f && existsSync(f)) for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) { const i = line.indexOf('='); if (i > 0) add(line.slice(0, i), line.slice(i + 1)); }
 return [...out];
}

function* tarEntries(buf) {
 let long = null;
 for (let p = 0; p + 512 <= buf.length;) {
  const h = buf.subarray(p, p + 512);
  if (h.every(b => b === 0)) break;
  const str = (a, n) => h.toString('utf8', a, a + n).replace(/\0.*$/s, '');
  const size = parseInt(str(124, 12).trim() || '0', 8);
  if (!Number.isFinite(size) || str(257, 5) !== 'ustar') throw Error('TAR_HONG');
  const type = String.fromCharCode(h[156]), body = buf.subarray(p + 512, p + 512 + size);
  p += 512 + Math.ceil(size / 512) * 512;
  if (type === 'L') { long = body.toString('utf8').replace(/\0.*$/s, ''); continue; }
  if (type === 'x') { const m = /\d+ path=([^\n]+)\n/.exec(body.toString('utf8')); if (m) long = m[1]; continue; }
  if (type === 'g') continue;
  const name = long ?? (str(345, 155) ? str(345, 155) + '/' : '') + str(0, 100);
  long = null;
  yield {name, body: type === '0' || type === '\0' ? body : Buffer.alloc(0)};
 }
}

function* zipEntries(buf) {
 let e = buf.length - 22;
 while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
 if (e < 0) throw Error('ZIP_HONG');
 let p = buf.readUInt32LE(e + 16);
 for (let n = buf.readUInt16LE(e + 10); n > 0; n--) {
  if (buf.readUInt32LE(p) !== 0x02014b50) throw Error('ZIP_HONG');
  const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
  const name = buf.toString('utf8', p + 46, p + 46 + nl);
  p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  const at = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(at, at + csize);
  if (method !== 0 && method !== 8) throw Error('ZIP_KIEU_NEN');
  yield {name, body: method === 8 ? inflateRawSync(raw) : raw};
 }
}

/** Quét một tệp (và ruột tệp nén). Trả [{file, kind}], không kèm giá trị. */
export function scanBuffer(name, buf, known = [], depth = 0) {
 const path = name.replace(/\\/g, '/'), hits = [];
 for (const [re, kind] of BAD_NAME) if (re.test(path.split('!').pop())) hits.push({file: path, kind});
 if (!buf.length) return hits;
 if (depth < MAX_DEPTH && buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
  const inner = gunzipSync(buf);
  if (inner.length > 262 && inner.toString('latin1', 257, 262) === 'ustar') { for (const x of tarEntries(inner)) hits.push(...scanBuffer(path + '!' + x.name, x.body, known, depth + 1)); return hits; }
  return [...hits, ...scanBuffer(path + '!' + basename(path).replace(/\.gz$/, ''), inner, known, depth + 1)];
 }
 if (depth < MAX_DEPTH && buf.length > 22 && buf.readUInt32LE(0) === 0x04034b50) { for (const x of zipEntries(buf)) hits.push(...scanBuffer(path + '!' + x.name, x.body, known, depth + 1)); return hits; }
 for (const v of known) if (buf.includes(v)) { hits.push({file: path, kind: 'KHOP_KHOA_DANG_DUNG'}); break; }
 const text = buf.toString('latin1');
 for (const [re, kind] of BAD_TEXT) if (re.test(text)) hits.push({file: path, kind});
 return hits;
}

const globRe = g => new RegExp('^' + g.split(/(\*\*\/?|\*|\?)/).map(s => s.startsWith('**') ? '.*' : s === '*' ? '[^/]*' : s === '?' ? '[^/]' : s.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('') + '(/.*)?$');

/** Danh sách tệp theo mẫu của upload-artifact (mỗi dòng một đường dẫn/mẫu, "!" là loại trừ). */
export function listFiles(patterns) {
 const norm = s => resolve(s).replace(/\\/g, '/');
 const inc = [], exc = [];
 for (const raw of patterns) { const s = String(raw).trim(); if (!s) continue; if (s.startsWith('!')) exc.push(globRe(norm(s.slice(1)))); else inc.push(norm(s)); }
 const out = new Set();
 const walk = (p, re) => {
  let st; try { st = statSync(p); } catch { return; }
  if (st.isDirectory()) { if (/(^|\/)(\.git|node_modules)$/.test(p) && re) return; for (const n of readdirSync(p)) walk(p + '/' + n, re); return; }
  if ((!re || re.test(p)) && !exc.some(x => x.test(p))) out.add(p);
 };
 for (const p of inc) {
  const i = p.search(/[*?]/);
  if (i < 0) walk(p, null); else walk(p.slice(0, p.lastIndexOf('/', i)) || '/', globRe(p));
 }
 return [...out];
}

export function scanPaths(patterns, env = process.env) {
 const known = knownValues(env), files = listFiles(patterns), hits = [], errors = [];
 for (const f of files) try { hits.push(...scanBuffer(f, readFileSync(f), known)); } catch (e) { errors.push({file: f, why: /^[A-Z_]+$/.test(e?.message || '') ? e.message : e?.code || 'KHONG_DOC_DUOC'}); }
 return {files: files.length, hits, errors};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const args = process.argv.slice(2), patterns = args.length ? args : String(process.env.NOP_PATHS || '').split(/\r?\n/);
 const r = scanPaths(patterns);
 for (const h of r.hits) console.log('CO_KHOA ' + h.kind + ' ' + h.file);
 for (const e of r.errors) console.log('KHONG_QUET_DUOC ' + e.why + ' ' + e.file);
 console.log('QUET_KHOA ' + JSON.stringify({files: r.files, co_khoa: r.hits.length, khong_quet_duoc: r.errors.length}));
 process.exit(r.hits.length ? 1 : r.errors.length ? 2 : 0);
}
