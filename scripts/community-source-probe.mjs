import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {fetchExternalSourceSafe, extractYoutubeFeedUrl, extractVoucherCodes, createHostRateLimiter} from '../lib/community-cloud-core.mjs';

// 08/12 TĐH: thử từng nguồn công khai (deal cộng đồng + ăn uống/cafe/phim/buffet) TỪ IP GITHUB, chỉ GET trang công khai,
// không đăng nhập, không theo link rút gọn tiếp thị. Đếm link sàn, mã giảm giá, số tiền/phần trăm để chọn nguồn giàu.
const HOSTS = /(?:shopee\.vn|s\.shopee\.vn|shp\.ee|lazada\.vn|s\.lazada\.vn|tiki\.vn|tiktok\.com|cellphones\.com\.vn)/ig;
const CODE = /(?:mã|code|voucher|nhập)\s*[:：]?\s*([A-Z0-9]{5,16})\b/ig;
const MONEY = /\b\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnd|k)\b|\b\d{1,3}k\b/ig;
const PCT = /(?:giảm|off|sale)\s*(?:đến\s*)?(\d{1,2})\s*%/ig;
const FNB = /(?:buffet|combo|giảm|ưu đãi|khuyến mãi|đồng giá|tặng|mua 1 tặng 1|1\+1)/ig;

export function score(text) {
 const safe = String(text ?? '');
 const count = re => (safe.match(re) || []).length;
 const codes = new Set([...safe.matchAll(CODE)].map(m => m[1]).filter(c => /\d/.test(c) && /[A-Z]/.test(c)));
 for (const extra of extractVoucherCodes(safe, safe)) codes.add(extra.code);
 const deep = [...safe.matchAll(PCT)].filter(m => Number(m[1]) >= 30).length;
 return {links: count(HOSTS), codes: codes.size, money: count(MONEY), deep_pct: deep, fnb_words: count(FNB)};
}

export async function probeOne(url, fetchImpl = fetch, opts = {}) {
 const t0 = Date.now();
 try {
  const r = await fetchExternalSourceSafe(url, {fetchImpl, timeoutMs: 12_000, maxBytes: 2 * 1024 * 1024, maxRedirects: 2, rateLimiter: opts.rateLimiter});
  let text = r.text || '';
  let youtubeFeedUrl = null;
  if (r.ok && /(?:^|\.)youtube\.com\/@/i.test(String(url))) {
   youtubeFeedUrl = extractYoutubeFeedUrl(text);
   if (youtubeFeedUrl) {
    const feedRes = await fetchExternalSourceSafe(youtubeFeedUrl, {fetchImpl, timeoutMs: 12_000, maxBytes: 2 * 1024 * 1024, maxRedirects: 1, rateLimiter: opts.rateLimiter});
    if (feedRes.ok) text = `${text}\n${feedRes.text}`;
   }
  }
  const res = {url, http: r.status, ms: Date.now() - t0, bytes: r.bytes ?? text.length, blocked: Boolean(r.blocked), ...score(text)};
  if (youtubeFeedUrl) res.youtube_feed_url = youtubeFeedUrl;
  return res;
 } catch (e) {
  const msg = String(e.message || e).slice(0, 80);
  if (msg.startsWith('UNSAFE_URL:')) {
   return {url, http: 'BLOCKED_URL', ms: Date.now() - t0, bytes: 0, blocked: true, error: msg, links: 0, codes: 0, money: 0, deep_pct: 0, fnb_words: 0};
  }
  return {url, http: 'ERR', ms: Date.now() - t0, error: msg};
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const fromSources = process.argv.includes('--from-sources');
 let cfg;
 if (fromSources) {
  const srcCfg = JSON.parse(await readFile('config/community-sources.json', 'utf8'));
  const candidates = (srcCfg.sources || []).filter(s => s.can_xac_minh_url === true);
  cfg = {
   deal: candidates.filter(s => s.category === 'deal').map(s => s.url),
   fnb: candidates.filter(s => s.category === 'fnb').map(s => s.url),
  };
 } else {
  cfg = JSON.parse(await readFile('config/community-source-candidates.json', 'utf8'));
 }
 const rateLimiter = createHostRateLimiter({minIntervalMs: 1200});
 const out = {at: new Date().toISOString(), deal: [], fnb: []};
 for (const kind of ['deal', 'fnb']) for (const url of (cfg[kind] || [])) {
  const r = await probeOne(url, fetch, {rateLimiter}); out[kind].push(r);
  console.log('SRC', kind, r.http, r.blocked ? 'BLOCKED' : '', `links=${r.links ?? 0} codes=${r.codes ?? 0} money=${r.money ?? 0} deep=${r.deep_pct ?? 0} fnb=${r.fnb_words ?? 0}`, url);
 }
 const ok = (r, kind) => r.http === 200 && !r.blocked && (kind === 'deal' ? r.links + r.codes >= 5 : r.fnb_words >= 5);
 out.summary = {deal_ok: out.deal.filter(r => ok(r, 'deal')).length, deal_total: out.deal.length, fnb_ok: out.fnb.filter(r => ok(r, 'fnb')).length, fnb_total: out.fnb.length,
  links: out.deal.reduce((a, r) => a + (r.links || 0), 0), codes: out.deal.reduce((a, r) => a + (r.codes || 0), 0)};
 console.log('SUMMARY', JSON.stringify(out.summary));
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/community-source-probe.json', JSON.stringify(out, null, 1) + '\n');
}
