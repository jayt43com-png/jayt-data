// 12/12 M4 (TĐH): dò flash sale Tiki/CellphoneS bằng Chromium chạy ngầm trên runner GitHub.
// Đọc robots.txt trước; mỗi trang cách >= 2 giây; gặp captcha/trang kiểm tra thì dừng, đánh dấu chặn. Không đăng nhập.
// Ghi lại các phản hồi JSON có mảng món (URL + mẫu) để dựng job đọc đúng nguồn.
import {createRequire} from 'node:module';
import {mkdirSync, writeFileSync} from 'node:fs';
const require = createRequire((process.env.PW_ROOT || '.') + '/');
const {chromium} = require('playwright');
const OUT = process.env.PROBE_DIR || 'probe';
mkdirSync(OUT, {recursive: true});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const SITES = [
  {host: 'tiki', origin: 'https://tiki.vn', paths: ['/deal-hot']},
  {host: 'cellphones', origin: 'https://cellphones.com.vn', paths: ['/', '/xa-hang-ton-kho']},
];
const PRICE = /^(price|sale_?price|special_?price|discount_?price|list_?price|original_?price|final_?price|price_?show|flash_?price)$/i;

export function robotsAllows(txt, path) {
  let applies = false; const dis = [];
  for (const line of String(txt || '').split(/\r?\n/)) {
    const [k, ...v] = line.split(':'); const key = k.trim().toLowerCase(), val = v.join(':').trim();
    if (key === 'user-agent') applies = val === '*';
    else if (applies && key === 'disallow' && val) dis.push(val);
  }
  return !dis.some((d) => path.startsWith(d.replace(/\*.*$/, '')));
}
function productArrays(o, path = '$', out = [], depth = 0) {
  if (depth > 12 || !o || typeof o !== 'object') return out;
  if (Array.isArray(o)) {
    const objs = o.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
    if (objs.length >= 3 && objs.some((x) => Object.keys(x).some((k) => PRICE.test(k)))) out.push({path, n: o.length, keys: Object.keys(objs[0]).slice(0, 40)});
    o.slice(0, 30).forEach((x, i) => productArrays(x, `${path}[${i}]`, out, depth + 1));
  } else for (const [k, v] of Object.entries(o)) productArrays(v, `${path}.${k}`, out, depth + 1);
  return out;
}

const browser = await chromium.launch({headless: true});
const summary = [];
for (const s of SITES) {
  const robots = await fetch(s.origin + '/robots.txt', {headers: {'user-agent': UA}}).then((r) => r.text()).catch(() => '');
  const ctx = await browser.newContext({userAgent: UA, locale: 'vi-VN', viewport: {width: 412, height: 915}});
  const page = await ctx.newPage();
  const hits = [];
  page.on('response', async (res) => {
    try {
      const ct = res.headers()['content-type'] || '';
      if (!/json/.test(ct) || res.request().method() === 'OPTIONS') return;
      const body = await res.text(); if (body.length < 200) return;
      let j; try { j = JSON.parse(body); } catch { return; }
      const arrs = productArrays(j);
      if (arrs.length) {
        const i = hits.length;
        hits.push({url: res.url().slice(0, 300), method: res.request().method(), post: (res.request().postData() || '').slice(0, 600), status: res.status(), arrays: arrs.slice(0, 3)});
        writeFileSync(`${OUT}/${s.host}-${i}.json`, body.slice(0, 400000));
      }
    } catch {}
  });
  for (const p of s.paths) {
    const allowed = robotsAllows(robots, p);
    const row = {host: s.host, path: p, robots_allows: allowed};
    if (!allowed) { summary.push({...row, skip: 'robots'}); continue; }
    try {
      const resp = await page.goto(s.origin + p, {waitUntil: 'domcontentloaded', timeout: 45000});
      row.status = resp?.status();
      await sleep(3000);
      for (let k = 0; k < 4; k++) { await page.mouse.wheel(0, 1600); await sleep(2000); }
      const html = await page.content();
      const title = await page.title();
      row.title = title.slice(0, 80);
      row.blocked = /captcha|verify you are human|access denied|cloudflare.*challenge|kiểm tra bảo mật|cf-chl/i.test(title + html.slice(0, 20000)) || [403, 429].includes(row.status);
      writeFileSync(`${OUT}/${s.host}${p.replace(/\W+/g, '_')}.html`, html.slice(0, 1500000));
    } catch (e) { row.err = String(e.message || e).slice(0, 120); }
    summary.push(row);
    if (row.blocked) break;
    await sleep(2000);
  }
  summary.push({host: s.host, json_hits: hits.length, hits: hits.slice(0, 12)});
  await ctx.close();
}
await browser.close();
for (const r of summary) console.log('M4_BROWSER ' + JSON.stringify(r).slice(0, 3000));
