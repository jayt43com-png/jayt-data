// 11/12 TĐH P0: MỘT cổng cho mọi đường ghi site_snapshot_current (INSERT của publish/build, UPDATE của
// d1-enrich, dn-keo-d1, snapshot-fit-d1, affiliate-audit). Gốc: dòng 14:21:32Z 6,05 MB đi qua cổng cũ 5,5/8,5 MB,
// kệ Đà Nẵng 39 -> 24, 0 quán có giá. Không đạt thì KHÔNG ghi, dòng cũ giữ nguyên, lý do in ra log.
import {khoaTrung} from './lam-sach-deal.mjs';
import {SNAPSHOT_MAX_BYTES} from './snapshot-size-budget.mjs';

const DN_SHELVES = ['danang-places', 'danang-coffee', 'danang-cinemas', 'danang-events'];
const shelvesOf = p => { const s = (p?.snapshot ?? p)?.shelves; return Array.isArray(s) ? s : s && typeof s === 'object' ? Object.entries(s).map(([id, v]) => ({id, ...v})) : []; };
const itemsOf = (p, id) => shelvesOf(p).find(s => s?.id === id)?.items || [];
const priced = x => +x?.priceVnd > 0 || +x?.price_range?.min_vnd > 0;
export function suKienHetHan(item, nowMs) {
 if (!item || !Number.isFinite(nowMs)) return false;
 const exp = Date.parse(item.expiresAt || item.expires_at || '');
 if (Number.isFinite(exp)) return exp < nowMs;
 const endRaw = String(item.end_date || item.ends_at || '').trim();
 if (!endRaw) return false;
 const endMs = /^\d{4}-\d{2}-\d{2}$/.test(endRaw) ? Date.parse(endRaw + 'T23:59:59+07:00') : Date.parse(endRaw);
 return Number.isFinite(endMs) && endMs < nowMs;
}

export function snapshotStats(payload, text) {
 const deals = itemsOf(payload, 'deals'), byPlatform = {}, coupons = {};
 for (const x of deals) { const k = x?.platform || '?'; byPlatform[k] = (byPlatform[k] || 0) + 1; if (x?.best_coupon) coupons[k] = (coupons[k] || 0) + 1; }
 const dn = {}; let dnPriced = 0;
 for (const id of DN_SHELVES) { const it = itemsOf(payload, id); dn[id] = it.length; if (id === 'danang-places' || id === 'danang-coffee') dnPriced += it.filter(priced).length; }
 return {bytes: text == null ? null : Buffer.byteLength(text), deals: byPlatform, dealCoupons: coupons, dn, dnTotal: Object.values(dn).reduce((a, b) => a + b, 0), dnPriced};
}

// checkCoupons: chỉ bật ở đường UPDATE (gói mới đã gắn mã). INSERT của vòng ghi gói chưa gắn mã, d1-enrich gắn ngay sau.
// currentText quá trần (dòng hỏng, vd 6,05 MB 14:21Z): chỉ chặn cỡ, chỗ hụt ghi vào warn để vòng thay được dòng hỏng.
export function snapshotWriteGate({next, nextText, current, currentText, max = SNAPSHOT_MAX_BYTES, checkCoupons = false, heHan = {}, now} = {}) {
 nextText ??= JSON.stringify(next);
 const a = snapshotStats(next, nextText), b = current ? snapshotStats(current, currentText ?? null) : null, why = [], warn = [];
 // heHan: món của gói đang chạy đã quá 24 giờ (luật 19g không cho đăng lại) -> không tính vào mức so sánh của sàn đó.
 if (b) for (const [k, n] of Object.entries(heHan)) if (b.deals[k]) { b.deals[k] = Math.max(0, b.deals[k] - n); warn.push(`deal ${k} bo ${n} mon qua 24 gio khoi muc so`); }
 // 20/12 TĐH: sự kiện Đà Nẵng đã kết thúc (expiresAt/end_date < mốc gói mới) không tính vào mức so, tránh treo vòng dữ liệu khi sự kiện qua ngày.
 const mocNow = Number.isFinite(now) ? now : Date.parse((next?.snapshot ?? next)?.generatedAt || '');
 if (b && b.dn['danang-events'] > 0 && Number.isFinite(mocNow)) {
  const het = itemsOf(current, 'danang-events').filter(x => suKienHetHan(x, mocNow)).length;
  if (het > 0) {
   b.dn['danang-events'] = Math.max(0, b.dn['danang-events'] - het);
   warn.push(`ke danang-events bo ${het} su kien da het han khoi muc so`);
  }
 }
 if (a.bytes > max) why.push(`co ${a.bytes} > tran ${max}`);
 if (b) {
  const why0 = why.length;
  for (const [k, n] of Object.entries(b.deals)) if ((a.deals[k] || 0) < n) why.push(`deal ${k} ${a.deals[k] || 0} < ${n}`);
  for (const [k, n] of Object.entries(b.dn)) if ((a.dn[k] || 0) < n) why.push(`ke ${k} ${a.dn[k] || 0} < ${n}`);
  if (a.dnPriced < b.dnPriced) why.push(`quan co gia ${a.dnPriced} < ${b.dnPriced}`);
  if (checkCoupons) for (const [k, n] of Object.entries(b.dealCoupons)) if ((a.dealCoupons[k] || 0) < n) why.push(`deal co ma ${k} ${a.dealCoupons[k] || 0} < ${n}`);
  if (b.bytes > max) warn.push(...why.splice(why0));
 }
 return {ok: !why.length, why, warn, next: a, current: b};
}

export function assertSnapshotWrite(opts, label = 'snapshot') {
 const g = snapshotWriteGate(opts);
 console.error('SNAPSHOT_WRITE_GATE ' + JSON.stringify({label, ok: g.ok, why: g.why, warn: g.warn, bytes: g.next.bytes, deals: g.next.deals, dn: g.next.dn, dnPriced: g.next.dnPriced}));
 if (!g.ok) throw Object.assign(Error('SNAPSHOT_WRITE_HELD:' + g.why.join('; ')), {code: 'SNAPSHOT_WRITE_HELD', gate: g});
 return g;
}

// 14/12 M1 (TĐH P0, luật 22): một sàn hụt thì CHỈ sàn đó giữ món đã đăng, các sàn khác vẫn ghi mới; không để một sàn giữ cả gói.
// Món giữ lại phải còn hợp lệ theo luật 19g: không bị máy kiểm ẩn, giá nguồn đọc trong 24 giờ. Không đổi mốc cổng: món đã quá
// 24 giờ thì không được đăng lại nên không tính vào mức so sánh (giuSanHut trả về 'heHan' để cổng trừ ra, ghi rõ trong log).
export const GIU_SAN_HAN_MS = 24 * 3600000;
const lucDoc = x => Date.parse(x?.observedAt || x?.sourceUpdatedAt || x?.observed_at || '');
export const conHan = (x, now, han = GIU_SAN_HAN_MS) => !x?.hiddenReason && now - lucDoc(x) <= han;
export function giuSanHut(next, current, {now = Date.now(), han = GIU_SAN_HAN_MS} = {}) {
 const moi = itemsOf(next, 'deals'), cu = itemsOf(current, 'deals'), out = {};
 if (!cu.length || !Array.isArray(moi)) return out;
 const dem = a => a.reduce((m, x) => (m[x?.platform || '?'] = (m[x?.platform || '?'] || 0) + 1, m), {});
 const nMoi = dem(moi), nCu = dem(cu), co = new Set(moi.map(x => x?.id).filter(Boolean));
 // 14/12 M1 (C4): mon trung that (cung san + ten chuan hoa) khong duoc giu lai, va khong tinh vao muc so.
 const khoaMoi = new Set(moi.map(khoaTrung).filter(Boolean)), thayCu = new Set(), trungCu = {};
 for (const x of cu) { const k = khoaTrung(x); if (!k) continue; if (thayCu.has(k)) trungCu[x?.platform || '?'] = (trungCu[x?.platform || '?'] || 0) + 1; thayCu.add(k); }
 for (const [p, n] of Object.entries(nCu)) {
  if ((nMoi[p] || 0) >= n) continue;
  const daLay = new Set();
  const them = cu.filter(x => x?.platform === p && x?.id && !co.has(x.id) && conHan(x, now, han)).sort((a, b) => lucDoc(b) - lucDoc(a))
   .filter(x => { const k = khoaTrung(x); if (!k) return true; if (khoaMoi.has(k) || daLay.has(k)) return false; daLay.add(k); return true; })
   .slice(0, Math.max(0, n - (trungCu[p] || 0) - (nMoi[p] || 0)));
  moi.push(...them.map(x => { if (!x.de_xuat) return x; const {de_xuat, ...y} = x; return y; })); // lời đề xuất chỉ gắn ở lượt này (lib/de-xuat-goi.mjs), không mang lời cũ sang
  out[p] = {moi: nMoi[p] || 0, cu: n, giu: them.length, trung: trungCu[p] || 0, heHan: cu.filter(x => x?.platform === p && !conHan(x, now, han)).length + (trungCu[p] || 0)};
 }
 return out;
}
