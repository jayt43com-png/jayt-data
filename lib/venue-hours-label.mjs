// Nhãn giờ mở cửa cho thẻ quán Đà Nẵng.
// Ưu tiên giờ thật (opening_hours dạng "HH:MM-HH:MM[, HH:MM-HH:MM]" do danang-venue-fields dựng từ nguồn).
// Nhãn trạng thái ("Đóng cửa · mở 06:00", "Đang mở · tới 22:30") là ảnh chụp một thời điểm, không phải khung giờ:
// không tự gắn giờ đóng cho nó.
const RANGE = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;
const STATUS = /^(đóng\s*cửa|đang\s*mở|sắp\s*đóng)/iu;

function realLabel(real) {
  const s = typeof real === 'string' ? real.trim() : '';
  if (!s) return '';
  const parts = s.split(/\s*,\s*/);
  const out = [];
  for (const p of parts) {
    const m = RANGE.exec(p);
    if (!m) return '';
    const [h1, m1, h2, m2] = m.slice(1).map(Number);
    if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return '';
    out.push(`${String(h1).padStart(2, '0')}:${m[2]} - ${String(h2).padStart(2, '0')}:${m[4]}`);
  }
  return out.join(', ');
}

export function venueHoursLabel(rawLabel, realHours, defaultHours = '07:00 - 22:30') {
  const real = realLabel(realHours);
  if (real) return real;
  const s = String(rawLabel || '').trim();
  if (!s) return ''; // 04/12 TĐH: thiếu giờ thì để trống, không điền giờ mặc định của kệ (defaultHours chỉ còn cho nhãn rỗng sau khi bỏ tiền tố)
  if (STATUS.test(s)) return '';
  if (/^mở\s*đến\s*23:59$/iu.test(s)) return '07:00 - 23:00';
  return s.replace(/^Giờ theo nguồn:\s*/i, '').trim() || defaultHours;
}
