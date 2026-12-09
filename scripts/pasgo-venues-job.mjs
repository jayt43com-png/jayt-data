#!/usr/bin/env node
// 04/12 TĐH: quán Đà Nẵng trên pasgo.vn -> state/out/pasgo-venues.json (ưu đãi đặt bàn thật + món đặc sắc + giá + giờ).
// Lần theo liên kết giữa các trang nhà hàng (danh sách Pasgo tải thêm bằng mã trang), chỉ giữ trang Đà Nẵng, tối đa 120 trang, nghỉ 800ms.
// Ít hơn 10 quán đọc được hoặc 0 ưu đãi = LỖI (exit 1), không ghi đè bản cũ.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parsePasgoVenue, isDaNangPasgoPage} from '../lib/pasgo-venues.mjs';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

/* 04/12 Chủ tịch: ảnh đại diện quán = MẶT TIỀN hoặc ảnh có TÊN QUÁN, không phải ảnh món.
   Ảnh chọn từ thư viện PasGo của chính quán theo sổ data/danang/pasgo-anh-mat-tien.json (chọn bằng mắt; 'none' = để trống).
   Quán chưa có trong sổ -> không ảnh, ghi vào needPick để soát. Ảnh -> webp 480px trong state/cloud/images/danang (tên 10 hex). */
const LEDGER = 'data/danang/pasgo-anh-mat-tien.json';
export function pasgoGallery(html) {
  return [...new Set([...String(html || '').matchAll(/data-src="(https:\/\/(?:pasgo\.vn\/Upload\/anh-chi-tiet\/[^"]+-normal-[^"]+|quantri\.pasgo\.vn\/content\/uploads\/articles\/[^"]+))"/gi)].map((m) => m[1]))];
}
function lastSeg(u) { try { return decodeURIComponent(String(u).split('/').pop()); } catch { return String(u).split('/').pop(); } }
const IMG_DIR = 'state/cloud/images/danang';
function magick(args) { return new Promise((res, rej) => execFile(process.env.JAYT_MAGICK || 'magick', args, {timeout: 60000}, (e) => (e ? rej(e) : res()))); }
async function venuePhoto(html, pageUrl, root, fetchImpl, timeoutMs, pick) {
  if (!pick || pick.pick === 'none') return null;
  const img = pasgoGallery(html).find((u) => lastSeg(u) === pick.pick);
  if (!img) return null;
  const file = createHash('sha1').update(img).digest('hex').slice(0, 10) + '.webp';
  const outPath = resolve(root, IMG_DIR, file);
  if (!existsSync(outPath)) {
    const r = await get(encodeURI(decodeURI(img)), fetchImpl, timeoutMs, true);
    if (!r.ok || !r.buf || r.buf.length < 8192 || !/^image\/(jpe?g|png|webp)/i.test(r.type || '')) return null;
    const tmp = join(tmpdir(), 'pasgo-' + file + '.src');
    await writeFile(tmp, r.buf);
    await mkdir(dirname(outPath), {recursive: true});
    await magick([tmp, '-auto-orient', '-resize', '480x480>', '-strip', '-quality', '78', outPath]);
  }
  return {src: '/img/' + file, url: '/img/' + file, width: 480, height: 320, kind: pick.kind || 'mặt tiền', credit: 'PasGo', license: 'Ảnh quán đăng công khai trên PasGo; ghi nguồn, gỡ khi chủ quán yêu cầu', source_url: pageUrl, origin_url: img};
}

const UA = 'JayTDataBot/1.0 (+https://jayt43.com)';
const SEEDS = ['https://pasgo.vn/da-nang', 'https://pasgo.vn/tim-kiem?tinh=da-nang&uu-dai=1', 'https://pasgo.vn/da-nang/giam-gia-nhieu-nhat',
  'https://pasgo.vn/da-nang/nha-hang-uy-tin', 'https://pasgo.vn/da-nang/diem-den-moi-nhat', 'https://pasgo.vn/da-nang/kham-pha', 'https://pasgo.vn/da-nang/bo-suu-tap'];
const LINK_RE = /href="(https:\/\/pasgo\.vn\/nha-hang\/[^"?#]+)"/gi;

async function get(url, fetchImpl, timeoutMs, binary = false) {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetchImpl(url, {headers: {'user-agent': UA, 'accept-language': 'vi'}, signal: ac.signal}); if (binary) return {ok: r.ok, status: r.status, type: r.headers.get('content-type'), buf: r.ok ? Buffer.from(await r.arrayBuffer()) : null};
    return {ok: r.ok, status: r.status, text: r.ok ? await r.text() : ''}; }
  finally { clearTimeout(tm); }
}

export async function runPasgoVenuesJob({root = '.', outFile = 'state/out/pasgo-venues.json', fetchImpl = fetch, now = Date.now(), maxPages = 120, delayMs = 800, timeoutMs = 15000, minVenues = 10, withPhotos = true} = {}) {
  const queue = [], seen = new Set(), venues = [], errors = [], needPick = [];
  let ledger = {};
  try { ledger = JSON.parse((await readFile(resolve(root, LEDGER), 'utf8')).replace(/^\uFEFF/, '')).venues || {}; } catch { ledger = {}; }
  const enqueue = (html) => { for (const m of html.matchAll(LINK_RE)) if (!seen.has(m[1])) { seen.add(m[1]); queue.push(m[1]); } };
  for (const s of SEEDS) { try { const r = await get(s, fetchImpl, timeoutMs); if (r.ok) enqueue(r.text); else errors.push(`${s} ${r.status}`); } catch (e) { errors.push(`${s} ${e.message}`); } }
  let pages = 0, dupes = 0;
  while (queue.length && pages < maxPages) {
    const url = queue.shift(); pages++;
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    try {
      const r = await get(url, fetchImpl, timeoutMs);
      if (!r.ok) { errors.push(`${url} ${r.status}`); continue; }
      if (!isDaNangPasgoPage(r.text)) continue;
      enqueue(r.text);
      const v = parsePasgoVenue(r.text, {pageUrl: url, now});
      // 06/12 TĐH: PasGo cho đường dẫn cũ hiện quán khác (son-duong-2-... -> Thai Market - Bình Minh 5) -> giữ quán gặp trước, không lặp trên kệ.
      if (v && venues.some((x) => x.name === v.name && x.address === v.address)) { dupes++; continue; }
      if (v) {
        if (withPhotos) { try { const pick = ledger[v.id.slice(6)]; if (!pick) needPick.push(v.name); const ph = await venuePhoto(r.text, url, root, fetchImpl, timeoutMs, pick); if (ph) { v.image = ph; v.imageSource = url; } } catch (e) { errors.push(`ảnh ${url} ${e.message}`); } }
        venues.push(v);
      }
    } catch (e) { errors.push(`${url} ${e.message}`); }
  }
  const promos = venues.reduce((n, v) => n + v.venue_promos.length, 0);
  const venuePromos = venues.flatMap(v => v.venue_promos);
  const withConditions = venuePromos.filter(p => p.offer_conditions?.condition_coverage_pct === 100).length;
  const withHoursBySlot = venues.filter(v => v.opening_hours_by_day && Object.keys(v.opening_hours_by_day.week || {}).length === 7).length;
  const hasTimeSlot = (venue, fromHour, toHour) => Object.values(venue.opening_hours_by_day?.week || {}).some(shifts => shifts.some(([start, end]) => {
    const [sh, sm] = start.split(':').map(Number), [eh, em] = end.split(':').map(Number);
    const a = sh * 60 + sm, b = eh * 60 + em;
    return b < a ? a < toHour * 60 || b > fromHour * 60 : a < toHour * 60 && b > fromHour * 60;
  }));
  const stats = {pages, venues: venues.length, withPromo: venues.filter((v) => v.venue_promos.length).length, promos,
    coverage: {offers_with_all_conditions_pct: promos ? Math.round(withConditions / promos * 100) : 0,
      venues_with_hours_by_weekday_pct: venues.length ? Math.round(withHoursBySlot / venues.length * 100) : 0,
      venues_with_lunch_hours_pct: venues.length ? Math.round(venues.filter(v => hasTimeSlot(v, 11, 14)).length / venues.length * 100) : 0,
      venues_with_evening_hours_pct: venues.length ? Math.round(venues.filter(v => hasTimeSlot(v, 17, 23)).length / venues.length * 100) : 0,
      venues_with_any_price_reference_pct: venues.length ? Math.round(venues.filter(v => v.price_range?.source_url && v.price_range?.observedAt).length / venues.length * 100) : 0},
    withDishes: venues.filter((v) => v.dishes.length).length, withPhoto: venues.filter((v) => v.image).length, promoWithPhoto: venues.filter((v) => v.image && v.venue_promos.length).length, needPick: needPick.length, dupes, errors: errors.length};
  const ok = venues.length >= minVenues && promos > 0;
  if (ok) {
    const out = resolve(root, outFile); await mkdir(dirname(out), {recursive: true});
    const doc = {schema: 'jayt-pasgo-venues-v1', generated_at: new Date(now).toISOString(), source: 'pasgo.vn', stats, need_pick: needPick, venues};
    await writeFile(out + '.tmp', JSON.stringify(doc, null, 1)); await rename(out + '.tmp', out);
  }
  return {ok, stats, errors: errors.slice(0, 10)};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const r = await runPasgoVenuesJob({});
  console.log('PASGO_VENUES ' + JSON.stringify(r.stats));
  if (!r.ok) { console.error('PASGO_VENUES LOI: ít hơn 10 quán hoặc 0 ưu đãi', r.errors); process.exit(1); }
}
