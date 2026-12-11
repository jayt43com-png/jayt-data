// 11/12 TĐH P0: MỘT cổng cho mọi đường ghi site_snapshot_current (INSERT của publish/build, UPDATE của
// d1-enrich, dn-keo-d1, snapshot-fit-d1, affiliate-audit). Gốc: dòng 14:21:32Z 6,05 MB đi qua cổng cũ 5,5/8,5 MB,
// kệ Đà Nẵng 39 -> 24, 0 quán có giá. Không đạt thì KHÔNG ghi, dòng cũ giữ nguyên, lý do in ra log.
import {SNAPSHOT_MAX_BYTES} from './snapshot-size-budget.mjs';

const DN_SHELVES = ['danang-places', 'danang-coffee', 'danang-cinemas', 'danang-events'];
const shelvesOf = p => { const s = (p?.snapshot ?? p)?.shelves; return Array.isArray(s) ? s : s && typeof s === 'object' ? Object.entries(s).map(([id, v]) => ({id, ...v})) : []; };
const itemsOf = (p, id) => shelvesOf(p).find(s => s?.id === id)?.items || [];
const priced = x => +x?.priceVnd > 0 || +x?.price_range?.min_vnd > 0;

// ignoreAddedBy (12/12 M1, TĐH P0): món do d1-enrich gắn SAU khi ghi gói (cùng vòng) không có trong gói ứng viên; đường INSERT của vòng
// so phần còn lại, rồi snapshot-probe --check so gói cuối (sau d1-enrich) với gói trước vòng theo sàn, ít hơn thì trả gói cũ.
export function snapshotStats(payload, text, ignoreAddedBy = []) {
 const deals = itemsOf(payload, 'deals').filter(x => !ignoreAddedBy.includes(x?.added_by)), byPlatform = {}, coupons = {};
 for (const x of deals) { const k = x?.platform || '?'; byPlatform[k] = (byPlatform[k] || 0) + 1; if (x?.best_coupon) coupons[k] = (coupons[k] || 0) + 1; }
 const dn = {}; let dnPriced = 0;
 for (const id of DN_SHELVES) { const it = itemsOf(payload, id); dn[id] = it.length; if (id === 'danang-places' || id === 'danang-coffee') dnPriced += it.filter(priced).length; }
 return {bytes: text == null ? null : Buffer.byteLength(text), deals: byPlatform, dealCoupons: coupons, dn, dnTotal: Object.values(dn).reduce((a, b) => a + b, 0), dnPriced};
}

// checkCoupons: chỉ bật ở đường UPDATE (gói mới đã gắn mã). INSERT của vòng ghi gói chưa gắn mã, d1-enrich gắn ngay sau.
// currentText quá trần (dòng hỏng, vd 6,05 MB 14:21Z): chỉ chặn cỡ, chỗ hụt ghi vào warn để vòng thay được dòng hỏng.
export function snapshotWriteGate({next, nextText, current, currentText, max = SNAPSHOT_MAX_BYTES, checkCoupons = false, ignoreAddedBy = []} = {}) {
 nextText ??= JSON.stringify(next);
 const a = snapshotStats(next, nextText), b = current ? snapshotStats(current, currentText ?? null, ignoreAddedBy) : null, why = [], warn = [];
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
