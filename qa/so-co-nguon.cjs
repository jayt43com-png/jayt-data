#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const numericKey = /^(?:price.*|lat|lng|open_hour|close_hour|discount.*|saving.*|sold|rating)$/;
const literalKey = /^(?:lat|lng|price.*|open.*|close.*)$/;

// Exact paths only: these existing synthetic regression inputs are not web evidence.
// no-source-ok: raw AccessTrade fixture fields intentionally lack normalized provenance.
const fixtureExceptions = {
 'fixtures/at-datafeed-lazada.sample.json': ['$.data[0].price', '$.data[0].discount'],
 'fixtures/at-datafeed-shopee.sample.json': [
  '$.data[0].price', '$.data[0].discount', '$.data[0].discount_rate',
  '$.data[1].price', '$.data[1].discount', '$.data[1].discount_rate',
  '$.data[2].price', '$.data[2].discount', '$.data[2].discount_rate'
 ],
 // no-source-ok: synthetic coupon API shapes, including deliberately incomplete rows.
 'fixtures/d5-data.sample.json': [
  '$.accessTrade.data[0].discount_value', '$.accessTrade.data[1].discount_value',
  '$.accessTrade.data[2].discount_value', '$.accessTrade.data[3].discount_value',
  '$.accessTrade.data[4].discount_value', '$.accessTrade.data[4].discount_percentage',
  '$.accessTrade.data[5].discount_value', '$.accessTrade.data[6].discount_value',
  '$.accessTrade.data[7].discount_value', '$.accessTrade.data[7].coupons[1].discount_percentage'
 ],
 // no-source-ok: dashboard rendering fixture uses legacy source.checkedAt, not observed_at.
 'fixtures/dashboard/site-snapshot.json': ['$.shelves[0].items[0].priceVnd', '$.shelves[0].items[1].priceVnd'],
 // no-source-ok: synthetic partner raw feed, not a normalized observation.
 'fixtures/partner-sync.sample.json': ['$.shopee[0].price', '$.shopee[0].discount', '$.shopee[0].discount_rate'],
 // no-source-ok: product API regression includes missing/invalid price examples on purpose.
 'fixtures/tiktokshop-product-feeds.sample.json': [
  '$.data[2].priceMin', '$.data[2].priceMax', '$.data[3].priceMin', '$.data[3].priceMax',
  '$.data[11].priceMin', '$.data[11].priceMax'
 ]
};

function jsonIssues(data) {
 const issues = [];
 function visit(value, context, location) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value) && (Object.hasOwn(value, 'source') || Object.hasOwn(value, 'observed_at'))) context = value;
  const source = context?.source;
  const sourced = (typeof source === 'string' ? source.trim().length > 0 :
   source && typeof source === 'object' && !Array.isArray(source) && Object.keys(source).length > 0) &&
   typeof context?.observed_at === 'string' && context.observed_at.trim().length > 0;
  for (const [key, child] of Object.entries(value)) {
   const childPath = Array.isArray(value) ? `${location}[${key}]` :
    /^[A-Za-z_$][\w$]*$/.test(key) ? `${location}.${key}` : `${location}[${JSON.stringify(key)}]`;
   if (typeof child === 'number' && numericKey.test(key) && !sourced) {
    issues.push({path: childPath, message: 'thieu source hoac observed_at'});
   }
   visit(child, context, childPath);
  }
 }
 visit(data, null, '$');
 return issues;
}

// Tokenize without executing/importing the input. Strings and comments cannot create keys.
function tokensOf(code) {
 const tokens = [], markers = new Set();
 let i = 0, line = 1;
 while (i < code.length) {
  const start = i, atLine = line, c = code[i];
  if (/\s/.test(c)) { if (c === '\n') line++; i++; continue; }
  if (code.startsWith('//', i) || code.startsWith('/*', i)) {
   const single = code[i + 1] === '/';
   const end = code.indexOf(single ? '\n' : '*/', i + 2);
   i = end < 0 ? code.length : end + (single ? 0 : 2);
   const comment = code.slice(start, i);
   if (single && /^\/\/\s*no-source-ok\b/.test(comment)) {
    markers.add(atLine);
    if (!tokens.length || tokens.at(-1).line < atLine) markers.add(atLine + 1);
   }
   line += (comment.match(/\n/g) || []).length;
   continue;
  }
  if (c === '"' || c === "'" || c === '`') {
   i++;
   while (i < code.length) {
    if (code[i] === '\n') line++;
    if (code[i] === '\\') { i += 2; continue; }
    if (code[i++] === c) break;
   }
   const raw = code.slice(start + 1, i - 1);
   tokens.push({value: raw, string: true, line: atLine});
   continue;
  }
  // Regex literals (including character classes) are data, not array/object syntax.
  if (c === '/' && (!tokens.length || /^(?:=|\(|:|,|return|=>|!|\[)$/.test(tokens.at(-1).value))) {
   let inClass = false;
   i++;
   while (i < code.length) {
    const next = code[i++];
    if (next === '\\') { i++; continue; }
    if (next === '[') inClass = true;
    if (next === ']') inClass = false;
    if (next === '/' && !inClass) break;
   }
   while (/[a-z]/i.test(code[i] || '') && i < code.length) i++;
   tokens.push({value: '<regex>', string: true, line: atLine});
   continue;
  }
  const word = /^[\w$]+/.exec(code.slice(i));
  i += word ? word[0].length : 1;
  tokens.push({value: word ? word[0] : c, line: atLine});
 }
 return {tokens, markers};
}

function moduleIssues(code) {
 const {tokens, markers} = tokensOf(code), stack = [], issues = [];
 for (let i = 0; i < tokens.length; i++) {
  const token = tokens[i], prev = tokens[i - 1], next = tokens[i + 1];
  const top = stack.at(-1);
  if (top?.kind === '[' && (token.string || token.value !== ',' && token.value !== ']')) top.element = true;
  if (literalKey.test(token.value) && (next?.value === ':' ||
      !token.string && top?.kind === '{' && [',', '}'].includes(next?.value)) &&
      (prev?.value === '{' || prev?.value === ',') && !markers.has(token.line)) {
   for (const frame of stack) if (frame.literal) frame.key = true;
  }
  if (!token.string && ['[', '{', '('].includes(token.value)) {
   const computed = prev && (prev.string || /^[\w$]+$/.test(prev.value) && !['return', 'yield', 'default', 'await'].includes(prev.value) || [']', ')'].includes(prev.value));
   stack.push({kind: token.value, literal: token.value === '[' && !computed, line: token.line,
    exempt: markers.has(token.line), count: 0, element: false, key: false});
  } else if (!token.string && token.value === ',' && top?.kind === '[') {
   if (top.element) top.count++;
   top.element = false;
  } else if (!token.string && [']', '}', ')'].includes(token.value)) {
   const frame = stack.pop();
   if (frame?.literal && !frame.exempt && frame.key && frame.count + Number(frame.element) >= 3) {
    issues.push({path: `$:line:${frame.line}`, message: 'du lieu viet cung trong ma'});
   }
  }
 }
 return issues;
}

function filesIn(target) {
 const stat = fs.statSync(target);
 if (!stat.isDirectory()) {
  if (!/\.(json|mjs)$/.test(target)) throw Error('chi nhan tep .json/.mjs: ' + target);
  return [target];
 }
 return fs.readdirSync(target).sort().flatMap(name => filesInEntry(path.join(target, name)));
}
function filesInEntry(target) {
 return fs.statSync(target).isDirectory() || /\.(json|mjs)$/.test(target) ? filesIn(target) : [];
}
function main(args = process.argv.slice(2)) {
 const targets = args.length ? args : ['data', 'state/out', 'fixtures'].filter(dir => fs.existsSync(dir));
 let failed = false, checked = 0;
 for (const target of targets) {
  let files;
  try { files = filesIn(target); } catch (error) { console.error(`${target}: ${error.message}`); failed = true; continue; }
  for (const file of files) {
   checked++;
   try {
    const text = fs.readFileSync(file, 'utf8');
    const issues = file.endsWith('.json') ? jsonIssues(JSON.parse(text.replace(/^\uFEFF/, ''))) : moduleIssues(text);
    const relative = path.relative(root, path.resolve(file)).split(path.sep).join('/');
    for (const issue of issues) {
     if (file.endsWith('.json') && fixtureExceptions[relative]?.includes(issue.path)) continue;
     console.error(`${file}:${issue.path}: ${issue.message}`);
     failed = true;
    }
   } catch (error) { console.error(`${file}: ${error.message}`); failed = true; }
  }
 }
 if (!failed) console.log(`so-co-nguon PASS (${checked} tep)`);
 return failed ? 1 : 0;
}

module.exports = {jsonIssues, moduleIssues, main};
if (require.main === module) process.exitCode = main();
