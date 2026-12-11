import {readdir, readFile} from 'node:fs/promises';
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
  if (!/^\.\/\.github\/workflows\/[A-Za-z0-9_-]+\.ya?ml$/.test(match[1])) errors.push('UNPINNED_ACTION');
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
 const errors = await lintAll();
 console.log(errors.length ? 'Workflow lint FAIL\n' + errors.join('\n') : 'Workflow lint PASS');
 process.exitCode = errors.length ? 1 : 0;
}

