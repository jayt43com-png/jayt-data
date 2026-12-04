#!/usr/bin/env node
// 04/12 Chủ tịch: ưu đãi kèm ẢNH CỦA CHÍNH ƯU ĐÃI để khách tin. Ưu đãi PasGo không có tờ khuyến mãi riêng ->
// chụp đúng ô/bảng ưu đãi trên trang PasGo của quán (ảnh chụp thật, ghi giờ chụp), gắn promo_image cho từng ưu đãi của quán đó.
// Chạy sau pasgo-venues-job. Không mở được trình duyệt / không thấy ô ưu đãi = không ảnh (không thay ảnh khác).
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {dirname, resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const IMG_DIR = 'state/cloud/images/danang';
const PW_DIRS = [process.env.JAYT_PLAYWRIGHT, 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright', 'playwright'].filter(Boolean);
const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, {timeout: 60000, windowsHide: true}, (e) => (e ? rej(e) : res())));

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  for (const d of PW_DIRS) { try { return req(d); } catch { /* thử chỗ kế */ } }
  return null;
}

// Trong trang: tìm bảng ưu đãi (có cột "Ưu đãi" và số %) hoặc thẻ "Ưu đãi trên tổng hóa đơn" của CHÍNH quán (trước "Có thể bạn quan tâm")
const FIND_OFFER = (pcts) => {
  const hasAll = (t) => pcts.every((n) => new RegExp('(^|[^0-9])' + n + '\\s*%').test(t));
  const stop = [...document.querySelectorAll('h2,h3,div')].find((e) => /^\s*Có thể bạn quan tâm/.test(e.textContent || '') && e.children.length < 4);
  const before = (e) => !stop || (e.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING);
  const tbl = [...document.querySelectorAll('table')].find((t) => /Ưu đãi/.test(t.textContent) && hasAll(t.innerText || '') && t.offsetHeight > 30 && before(t));
  let el = tbl;
  if (!el) {
    const c = [...document.querySelectorAll('div,section')].filter((e) => /Ưu đãi (?:trên tổng hóa đơn|tặng kèm)/.test(e.innerText || '') && hasAll(e.innerText || '') && e.offsetHeight > 40 && e.offsetHeight < 600 && e.offsetWidth > 300 && before(e));
    c.sort((a, b) => a.offsetHeight - b.offsetHeight); el = c[0];
  }
  if (!el) return null;
  el.setAttribute('data-jt-shot', '1'); el.scrollIntoView({block: 'center'});
  return el.innerText.replace(/\s+/g, ' ').slice(0, 2000);
};

export async function runPasgoOfferShots({root = '.', file = 'state/out/pasgo-venues.json', magick = process.env.JAYT_MAGICK || 'magick', now = Date.now()} = {}) {
  const path = resolve(root, file);
  const doc = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  const targets = (doc.venues || []).filter((v) => v.venue_promos?.length);
  const stats = {venuesWithPromo: targets.length, shots: 0, notFound: 0, errors: 0, browser: true};
  const pw = loadPlaywright();
  if (!pw) { stats.browser = false; return stats; }
  const b = await pw.chromium.launch();
  try {
    const ctx = await b.newContext({viewport: {width: 1280, height: 1000}, deviceScaleFactor: 1, userAgent: 'Mozilla/5.0 JayTDataBot/1.0 (+https://jayt43.com)', locale: 'vi-VN'});
    const p = await ctx.newPage();
    for (const v of targets) {
      try {
        await p.goto(v.source_url, {waitUntil: 'domcontentloaded', timeout: 30000}); await p.waitForTimeout(2000);
        const txt = await p.evaluate(FIND_OFFER, [...new Set(v.venue_promos.map((x) => x.discount_pct))]);
        // ô chụp phải chứa đúng % của ưu đãi đã đọc (không chụp nhầm ô khác)
        if (!txt || !v.venue_promos.every((x) => new RegExp('(^|[^0-9])' + x.discount_pct + '\\s*%').test(txt))) { stats.notFound++; continue; }
        const png = resolve(root, IMG_DIR, '_shot.png');
        await mkdir(dirname(png), {recursive: true});
        await p.locator('[data-jt-shot]').first().screenshot({path: png});
        const name = createHash('sha1').update(v.id + '|' + txt).digest('hex').slice(0, 10) + '.webp';
        await run(magick, [png, '-resize', '900x900>', '-strip', '-quality', '82', resolve(root, IMG_DIR, name)]);
        const shot = {src: '/img/' + name, kind: 'ảnh chụp ưu đãi trên trang PasGo', credit: 'PasGo', source_url: v.source_url, checked_at: new Date(now).toISOString()};
        for (const x of v.venue_promos) x.promo_image = shot;
        stats.shots++;
      } catch { stats.errors++; }
    }
  } finally { await b.close(); }
  doc.offer_shots = stats;
  await writeFile(path + '.tmp', JSON.stringify(doc, null, 1)); await rename(path + '.tmp', path);
  return stats;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const s = await runPasgoOfferShots({});
  console.log('PASGO_OFFER_SHOTS ' + JSON.stringify(s));
  if (s.venuesWithPromo && !s.shots) { console.error('PASGO_OFFER_SHOTS LOI: 0 ảnh chụp ưu đãi'); process.exit(1); }
}
