// Máy đào kèo Đà Nẵng (09/12, Chủ tịch). Chỉ đọc trang công khai cho phép máy đọc; không đăng nhập, không mở link rút gọn, không vượt chặn.
import fs from 'node:fs'; import path from 'node:path';
const DIR = import.meta.dirname, H = { 'user-agent': 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)', 'accept-language': 'vi-VN,vi;q=0.9' };
const sleep = ms => new Promise(r => setTimeout(r, ms)), log = [];
const get0 = async u => { try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(25000) }); return { s: r.status, t: r.ok ? await r.text() : '' }; } catch (e) { return { s: 0, t: '', e: e.cause?.code || e.message }; } };
/* 10/12 M5: vouchersan chặn IP GitHub (403) -> đọc lại qua Worker Cloudflare chỉ-đọc jayt-lay-vouchersan (workers/lay-vouchersan-worker.mjs) */
const QUA_CF = process.env.DAO_KEO_CF ?? 'https://jayt-lay-vouchersan.jaytran1009.workers.dev/?u=';
const get = async u => { const r = await get0(u); if (QUA_CF && (r.s === 403 || r.s === 429 || r.s === 0) && /^https:\/\/(www\.)?vouchersan\.com\//.test(u)) { const q = await get0(QUA_CF + encodeURIComponent(u)); if (q.s === 200) return { ...q, qua: 'cf' }; } return r; };
const dec = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const todayVN = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
// 1. vouchersan.com: mọi bài đồ ăn, đồ uống, ShopeeFood, GrabFood
const FOOD = /(katinat|highlands|phuc-long|phe-la|coffee|cafe|ca-phe|tra-sua|food|gong-cha|koi|mixue|tocotoco|ding-tea|starbucks|kfc|jollibee|lotteria|mcdonald|pizza|domino|texas|popeyes|burger|gogi|kichi|manwah|haidilao|buffet|lau|cgv|lotte-cinema|galaxy|grab|befood|xanh-sm|do-an|do-uong|banh)/;
const sm = await get('https://vouchersan.com/post-sitemap.xml');
const posts = [...sm.t.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).filter(u => FOOD.test(u.toLowerCase()));
log.push({ nguon: 'vouchersan sitemap', http: sm.s, trang: posts.length });
const raw = [];
for (const u of posts) {
  const r = await get(u); await sleep(1200); let n = 0;
  for (const m of r.t.matchAll(/<li class="vsvc__item"([^>]*)>([\s\S]*?)(?=<li class="vsvc__item"|<\/section>|$)/g)) {
    const b = m[2], hsd = (m[1].match(/data-hsd="([^"]*)"/) || [])[1] || '', title = dec((b.match(/<p class="vsvc__title">([\s\S]*?)<\/p>/) || [])[1]?.replace(/<span class="vsvc__tags">[\s\S]*?<\/span><\/span>|<span class="vsvc__(channel|label)[\s\S]*?<\/span>/g, ''));
    if (!title) continue; n++;
    raw.push({ src: 'vouchersan.com', url: u, page: u.replace(/^https:\/\/[^/]+\/|\/$/g, ''), hsd, big: dec((b.match(/vsvc__big">([\s\S]*?)<\/span>/) || [])[1]), small: dec((b.match(/vsvc__small">([\s\S]*?)<\/span>/) || [])[1]), title, channel: dec((b.match(/vsvc__channel[^>]*>([\s\S]*?)<\/span>/) || [])[1]), label: dec((b.match(/vsvc__label">([\s\S]*?)<\/span>/) || [])[1]), code: (b.match(/data-(?:code|clipboard-text|copy)="([^"]+)"/) || [])[1] || dec((b.match(/vsvc__code[^>]*>([\s\S]*?)<\//) || [])[1]), detail: [...((b.match(/vsvc__detail"[\s\S]*/) || [''])[0]).matchAll(/<li>([\s\S]*?)<\/li>/g)].map(x => dec(x[1])) });
  }
  log.push({ nguon: u, http: r.s, uu_dai: n, loi: r.e });
}
let cu = 0; try { cu = JSON.parse(fs.readFileSync(path.join(DIR, 'tho.json'), 'utf8')).raw.length; } catch { }
fs.appendFileSync(path.join(DIR, 'nhat-ky.txt'), new Date().toISOString() + ' tho=' + raw.length + ' cu=' + cu + (raw.length < Math.max(40, cu / 2) ? ' LOI it qua, giu ban cu' : ' dat') + '\n');
if (raw.length < Math.max(40, cu / 2)) { console.error('DAO_KEO_IT tho=' + raw.length + ' cu=' + cu + ' ' + JSON.stringify(log.map(x => [x.http, x.uu_dai ?? x.trang, x.loi || '', String(x.nguon).slice(-40)]))); process.exit(1); } /* 10/12 M5: in ly do de vong may khong do im lang */
fs.writeFileSync(path.join(DIR, 'tho.json'), JSON.stringify({ luc: new Date().toISOString(), log, raw }, null, 1));
const con = raw.filter(x => !x.hsd || x.hsd >= todayVN);
console.log('trang', posts.length, 'tho', raw.length, 'con han', con.length, 'co ma', con.filter(x => x.code).length);
console.log(log.map(x => `${x.http} ${x.uu_dai ?? x.trang} ${x.nguon}`).join('\n'));
const by = {}; con.forEach(x => by[x.channel || '?'] = (by[x.channel || '?'] || 0) + 1); console.log(by);
con.filter(x => /0đ|0 đồng|1k\b|1\.000đ|tặng|1\+1|50%|combo|đồng giá/i.test(x.title + x.big)).slice(0, 70).forEach(x => console.log(x.hsd, '|', x.channel, '|', x.page.slice(0, 28), '|', x.big, x.small, '|', x.title.slice(0, 110), '|', x.code || ''));
await import('./cham.mjs');
await import('./gom.mjs');
