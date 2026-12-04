#!/usr/bin/env node
// 04/12 Chủ tịch: "ảnh" kèm ưu đãi = ẢNH CỦA CHÍNH VOUCHER/ƯU ĐÃI (tờ khuyến mãi do chuỗi đăng), để khách tin JayT nói đúng.
// Đọc state/out/venue-promos.json; với mỗi ưu đãi có trang nguồn chính thức: lấy ảnh trên trang đó, đọc chữ trong ảnh (Windows OCR,
// scripts/ocr-anh.ps1) và CHỈ nhận ảnh khi chữ khớp nội dung ưu đãi (số tiền giảm/hoàn, giá combo, % giảm, "mua 1 tặng 1").
// Không khớp = không ảnh (không thay ảnh logo/ảnh món). Ảnh -> webp 640px trong state/cloud/images/danang, gắn promo_image.
import {readFile, writeFile, mkdir, rename, mkdtemp, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {dirname, resolve, join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

const UA = 'Mozilla/5.0 JayTDataBot/1.0 (+https://jayt43.com)';
const IMG_DIR = 'state/cloud/images/danang';
const SKIP_SRC = /(^|\/\/)(2ly\.vn|pasgo\.vn)\//i; // trang trung gian/không có tờ ưu đãi riêng
const SKIP_IMG = /icon|logo|favicon|flag|sprite|payment|app-?store|google-?play|avatar|holder|placeholder|\.svg/i;

const run = (cmd, args, opt = {}) => new Promise((res, rej) => execFile(cmd, args, {maxBuffer: 2e7, windowsHide: true, ...opt}, (e, out) => (e ? rej(e) : res(String(out)))));
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toUpperCase().replace(/\s+/g, ' ');

// Dấu hiệu chữ phải có trong ảnh để nhận là tờ của ĐÚNG ưu đãi này
export function proofTokens(p) {
  const t = [];
  const k = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (p.discount_vnd >= 1000) { t.push(k(p.discount_vnd)); t.push(String(Math.round(p.discount_vnd / 1000)) + 'K'); }
  if (p.combo_price_vnd >= 1000) { t.push(k(p.combo_price_vnd)); t.push(String(Math.round(p.combo_price_vnd / 1000)) + 'K'); }
  const hoan = /Hoàn (?:đến |tới )?([\d.]+)đ/u.exec(p.promo_badge || '');
  if (hoan) t.push(hoan[1]);
  if (p.discount_pct >= 5) t.push(p.discount_pct + '%');
  if (p.promo_type === 'bogo' || /mua 1 tặng 1/iu.test(p.promo_label || '')) t.push('MUA 1', 'BUY 1', 'TANG 1');
  return [...new Set(t)].map(norm);
}
// OCR hay nhầm 0↔O, 1↔I/L/| -> so ở dạng nới (chỉ để so, không in ra)
const relax = (s) => s.replace(/\s+/g, '').replace(/[OØ]/g, '0').replace(/[IL|!]/g, '1');
export function ocrMatches(text, tokens) {
  const r = relax(norm(text).replace(/[,]/g, '.'));
  return tokens.find((tk) => r.includes(relax(tk))) || null;
}
export function pageImages(html, pageUrl) {
  const out = [];
  for (const m of String(html || '').matchAll(/(?:src|data-src)=["']([^"' ]+\.(?:jpe?g|png|webp)(?:[?&][^"' ]*)?)["']/gi)) {
    let u = m[1].replace(/&amp;/g, '&');
    const nx = /\/_next\/image\?url=([^&]+)/.exec(u); if (nx) u = decodeURIComponent(nx[1]);
    try { u = new URL(u, pageUrl).href; } catch { continue; }
    if (!/^https:/.test(u) || SKIP_IMG.test(u)) continue;
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

async function fetchT(url, ms = 15000) { return fetch(url, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(ms)}); }

export async function runPromoImagesJob({root = '.', file = 'state/out/venue-promos.json', maxPerPage = 8, magick = process.env.JAYT_MAGICK || 'magick'} = {}) {
  const path = resolve(root, file);
  const doc = JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, ''));
  const items = Array.isArray(doc.items) ? doc.items : [];
  const tmp = await mkdtemp(join(tmpdir(), 'jt-promo-img-'));
  const stats = {items: items.length, checked: 0, withImage: 0, noMatch: 0, skipped: 0, errors: 0};
  const pageCache = new Map();
  try {
    for (const p of items) {
      delete p.promo_image;
      if (!p.source_url || SKIP_SRC.test(p.source_url) || p.da_nang_excluded) { stats.skipped++; continue; }
      const tokens = proofTokens(p);
      if (!tokens.length) { stats.skipped++; continue; }
      stats.checked++;
      try {
        if (!pageCache.has(p.source_url)) {
          const r = await fetchT(p.source_url);
          const cands = r.ok ? pageImages(await r.text(), p.source_url).slice(0, maxPerPage) : [];
          const local = [];
          for (const [i, u] of cands.entries()) {
            try {
              const ir = await fetchT(u); if (!ir.ok) continue;
              const buf = Buffer.from(await ir.arrayBuffer()); if (buf.length < 8192) continue;
              const src = join(tmp, createHash('sha1').update(u).digest('hex').slice(0, 10) + '-' + i);
              await writeFile(src, buf);
              await run(magick, [src, '-background', 'white', '-flatten', '-resize', '1600x1600>', src + '.png']);
              local.push({url: u, src, png: src + '.png'});
            } catch { /* ảnh lỗi thì bỏ */ }
          }
          let ocr = new Map();
          if (local.length) {
            const list = join(tmp, 'list-' + pageCache.size + '.txt');
            await writeFile(list, local.map((x) => x.png).join('\n'));
            const out = await run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(dirname(fileURLToPath(import.meta.url)), 'ocr-anh.ps1'), '-ListFile', list, '-MaxSeconds', '240'], {timeout: 300000}).catch((e) => String(e?.stdout || ''));
            for (const line of out.split(/\r?\n/)) { const [f, , txt] = line.split('\t'); if (f) ocr.set(f.trim(), txt || ''); }
          }
          pageCache.set(p.source_url, local.map((x) => ({...x, text: ocr.get(x.png) || ''})));
        }
        const hit = pageCache.get(p.source_url).map((x) => ({x, tk: ocrMatches(x.text, tokens)})).find((h) => h.tk);
        if (!hit) { stats.noMatch++; continue; }
        const name = createHash('sha1').update(hit.x.url).digest('hex').slice(0, 10) + '.webp';
        const out = resolve(root, IMG_DIR, name);
        if (!existsSync(out)) { await mkdir(dirname(out), {recursive: true}); await run(magick, [hit.x.src, '-background', 'white', '-flatten', '-auto-orient', '-resize', '640x640>', '-strip', '-quality', '80', out]); }
        p.promo_image = {src: '/img/' + name, origin_url: hit.x.url, source_url: p.source_url, credit: p.chain_name, ocr_match: hit.tk, kind: 'tờ khuyến mãi chính thức', checked_at: new Date().toISOString()};
        stats.withImage++;
      } catch { stats.errors++; }
    }
  } finally { await rm(tmp, {recursive: true, force: true}).catch(() => {}); }
  doc.promo_images = stats;
  await writeFile(path + '.tmp', JSON.stringify(doc, null, 2)); await rename(path + '.tmp', path);
  return stats;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const s = await runPromoImagesJob({});
  console.log('PROMO_IMAGES ' + JSON.stringify(s));
}
