// 03/12 Chủ tịch: ưu đãi thật chuỗi F&B Đà Nẵng. Lotteria đăng khuyến mãi ở lotteria.vn/promotion nhưng trang chỉ hiện
// khi chạy JavaScript, nên đọc bằng trình duyệt thường (không vượt captcha, không đăng nhập, ≤ 8 trang/lượt).
// Output: jayt-data\state\inbox\fnb-promos\lotteria-<day>.json { generated_at, pages:[{url,title,text}] }
// venue-promos-job đọc tệp ≤ 36 giờ, tách hạn thật; trang không có hạn bị bộ lọc loại.
const fs = require('node:fs'), path = require('node:path');
let pw; for (const c of [process.env.PLAYWRIGHT_DIR, 'playwright', 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright'].filter(Boolean)) { try { pw = require(c); break; } catch { /* next */ } }
const V = path.resolve(__dirname, '..');
const OUT = process.env.OPC_FNB_OUT || path.join(V, 'jayt-data', 'state', 'inbox', 'fnb-promos');
const MAX_PAGES = 8;

(async () => {
  if (!pw) { console.log('fnb-promos ERROR no_playwright'); process.exit(2); }
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const b = await pw.chromium.launch({ headless: true });
  const ctx = await b.newContext({ locale: 'vi-VN', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
  const p = await ctx.newPage();
  const pages = [];
  try {
    await p.goto('https://www.lotteria.vn/promotion', { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    await p.waitForTimeout(3000);
    const cards = await p.evaluate(() => {
      const seen = new Set(); const out = [];
      for (const a of document.querySelectorAll('a[href*="/promotion/"]')) {
        if (seen.has(a.href)) continue; seen.add(a.href);
        let el = a; let title = '';
        for (let i = 0; i < 4 && el && !title; i++) { const h = el.querySelector && el.querySelector('h1,h2,h3,h4,.title,[class*="title"]'); if (h) title = h.innerText; el = el.parentElement; }
        out.push({ url: a.href, title: (title || a.innerText || '').replace(/\s+/g, ' ').trim() });
      }
      return out;
    });
    for (const c of cards.slice(0, MAX_PAGES)) {
      await p.goto(c.url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
      await p.waitForTimeout(1500);
      const r = await p.evaluate(() => ({ h1: (document.querySelector('h1')?.innerText || '').trim(), text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 6000) }));
      pages.push({ url: c.url, title: r.h1 || c.title, text: r.text });
      await p.waitForTimeout(800);
    }
  } finally { await b.close(); }
  if (!pages.length) { console.log('fnb-promos ERROR lotteria_zero_pages'); process.exit(3); }
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `lotteria-${day}.json`);
  fs.writeFileSync(file + '.tmp', JSON.stringify({ generated_at: new Date().toISOString(), source: 'https://www.lotteria.vn/promotion', pages }, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
  console.log(`fnb-promos OK lotteria pages=${pages.length} -> ${path.basename(file)}`);
})().catch((e) => { console.log('fnb-promos ERROR', e.message.slice(0, 160)); process.exit(1); });
