import {readdir, readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

// Dependency-free workflow lint (no YAML library on the runner). It is a guard,
// not a full YAML parser; full parsing is checked separately in review.
const ALLOWED_SECRETS = new Set(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'ACCESSTRADE_API_TOKEN',
 'LAZAFFILIATE_EXPORT_URL', 'LAZAFFILIATE_EXPORT_TOKEN', 'SHOPEE_AFFILIATE_EXPORT_URL', 'SHOPEE_AFFILIATE_EXPORT_TOKEN', 'SHOPEE_OPENAPI_STATUS_URL',
 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'GITHUB_TOKEN', 'CODEX_API_KEY', 'CODEX_AUTH_JSON', 'GEMINI_API_KEY']);
const SECRET_LITERAL = [/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/, /\bcfut_[A-Za-z0-9]{20,}/, /\bghp_[A-Za-z0-9]{30,}/, /\bgithub_pat_[A-Za-z0-9_]{30,}/];

// 11/12 M3 (TĐH duyệt): danh sách cho phép THEO TỪNG tệp (config/workflow-allow.json), không nới danh sách chung.
// allow = {secrets: [...], push_paths: [...]}: secret ngoài danh sách chung chỉ hợp lệ ở tệp đã khai; git push chỉ hợp lệ khi
// tệp có push_paths và MỌI 'git add' trong tệp chỉ thêm đường dẫn khớp push_paths ('.', thư mục gốc, biến shell đều đỏ).
const pathMatch = (token, pattern) => new RegExp('^' + pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$').test(token);

export function gitAddPaths(code) {
 const out = [];
 for (const m of code.matchAll(/\bgit\s+add\b([^\n;&|]*)/g)) {
  const tokens = m[1].trim().split(/\s+/).filter(Boolean).filter(t => !/^-/.test(t));
  out.push(tokens.length ? tokens : ['']);
 }
 return out.flat();
}

// 12/12 M1 (TĐH, sau vụ lộ khóa state-seed.tgz): kho công khai -> mọi artifact đi qua .github/actions/nop-artifact (quét khóa rồi mới nộp),
// mọi gh release create/upload phải có scripts/quet-khoa.mjs đứng trước trong cùng tệp.
export function lintUpload(name, text) {
 const code = text.split('\n').map(line => /^\s*#/.test(line) ? '' : line).join('\n'), errors = [];
 if (/uses:\s*actions\/upload-artifact@/.test(code)) errors.push('ARTIFACT_CHUA_QUET_KHOA');
 const release = code.search(/\bgh\s+release\s+(?:create|upload)\b/), scan = code.search(/\bnode\s+\S*scripts\/quet-khoa\.mjs\s/);
 if (release >= 0 && (scan < 0 || scan > release)) errors.push('RELEASE_CHUA_QUET_KHOA');
 return errors.map(item => name + ':' + item);
}

// 12/12 M1 (TĐH, SO_KHOA_MAY_TREN_MAY.md): tệp của máy đã khóa phải đúng mã git đã ghi trong config/khoa-may.json.
// Muốn đổi: thêm dòng mo_khoa {tep, ma_moi, ly_do, nguoi_duyet, ngay} khớp đúng mã mới. Đổi mà không có dòng đó = đỏ.
export const blobSha = data => { const body = Buffer.from(Buffer.from(data).toString('latin1').replace(/\r\n/g, '\n'), 'latin1'); return createHash('sha1').update('blob ' + body.length + '\0').update(body).digest('hex'); };
export function lintKhoa(config, read) {
 const errors = [];
 if (!Array.isArray(config?.khoa) || !config.khoa.length || !Array.isArray(config.mo_khoa)) return ['khoa-may.json:INVALID'];
 for (const may of config.khoa) {
  if (!/^[a-f0-9]{40}$/.test(may?.ma || '') || !may.tep) { errors.push('khoa-may.json:MA_TEP_SAI:' + (may?.tep || '?')); continue; }
  const body = read(may.tep);
  if (body === null) { errors.push(may.tep + ':MAY_DA_KHOA_BI_XOA'); continue; }
  const ma = blobSha(body);
  if (ma === may.ma) continue;
  const mo = config.mo_khoa.find(x => x?.tep === may.tep && x.ma_moi === ma);
  if (!mo) errors.push(may.tep + ':MAY_DA_KHOA_BI_DOI:' + ma);
  else if (String(mo.ly_do || '').trim().length < 10 || !String(mo.nguoi_duyet || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(mo.ngay || '')) errors.push(may.tep + ':MO_KHOA_THIEU_LY_DO');
 }
 return errors;
}

export async function lintKho(dir = '.github/workflows', khoaFile = 'config/khoa-may.json') {
 const errors = [];
 let config = null;
 try { config = JSON.parse(await readFile(khoaFile, 'utf8')); } catch { /* báo INVALID bên dưới */ }
 errors.push(...lintKhoa(config, file => { try { return readFileSync(file); } catch { return null; } }));
 // Máy đã khóa trước khi có cổng quét: chờ TĐH mở khóa, ghi rõ trong cho_quet_khoa để không bị quên.
 const cho = new Set(config?.cho_quet_khoa || []);
 for (const file of (await readdir(dir)).filter(item => /\.ya?ml$/.test(item))) if (!cho.has(file)) errors.push(...lintUpload(file, await readFile(dir + '/' + file, 'utf8')));
 return errors;
}

export function lintWorkflow(name, text, allow = {}) {
 const errors = [];
 const code = text.split('\n').filter(line => !/^\s*#/.test(line)).join('\n'); // chữ trong dòng chú thích không phải lệnh
 const okSecrets = new Set(allow.secrets || []), pushPaths = allow.push_paths || [];
 if (/\t/.test(text)) errors.push('TAB_CHARACTER');
 for (const key of ['name:', 'on:', 'jobs:', 'permissions:']) if (!new RegExp('^' + key, 'm').test(text)) errors.push('MISSING_' + key.slice(0, -1).toUpperCase());
 for (const match of code.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g)) if (!ALLOWED_SECRETS.has(match[1]) && !okSecrets.has(match[1])) errors.push('SECRET_NOT_ALLOWED:' + match[1]);
 if (SECRET_LITERAL.some(pattern => pattern.test(text))) errors.push('SECRET_LITERAL');
 if (/\bgit\s+push\b/.test(code)) {
  if (!pushPaths.length) errors.push('GIT_PUSH_FORBIDDEN');
  else for (const token of gitAddPaths(code)) if (!pushPaths.some(p => pathMatch(token, p))) errors.push('GIT_ADD_NOT_ALLOWED:' + (token || '(trong)'));
 }
 if (/pages deploy[^\n]*--project-name[=\s]+jayt-studio(?!-preview)/.test(text)) errors.push('PRODUCTION_BRANCH_FORBIDDEN');
 for (const match of text.matchAll(/uses:\s*([^\s@]+)\s*$/gm)) {
  if (!/^\.\/\.github\/workflows\/[A-Za-z0-9_-]+\.ya?ml$|^\.\/(?:v2\/jayt-data\/)?\.github\/actions\/[a-z0-9-]+$/.test(match[1])) errors.push('UNPINNED_ACTION');
 }
 if (/^\s*pull_request_target:/m.test(text)) errors.push('PULL_REQUEST_TARGET_FORBIDDEN');
 return errors.map(code => name + ':' + code);
}

export async function lintAll(dir = '.github/workflows', allowFile = 'config/workflow-allow.json') {
 const errors = [];
 let allow = {};
 try { allow = JSON.parse(await readFile(allowFile, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') errors.push('workflow-allow.json:INVALID'); }
 for (const file of (await readdir(dir)).filter(item => /\.ya?ml$/.test(item))) {
  errors.push(...lintWorkflow(file, await readFile(dir + '/' + file, 'utf8'), allow[file] || {}));
 }
 return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 // --kho: chỉ khóa máy + cổng quét khóa (chạy ở workflow-lint mỗi lần đổi workflow); không cờ: toàn bộ.
 const errors = [...(process.argv.includes('--kho') ? [] : await lintAll()), ...await lintKho()];
 console.log(errors.length ? 'Workflow lint FAIL\n' + errors.join('\n') : 'Workflow lint PASS');
 process.exitCode = errors.length ? 1 : 0;
}

