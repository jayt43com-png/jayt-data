// 13/12 M3 (TĐH): đọc /mua và /ma như khách ở 375px, dùng cho do-ban-thu-tram-xa.yml. Đọc được cả hai giao diện:
//  - đang chạy (go-live-1): "1042 món giá thật · Hiển thị 24/1042", nút sàn "Shopee (411)" nằm sẵn trên trang;
//  - go-live-3: tiêu đề h1[data-jt-mua-dem] "1.567 món vừa túi tiền", nút sàn nằm trong bảng "Lọc", chỉ dựng khi mở.
// Gốc lỗi run 49060541187: bước cũ chỉ tìm câu chữ và nút của giao diện đang chạy nên ra -1 và 0 món; khách vẫn thấy đủ.
import {SAN, sanChuan, moDongMa, chonDemMa} from './khach-thay.mjs';

export const so = s => { const m = String(s ?? '').match(/\d[\d.]*/); return m ? +m[0].replace(/\./g, '') : -1; };
export function docTieuDe(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  const cu = s.match(/([\d.]+) món giá thật.*?Hiển thị [\d.]+\/([\d.]+)/);
  if (cu) return {kieu: 'cu', tong: so(cu[1]), hien: so(cu[2])};
  const moi = s.match(/^([\d.]+) món\b/);
  return moi ? {kieu: 'moi', tong: so(moi[1]), hien: null} : {kieu: null, tong: -1, hien: -1};
}
export function docNut(nut) { const q = {}; for (const t of nut || []) { const m = String(t).replace(/\s+/g, ' ').trim().match(/^(.+?) \(([\d.]+)\)$/), k = m && sanChuan(m[1]); if (k && !(k in q)) q[k] = so(m[2]); } return q; }
// bam: kết quả sau khi bấm từng sàn {san, nhan, tieuDe, the: {san: số thẻ đang hiện}}. Số chỉ tính là khách thấy khi tiêu đề khớp và mọi thẻ đúng sàn.
export function ghepBam(bam) {
  const san = {}, loiDoc = [];
  for (const r of bam || []) {
    const khac = Object.keys(r.the || {}).filter(k => sanChuan(k) !== r.san), dung = Object.entries(r.the || {}).filter(([k]) => sanChuan(k) === r.san).reduce((a, [, n]) => a + n, 0);
    const ok = r.tieuDe === r.nhan && !khac.length && (r.nhan === 0 ? dung === 0 : dung > 0);
    san[r.san] = ok ? r.nhan : 0;
    if (!ok) loiDoc.push('bam ' + r.san + ' (' + r.nhan + ') ra tieu de ' + r.tieuDe + ', the ' + JSON.stringify(r.the || {}));
  }
  return {san, loiDoc};
}

const trongTrang = () => {
  const V = e => e.getClientRects().length > 0 && (typeof e.checkVisibility !== 'function' || e.checkVisibility({visibilityProperty: true})), T = e => (e?.textContent || '').trim().replace(/\s+/g, ' ');
  const the = {}; for (const a of document.querySelectorAll('article[data-plat]')) if (V(a)) the[a.dataset.plat] = (the[a.dataset.plat] || 0) + 1;
  return {tieuDe: [...document.querySelectorAll('[data-jt-mua-dem],.jt-v3-shead__sub')].filter(V).map(T), nut: [...document.querySelectorAll('[data-jt-mua-plat]')].filter(V).map(T), the,
    cpsLinks: [...document.querySelectorAll('a[href]')].filter(a => /cellphones|cps\.onl/i.test(a.getAttribute('href') || '')).length, url: location.href, title: document.title.slice(0, 80), chu: document.body.innerText.replace(/\s+/g, ' ').slice(0, 160)};
};
const tieuDeDau = x => x.tieuDe.map(docTieuDe).find(d => d.kieu) || docTieuDe('');

export async function docMua(page, origin) {
  await page.goto(origin + '/mua', {waitUntil: 'load', timeout: 90000});
  for (let i = 0; i < 60 && !tieuDeDau(await page.evaluate(trongTrang)).kieu; i++) await page.waitForTimeout(1000);
  await page.waitForTimeout(3000);
  const x = await page.evaluate(trongTrang), d = tieuDeDau(x);
  const ra = {kieu: d.kieu, tong: d.tong, hien: d.hien, san: docNut(x.nut), loiDoc: [], cpsLinks: x.cpsLinks, url: x.url, tieuDe: x.title, chu: d.kieu ? '' : x.chu};
  if (d.kieu !== 'moi') return ra;
  ra.hien = Object.keys(x.the).length ? d.tong : 0; // giao diện mới không in "Hiển thị"; có thẻ đang hiện mới tính
  const loc = page.locator('[data-jt-mua-loc]:visible').first();
  if (!await loc.count()) { ra.loiDoc.push('khong thay nut Loc'); return ra; }
  await loc.click(); await page.locator('[data-jt-mua-plat]:visible').first().waitFor({timeout: 10000}).catch(() => {});
  const nhan = docNut((await page.evaluate(trongTrang)).nut), bam = [];
  for (const s of SAN.filter(k => k in nhan)) {
    // 13/12 (7bb9b59d): hộp Lọc có nút "Xem N món" (data-jt-mua-xem) mới áp lọc, và nút sàn có bản sao nằm dưới lớp phủ.
    // Ưu tiên nút trong hộp; chọn lại từ đầu (Xóa lọc) rồi bấm Xem nếu có. Giao diện lọc tức thì vẫn chạy như cũ.
    const chon = '[data-jt-mua-plat="' + s.toLowerCase() + '"]:visible';
    if (!await page.locator('[data-jt-mua-tam] ' + chon).count() && !await page.locator(chon).count()) { await loc.click().catch(() => {}); await page.waitForTimeout(700); }
    const trong = page.locator('[data-jt-mua-tam] ' + chon), n = (await trong.count()) ? trong.first() : page.locator(chon).first();
    const xoa = page.locator('[data-jt-mua-tam] [data-jt-mua-reset]:visible').first();
    if (await xoa.count()) { await xoa.click({timeout: 5000}).catch(() => {}); await page.waitForTimeout(300); }
    await n.click({timeout: 10000}).catch(() => {});
    const xem = page.locator('[data-jt-mua-xem]:visible').first();
    if (await xem.count()) { await page.waitForTimeout(300); await xem.click({timeout: 5000}).catch(() => {}); }
    let y; for (let i = 0; i < 20; i++) { await page.waitForTimeout(300); y = await page.evaluate(trongTrang); if (tieuDeDau(y).tong === nhan[s] && Object.keys(y.the).every(k => sanChuan(k) === s)) break; }
    bam.push({san: s, nhan: nhan[s], tieuDe: tieuDeDau(y).tong, the: y.the});
  }
  const g = ghepBam(bam); ra.san = g.san; ra.loiDoc.push(...g.loiDoc); ra.bam = bam;
  return ra;
}

export async function docMa(page, origin) {
  await page.goto(origin + '/ma', {waitUntil: 'load', timeout: 90000});
  const CHIP = '[role=tablist][aria-label="Chọn sàn xem mã"] [role=tab]';
  await page.waitForFunction(c => !!document.querySelector('button.jt-mg__hang[data-jt-ma-plat]') || [...document.querySelectorAll(c)].some(e => e.getBoundingClientRect().width > 0 && /\(\d+\)/.test(e.innerText || '')), CHIP, {timeout: 45000}).catch(() => {});
  await page.waitForTimeout(2500);
  const chips = await page.$$eval(CHIP, els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map(e => e.innerText));
  // 17/12 M3 (TĐH B3): sàn đo hỏng trả null (không ghi số), người dùng phải in 'đo hỏng'.
  const c = chonDemMa(chips, await page.evaluate(moDongMa).catch(() => []));
  return c.nguon === 'đo hỏng' ? Object.fromEntries(SAN.map((s) => [s, null])) : {...c.by, ...Object.fromEntries(Object.keys(c.hong || {}).map((s) => [s, null]))};
}