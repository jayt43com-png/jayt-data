import {extractDateWindowFromText, foldText, normalizePromo, stripHtml} from './venue-promos.mjs';

// Source roots only; promotions and dates must come from fetched detail pages.
// brandId = gintroData.brandId on each brand site (05/12). Sumo BBQ has no brand in the Golden Gate directory any more.
export const GOLDEN_GATE_SOURCES = Object.freeze([
  {id: 'gogi', name: 'GoGi', url: 'https://gogi.com.vn/', brandId: 7},
  {id: 'kichi-kichi', name: 'Kichi-Kichi', url: 'https://kichi.com.vn/', brandId: 2},
  {id: 'manwah', name: 'Manwah', url: 'https://manwah.com.vn/', brandId: 27},
  {id: 'sumo-bbq', name: 'Sumo BBQ', url: 'https://sumobbq.com.vn/', brandId: null},
]);
// 05/12: the brand sites render promotions with JavaScript, so their HTML has no promo links (0 candidates every run).
// They read this public API; the restaurant directory ships in every brand page's __NEXT_DATA__.
export const GOLDEN_GATE_DA_NANG_PROVINCE_ID = 2;
export const GOLDEN_GATE_POSTS_URL = `https://external.ggg.systems/get-posts?provinceId=${GOLDEN_GATE_DA_NANG_PROVINCE_ID}`;
export const GOLDEN_GATE_DIRECTORY_URL = 'https://gogi.com.vn/';
const DETAIL_PATH = '/uu-dai-chi-tiet', DETAIL_QUERY = /^\?id=PRO-\d{1,9}$/;
const cleanHost = url => new URL(url).hostname.replace(/^www\./, '');
function officialUrl(value, root) {
  try {
    const url = new URL(value, root);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      cleanHost(url.href) === cleanHost(root) && !/search|tim-kiem/iu.test(url.pathname) &&
      (!url.search || (url.pathname === DETAIL_PATH && DETAIL_QUERY.test(url.search))) ? url.href.split('#')[0] : null;
  } catch { return null; }
}

// Active restaurants in Da Nang province, by brand. The province id decides, never an address mentioning "Đà Nẵng"
// (Hải Phòng has a street of that name).
export function goldenGateDaNangBranches(restaurantData) {
  const byBrand = new Map();
  for (const r of Array.isArray(restaurantData) ? restaurantData : []) {
    const province = r?.province?.id ?? r?.provinceId;
    if (province !== GOLDEN_GATE_DA_NANG_PROVINCE_ID || r.isActive === 0 || !Number.isSafeInteger(r.code) || !r.name) continue;
    if (!byBrand.has(r.brandId)) byBrand.set(r.brandId, []);
    byBrand.get(r.brandId).push({code: r.code, name: String(r.name).trim()});
  }
  return byBrand;
}

// One promo per brand-specific post whose own restaurant list includes a Da Nang branch of that brand.
// Multi-brand app coupons are skipped: they carry no single venue to attach to.
export function parseGoldenGatePosts(posts, branchesByBrand, {now = Date.now()} = {}) {
  const items = [];
  for (const post of Array.isArray(posts) ? posts : []) {
    const brandIds = (Array.isArray(post?.brandIds) ? post.brandIds : []).filter(b => b != null).map(String);
    const source = brandIds.length === 1 && GOLDEN_GATE_SOURCES.find(s => s.brandId != null && String(s.brandId) === brandIds[0]);
    if (!source || (post.status && post.status !== 'Published') || !/^PRO-\d{1,9}$/.test(String(post.number || ''))) continue;
    const listed = new Set((Array.isArray(post.restaurants) ? post.restaurants : []).map(String));
    const branches = (branchesByBrand.get(source.brandId) || []).filter(b => listed.has(String(b.code)));
    if (!branches.length) continue;
    const result = normalizePromo({
      chain_id: source.id, chain_name: source.name, title: stripHtml(String(post.title || '')),
      conditions: stripHtml(String(post.condition || '')),
      starts_at: String(post.startDate || '').slice(0, 10), expires_at: String(post.endDate || '').slice(0, 10),
      da_nang_branches: branches.map(b => /da nang/u.test(foldText(b.name)) ? b.name : `${b.name}, Đà Nẵng`),
      source: cleanHost(source.url), source_url: `${source.url.replace(/\/$/, '')}${DETAIL_PATH}?id=${post.number}`,
      observed_at: new Date(now).toISOString(), official_source: true,
    }, {now});
    if (result.ok) items.push(result.item);
  }
  return items;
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

// Two requests per run: the Da Nang promo list and the restaurant directory. Any error, an empty directory
// or fewer than 2 distinct promos fails loudly (LEO_THANG) so venue-promos keeps the previous still-valid file.
export async function fetchGoldenGatePromos({fetchImpl = fetch, now = Date.now(), timeoutMs = 12000} = {}) {
  const load = async (url, accept) => {
    try {
      const response = await fetchImpl(url, {
        headers: {'User-Agent': 'JayTDataBot/1.0 (+https://jayt43.com)', Accept: accept},
        signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
      });
      return {status: response.status, body: response.ok ? await response.text() : ''};
    } catch { return {status: 0, body: ''}; }
  };
  const [postsRes, dirRes] = await Promise.all([load(GOLDEN_GATE_POSTS_URL, 'application/json'), load(GOLDEN_GATE_DIRECTORY_URL, 'text/html')]);
  let posts = null, restaurants = null;
  try { posts = JSON.parse(postsRes.body).result.find(block => block?.type === 'Promotion').data; } catch { posts = null; }
  try {
    const next = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(dirRes.body);
    restaurants = JSON.parse(next[1]).props.pageProps.restaurantData;
  } catch { restaurants = null; }
  const branches = goldenGateDaNangBranches(restaurants);
  const unique = new Map(parseGoldenGatePosts(Array.isArray(posts) ? posts : [], branches, {now}).map(item => [item.id, item]));
  const rawItems = [...unique.values()];
  const sourceOk = Array.isArray(posts) && branches.size > 0;
  const sourceReports = GOLDEN_GATE_SOURCES.map(source => ({
    source_id: `golden-gate-${source.id}`, url: GOLDEN_GATE_POSTS_URL, http_status: postsRes.status,
    candidates: rawItems.filter(item => item.chain_id === source.id).length, failures: sourceOk ? 0 : 1,
    da_nang_branches: source.brandId == null ? 0 : (branches.get(source.brandId) || []).length,
  }));
  const failed = !sourceOk || unique.size < 2;
  return {rawItems, sourceReports, failed, ...(failed ? {escalation: 'LEO_THANG'} : {})};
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
