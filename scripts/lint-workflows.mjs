import {readdir, readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// Dependency-free workflow lint (no YAML library on the runner). It is a guard,
// not a full YAML parser; full parsing is checked separately in review.
const ALLOWED_SECRETS = new Set(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'ACCESSTRADE_API_TOKEN',
 'LAZAFFILIATE_EXPORT_URL', 'LAZAFFILIATE_EXPORT_TOKEN', 'SHOPEE_AFFILIATE_EXPORT_URL', 'SHOPEE_AFFILIATE_EXPORT_TOKEN', 'SHOPEE_OPENAPI_STATUS_URL',
 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'GITHUB_TOKEN', 'CODEX_API_KEY', 'CODEX_AUTH_JSON', 'GEMINI_API_KEY']);
const SECRET_LITERAL = [/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/, /\bcfut_[A-Za-z0-9]{20,}/, /\bghp_[A-Za-z0-9]{30,}/, /\bgithub_pat_[A-Za-z0-9_]{30,}/];

export function lintWorkflow(name, text) {
 const errors = [];
 if (/\t/.test(text)) errors.push('TAB_CHARACTER');
 for (const key of ['name:', 'on:', 'jobs:', 'permissions:']) if (!new RegExp('^' + key, 'm').test(text)) errors.push('MISSING_' + key.slice(0, -1).toUpperCase());
 for (const match of text.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g)) if (!ALLOWED_SECRETS.has(match[1])) errors.push('SECRET_NOT_ALLOWED:' + match[1]);
 if (SECRET_LITERAL.some(pattern => pattern.test(text))) errors.push('SECRET_LITERAL');
 if (/\bgit\s+push\b/.test(text)) errors.push('GIT_PUSH_FORBIDDEN');
 if (/pages deploy[^\n]*--project-name[=\s]+jayt-studio(?!-preview)/.test(text)) errors.push('PRODUCTION_BRANCH_FORBIDDEN');
 for (const match of text.matchAll(/uses:\s*([^\s@]+)\s*$/gm)) {
  if (!/^\.\/\.github\/workflows\/[A-Za-z0-9_-]+\.ya?ml$/.test(match[1])) errors.push('UNPINNED_ACTION');
 }
 if (/^\s*pull_request_target:/m.test(text)) errors.push('PULL_REQUEST_TARGET_FORBIDDEN');
 return errors.map(code => name + ':' + code);
}

export async function lintAll(dir = '.github/workflows') {
 const errors = [];
 for (const file of (await readdir(dir)).filter(item => /\.ya?ml$/.test(item))) {
  errors.push(...lintWorkflow(file, await readFile(dir + '/' + file, 'utf8')));
 }
 return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const errors = await lintAll();
 console.log(errors.length ? 'Workflow lint FAIL\n' + errors.join('\n') : 'Workflow lint PASS');
 process.exitCode = errors.length ? 1 : 0;
}

