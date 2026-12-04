// 04/12 TĐH (Chủ tịch chọn A: đủ ưu đãi thật từng quán Đà Nẵng + món nên gọi).
// Đọc trang nhà hàng công khai trên pasgo.vn: tên, địa chỉ, khoảng giá, giờ mở, ưu đãi đặt bàn (kể cả theo thứ), "Món đặc sắc".
// Không bịa: thiếu tên/địa chỉ Đà Nẵng/khoảng giá/giờ mở thì bỏ quán; không có số % thì không có ưu đãi.

// Tên thực thể HTML hay gặp trên Pasgo (&agrave; &acirc; ...).
const ENT = {nbsp: ' ', amp: '&', gt: '>', lt: '<', quot: '"', apos: "'",
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', egrave: 'è', eacute: 'é', ecirc: 'ê', igrave: 'ì', iacute: 'í', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ugrave: 'ù', uacute: 'ú', yacute: 'ý',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Igrave: 'Ì', Iacute: 'Í', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ugrave: 'Ù', Uacute: 'Ú', Yacute: 'Ý'};
export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, e) => (ENT[e] !== undefined ? ENT[e] : m));
}

export function pasgoText(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

const DISTRICTS = ['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ', 'Hòa Vang'];
const DAY = {T2: 'Thứ 2', T3: 'Thứ 3', T4: 'Thứ 4', T5: 'Thứ 5', T6: 'Thứ 6', T7: 'Thứ 7', CN: 'Chủ nhật'};
const money = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
const toVnd = (s) => { const n = Number(String(s).replace(/[.,\s]/g, '')); return Number.isSafeInteger(n) && n >= 1000 && n <= 20000000 ? n : 0; };

function slugId(url) {
  const m = /pasgo\.vn\/nha-hang\/([a-z0-9-]+)/i.exec(String(url || ''));
  return m ? m[1].toLowerCase() : '';
}

export function parsePasgoVenue(html, {pageUrl, now = Date.now()} = {}) {
  if (typeof html !== 'string' || !html) return null;
  const id = slugId(pageUrl);
  if (!id) return null;
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const name = h1 ? pasgoText(h1[1]) : '';
  if (!name || name.length > 120) return null;
  if (/karaoke|\bbar\b|lounge|club\s*$/iu.test(name)) return null; // kệ quán ăn: không nhận karaoke/bar
  const t = pasgoText(html);
  // quán tạm dừng / ngừng hoạt động thì bỏ (đọc phần đầu của chính quán)
  const top = t.slice(Math.max(0, t.indexOf(name)), Math.max(0, t.indexOf(name)) + 900);
  if (/Tạm dừng nhận khách|Ngừng (?:hoạt động|kinh doanh|nhận khách)|Đã đóng cửa vĩnh viễn/u.test(top)) return null;
  const head =t.indexOf(name) >= 0 ? t.slice(t.indexOf(name), t.indexOf(name) + 1600) : t.slice(0, 1600);
  // Địa chỉ: sau tên, trước "Loại hình"; phải là Đà Nẵng
  const addrM = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+(.{8,160}?)\\s+Loại hình', 'u').exec(head);
  const address = addrM ? addrM[1].trim() : '';
  const district = DISTRICTS.find((d) => address.includes(d)) || '';
  if (!address || !(/Đà Nẵng/u.test(address) || district)) return null;
  const typeM = /Loại hình\s*:\s*(.{3,60}?)\s+Khoảng giá/u.exec(head);
  const priceM = /Khoảng giá\s*:\s*([\d.,]+)\s*[–-]\s*([\d.,]+)\s*đ\s*\/\s*người/u.exec(head);
  const hoursM = /(?:Đang mở cửa|Đang đóng cửa|Giờ mở cửa)\s*:?\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/u.exec(head);
  const minV = priceM ? toVnd(priceM[1]) : 0, maxV = priceM ? toVnd(priceM[2]) : 0;
  if (!minV || !maxV || minV > maxV || !hoursM) return null;
  const observedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + 2 * 24 * 3600 * 1000).toISOString(); // xem lại mỗi vòng dữ liệu

  // Món đặc sắc: danh sách phẩy, bỏ "..." cuối
  const dishM = /Món đặc sắc\s*:\s*-?\s*(.{5,400}?)(?:\.\.\.|…|\s+Không gian|\s+Điểm đặc trưng|\s+Sức chứa)/u.exec(t);
  const dishes = dishM ? [...new Set(dishM[1].split(/\s*,\s*/).map((x) => x.replace(/^[-\s]+|[.\s]+$/g, '').trim())
    .filter((x) => x.length >= 3 && x.length <= 60 && !/\d{3,}/.test(x)))].slice(0, 6).map((n) => ({name: n})) : [];

  // Ưu đãi: khối "Ưu đãi" của chính trang (trước "Tóm tắt"/"Bảng giá" lần 2), lấy % và luật theo thứ
  // chỉ đọc phần của chính quán: cắt trước mục quán khác ("Có thể bạn quan tâm", thẻ "... Đặt chỗ ngay")
  // (thanh menu đầu trang cũng có "Gợi ý cho bạn" -> đọc từ tên quán trở đi, cắt ở mục quán khác)
  const own = t.slice(Math.max(0, t.indexOf(name))).split(/Có thể bạn quan tâm/u)[0];
  const offerStart = own.search(/Ưu đãi (?:trên tổng hóa đơn|tặng kèm)|Giảm \d{1,2}%/u);
  let offerBlock = offerStart >= 0 ? own.slice(offerStart, offerStart + 700).split(/\s(?:Tóm tắt|Phù hợp\s*:|III\.\s*Lưu ý)\s/u)[0] : '';
  if (/^Giảm \d{1,2}%[^.]{0,60}Đặt chỗ ngay/u.test(offerBlock)) offerBlock = '';
  const promos = [];
  const dayRe = /-\s*(\d{1,2})\s*%\s*(T[2-7](?:\s*-\s*(?:T[2-7]|CN))?|CN)/gu;
  const seenDay = new Set();
  for (const m of offerBlock.matchAll(dayRe)) {
    const pct = +m[1]; if (pct < 3 || pct > 50) continue;
    const days = m[2].replace(/\s+/g, '').split('-').map((d) => DAY[d] || d).join(' – ');
    if (seenDay.has(days)) continue; seenDay.add(days);
    promos.push({pct, days});
  }
  const flatM = /Giảm\s+(\d{1,2})\s*%\s*((?:trên\s+)?(?:tổng\s+)?(?:\/\s*)?hóa đơn[^.*]{0,30}?)?(?:\(tối đa ([\d.,]+)\s*đ\s*\))?(?=\s|$)/u.exec(offerBlock);
  const capV = flatM && flatM[3] ? toVnd(flatM[3]) : 0;
  if (!promos.length && flatM && +flatM[1] >= 3 && +flatM[1] <= 50) promos.push({pct: +flatM[1], days: '', scope: (flatM[2] || '').replace(/^\/\s*/, '').trim()});
  const noHoliday = /không áp dụng (?:vào )?(?:các )?ngày Lễ/iu.test(offerBlock);
  const advM = /Đặt (?:chỗ|bàn) trước (?:ít nhất )?(\d{1,2})\s*(tiếng|giờ)/u.exec(offerBlock);

  const venue_promos = promos.map((p, i) => {
    const badge = (p.days ? p.days + ' giảm ' + p.pct + '%' : 'Giảm ' + p.pct + '% ' + (p.scope || 'hóa đơn')) + (capV ? ' (tối đa ' + money(capV) + ')' : '');
    const cond = ['Đặt bàn qua PasGo' + (advM ? ' trước ' + Number(advM[1]) + ' tiếng' : ''), noHoliday ? 'không áp dụng ngày Lễ, Tết' : ''].filter(Boolean).join(' · ');
    return {
      id: `vp:pasgo:${id}:${i}`, chain_id: `pasgo-${id}`, chain_name: name, category: 'restaurant',
      title: badge, promo_type: 'pct', promo_label: 'Giảm phần trăm', promo_badge: badge, discount_pct: p.pct,
      ...(p.days ? {weekdays: p.days} : {}), conditions: cond, source: 'pasgo.vn', source_url: pageUrl,
      observed_at: observedAt, expires_at: expiresAt, official_source: false,
    };
  });

  return {
    id: `pasgo:${id}`, name, address, district, place_type: 'Quán ăn', cuisine: typeM ? typeM[1].trim() : '',
    shelf: 'danang-places', verified: true, source_url: pageUrl, booking_url: pageUrl,
    open_label: `${hoursM[1].padStart(5, '0')} - ${hoursM[2].padStart(5, '0')}`,
    dishes, dishes_source: dishes.length ? 'PasGo · Món đặc sắc' : null,
    price_range: {min_vnd: minV, max_vnd: maxV, unit: 'person', source_url: pageUrl, observedAt, expires_at: expiresAt},
    venue_promos, observed_at: observedAt, expires_at: expiresAt,
  };
}

export function isDaNangPasgoPage(html) {
  return /(Q\.|Quận|P\.)\s*(Hải Châu|Thanh Khê|Sơn Trà|Ngũ Hành Sơn|Liên Chiểu|Cẩm Lệ|Hòa Vang)|Đà Nẵng\s+Loại hình/u.test(pasgoText(html).slice(0, 12000));
}
