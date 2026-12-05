import {extractDateWindowFromText, foldText, normalizePromo, stripHtml} from './venue-promos.mjs';

// Source roots only; promotions and dates must come from fetched detail pages.
export const GOLDEN_GATE_SOURCES = Object.freeze([
  {id: 'gogi', name: 'GoGi', url: 'https://gogi.com.vn/'},
  {id: 'kichi-kichi', name: 'Kichi-Kichi', url: 'https://kichi.com.vn/'},
  {id: 'manwah', name: 'Manwah', url: 'https://manwah.com.vn/'},
  {id: 'sumo-bbq', name: 'Sumo BBQ', url: 'https://sumobbq.com.vn/'},
]);
const cleanHost = url => new URL(url).hostname.replace(/^www\./, '');
function officialUrl(value, root) {
  try {
    const url = new URL(value, root);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      cleanHost(url.href) === cleanHost(root) && !/search|tim-kiem/iu.test(url.pathname) &&
      !url.search ? url.href.split('#')[0] : null;
  } catch { return null; }
}

export function parseGoldenGatePromoPage(page, {now = Date.now()} = {}) {
  const source = GOLDEN_GATE_SOURCES.find(s => officialUrl(page?.url, s.url));
  if (!source || new URL(page.url).pathname === '/') return [];
  const html = String(page.html || '').replace(/<(?:header|footer|nav|aside)\b[^>]*>[\s\S]*?<\/(?:header|footer|nav|aside)>/gi, '');
  const article = /<(?:article|main)\b[^>]*>([\s\S]*?)<\/(?:article|main)>/i.exec(html)?.[1];
  if (!article) return [];
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(article);
  const title = stripHtml(heading?.[1] || '');
  const conditions = stripHtml(article.replace(heading?.[0] || '', ''));
  // No inference from a footer/store directory, an undated listing or a membership landing page.
  if (!title || !conditions || conditions.length > 2000) return [];
  const scope = conditions.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd');
  if (/(?:khong|chua) ap dung[^.!;]{0,180}(?:da nang|toan quoc|toan he thong)|(?:tru|ngoai tru)[^.!;]{0,100}da nang/u.test(scope)) return [];
  if (!/ap dung[^.!;]{0,160}(?:da nang|toan quoc|toan he thong)/u.test(scope)) return [];
  // A restrictive city list must explicitly include Da Nang even if the article also says nationwide.
  const restrictions = conditions.match(/chỉ\s+áp\s+dụng[^.!;]*/giu) || [];
  if (restrictions.some(s => !/da nang/u.test(foldText(s)))) return [];
  if (!/nhom|dieu kien|khong (?:cong don|ap dung)|dat ban|thanh vien|hoa don|thanh toan/u.test(scope)) return [];
  const window = extractDateWindowFromText(conditions);
  const result = normalizePromo({
    chain_id: source.id, chain_name: source.name, title, conditions,
    ...window, da_nang_branches: ['Đà Nẵng'],
    source: cleanHost(source.url), source_url: page.url,
    observed_at: new Date(now).toISOString(), official_source: true,
  }, {now});
  return result.ok ? [result.item] : [];
}

export async function fetchGoldenGatePromos({fetchImpl = fetch, now = Date.now(), timeoutMs = 12000} = {}) {
  const rawItems = [], sourceReports = [];
  for (const source of GOLDEN_GATE_SOURCES) {
    let httpStatus = 0, failures = 0;
    const items = [], queue = [source.url], seen = new Set(queue);
    // At most one root and 12 detail/list pages per brand; errors never stop the next brand.
    for (let i = 0; i < queue.length && i <= 12; i++) {
      const url = queue[i];
      try {
        const response = await fetchImpl(url, {
          headers: {'User-Agent': 'JayTDataBot/1.0 (+https://jayt43.com)', Accept: 'text/html'},
          signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
        });
        if (i === 0) httpStatus = response.status;
        if (!response.ok) { failures++; continue; }
        const html = await response.text();
        items.push(...parseGoldenGatePromoPage({url, html}, {now}));
        for (const match of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
          if (!/uu-dai|khuyen-mai|promotion|ưu\s+đãi|khuyến\s+m[ãạ]i/iu.test(`${match[1]} ${stripHtml(match[2])}`)) continue;
          const next = officialUrl(match[1], source.url);
          if (next && !seen.has(next) && queue.length < 13) { seen.add(next); queue.push(next); }
        }
      } catch { failures++; }
    }
    rawItems.push(...items);
    sourceReports.push({source_id: `golden-gate-${source.id}`, url: source.url,
      http_status: httpStatus, candidates: items.length, failures});
  }
  const unique = new Map(rawItems.map(item => [item.id, item]));
  const failed = unique.size < 2 || sourceReports.some(s => s.http_status === 403 || s.failures > 0);
  return {rawItems: [...unique.values()], sourceReports, failed, ...(failed ? {escalation: 'LEO_THANG'} : {})};
}

export function checkGoldenGatePromos(doc, {now = Date.now()} = {}) {
  const seen = new Set();
  for (const raw of Array.isArray(doc?.items) ? doc.items : []) {
    const source = GOLDEN_GATE_SOURCES.find(s => s.id === raw?.chain_id);
    const observed = Date.parse(raw?.observed_at || '');
    if (!source || !officialUrl(raw.source_url, source.url) || !Number.isFinite(observed) ||
        observed > now || now - observed > 36 * 3600000) continue;
    const result = normalizePromo(raw, {now});
    if (result.ok && result.item.da_nang_branches.some(b => foldText(b).includes('da nang'))) seen.add(result.item.id);
  }
  return {active_count: seen.size, failed: seen.size < 2};
}
