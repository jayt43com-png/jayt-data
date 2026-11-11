import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {copyGate} from '../lib/copy-gate.mjs';

const configPath = new URL('../config/ui-string-allow.json', import.meta.url);
const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
// v2 wording supplements the shared copyGate without importing its length/URL policy.
const v2 = /(?<![a-z0-9])(?:tiep thi|doi tac|niem yet nguon|tien hang|phan loai|cap nhat|du lieu|he thong|snapshot|chua xac dinh|chua the|soc|hot|sieu|khung|co hoi cuoi|dung bo lo)(?![a-z0-9])/iu;
function forbidden(text) {
 const clean = text.replace(/https?:\/\/\S+|www\.\S+|\/go\/\S+/giu, '').replace(/[<>\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim();
 if (!clean) return false;
 if (v2.test(fold(clean)) || /chua co.*trong lan cap nhat/iu.test(fold(clean))) return true;
 // Overlapping windows keep copyGate's 650-character budget out of this lint.
 for (let i = 0; i < clean.length; i += 500) if (!copyGate(clean.slice(i, i + 650))) return true;
 return false;
}
function decode(text) {
 return text.replace(/\\u\{([\da-f]+)\}|\\u([\da-f]{4})|\\x([\da-f]{2})|\\([\s\S])/giu,
  (_, wide, unicode, hex, escaped) => wide || unicode || hex ? String.fromCodePoint(parseInt(wide || unicode || hex, 16)) : ({n: '\n', r: '\r', t: '\t'}[escaped] ?? escaped));
}
function entities(text) {
 return text.replace(/&#(x[\da-f]+|\d+);|&(amp|lt|gt|quot|apos|nbsp);/giu, (_, code, name) => {
  if (!code) return {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '}[name.toLowerCase()];
  const point = parseInt(code.replace(/^x/i, ''), /^x/i.test(code) ? 16 : 10);
  return point <= 0x10ffff ? String.fromCodePoint(point) : _;
 });
}
// Lex literals without evaluating interface code. Template expressions are scanned too.
function javascript(source, emit, base = 0) {
 let i = 0;
 function code(expression = false) {
  let depth = 0, canRegex = true;
  while (i < source.length) {
   const c = source[i];
   if (source.startsWith('//', i)) { const end = source.indexOf('\n', i); i = end < 0 ? source.length : end; continue; }
   if (source.startsWith('/*', i)) { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; continue; }
   if (c === '"' || c === "'" || c === '`') { literal(c); canRegex = false; continue; }
   if (c === '/' && canRegex) {
    let bracket = false; i++;
    while (i < source.length) {
     if (source[i] === '\\') { i += 2; continue; }
     if (source[i] === '[') bracket = true;
     if (source[i] === ']') bracket = false;
     if (source[i++] === '/' && !bracket) break;
    }
    while (/[a-z]/i.test(source[i] || '') && i < source.length) i++;
    canRegex = false; continue;
   }
   if (/[\w$]/u.test(c)) {
    const start = i++;
    while (i < source.length && /[\w$]/u.test(source[i])) i++;
    canRegex = /^(?:return|throw|case|typeof|void|delete|yield|await|in|of|instanceof)$/.test(source.slice(start, i));
    continue;
   }
   if (c === '{') depth++;
   if (c === '}') { if (expression && depth === 0) { i++; return; } depth--; }
   if (!/\s/u.test(c)) canRegex = !/[)\]}]/u.test(c);
   i++;
  }
 }
 function literal(quote) {
  let start = ++i, parts = [], first = start;
  while (i < source.length) {
   if (source[i] === '\\') { i += 2; continue; }
   if (source[i] === quote) { parts.push(decode(source.slice(start, i))); i++; break; }
   if (quote === '`' && source.startsWith('${', i)) {
    parts.push(decode(source.slice(start, i)), ' '); i += 2; code(true); start = i; continue;
   }
   i++;
  }
  const text = parts.join('');
  if (/<[a-z][\s>]/iu.test(text) || /<[a-z][\w-]*\s/iu.test(text)) html(text, (value, offset) => emit(value, base + first + offset));
  else emit(text, base + first);
 }
 code();
}
function html(source, emit) {
 const token = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<[^>]*>|[^<]+/giu;
 for (const match of source.matchAll(token)) {
  const text = match[0], offset = match.index;
  if (/^<!--|^<style\b/iu.test(text)) continue;
  if (/^<script\b/iu.test(text)) {
   if (/\btype\s*=\s*["']application\/(?:ld\+)?json["']/iu.test(text)) continue;
   const start = text.indexOf('>') + 1;
   javascript(text.slice(start, text.lastIndexOf('</')), emit, offset + start);
  } else if (text.startsWith('<')) {
   for (const attr of text.matchAll(/\s(?:title|alt|placeholder|aria-label|aria-description|value)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu)) {
    const value = attr[1] ?? attr[2] ?? attr[3];
    emit(entities(value), offset + attr.index + attr[0].indexOf(value));
   }
  } else emit(entities(text), offset);
 }
}
export function lintSource(source, file, allow = []) {
 const violations = [];
 const emit = (text, offset) => {
  text = text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!forbidden(text) || allow.some(entry => entry.file === file && entry.text === text)) return;
  violations.push({file, line: source.slice(0, offset).split('\n').length, text: [...text].slice(0, 80).join('')});
 };
 if (file.endsWith('.html')) html(source, emit); else javascript(source, emit);
 return violations;
}
export async function lintDirectory(directory, config) {
 if (!config || typeof config.studioDirectory !== 'string' || !config.studioDirectory.trim() || !Array.isArray(config.allow) ||
     config.allow.some(entry => !entry || !['index.html', 'd4-app.js'].includes(entry.file) || typeof entry.text !== 'string' || !entry.text.trim() || typeof entry.reason !== 'string' || !entry.reason.trim())) throw Error('UI_STRING_CONFIG_INVALID');
 const root = resolve(directory || fileURLToPath(new URL('..', configPath)), directory ? '.' : config.studioDirectory);
 const violations = [];
 for (const file of ['index.html', 'd4-app.js']) violations.push(...lintSource(await readFile(resolve(root, file), 'utf8'), file, config.allow));
 return violations;
}
export async function main(args = process.argv.slice(2)) {
 if (args.length > 1 || args[0]?.startsWith('--')) throw Error('Usage: node scripts/ui-string-lint.mjs [studio-directory]');
 const violations = await lintDirectory(args[0], JSON.parse(await readFile(configPath, 'utf8')));
 for (const item of violations) console.error(`${item.file}:${item.line}: ${item.text}`);
 console.log(`UI_STRING_LINT ${violations.length ? 'FAIL' : 'PASS'} (${violations.length})`);
 return violations.length ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 main().then(code => { process.exitCode = code; }).catch(error => { console.error(`UI_STRING_LINT FAIL: ${error.message}`); process.exitCode = 1; });
}
