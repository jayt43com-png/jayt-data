(function () {
 'use strict';
 // Static viewer. All values go through textContent; no innerHTML, no keys, no cookies.
 var root = document.getElementById('root');
 var VN = {READY: 'Ổn', HELD: 'Đang giữ', PUBLISHED: 'Đã đăng', READY_OFFLINE: 'Sẵn sàng (chưa đăng)', NEEDS_DATA: 'Thiếu dữ liệu', NO_SOURCE: 'Chưa có nguồn'};
 var NAMES = {shopee: 'Shopee', tiktokshop: 'TikTok Shop', lazada: 'Lazada', tiki: 'Tiki', cellphones: 'CellphoneS'};

 function el(tag, text, cls) {
  var node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
 }
 function show(value, suffix) { return value === null || value === undefined ? 'chưa có dữ liệu' : String(value) + (suffix || ''); }
 function when(value) { return value ? new Date(value).toLocaleString('vi-VN') : 'chưa có dữ liệu'; }
 function age(value) {
  if (!value) return 'chưa có dữ liệu';
  var hours = Math.max(0, (Date.now() - Date.parse(value)) / 3600000);
  return hours < 1 ? 'dưới 1 giờ trước' : Math.round(hours) + ' giờ trước';
 }
 function card(title, rows) {
  var section = el('section', null, 'card');
  section.appendChild(el('h2', title));
  var list = el('dl');
  rows.forEach(function (row) { list.appendChild(el('dt', row[0])); list.appendChild(el('dd', row[1], row[2])); });
  section.appendChild(list);
  return section;
 }
 function tone(status) { return status === 'READY' || status === 'PUBLISHED' || status === 'PASS' ? 'ok' : status === 'HELD' ? 'bad' : 'warn'; }
 function label(status) { return status ? (VN[status] || status) : 'chưa có dữ liệu'; }

 function render(d) {
  root.textContent = '';
  document.getElementById('meta').textContent = 'Dựng lúc ' + when(d.generatedAt);
  var banner = document.getElementById('banner');
  banner.hidden = !d.fixtureOnly;
  banner.textContent = d.fixtureOnly ? 'DỮ LIỆU MẪU – không phải số thật' : '';

  root.appendChild(card('Bộ quét', [['Tổng', label(d.runs.status), tone(d.runs.status)]].concat(
   d.runs.jobs.map(function (j) { return [j.job, label(j.status) + (j.failures ? ' · lỗi liên tiếp ' + j.failures : ''), tone(j.status)]; }))));

  var platformRows = Object.keys(d.byPlatform).sort().map(function (k) { return [NAMES[k] || k, show(d.byPlatform[k], ' mục')]; });
  root.appendChild(card('Mục đang hiển thị mỗi sàn', platformRows.length ? platformRows : [['Chưa có mục nào', '']]));

  root.appendChild(card('Kệ', d.shelves.map(function (s) { return [s.title, s.status === 'READY' ? s.count + ' mục' : 'trống', s.status === 'READY' ? 'ok' : 'warn']; })));

  root.appendChild(card('Độ tươi dữ liệu', [
   ['Bản chụp tạo lúc', when(d.freshness.snapshotGeneratedAt)],
   ['Kiểm cũ nhất', age(d.freshness.oldestCheck)],
   ['Kiểm mới nhất', age(d.freshness.newestCheck)]]));

  root.appendChild(card(d.evidence.basis, Object.keys(d.evidence.byPlatform).map(function (k) { return [NAMES[k] || k, show(d.evidence.byPlatform[k], ' món')]; })));

  var o = d.orders;
  function group(g) { return g ? show(g.orders, ' đơn') + ' · ' + show(g.commission_vnd, ' ₫') : 'chưa có dữ liệu'; }
  root.appendChild(card('Bấm /go và hoa hồng ước tính', [
   ['Ngày báo cáo', show(d.go.day)],
   ['Lượt bấm /go', show(d.go.clicks)],
   ['Bấm hôm nay', show(d.go.todayClicks)],
   ['Lượt xem hôm nay', show(d.go.views)],
   ['Bấm trên lượt xem', d.go.clicksPerView == null ? 'chưa có dữ liệu' : (d.go.clicksPerView * 100).toFixed(1) + '%'],
   ['Số đo cập nhật', when(d.go.checkedAt)],
   ['Bắt đầu đo', when(d.go.startedAt)],
   ['Cách đo', 'Lượt đã lọc bot cơ bản; không phải số người duy nhất'],
   ['Chờ duyệt', o ? group(o.pending) : 'chưa có dữ liệu'],
   ['Đã duyệt', o ? group(o.approved) : 'chưa có dữ liệu'],
   ['Đã hủy', o ? group(o.cancelled) : 'chưa có dữ liệu'],
   ['Lưu ý', 'Hoa hồng ước tính, chưa phải tiền đã nhận']]));
  root.appendChild(card('Bấm hôm nay theo sàn', Object.keys(d.go.byPlatform || {}).map(function (k) { return [NAMES[k] || k, show(d.go.byPlatform[k])]; })));
  var trafficNames = {direct: 'Trực tiếp', internal: 'Trong JayT', search: 'Tìm kiếm', social: 'Mạng xã hội', other: 'Nguồn khác',
   mobile: 'Điện thoại', tablet: 'Máy tính bảng', desktop: 'Máy tính'};
  [['Nguồn vào hôm nay', d.go.bySource], ['Thiết bị hôm nay', d.go.byDevice]].forEach(function (group) {
   root.appendChild(card(group[0], Object.keys(group[1] || {}).map(function (key) {
    var value = group[1][key];
    return [trafficNames[key] || key, show(value.views, ' lượt xem') +
     (group[0] === 'Thiết bị hôm nay' ? ' · ' + show(value.clicks, ' lượt bấm') : '')];
   })));
  });
  root.appendChild(card('Món được bấm hôm nay', (d.topClicks || []).length ? d.topClicks.map(function (item) { return [item.title, show(item.clicks)]; }) : [['Chưa có món được ghi nhận trong bản chụp hiện tại', '']]));

  var fl = d.flash;
  root.appendChild(card('Flash xây, Codex kiểm', fl ? [['Việc Flash đã xây', show(fl.built, ' việc')], ['Codex PASS ngay lần đầu', show(fl.passFirst, ' việc'), 'ok'], ['Flash lỗi, Codex xây lại', show(fl.fallback, ' việc'), fl.fallback ? 'warn' : 'ok'], ['Việc xong mỗi giờ (hôm nay)', show(fl.donePerHour), 'ok'], ['Việc xong trong 60 phút qua', show(fl.doneLastHour, ' việc')], ['Việc xong hôm nay', show(fl.doneToday, ' việc')], ['Cập nhật', when(fl.updatedAt)]] : [['Chưa có dữ liệu', '']]));
  var us = d.unstick;
  root.appendChild(card('Tự gỡ kẹt hôm nay', us ? [['Đã mở lại', show(us.reopened, ' việc')], ['Đã xong sau khi gỡ', show(us.resolved, ' việc'), 'ok'], ['Hoãn (HOLD) cần người', show(us.held, ' việc'), us.held ? 'bad' : 'ok'], ['Cập nhật', when(us.updatedAt)]] : [['Chưa có dữ liệu', '']]));
  root.appendChild(card('Cổng G3 đến G8', d.gates.map(function (g) { return [g.id, label(g.status), tone(g.status)]; })));
  var p = d.pages;
  root.appendChild(card('Tự quay lại bản Pages', p ? [
   ['Chế độ', p.mode === 'PREVIEW_DRILL' ? 'Diễn tập trên bản xem thử' : 'Production'],
   ['Kết quả', show(p.status), p.status === 'ROLLED_BACK' || p.status === 'PASS' ? 'ok' : 'bad'],
   ['Đường mua / smoke', show(p.purchase) + ' / ' + show(p.smoke)],
   ['SHA trước', show(p.beforeSha)], ['SHA sau', show(p.afterSha)],
   ['Thời gian', p.elapsedMs == null ? 'chưa có dữ liệu' : Math.ceil(p.elapsedMs / 1000) + ' giây'],
   ['Telegram', show(p.telegram)], ['Lý do', show(p.reason)], ['Cập nhật', when(p.checkedAt)]
  ] : [['Chưa có lần kiểm Pages', '']]));
 }

 function load() {
  fetch('data.json', {cache: 'no-store'}).then(function (r) { return r.ok ? r.json() : Promise.reject(); })
   .then(render)
   .catch(function () { document.getElementById('meta').textContent = 'Không tải được dữ liệu; đang giữ bản đang xem.'; });
 }
 load();
 setInterval(function () { if (!document.hidden) load(); }, 300000);
})();
