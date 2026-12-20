#!/usr/bin/env node
// 11/12 M3 (TĐH P0 sóng 12.12, Chủ tịch: "quét real time hết, tự sửa gốc rễ, anh không muốn khách phàn nàn").
// Máy đo KHÁCH THẤY trên mây, mỗi giờ: đo chính production jayt43.com bằng trình duyệt thật ở 375px.
// jayt43.com bật Bot Fight Mode (IP GitHub bị thách, kể cả qua Worker) -> đọc chính bản production đang phục vụ
// jayt43.com qua URL theo mã bản <id>.jayt43-web.pages.dev (ngoài WAF). Không đọc D1; chỉ đọc API trang đang dùng.
// Thiếu chuẩn = số đo: ghi MỘT Issue nhãn khach-thay (tự đóng khi đủ), workflow vẫn xanh. Đỏ chỉ khi bộ đo hỏng.
import {writeFile, readFile, mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

export const SAN = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];
export const CHUAN = {deal: 100, ma: 10, rotToiDa: 0.10, tuoiGoiGio: 3, livePhut: 20};

export function sanChuan(v) {
  const s = String(v || '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.startsWith('shopee')) return 'Shopee';
  if (s.startsWith('lazada') || s === 'lazmall') return 'Lazada';
  if (s.startsWith('tiktok')) return 'TikTok';
  if (s.startsWith('tiki')) return 'Tiki';
  if (s.startsWith('cellphone')) return 'CellphoneS';
  return null;
}

// 12/12 M3: live khách thấy = liveFeed.counts.live (cùng nguồn trang /san). so.live là danh sách phiên đang phát (độ dài = số live,
// dòng KHÁCH THẤY đếm mảng này), tuoiPhut = tuổi liveFeed.observed_at. Không có liveFeed -> liveNguon 'khong-doc-duoc', không đoán từ lịch.
// so.liveLich = số phiên sắp tới (lịch), dòng riêng.
export function demLive(lf, lich, nowMs = Date.now()) {
  const ok = !!lf && Array.isArray(lf.sessions);
  const tuoi = ok && Date.parse(lf.observed_at) ? Math.max(0, Math.round((nowMs - Date.parse(lf.observed_at)) / 60000)) : null;
  const dang = ok ? lf.sessions.filter(s => s && s.is_live === true) : [];
  const soLive = ok ? (Number.isInteger(lf.counts?.live) && lf.counts.live >= 0 ? lf.counts.live : dang.length) : 0;
  const live = Array.from({length: soLive}, (_, i) => ({san: sanChuan(dang[i]?.platform) || dang[i]?.platform || null, tuoiPhut: tuoi}));
  const lichSapToi = ok && Number.isInteger(lf.counts?.upcoming) ? lf.counts.upcoming
    : (Array.isArray(lich) ? lich.filter(l => /^upcoming$/i.test(String(l?.status || ''))).length : 0);
  return {live, liveSo: soLive, liveLich: lichSapToi, liveNguon: ok ? (lf.stale ? 'liveFeed-cu' : 'liveFeed') : 'khong-doc-duoc'};
}
// Trạm Cloudflare gần khách Việt Nam: số đo ở đây là số khách thấy, kể cả khi thấp (FAIL thật).
export const TRAM_KHACH = new Set(['SIN', 'HKG', 'HAN', 'SGN', 'BKK', 'KUL', 'CGK', 'MNL', 'TPE', 'NRT', 'KIX', 'ICN']);
// 20/12 TĐH: Bản 17 trở đi /studio-api/studio/commerce/shelf/deals trả mảng nén cột liveDealsCot (để liveDeals trống).
// Giải nén cả hai dạng (liveDeals cũ lẫn liveDealsCot mới) để không báo đỏ giả "kệ 0 món" mỗi giờ.
export function moCotDeals(ke) {
  if (Array.isArray(ke?.liveDeals) && ke.liveDeals.length) return ke.liveDeals;
  const t = ke?.liveDealsCot;
  if (!t || !Array.isArray(t.k) || !Array.isArray(t.c) || !(t.n > 0)) return [];
  const out = Array.from({length: t.n}, () => ({}));
  for (let j = 0; j < t.k.length; j++) {
    const key = t.k[j], col = t.c[j] || [];
    for (let i = 0; i < t.n; i++) if (col[i] != null) out[i][key] = col[i];
  }
  return out;
}
// Kệ rơi về dự phòng: Worker tự đánh dấu, hoặc ở trạm xa có sàn = 0 / tổng < 100. Trả lý do, hoặc null khi kệ đủ.
export function keRoi(ke, colo) {
  const by = demTheoSan(moCotDeals(ke)), tong = Object.values(by).reduce((a, b) => a + b, 0);
  const co = ke?.report?.commerceFallback || (ke?.report?.sourcesHeld || []).some(x => /D1_(UNAVAILABLE|TIMEOUT)/.test(String(x?.reason || '')));
  const thap = tong < 100 || SAN.some(s => !by[s]);
  if (TRAM_KHACH.has(String(colo || '').toUpperCase())) return null;
  if (co || thap) return 'trạm ' + (colo || '?') + ' kệ ' + tong + ' món ' + JSON.stringify(by) + (co ? ' (Worker đánh dấu dự phòng)' : '');
  return null;
}
// Dấu vết nguồn kệ: giờ kệ, báo cáo Worker (giữ nguồn, dự phòng, độ tươi), đầu trả về x-jayt-*/age/cf-cache-status, giờ quan sát mới nhất theo sàn.
export function dauVetKe(ke, headers) {
  const h = {};
  try { for (const [k, v] of headers || []) if (/^(x-jayt|age$|cf-cache-status$|cache-control$)/i.test(k)) h[k.toLowerCase()] = String(v).slice(0, 200); } catch {}
  const moi = {};
  for (const d of moCotDeals(ke)) { const s = sanChuan(d.platform || d.merchant), t = Date.parse(d.observedAt || d.observed_at || d.checkedAt || d.source?.checkedAt || ''); if (s && Number.isFinite(t) && (!moi[s] || t > moi[s])) moi[s] = t; }
  const r = ke?.report || {};
  return {asOf: ke?.asOf || null, dauTraVe: h, giuNguon: (r.sourcesHeld || []).map(x => String(x?.reason || x?.source || '')).slice(0, 10),
    duPhong: r.commerceFallback || null, doTuoi: r.freshness?.deals || null,
    quanSatMoiNhat: Object.fromEntries(Object.entries(moi).map(([s, t]) => [s, new Date(t).toISOString()]))};
}
export function demTheoSan(list) {
  const by = Object.fromEntries(SAN.map(s => [s, 0]));
  for (const d of list || []) { const s = sanChuan(d.platform || d.merchant); if (s) by[s]++; }
  return by;
}

export function docChip(texts) {
  const by = {}; let tong = null;
  for (const t of texts || []) {
    const m = String(t).replace(/\s+/g, ' ').trim().match(/^(.*?)\s*\((\d+)\)$/);
    if (!m) continue;
    if (/^tất cả$/i.test(m[1])) tong = +m[2]; else { const s = sanChuan(m[1]); if (s) by[s] = +m[2]; }
  }
  return {by, tong};
}

// 12/12 M3 (TĐH P0): /ma mới gập mã theo sàn. Mỗi sàn một dòng (button.jt-mg__hang[data-jt-ma-plat], chữ "Shopee 153 mã"),
// mở một dòng thì dòng khác đóng, trong dòng có nút "Xem N mã" để hiện thêm. Máy cũ chỉ đọc chip sàn nên ra 2/2/2/1/1.
// Hàm này chạy trong trang (page.evaluate): mở từng dòng, bấm hết "Xem N mã", đếm vé khách thấy (article.jt-mg__ve),
// giữ số ghi trên dòng (nhan) để đối chiếu. Tham số doc chỉ để test; trong trang mặc định là document.
export async function moDongMa(doc) {
  const d = doc || document, cho = ms => new Promise(r => setTimeout(r, ms));
  const q = p => d.querySelector('button.jt-mg__hang[data-jt-ma-plat="' + p + '"]');
  const ve = p => { const s = q(p) && q(p).closest('section'); return s ? s.querySelectorAll('article.jt-mg__ve').length : 0; };
  const rows = [];
  for (const p of [...d.querySelectorAll('button.jt-mg__hang[data-jt-ma-plat]')].map(b => b.getAttribute('data-jt-ma-plat'))) {
    if (q(p).getAttribute('aria-expanded') !== 'true') { q(p).click(); for (let i = 0; i < 30 && q(p).getAttribute('aria-expanded') !== 'true'; i++) await cho(100); }
    for (let i = 0; i < 60; i++) {
      const s = q(p).closest('section'), them = s && [...s.querySelectorAll('button')].find(x => /^Xem \d+ mã$/.test(String(x.innerText || '').trim()));
      if (!them) break;
      const truoc = ve(p); them.click();
      for (let k = 0; k < 30 && ve(p) <= truoc; k++) await cho(100);
      if (ve(p) <= truoc) break;
    }
    const m = String(q(p).innerText || '').match(/(\d+)\s*mã/);
    // vé của sàn đã hiện ở khối "3 mã nên dùng" phía trên bị dòng bỏ ra (router-views.js con = all.filter(!topIds)); khách vẫn thấy nên cộng vào
    const tren = d.querySelectorAll('.jt-mg__luoi--top article.jt-mg__ve[data-plat="' + p + '"]').length;
    // nút chép mã đếm khi dòng đang mở: mở dòng kế thì dòng này đóng, đếm một lần ở cuối sẽ thiếu
    const chep = q(p).closest('section').querySelectorAll('[data-jt-copy]').length;
    rows.push({san: p, nhan: m ? +m[1] : null, ve: ve(p) + tren, trongDong: ve(p), tren, chep, mo: q(p).getAttribute('aria-expanded') === 'true'});
  }
  return rows;
}
// 17/12 M3 (TĐH B3): dòng không mở được thì máy chỉ thấy vé khối "3 mã nên dùng" (1 vé/sàn) và từng ghi "1 mã mỗi sàn".
// Dòng chưa mở, hoặc nhãn ghi N mã mà đếm được ít hơn N (trong dòng 0 vé) = ĐO HỎNG: không ghi số cho sàn đó.
export function dongMaHong(r) {
  if (!r || r.mo === false) return 'dòng chưa mở';
  if (Number.isFinite(r.nhan) && r.nhan > 0 && Number(r.trongDong) === 0 && r.nhan > (Number(r.tren) || 0)) return 'dòng mở mà 0 vé (nhãn ' + r.nhan + ')';
  if (Number.isFinite(r.nhan) && Number(r.ve) < r.nhan) return 'đếm ' + (Number(r.ve) || 0) + '/' + r.nhan + ' vé';
  return null;
}
export function docDongMa(rows) {
  const by = {}, nhan = {}, hong = {};
  for (const r of rows || []) {
    const s = sanChuan(r?.san); if (!s) continue;
    const ly = dongMaHong(r);
    if (ly) { hong[s] = ly; continue; }
    by[s] = (by[s] || 0) + (Number(r.ve) || 0); if (Number.isFinite(r.nhan)) nhan[s] = (nhan[s] || 0) + r.nhan;
  }
  for (const s of Object.keys(hong)) delete by[s];
  const coDong = (rows || []).some(r => sanChuan(r?.san));
  return {by, nhan, hong, coDong, tong: Object.keys(by).length ? Object.values(by).reduce((a, b) => a + b, 0) : null};
}
// Số mã để in: sàn đo hỏng in "đo hỏng", không in số.
export const inMa = (ma) => Object.fromEntries(Object.entries(ma || {}).map(([s, n]) => [s, n == null ? 'đo hỏng' : n]));
// Trang có dòng gập theo sàn thì đếm vé sau khi mở (bản thử 6d6a7a99 còn sót khối chip cũ 0x0 px ghi "Shopee (2)": khách không thấy,
// máy cũ đọc trúng nên ra 2/2/2/1/1). Không có dòng thì đọc chip /ma cũ (chỉ chip đang hiện). Không đọc được thì hụt, không coi 0 là đạt.
export function chonDemMa(chips, dong) {
  const d = docDongMa(dong);
  if (d.tong != null) return {by: d.by, tong: d.tong, nhan: d.nhan, hong: d.hong, nguon: 'dòng /ma'};
  // Có dòng mà dòng nào cũng hỏng: không quay sang đọc chip (chip cũ 0x0 từng ra 2/2/2/1/1).
  if (d.coDong) return {by: {}, tong: null, nhan: null, hong: d.hong, nguon: 'đo hỏng'};
  const c = docChip(chips);
  if (c.tong != null) return {by: c.by, tong: c.tong, nhan: null, nguon: 'chip /ma'};
  return {by: {}, tong: null, nhan: null, nguon: 'không đọc được'};
}
export const CACH_DEM_NUT = 'sau-khi-mo-dong';
export const DOC_DUOC_MA = new Set(['chip /ma', 'dòng /ma']);

export function mauGoTrong(san, deals) {
  return (deals || []).some(x => sanChuan(x.platform || x.merchant) === san) ? {san, status: 0, thieuLink: true} : {san, status: null, khongMau: true};
}

// m: số đo lượt này; prev: số đo lượt trước (hoặc null). Trả danh sách điều kiện.
export function cham(m, prev, now = Date.now()) {
  const c = [];
  const add = (ten, ok, chiTiet) => c.push({ten, ok: !!ok, chiTiet});
  const thieuDeal = SAN.filter(s => (m.deal[s] || 0) < CHUAN.deal);
  add('deal-moi-san-100', !thieuDeal.length, thieuDeal.length ? 'dưới 100: ' + thieuDeal.map(s => s + '=' + (m.deal[s] || 0)).join(', ') : JSON.stringify(m.deal));
  const rot = prev?.deal ? SAN.filter(s => prev.deal[s] > 0 && (m.deal[s] || 0) < prev.deal[s] * (1 - CHUAN.rotToiDa)) : [];
  add('deal-khong-rot-10', !rot.length, rot.length ? 'rớt >10%: ' + rot.map(s => s + ' ' + prev.deal[s] + '→' + (m.deal[s] || 0)).join(', ') : 'so lượt trước: ổn');
  const hongMa = Object.keys(m.maHong || {}), thieuMa = SAN.filter(s => !hongMa.includes(s) && (m.ma[s] || 0) < CHUAN.ma);
  add('ma-moi-san-10', DOC_DUOC_MA.has(m.maNguon) && !thieuMa.length && !hongMa.length, !DOC_DUOC_MA.has(m.maNguon) ? (m.maNguon === 'đo hỏng' ? 'đo hỏng mọi dòng /ma: ' + JSON.stringify(m.maHong || {}) : 'không đọc được số mã /ma') : (hongMa.length || thieuMa.length) ? [hongMa.length ? 'đo hỏng: ' + hongMa.map(s => s + ' (' + m.maHong[s] + ')').join(', ') : '', thieuMa.length ? 'dưới 10: ' + thieuMa.map(s => s + '=' + (m.ma[s] || 0)).join(', ') : ''].filter(Boolean).join(' · ') :JSON.stringify(m.ma));
  const cungCach = (m.nutCach || null) === (prev?.nutCach || null); // chỉ so với mốc đếm cùng cách; ngưỡng 50% giữ nguyên
  add('nut-chep-ma-va-mua', m.nutChepMa > 0 && !(cungCach && prev?.nutChepMa > 0 && m.nutChepMa < prev.nutChepMa * 0.5), 'số nút: ' + m.nutChepMa + (prev?.nutChepMa == null ? '' : cungCach ? ' (trước ' + prev.nutChepMa + ')' : ' (mốc ' + prev.nutChepMa + ' đếm cách cũ, không so)'));
  const tuoi = m.goiLuc ? (now - Date.parse(m.goiLuc)) / 3600000 : null;
  add('tuoi-goi-3-gio', tuoi != null && tuoi <= CHUAN.tuoiGoiGio, tuoi == null ? 'không có generatedAt' : 'gói ' + tuoi.toFixed(1) + ' giờ');
  // 11/12 M3: 403 không có dấu Worker (X-Frame-Options) là tường lửa Cloudflare chặn máy, không phải /go hỏng -> bộ đo hỏng, không tính là khách hụt.
  const goWaf = (m.go || []).filter(g => g.waf);
  if (goWaf.length) throw Object.assign(Error('BO_DO_HONG: tường lửa chặn máy đo ở /go ' + goWaf.map(g => g.san).join(', ')), {boDoHong: {roi: 'waf-go'}});
  // 16/12 M3 (TĐH): sàn 0 món thì không có link để thử: ghi go-khong-co-mau (vẫn HỤT), không gọi là /go hỏng. Có món mà không món nào có link thì vẫn là go-302.
  const goTrong = (m.go || []).filter(g => g.khongMau), goThu = (m.go || []).filter(g => !g.khongMau);
  const goHong = goThu.filter(g => g.status !== 302);
  add('go-302', goThu.length > 0 && !goHong.length, goThu.map(g => g.san + ':' + (g.thieuLink ? 'có món, không có link' : g.status)).join(', ') || 'không có /go mẫu');
  if (goTrong.length) add('go-khong-co-mau', false, 'không thử được /go vì sàn 0 món: ' + goTrong.map(g => g.san).join(', '));
  add('quan-da-nang', m.quan > 0 && !(prev?.quan > 0 && m.quan < prev.quan * (1 - CHUAN.rotToiDa)), 'số quán: ' + m.quan + (prev?.quan != null ? ' (trước ' + prev.quan + ')' : ''));
  const liveCu = (m.live || []).filter(l => l.tuoiPhut == null || l.tuoiPhut > CHUAN.livePhut);
  add('live-20-phut', !liveCu.length && m.liveNguon !== 'khong-doc-duoc', m.liveNguon === 'khong-doc-duoc' ? 'không đọc được liveFeed /studio-api/san/now' : (m.live || []).length ? (m.live.length + ' phiên đang phát' + (liveCu.length ? ', cũ: ' + liveCu.map(l => l.san + ' ' + l.tuoiPhut + 'p').join(', ') : ', đều mới')) : 'không có phiên đang phát');
  return c;
}

export function thanIssue(r) {
  const dong = r.checks.map(x => '| ' + (x.ok ? 'ĐẠT' : '**HỤT**') + ' | ' + x.ten + ' | ' + String(x.chiTiet).replace(/\|/g, '/') + ' |');
  return ['Máy đo KHÁCH THẤY (production jayt43.com, 375px, qua Cloudflare) lúc ' + r.at + '.', '',
    '| | điều kiện | số đo |', '|---|---|---|', ...dong, '',
    'Deal theo sàn: ' + JSON.stringify(r.so.deal) + ' · Mã /ma: ' + JSON.stringify(inMa(r.so.ma)) +' · Nút "Chép mã và mua": ' + r.so.nutChepMa + ' · Quán ĐN: ' + r.so.quan,
    '', 'Run: ' + (r.runUrl || '(chạy tay)'), '', 'Issue tự đóng khi đủ chuẩn. Bộ đo: scripts/khach-thay.mjs.'].join('\n');
}

// Bản production đang phục vụ jayt43.com -> https://<id8>.jayt43-web.pages.dev (dùng chung với pdp-enrich).
export async function timBanProduction(env = process.env) {
  const CF = String(env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN_V3 || '').trim(), ACC = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  if (!CF || !ACC) throw Error('thiếu CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID để tìm bản production');
  const p = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/pages/projects/jayt43-web`, {headers: {authorization: 'Bearer ' + CF}})).json();
  const d = p?.result?.canonical_deployment;
  if (!p?.success || !d?.id || !(p.result.domains || []).includes('jayt43.com')) throw Error('không đọc được bản production jayt43-web');
  return {base: 'https://' + d.id.slice(0, 8) + '.jayt43-web.pages.dev', banId: d.id};
}

async function chay() {
  // Bản production đang phục vụ jayt43.com, đọc qua URL theo mã bản <id>.jayt43-web.pages.dev (cùng mã, cùng D1/biến).
  // jayt43.com bật Bot Fight Mode: IP GitHub bị thách (cf-mitigated=challenge), kể cả đi qua Worker. Không mở WAF.
  const CF = String(process.env.CLOUDFLARE_API_TOKEN || '').trim(), ACC = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  let BASE = String(process.env.KHACH_THAY_BASE || '').trim().replace(/\/$/, ''), banId = null;
  if (!BASE) {
    if (!CF || !ACC) throw Error('thiếu CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID để tìm bản production');
    const p = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/pages/projects/jayt43-web`, {headers: {authorization: 'Bearer ' + CF}})).json();
    const d = p?.result?.canonical_deployment;
    if (!p?.success || !d?.id || !(p.result.domains || []).includes('jayt43.com')) throw Error('không đọc được bản production jayt43-web');
    banId = d.id; BASE = 'https://' + d.id.slice(0, 8) + '.jayt43-web.pages.dev';
  }
  const qua = (path, opt = {}) => fetch(BASE + path, {redirect: 'manual', ...opt, headers: {'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 jayt-khach-thay', ...(opt.headers || {})}});
  const json = async path => { const r = await qua(path, {headers: {accept: 'application/json'}}); if (r.status !== 200) throw Error(path + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120).replace(/\s+/g, ' ')); return r.json(); };
  const snap = await json('/studio-api/snapshot');
  // 11/12 M3 (TĐH): máy chạy ở Mỹ nên đi qua trạm Cloudflare Mỹ/Âu. Trạm xa đọc D1 quá hạn, kệ rơi về bản dự phòng 24 món (Shopee/Lazada/TikTok = 0)
  // trong khi khách Việt Nam (trạm SIN/HKG/HAN/SGN) thấy ~800. Kệ rơi ở trạm xa thì đọc lại sau 150 giây (bộ đệm kệ <= 300 giây), tối đa 3 lần;
  // (13/12 TĐH: bỏ, xem dưới.)
  // 13/12 TĐH: số chấm = lần đọc ĐẦU, kể cả khi trạm xa trả bản dự phòng (đó chính là cái khách đầu tiên thấy).
  // Bỏ vòng đọc lại 150 giây / BO_DO_HONG cũ. Kệ rơi chỉ ghi lý do (so.keRoiLan1); lần đọc sau 20 giây ghi vào dealLan2.
  const r1 = await qua('/studio-api/studio/commerce/shelf/deals', {headers: {accept: 'application/json'}});
  if (r1.status !== 200) throw Error('/studio-api/studio/commerce/shelf/deals HTTP ' + r1.status);
  const colo = String(r1.headers.get('cf-ray') || '').split('-')[1] || null;
  const ke = await r1.json(), deals = moCotDeals(ke);
  const lan1 = {deal: demTheoSan(deals), tram: colo, roi: keRoi(ke, colo)};
  if (lan1.roi) console.log('ke roi lan 1 (van cham so nay): ' + lan1.roi);
  if (!deals.length) throw Error('kệ deal rỗng (bộ đo hoặc API hỏng)');
  const so = {deal: demTheoSan(deals), tram: colo, goiLuc: snap.generatedAt || null, keLuc: ke.asOf || null,
    quan: Array.isArray(snap.dnQuan?.items) ? snap.dnQuan.items.length : 0};
  // 13/12 TĐH: số lần đầu vào là số khách đầu tiên thấy (trạm lạnh, run 49072915058). Lần 2 sau 20 giây chỉ ghi cột riêng, không thay số chấm.
  so.dealLan1 = lan1.deal; so.tramLan1 = lan1.tram; so.keRoiLan1 = lan1.roi || null;
  // 15/12 M3 (TĐH P0): kệ rơi 24 món ở IAD 20:29Z và 00:18Z mà không giữ được dấu vết. Ghi nguồn kệ để truy gốc lần sau (không đổi ngưỡng).
  so.keDauVet = dauVetKe(ke, r1.headers);
  try { await new Promise(x => setTimeout(x, 20000)); const r2 = await qua('/studio-api/studio/commerce/shelf/deals', {headers: {accept: 'application/json'}}); so.tramLan2 = String(r2.headers.get('cf-ray') || '').split('-')[1] || null; so.dealLan2 = r2.status === 200 ? demTheoSan(moCotDeals(await r2.json())) : null; } catch { so.dealLan2 = null; }
  so.dealSau30 = demTheoSan(deals.filter(d => { const x = Number(d.discountRate); return x >= 30 || (x > 0 && x < 1 && x >= 0.3); }));
  const nowMs = Date.now();
  // 12/12 M3 (TĐH, gốc M4 tìm): snapshot.liveSchedule chỉ là lịch (toàn UPCOMING) -> "live 0" sai. Số live khách thấy ở /san là
  // liveFeed của /studio-api/san/now (Worker jayt-san-live). Đếm theo counts.live; lịch sắp tới ghi dòng riêng (so.liveLich).
  let sanNow = null;
  try { const r = await qua('/studio-api/san/now', {headers: {accept: 'application/json'}}); if (r.status === 200) sanNow = await r.json(); } catch {}
  Object.assign(so, demLive(sanNow?.liveFeed, snap.liveSchedule, nowMs));
  // /go mẫu: mỗi sàn 1 món, HEAD (Worker không đếm lượt bấm với HEAD), không theo tracker.
  so.go = [];
  for (const s of SAN) {
    const d = deals.find(x => sanChuan(x.platform || x.merchant) === s && x.goPath);
    if (!d) { so.go.push(mauGoTrong(s, deals)); continue; }
    const r = await qua(d.goPath, {method: 'HEAD'});
    so.go.push({san: s, status: r.status, waf: r.status === 403 && !r.headers.get('x-frame-options'), toi: (() => { try { return new URL(r.headers.get('location')).hostname; } catch { return null; } })()});
  }

  // Trình duyệt thật 375px: chip /ma + nút "Chép mã và mua" trên / và /ma.
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({headless: true});
  try {
    const ctx = await browser.newContext({viewport: {width: 375, height: 812}, locale: 'vi-VN', isMobile: true, hasTouch: true});
    await ctx.route(/\.(png|jpe?g|webp|gif|avif|mp4)(\?|$)/i, r => r.abort());
    const page = await ctx.newPage();
    await page.goto(BASE + '/ma', {waitUntil: 'load', timeout: 90000});
    let chips = [], dong = [], nutMa = 0;
    try {
      await page.waitForFunction(() => !!document.querySelector('button.jt-mg__hang[data-jt-ma-plat]') || [...document.querySelectorAll('[role=tablist][aria-label="Chọn sàn xem mã"]')].some(e => e.getBoundingClientRect().width > 0 && /\(\d+\)/.test(e.innerText || '')), null, {timeout: 45000});
      chips = await page.$$eval('[role=tablist][aria-label="Chọn sàn xem mã"] [role=tab]', els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map(e => e.innerText));
    } catch {}
    await page.waitForTimeout(2500);
    // 12/12 TĐH: đếm nút khách bấm tới được = nút đang hiện ngoài các dòng gập + nút trong từng dòng sau khi mở hết.
    const NUT_HIEN = () => [...document.querySelectorAll('[data-jt-copy]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('section.jt-mg__nhom'); }).length;
    nutMa = await page.evaluate(NUT_HIEN);
    try { dong = await page.evaluate(moDongMa); } catch {}
    nutMa += dong.reduce((a, r) => a + (r.chep || 0), 0);
    const c = chonDemMa(chips, dong);
    so.ma = Object.fromEntries(SAN.map(s => [s, (c.hong && c.hong[s]) || c.nguon === 'đo hỏng' ? null : c.by[s] || 0])); so.maHong = c.hong || {}; so.maTong = c.tong; so.maNguon = c.nguon; so.maNhan = c.nhan; so.maDong = dong;
    await page.goto(BASE + '/', {waitUntil: 'load', timeout: 90000});
    await page.waitForTimeout(6000);
    const nutChu = await page.evaluate(NUT_HIEN);
    so.nutCach = CACH_DEM_NUT; so.nutChepMa = nutMa + nutChu; so.nutChepMaTheoTrang = {'/ma': nutMa, '/': nutChu};
  } finally { await browser.close(); }

  let prev = null; try { prev = JSON.parse(await readFile('state/cloud-deploy/khach-thay-truoc.json', 'utf8')).so || null; } catch {}
  const checks = cham(so, prev);
  const r = {schema: 'jayt-khach-thay-v1', at: new Date().toISOString(), nguon: process.env.KHACH_THAY_BASE ? 'bản xem thử ' + BASE : 'bản production jayt43.com', base: BASE, banId,
    verdict: checks.every(x => x.ok) ? 'PASS' : 'FAIL', failed: checks.filter(x => !x.ok).map(x => x.ten), checks, so,
    // khóa giống state/khach-thay.json để dòng KHÁCH THẤY đọc được
    numbers: {deals_by_platform: so.deal, vouchers_by_platform: so.ma, copy_buttons: so.nutChepMa, danang_places: so.quan},
    runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null};
  await mkdir('state/cloud-deploy', {recursive: true});
  await writeFile('state/cloud-deploy/khach-thay.json', JSON.stringify(r, null, 1));
  console.log('khach-thay', r.verdict, JSON.stringify({deal: so.deal, dealLan1: so.dealLan1, tramLan1: so.tramLan1, dealLan2: so.dealLan2, tramLan2: so.tramLan2, ma: so.ma, nut: so.nutChepMa, goi: so.goiLuc, go: so.go.map(g => g.status), quan: so.quan, live: so.live.length, liveLich: so.liveLich, liveNguon: so.liveNguon}));
  for (const x of checks) console.log((x.ok ? 'DAT ' : 'HUT ') + x.ten + ' :: ' + x.chiTiet);
  if (process.argv.includes('--issue')) await issue(r);
}

async function issue(r) {
  const run = promisify(execFile), gh = a => run('gh', a, {maxBuffer: 4e6}).then(x => x.stdout.trim());
  const LABEL = 'khach-thay';
  const open = JSON.parse(await gh(['issue', 'list', '--label', LABEL, '--state', 'open', '--json', 'number', '--limit', '1']) || '[]')[0];
  if (r.verdict === 'PASS') { if (open) await gh(['issue', 'close', String(open.number), '--comment', 'Đủ chuẩn.\n\n' + thanIssue(r)]); console.log('issue:', open ? 'đóng #' + open.number : 'không có'); return; }
  await gh(['label', 'create', LABEL, '--color', 'B60205', '--force']).catch(() => {});
  if (open) { await gh(['issue', 'edit', String(open.number), '--body', thanIssue(r)]); console.log('issue: cập nhật #' + open.number); }
  else console.log('issue: mở', await gh(['issue', 'create', '--label', LABEL, '--title', 'Khách thấy dưới chuẩn trên jayt43.com: ' + r.failed.join(', '), '--body', thanIssue(r)]));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) chay().catch(async e => {
  console.error('KHACH_THAY_HONG', e.message);
  // Bộ đo hỏng: ghi rõ để dòng KHÁCH THẤY không dùng số cũ hay số trạm xa; job đỏ.
  if (e.boDoHong) try { await mkdir('state/cloud-deploy', {recursive: true}); await writeFile('state/cloud-deploy/khach-thay.json', JSON.stringify({schema: 'jayt-khach-thay-v1', at: new Date().toISOString(), verdict: 'BO_DO_HONG', failed: ['bo-do-hong'], lyDo: e.message, ...e.boDoHong, numbers: null}, null, 1)); } catch {}
  process.exit(1);
});
