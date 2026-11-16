/* Only presentation: no catalog, affiliate URL construction, ranking or API joins. */
import {signalPageView} from './traffic-client.js';
import {createLocalRetention} from './lib/post-click-retention.mjs';
const retention = typeof document === 'undefined' ? null : createLocalRetention({target: document,
 onUpdate: result => renderLocalRetention(result, document.getElementById('shelves'))});
const node = (tag, text) => {
 const element = document.createElement(tag);
 if (text != null) element.textContent = text;
 return element;
};
const go = value => typeof value === 'string' && /^\/go\/[A-Za-z0-9_-]+$/.test(value);
const money = value => new Intl.NumberFormat('vi-VN', {style: 'currency', currency: 'VND'}).format(value);
function renderLocalRetention(result, target) {
 const section = node('section'); section.append(node('h2', 'Mua Khôn trên thiết bị này'));
 for (const alert of result.alerts) {
  const card = node('article');
  card.append(node('p', alert.text), node('small', `${alert.sourceLabel} · Kiểm ${new Date(alert.checkedAt).toLocaleString('vi-VN')}`));
  if (go(alert.goPath)) { const action = node('a', 'Xem ưu đãi'); action.href = alert.goPath; action.rel = 'sponsored noopener'; card.append(action); }
  if (go(alert.couponGoPath)) { const action = node('a', 'Xem điều kiện mã'); action.href = alert.couponGoPath; action.rel = 'sponsored noopener'; card.append(action); }
  if (go(alert.sourceGoPath)) { const source = node('a', 'Nguồn'); source.href = alert.sourceGoPath; source.rel = 'sponsored noopener'; card.append(source); }
  section.append(card);
 }
 section.append(node('p', result.recap.text));
 target.append(section);
}
export function renderSnapshot(snapshot, target, {savedIds = [], now = Date.now()} = {}) {
 if (snapshot.schema !== 'site-snapshot-v1' || snapshot.fixtureOnly) throw Error('SNAPSHOT_INVALID');
 target.replaceChildren();
 const active = snapshot.shelves.flatMap(s => s.items).filter(item => Date.parse(item.expiresAt) > now);
 for (const shelf of snapshot.shelves) {
  const section = node('section'); section.append(node('h2', shelf.title));
  const items = shelf.id === 'my-cabinet' ? [...new Map(active.filter(item => savedIds.includes(item.id)).map(item => [item.id, item])).values()] : shelf.items;
  const fresh = items.filter(item => Date.parse(item.expiresAt) > now);
  if (!fresh.length) section.append(node('p', shelf.emptyReason ?? 'Dữ liệu đã hết hạn; đang chờ nguồn mới'));
  for (const item of fresh) {
   const card = node('article'); card.append(node('h3', item.title));
   if (item.event_date_label) card.append(node('p', item.event_date_label));
   if (item.image) { const img = node('img'); img.src = item.image; img.alt = item.title; img.loading = 'lazy'; card.append(img); }
   if (item.priceVnd !== null) card.append(node('p', money(item.priceVnd)));
   card.append(node('p', item.reason), node('small', `${item.source.label} · Kiểm ${new Date(item.source.checkedAt).toLocaleString('vi-VN')}`));
   if (item.code) card.append(node('p', 'Mã: ' + item.code));
   if (item.terms) { const details = node('details'); details.append(node('summary', 'Xem điều kiện'), node('p', item.terms)); card.append(details); }
   if (item.status === 'AVAILABLE' && go(item.goPath)) {
    const action = node('a', 'Xem ưu đãi'); action.href = item.goPath; action.rel = 'sponsored noopener'; card.append(action);
    if (go(item.source.goPath)) { const source = node('a', 'Nguồn'); source.href = item.source.goPath; source.rel = 'sponsored noopener'; card.append(source); }
   } else card.append(node('small', item.statusReason));
   section.append(card);
  }
  target.append(section);
 }
}
export async function loadSnapshot() {
 const response = await fetch('/studio-api/snapshot', {cache: 'no-store'});
 if (!response.ok) throw Error('SNAPSHOT_UNAVAILABLE');
 const snapshot = await response.json();
 let savedIds = [];
 try { const saved = JSON.parse(localStorage.getItem('jayt-saved-snapshot-ids') ?? '[]'); if (Array.isArray(saved)) savedIds = saved.filter(id => typeof id === 'string'); } catch {}
 renderSnapshot(snapshot, document.getElementById('shelves'), {savedIds});
 retention?.update(snapshot);
 signalPageView();
 document.addEventListener('visibilitychange', signalPageView, {once: true});
 document.getElementById('status').textContent = 'Dữ liệu cập nhật ' + new Date(snapshot.generatedAt).toLocaleString('vi-VN');
 return snapshot;
}
if (typeof window !== 'undefined') loadSnapshot().then(() => {
 // Source validity can expire while this tab remains open.
 setInterval(() => loadSnapshot().catch(() => {
  document.getElementById('shelves').replaceChildren();
  document.getElementById('status').textContent = 'Chưa tải được dữ liệu; vui lòng thử lại sau.';
 }), 60000);
}).catch(() => { document.getElementById('status').textContent = 'Chưa tải được dữ liệu; vui lòng thử lại sau.'; });
