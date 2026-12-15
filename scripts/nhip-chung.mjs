// 15/12 M2 (TĐH P0): cổng nhịp chung. GitHub bỏ lượt cron của jayt-data từ 06Z (khach-thay 1 lượt/3 giờ, san-live-shop-items
// và san-m6-canh-ho 0 lượt). Mỗi lượt: đọc cron của từng workflow (.github/workflows/*.yml), tính lần cron lẽ ra đã chạy gần nhất (t0);
// nếu workflow không có lượt nào tạo từ t0 và đã quá hạn (grace) -> gọi workflow_dispatch một lần. Không bao giờ dày hơn cron gốc
// (chỉ bù lượt cron bị bỏ). Bộ dò: workflow lỡ >= 2 lần cron liên tiếp -> QUA_HAN (::error).
// Dùng: node scripts/nhip-chung.mjs [--dry] [--max 8]   (cần GH_TOKEN có actions: write, GITHUB_REPOSITORY)
import {readFileSync, readdirSync, appendFileSync} from 'node:fs';

// thứ tự ưu tiên (TĐH 15/12); còn lại theo nhịp dày trước
export const UU_TIEN = ['khach-thay.yml', 'san-live-shop-items.yml', 'kv-deals-refresh.yml', 'at-full-scan.yml', 'shopee-flash-deals.yml'];
// tự có cổng riêng hoặc là chính cổng này
export const BO_QUA = new Set(['nhip-chung.yml', 'radar-ma.yml', 'radar-deal-soc.yml']);

function truong(s, lo, hi) {
 const out = new Set();
 for (const p of s.split(',')) {
  const [r, st] = p.split('/'); const buoc = st ? +st : 1;
  let a = lo, b = hi;
  if (r !== '*') { const [x, y] = r.split('-'); a = +x; b = y != null ? +y : (st ? hi : +x); }
  for (let v = a; v <= b; v += buoc) out.add(v === 7 && hi === 6 ? 0 : v);
 }
 return out;
}
export function phanCron(expr) {
 const [m, h, dom, mon, dow] = expr.trim().split(/\s+/);
 return {m: truong(m, 0, 59), h: truong(h, 0, 23), dom: truong(dom, 1, 31), mon: truong(mon, 1, 12), dow: truong(dow, 0, 6), domSao: dom === '*', dowSao: dow === '*'};
}
function khop(c, d) {
 if (!c.m.has(d.getUTCMinutes()) || !c.h.has(d.getUTCHours()) || !c.mon.has(d.getUTCMonth() + 1)) return false;
 const a = c.dom.has(d.getUTCDate()), b = c.dow.has(d.getUTCDay());
 return c.domSao || c.dowSao ? a && b : a || b;
}
// hai lần cron gần nhất <= now (UTC, theo phút)
export function haiLanTruoc(crons, now, maxPhut = 8 * 1440) {
 const out = [];
 let t = Math.floor(now / 60e3) * 60e3;
 for (let i = 0; i <= maxPhut && out.length < 2; i++, t -= 60e3) {
  const d = new Date(t);
  if (crons.some(c => khop(c, d))) out.push(t);
 }
 return out;
}
export const grace = (gapPhut) => Math.min(20, Math.max(4, Math.round(gapPhut * 0.15)));
// quyết cho một workflow: lanCuoi = created_at lượt mới nhất (mọi event)
export function xet({t0, t1, lanCuoi, now}) {
 if (!t0) return {viec: 'khong_lich'};
 const gap = t1 ? (t0 - t1) / 60e3 : 1440;
 const quaHan = lanCuoi == null || lanCuoi < t1 - 60e3; // lỡ cả t1 lẫn t0
 if (lanCuoi != null && lanCuoi >= t0 - 60e3) return {viec: 'du', gap};
 if ((now - t0) / 60e3 < grace(gap)) return {viec: 'cho', gap};
 return {viec: 'kich', gap, qua_han: quaHan};
}
// 15/12 M4: dòng bị khóa bằng # (vd '# - cron:') là lịch đã tắt có chủ ý; trước đây bị đọc như lịch thật nên kích nhầm (san-live-lazmall-tiktok, lazada-deep-deals)
export const boChuThich = s => s.split(/\r?\n/).filter(l => !/^\s*#/.test(l)).join('\n');
export function docLich(dir) {
 const ds = [];
 for (const f of readdirSync(dir).filter(x => /\.ya?ml$/.test(x))) {
  if (BO_QUA.has(f)) continue;
  const s = boChuThich(readFileSync(`${dir}/${f}`, 'utf8'));
  if (!/^\s*workflow_dispatch:/m.test(s)) continue;
  const crons = [...s.matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map(m => phanCron(m[1]));
  if (crons.length) ds.push({f, crons});
 }
 return ds;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
 const repo = process.env.GITHUB_REPOSITORY, token = process.env.GH_TOKEN, dry = process.argv.includes('--dry');
 const mi = process.argv.indexOf('--max'); const MAX = mi > 0 ? +process.argv[mi + 1] : 8;
 const h = {authorization: `Bearer ${token}`, accept: 'application/vnd.github+json'};
 const now = Date.now();
 const ds = docLich('.github/workflows').map(w => { const [t0, t1] = haiLanTruoc(w.crons, now); return {...w, t0, t1}; });
 const rank = f => { const i = UU_TIEN.indexOf(f); return i >= 0 ? i : 100; };
 const ket = [];
 // workflow bị tắt trên GitHub (disabled_manually/inactive) thì không kích
 let bat = null;
 try { const wl = await (await fetch(`https://api.github.com/repos/${repo}/actions/workflows?per_page=100`, {headers: h})).json(); bat = new Map((wl.workflows || []).map(x => [x.path.split('/').pop(), x.state])); } catch {}
 for (const w of ds) {
  if (bat && bat.get(w.f) !== 'active') { ket.push({f: w.f, viec: 'tat', trang_thai: bat.get(w.f) || 'khong_thay'}); continue; }
  let lanCuoi = null;
  try {
   const r = await (await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${w.f}/runs?per_page=1`, {headers: h})).json();
   const x = r.workflow_runs?.[0]; lanCuoi = x ? Date.parse(x.created_at) : null;
  } catch (e) { ket.push({f: w.f, viec: 'loi_doc', loi: String(e?.message || e).slice(0, 80)}); continue; }
  ket.push({f: w.f, lanCuoi, ...xet({t0: w.t0, t1: w.t1, lanCuoi, now})});
 }
 const canKich = ket.filter(k => k.viec === 'kich').sort((a, b) => rank(a.f) - rank(b.f) || a.gap - b.gap);
 const kich = [], loi = [];
 for (const k of canKich.slice(0, MAX)) {
  if (dry) { kich.push(k.f); continue; }
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${k.f}/dispatches`, {method: 'POST', headers: {...h, 'content-type': 'application/json'}, body: JSON.stringify({ref: 'main'})});
  if (r.status === 204) kich.push(k.f); else loi.push(`${k.f}:HTTP_${r.status}`);
 }
 const quaHan = ket.filter(k => k.qua_han).map(k => k.f);
 const tom = {luc: new Date(now).toISOString(), xet: ket.length, du: ket.filter(k => k.viec === 'du').length, tat: ket.filter(k => k.viec === 'tat').map(k => k.f), kich, de_lan_sau: canKich.slice(MAX).map(k => k.f), qua_han: quaHan, loi};
 console.log('NHIP_CHUNG', JSON.stringify(tom));
 if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `NHIP_CHUNG ${JSON.stringify(tom)}\n`);
 for (const f of quaHan) console.log(`::warning::Nhip: ${f} lo >= 2 lan cron lien tiep (da kich bu)`);
 for (const e of loi) console.log(`::error::Nhip: kich that bai ${e}`);
 if (loi.length) process.exit(1);
}
