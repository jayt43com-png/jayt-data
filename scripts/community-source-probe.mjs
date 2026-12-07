import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// 08/12 TĐH: thử từng nguồn công khai (deal cộng đồng + ăn uống/cafe/phim/buffet) TỪ IP GITHUB, chỉ GET trang công khai,
// không đăng nhập, không theo link rút gọn tiếp thị. Đếm link sàn, mã giảm giá, số tiền/phần trăm để chọn nguồn giàu.
const HOSTS = /(?:shopee\.vn|s\.shopee\.vn|shp\.ee|lazada\.vn|s\.lazada\.vn|tiki\.vn|tiktok\.com|cellphones\.com\.vn)/ig;
const CODE = /(?:mã|code|voucher|nhập)\s*[:：]?\s*([A-Z0-9]{5,16})\b/ig;
const MONEY = /\b\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnd|k)\b|\b\d{1,3}k\b/ig;
const PCT = /(?:giảm|off|sale)\s*(?:đến\s*)?(\d{1,2})\s*%/ig;
const FNB = /(?:buffet|combo|giảm|ưu đãi|khuyến mãi|đồng giá|tặng|mua 1 tặng 1|1\+1)/ig;

export function score(text) {
 const count = re => (text.match(re) || []).length;
 const codes = new Set([...text.matchAll(CODE)].map(m => m[1]).filter(c => /\d/.test(c) && /[A-Z]/.test(c)));
 const deep = [...text.matchAll(PCT)].filter(m => Number(m[1]) >= 30).length;
 return {links: count(HOSTS), codes: codes.size, money: count(MONEY), deep_pct: deep, fnb_words: count(FNB)};
}

export async function probeOne(url, fetchImpl = fetch) {
 const t0 = Date.now();
 try {
  const r = await fetchImpl(url, {headers: {'User-Agent': 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)', Accept: 'text/html,application/rss+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'vi-VN,vi;q=0.9'},
   redirect: 'follow', signal: AbortSignal.timeout(20000)});
  const text = (await r.text()).slice(0, 2_000_000);
  const blocked = /captcha|cf-challenge|Just a moment|Attention Required|Access denied/i.test(text.slice(0, 20000));
  return {url, http: r.status, ms: Date.now() - t0, bytes: text.length, blocked, ...score(text)};
 } catch (e) { return {url, http: 'ERR', ms: Date.now() - t0, error: String(e.message).slice(0, 80)}; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const cfg = JSON.parse(await readFile('config/community-source-candidates.json', 'utf8'));
 const out = {at: new Date().toISOString(), deal: [], fnb: []};
 for (const kind of ['deal', 'fnb']) for (const url of cfg[kind]) {
  const r = await probeOne(url); out[kind].push(r);
  console.log('SRC', kind, r.http, r.blocked ? 'BLOCKED' : '', `links=${r.links ?? 0} codes=${r.codes ?? 0} money=${r.money ?? 0} deep=${r.deep_pct ?? 0} fnb=${r.fnb_words ?? 0}`, url);
  await new Promise(res => setTimeout(res, 800));
 }
 const ok = (r, kind) => r.http === 200 && !r.blocked && (kind === 'deal' ? r.links + r.codes >= 5 : r.fnb_words >= 5);
 out.summary = {deal_ok: out.deal.filter(r => ok(r, 'deal')).length, deal_total: out.deal.length, fnb_ok: out.fnb.filter(r => ok(r, 'fnb')).length, fnb_total: out.fnb.length,
  links: out.deal.reduce((a, r) => a + (r.links || 0), 0), codes: out.deal.reduce((a, r) => a + (r.codes || 0), 0)};
 console.log('SUMMARY', JSON.stringify(out.summary));
 await mkdir('state/cloud-deploy', {recursive: true});
 await writeFile('state/cloud-deploy/community-source-probe.json', JSON.stringify(out, null, 1) + '\n');
}
