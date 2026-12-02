'use strict';
// V2-365: read-only image gate (jayt-kiem-thi-giac). Never edits a snapshot or the UI.
// node scripts/img-audit.cjs <snapshot.json> [builtHtmlDir]   exit 1 when any finding exists.
const fs = require('node:fs');
const path = require('node:path');

const HEX = /^#[0-9a-f]{6}$/i;
const posInt = v => Number.isInteger(v) && v > 0;
const GENERIC_ALT = /^(image|img|photo|picture|logo|banner|thumbnail|anh|ảnh|hinh|hình|untitled|undefined|null)$/i;
// Extended_Pictographic also matches digits/#/(c)/(tm) in some engines; require a non-ASCII pictograph.
const EMOJI = /\p{Emoji_Presentation}|\u{FE0F}/u; // 02/12: chỉ emoji hiện dạng hình; ★ điểm đánh giá, © ghi nguồn là ký hiệu chữ

function ratioOf(text) {
  const m = /^(\d+):(\d+)$/.exec(String(text ?? ''));
  return m ? Number(m[1]) / Number(m[2]) : null;
}

function* itemsOf(snapshot) {
  for (const shelf of snapshot?.shelves ?? []) for (const item of shelf?.items ?? []) yield [shelf, item];
}

// Accepts a snapshot, {snapshot}, or the D1 backup shape [{payload: '<json>'}].
function unwrapSnapshot(value) {
  let v = Array.isArray(value) ? value[0] : value;
  if (v && typeof v.payload === 'string') v = JSON.parse(v.payload);
  else if (v && v.payload && typeof v.payload === 'object') v = v.payload;
  return v?.snapshot && typeof v.snapshot === 'object' ? v.snapshot : v;
}

function auditSnapshot(input) {
  const snapshot = unwrapSnapshot(input), findings = [];
  const add = (code, item, detail) => findings.push({code, where: `${item?.id ?? '?'}`, detail});
  let items = 0;
  for (const [, item] of itemsOf(snapshot)) {
    items++;
    const media = item.media;
    if (media === undefined) continue; // optional field: old snapshots stay valid
    if (!media || typeof media !== 'object') { add('MEDIA_INVALID', item, 'media is not an object'); continue; }
    if (!posInt(media.width) || !posInt(media.height)) add('MEDIA_NO_DIMENSIONS', item, `width=${media.width} height=${media.height}`);
    else {
      const r = ratioOf(media.ratio);
      if (r === null) add('MEDIA_RATIO_INVALID', item, `ratio=${media.ratio}`);
      else if (Math.abs(media.width / media.height - r) / r > 0.01) add('MEDIA_RATIO_MISMATCH', item, `${media.width}x${media.height} vs ${media.ratio}`);
    }
    const hasSrc = typeof media.src === 'string' && media.src !== '';
    if (hasSrc && !HEX.test(media.placeholderColor ?? '')) add('MEDIA_NO_PLACEHOLDER', item, 'image without #rrggbb placeholderColor');
    if (hasSrc && media.fallback?.active !== false) add('MEDIA_FALLBACK_MISMATCH', item, 'has src but fallback.active is not false');
    if (!hasSrc && media.fallback?.active !== true) add('MEDIA_FALLBACK_MISSING', item, 'no src and no active fallback');
    if (hasSrc && item.image && item.image.aiGenerated !== false) add('MEDIA_AI_OR_UNVERIFIED', item, 'image not declared aiGenerated:false');
    if (hasSrc && /\.(png|jpe?g|gif)(\?|$)/i.test(media.src) && !/^\/|^https:\/\//.test(media.src)) add('MEDIA_SRC_UNSAFE', item, 'src must be absolute path or https');
    for (const key of ['alt', 'title']) if (typeof media[key] === 'string' && EMOJI.test(media[key])) add('MEDIA_EMOJI', item, key);
  }
  return {items, findings};
}

function auditHtml(html, file = 'html') {
  const findings = [], add = (code, detail) => findings.push({code, where: file, detail});
  const text = String(html);
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = name => (new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag) || [])[2] ?? (new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(tag) || [])[1];
    const alt = attr('alt'), src = attr('src') ?? '';
    if (alt === undefined) add('IMG_NO_ALT', src);
    else if (alt.trim() === '' ? !/\baria-hidden\s*=\s*["']true["']|\brole\s*=\s*["']presentation["']/i.test(tag) : (GENERIC_ALT.test(alt.trim()) || alt.trim() === src.split('/').pop() || /\.(png|jpe?g|webp|svg)$/i.test(alt.trim()))) add('IMG_BAD_ALT', `${src} alt="${alt}"`);
    if (!attr('width') || !attr('height')) add('IMG_NO_DIMENSIONS', src);
    if (/\blogo\b/i.test(tag) && !/sprite[^"']*\.svg#|#[\w-]+$/i.test(src)) add('LOGO_OUTSIDE_SPRITE', src);
    if (alt && EMOJI.test(alt)) add('IMG_ALT_EMOJI', alt);
  }
  for (const m of text.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    if (/(^|[/_-])logo[^/]*\.(png|jpe?g|webp|svg)(\?|$)/i.test(m[1]) && !/sprite/i.test(m[1])) add('LOGO_OUTSIDE_SPRITE', m[1]);
  }
  const body = text.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, s => s);
  const visible = body.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ');
  if (EMOJI.test(visible)) add('EMOJI_IN_TEXT', 'emoji in visible text');
  for (const m of text.matchAll(/<style[\s\S]*?<\/style>|\bstyle\s*=\s*"[^"]*"/gi)) {
    const css = m[0];
    if (/box-shadow\s*:\s*(?!none\b)[^;}"]+/i.test(css)) add('STYLE_BOX_SHADOW', 'box-shadow');
    if (/backdrop-filter\s*:\s*(?!none\b)[^;}"]+/i.test(css)) add('STYLE_BACKDROP', 'backdrop-filter');
    if (/(linear|radial|conic)-gradient\s*\(/i.test(css)) add('STYLE_GRADIENT', 'gradient');
  }
  return findings;
}

function auditDir(dir) {
  const findings = [];
  const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.html?$/i.test(e.name)) findings.push(...auditHtml(fs.readFileSync(p, 'utf8'), path.relative(dir, p)));
  } };
  walk(dir);
  return findings;
}

function run(snapshotFile, htmlDir) {
  const snap = auditSnapshot(JSON.parse(fs.readFileSync(snapshotFile, 'utf8')));
  const html = htmlDir ? auditDir(htmlDir) : [];
  const findings = [...snap.findings, ...html];
  return {status: findings.length ? 'FAIL' : 'PASS', items: snap.items, findings};
}

module.exports = {auditSnapshot, auditHtml, auditDir, run};

if (require.main === module) {
  const [snapshotFile, htmlDir] = process.argv.slice(2);
  if (!snapshotFile) { console.error('usage: node scripts/img-audit.cjs <snapshot.json> [htmlDir]'); process.exit(2); }
  const out = run(snapshotFile, htmlDir);
  const byCode = {};
  for (const f of out.findings) byCode[f.code] = (byCode[f.code] ?? 0) + 1;
  console.log(JSON.stringify({status: out.status, items: out.items, total: out.findings.length, byCode, sample: out.findings.slice(0, 10)}, null, 1));
  process.exit(out.findings.length ? 1 : 0);
}
