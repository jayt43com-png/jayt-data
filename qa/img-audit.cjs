#!/usr/bin/env node
'use strict';

// Read-only, offline FABLE_L checks. Remote HTTP/decode failures require phase 2.
// Usage: node qa/img-audit.cjs snapshot.json [rendered-html-directory]
const fs = require('node:fs');
const path = require('node:path');
const emoji = /[©®™]\uFE0F|(?![©®™])[\p{Emoji_Presentation}\p{Extended_Pictographic}]|[0-9#*]\uFE0F?\u20E3/u;
const positive = n => Number.isInteger(n) && n > 0;
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const normalize = s => String(s).trim().normalize('NFC').replace(/\s+/g, ' ');

function decode(s) {
 return s.replace(/&#(x[\da-f]+|\d+);?|&(amp|quot|apos|lt|gt|nbsp);/gi, (all, num, named) => {
  if (named) return {amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' '}[named.toLowerCase()];
  const n = num[0].toLowerCase() === 'x' ? parseInt(num.slice(1), 16) : Number(num);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
 });
}

function attributes(tag) {
 const attrs = Object.create(null);
 for (const m of tag.replace(/^<\/?[\w:-]+/, '').matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
  attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
 }
 return attrs;
}

function auditSnapshot(snapshot) {
 const issues = [];
 const add = (code, location) => issues.push({code, location});
 if (!object(snapshot) || !Array.isArray(snapshot.shelves)) {
  add('SNAPSHOT_INVALID', '$'); return issues;
 }
 function visit(value, location) {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'media')) {
   const m = value.media;
   if (!object(m)) add('MEDIA_INVALID', location + '.media');
   else {
    for (const key of ['width', 'height']) if (!positive(m[key])) add('MEDIA_' + key.toUpperCase(), location + '.media.' + key);
    if (typeof m.placeholderColor !== 'string' || !/^#[\da-f]{6}$/i.test(m.placeholderColor)) add('MEDIA_PLACEHOLDER', location + '.media.placeholderColor');
    if (m.src === null) {
     if (m.fallback?.active !== true || !normalize(m.fallback?.text ?? '')) add('MEDIA_FALLBACK', location + '.media.fallback');
    } else if (typeof m.src !== 'string' || !m.src.trim() || /^(?:data:|javascript:|about:)/i.test(m.src)) add('MEDIA_SRC', location + '.media.src');
   }
  } else if (typeof value.image === 'string' && value.image) add('MEDIA_MISSING', location + '.media');
  for (const [key, child] of Object.entries(value)) visit(child, `${location}.${key}`);
 }
 visit(snapshot, '$');
 return issues;
}

function cssIssues(css, location) {
 const clean = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\\([\da-f]{1,6})\s?/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
 const issues = [];
 if (emoji.test(clean)) issues.push({code: 'HTML_EMOJI', location});
 for (const m of clean.matchAll(/(?:^|[;{])\s*((?:-webkit-)?(?:box-shadow|backdrop-filter))\s*:\s*([^;}]+)/gi)) {
  if (!/^none\s*(?:!important)?\s*$/i.test(m[2])) issues.push({code: /shadow/i.test(m[1]) ? 'CSS_SHADOW' : 'CSS_BACKDROP', location});
 }
 if (/(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/i.test(clean)) issues.push({code: 'CSS_GRADIENT', location});
 return issues;
}

function auditHtml(html, {snapshot, file = 'inline.html', root, readAsset} = {}) {
 const issues = [], add = (code, location) => issues.push({code, location});
 const media = new Map();
 for (const shelf of snapshot?.shelves ?? []) for (const item of shelf.items ?? []) {
  if (item.media?.src) media.set(item.media.src, item.title);
 }
 // Ignore inert scripts/comments; style contents are checked as CSS, not visible copy.
 let markup = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
 markup = markup.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_, css) => {
  issues.push(...cssIssues(css, file)); return '';
 });
 const tokens = [...markup.matchAll(/<[^>"']*(?:"[^"]*"|'[^']*'|[^>"']*)*>|[^<]+/g)];
 const symbols = new Set([...markup.matchAll(/<symbol\b[^>]*>/gi)].map(m => attributes(m[0]).id));
 function localAsset(url, location) {
  if (!root || !readAsset || /^(?:https?:)?\/\//i.test(url) || url.startsWith('#')) return;
  try {
   const pathname = decodeURIComponent(url.split(/[?#]/)[0]);
   const target = path.resolve(pathname.startsWith('/') ? root : path.dirname(file), '.' + (pathname.startsWith('/') ? pathname : '/' + pathname));
   const relative = path.relative(root, target);
   if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('outside root');
   return {content: String(readAsset(target)), target};
  } catch { add('HTML_BROKEN_ASSET', location); }
 }
 for (const [index, token] of tokens.entries()) {
  const text = token[0], location = `${file}:token:${index + 1}`;
  if (!text.startsWith('<')) { if (emoji.test(decode(text))) add('HTML_EMOJI', location); continue; }
  if (/^<\//.test(text)) continue;
  const a = attributes(text), tag = /^<([\w:-]+)/.exec(text)?.[1].toLowerCase();
  if (emoji.test([a.alt, a.title, a['aria-label']].filter(Boolean).join(' '))) add('HTML_EMOJI', location);
  if (a.style) issues.push(...cssIssues(a.style, location));
  if (tag === 'link' && a.rel?.toLowerCase() === 'stylesheet' && a.href && root && readAsset && !/^(?:https?:)?\/\//i.test(a.href)) {
   const asset = localAsset(a.href, location);
   if (asset) issues.push(...cssIssues(asset.content, asset.target));
  }
  const logo = /(?:logo|brand)/i.test([a.class, a.id, a.src, a.alt, a['aria-label']].filter(Boolean).join(' ')) ||
   [a.alt, a['aria-label']].some(label => /^(?:shopee|tiktok(?: shop)?|lazada|tiki|jayt|jt)$/i.test(label ?? ''));
  if (tag === 'img') {
   for (const key of ['width', 'height']) if (!/^\d+$/.test(a[key] ?? '') || !positive(Number(a[key]))) add('HTML_' + key.toUpperCase(), location);
   const decorative = a.role === 'presentation' || a['aria-hidden'] === 'true';
   const expected = media.get(a.src) ?? a['data-title'];
   if (!Object.hasOwn(a, 'alt') || decorative && a.alt !== '' || !decorative &&
       (!normalize(a.alt ?? '') || /^(?:image|img|photo|picture|ảnh|hình ảnh|logo)$/i.test(normalize(a.alt)) ||
        expected && normalize(a.alt) !== normalize(expected))) add('HTML_ALT', location);
   if (!a.src?.trim() || /^(?:data:|javascript:|about:)/i.test(a.src)) add('HTML_BROKEN_IMAGE', location);
   else localAsset(a.src, location);
   if (!a.onerror?.trim()) add('HTML_FALLBACK', location);
   if (logo) add('HTML_LOGO_SPRITE', location);
  }
  if (tag === 'use') {
   const href = a.href ?? a['xlink:href'] ?? '';
   const [asset, id] = href.split('#');
   if (!id || asset && !/(?:^|[/-])[^/]*sprite[^/]*\.svg$/i.test(asset) || !asset && !symbols.has(id)) add('HTML_LOGO_SPRITE', location);
   else if (asset) {
    const local = localAsset(asset, location);
    if (local && ![...local.content.matchAll(/<symbol\b[^>]*>/gi)].some(m => attributes(m[0]).id === id)) add('HTML_LOGO_SPRITE', location);
   }
  }
  if (tag === 'svg' && logo && !/<use\b/i.test(markup.slice(token.index + text.length).split(/<\/svg\s*>/i)[0])) add('HTML_LOGO_SPRITE', location);
 }
 return issues;
}

function run(args = process.argv.slice(2)) {
 if (args.length < 1 || args.length > 2 || args.some(a => a.startsWith('--'))) throw Error('Cách chạy: node qa/img-audit.cjs snapshot.json [thư-mục-HTML]');
 const snapshot = JSON.parse(fs.readFileSync(args[0], 'utf8'));
 const issues = auditSnapshot(snapshot);
 let htmlCount = 0;
 if (args[1]) {
  const root = path.resolve(args[1]);
  function scan(dir) {
   for (const entry of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) { issues.push({code: 'HTML_SYMLINK', location: file}); continue; }
    if (entry.isDirectory()) scan(file);
    else if (/\.html?$/i.test(entry.name)) {
     htmlCount++;
     issues.push(...auditHtml(fs.readFileSync(file, 'utf8'), {snapshot, file, root, readAsset: target => {
      const real = fs.realpathSync(target), relative = path.relative(root, real);
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('outside root');
      return fs.readFileSync(real, 'utf8');
     }}));
    }
   }
  }
  scan(root);
  if (!htmlCount) issues.push({code: 'HTML_EMPTY', location: root});
 }
 for (const issue of issues) console.error(`${issue.code} ${issue.location}`);
 console.log(`IMG_AUDIT ${issues.length ? 'FAIL' : 'PASS'} errors=${issues.length} html=${htmlCount}`);
 return issues.length ? 1 : 0;
}

module.exports = {auditSnapshot, auditHtml, run};
if (require.main === module) {
 try { process.exitCode = run(); }
 catch (error) { console.error('IMG_AUDIT FAIL ' + error.message); process.exitCode = 1; }
}
