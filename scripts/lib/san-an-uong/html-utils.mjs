const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  laquo: '"',
  raquo: '"',
  ldquo: '"',
  rdquo: '"',
  lsquo: "'",
  rsquo: "'",
};

export function decodeHtmlEntities(input) {
  if (typeof input !== 'string' || !input) return '';
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith('#')) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
      ? NAMED_ENTITIES[lower]
      : match;
  });
}

export function stripHtmlTags(html) {
  if (typeof html !== 'string' || !html) return '';
  const withoutScripts = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const spaced = withoutScripts
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|article|section)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(spaced)
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n[ \t]*/g, '\n')
    .trim();
}

export function extractAttr(tagHtml, attrName) {
  if (typeof tagHtml !== 'string' || !tagHtml || !attrName) return null;
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `(?:^|[\\s<])${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`,
    'i'
  );
  const m = re.exec(tagHtml);
  if (!m) return null;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
}

export function resolveUrl(href, baseUrl) {
  if (typeof href !== 'string' || !href.trim()) return null;
  const trimmed = href.trim();
  if (/^(?:javascript|mailto|tel):/i.test(trimmed)) return null;
  try {
    return baseUrl ? new URL(trimmed, baseUrl).toString() : new URL(trimmed).toString();
  } catch {
    return null;
  }
}

export function extractElementsByClass(html, tagName, classRegex) {
  if (typeof html !== 'string' || !html) return [];
  const results = [];
  const openTagRe = new RegExp(`<${tagName}\\b([^>]*)>`, 'gi');
  const tagTokenRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  let match;

  while ((match = openTagRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    const classVal = extractAttr(attrs, 'class');
    if (!classVal || !classRegex.test(classVal)) continue;

    const startIdx = match.index;
    tagTokenRe.lastIndex = openTagRe.lastIndex;
    let depth = 1;
    let endIdx = html.length;
    let tok;

    while ((tok = tagTokenRe.exec(html)) !== null) {
      const isClose = Boolean(tok[1]);
      const isSelfClosing = !isClose && /\/>\s*$/.test(tok[0]);
      if (isSelfClosing) continue;
      depth += isClose ? -1 : 1;
      if (depth === 0) {
        endIdx = tagTokenRe.lastIndex;
        break;
      }
    }

    results.push(html.slice(startIdx, endIdx));
    openTagRe.lastIndex = endIdx;
  }

  return results;
}

export function extractJsonLdObjects(html) {
  if (typeof html !== 'string' || !html) return [];
  const results = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const raw = (m[1] || '').trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') results.push(item);
        }
      } else if (parsed && typeof parsed === 'object') {
        results.push(parsed);
      }
    } catch {
      // Ignore malformed JSON-LD blocks safely
    }
  }
  return results;
}

export function extractBestImageUrl(blockHtml, baseUrl) {
  if (typeof blockHtml !== 'string' || !blockHtml) return null;
  const imgTagRe = /<img\b[^>]*>/gi;
  const priorityAttrs = ['data-src', 'data-original', 'data-lazy-src', 'src'];
  let fallback = null;
  let m;

  while ((m = imgTagRe.exec(blockHtml)) !== null) {
    const tag = m[0];
    for (const attr of priorityAttrs) {
      const val = extractAttr(tag, attr);
      if (!val) continue;
      if (/^(?:data|blob):/i.test(val)) {
        if (!fallback) fallback = val;
        continue;
      }
      const resolved = resolveUrl(val, baseUrl);
      if (resolved) return resolved;
    }
  }

  const bgMatch = /background-image\s*:\s*url\(\s*['"]?([^'")\s]+)['"]?\s*\)/i.exec(blockHtml);
  if (bgMatch && bgMatch[1]) {
    const rawBg = decodeHtmlEntities(bgMatch[1].trim());
    if (/^(?:data|blob):/i.test(rawBg)) {
      return fallback || rawBg;
    }
    const resolved = resolveUrl(rawBg, baseUrl);
    if (resolved) return resolved;
  }

  return fallback;
}
