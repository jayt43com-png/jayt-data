const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const UNKNOWN = 'không có trong nguồn';
const WEEKDAY = Object.freeze({
  'thứ 2': 1, 'thứ hai': 1, t2: 1, 'thứ 3': 2, 'thứ ba': 2, t3: 2,
  'thứ 4': 3, 'thứ tư': 3, t4: 3, 'thứ 5': 4, 'thứ năm': 4, t5: 4,
  'thứ 6': 5, 'thứ sáu': 5, t6: 5, 'thứ 7': 6, 'thứ bảy': 6, t7: 6,
  'chủ nhật': 0, cn: 0,
});
const field = (value, reason = UNKNOWN) => ({value: value ?? null, ...(value == null ? {reason} : {})});
const matchMoney = value => {
  if (!value) return null;
  const n = Number(String(value).replace(/[.,\s]/g, ''));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function parseWeekdays(text) {
  const days = new Set();
  const re = /(?:thứ\s*[2-7]|thứ\s*(?:hai|ba|tư|năm|sáu|bảy)|t[2-7]|chủ\s*nhật|\bcn\b)(?:\s*(?:-|đến|tới)\s*(?:thứ\s*[2-7]|thứ\s*(?:hai|ba|tư|năm|sáu|bảy)|t[2-7]|chủ\s*nhật|\bcn\b))?/giu;
  for (const m of text.matchAll(re)) {
    const range = [...m[0].toLocaleLowerCase('vi').matchAll(/thứ\s*[2-7]|thứ\s*(?:hai|ba|tư|năm|sáu|bảy)|t[2-7]|chủ\s*nhật|\bcn\b/giu)].map(x => x[0].replace(/\s+/g, ' ').trim());
    const a = WEEKDAY[range[0]], b = WEEKDAY[range.at(-1)];
    if (a === undefined || b === undefined) continue;
    for (let d = a, count = 0; count < 7; d = (d + 1) % 7, count++) { days.add(d); if (d === b) break; }
  }
  return [...days].sort((a,b) => a-b);
}

export function parseVenueOfferConditions(input, {now = Date.now()} = {}) {
  const raw = typeof input === 'string' ? {conditions: input} : (input && typeof input === 'object' ? input : {});
  const text = [raw.title, raw.conditions, raw.terms, raw.description].filter(x => typeof x === 'string').join(' · ');
  const lower = text.toLocaleLowerCase('vi');
  const set = (key, value, reason) => raw[key] !== undefined ? field(raw[key], reason) : field(value, reason);
  const days = parseWeekdays(lower);
  const timeMatch = [...text.matchAll(/(?:từ\s*)?(\d{1,2}:\d{2})\s*(?:-|đến|tới)\s*(\d{1,2}:\d{2})/giu)]
    .map(m => ({start: m[1].padStart(5, '0'), end: m[2].padStart(5, '0')}))
    .filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x.start) && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.end));
  const minSpend = /(?:đơn|hóa đơn|hoá đơn|chi tiêu|tổng bill)[^\d]{0,40}([\d.,]+)\s*(?:đ|đồng)/iu.exec(text);
  const people = /(?:tối thiểu|min(?:imum)?|từ)\s*(\d+)\s*(?:người|khách|suất)/iu.exec(text);
  const cap = /(?:tối đa|max(?:imum)?)[^\d]{0,30}([\d.,]+)\s*(?:đ|đồng)/iu.exec(text);
  const hoursBefore = /đặt\s*(?:chỗ|bàn)\s*trước(?:\s*ít\s*nhất)?\s*(\d+)\s*(tiếng|giờ|ngày)/iu.exec(text);
  const explicitEnds = raw.expires_at ?? raw.expiresAt ?? null;
  const parsed = {
    weekdays: set('weekdays', days.length ? days : null),
    holidays: set('holidays', /không áp dụng.{0,20}(?:lễ|tết)|trừ ngày lễ|ngày lễ/iu.test(text) ? {applicable: !/không áp dụng|trừ ngày lễ/iu.test(text), named: /tết/iu.test(text) ? ['Tết'] : ['ngày lễ']} : null),
    time_windows: set('time_windows', timeMatch.length ? timeMatch : null),
    branches: set('branches', Array.isArray(raw.da_nang_branches) && raw.da_nang_branches.length ? raw.da_nang_branches : null),
    min_spend_vnd: set('min_spend_vnd', minSpend ? matchMoney(minSpend[1]) : null),
    min_people: set('min_people', people ? Number(people[1]) : null),
    max_discount_vnd: set('max_discount_vnd', cap ? matchMoney(cap[1]) : null),
    reservation: set('reservation', /đặt\s*(?:chỗ|bàn)|đặt trước/iu.test(text) ? {required: true, advance: hoursBefore ? {amount: Number(hoursBefore[1]), unit: hoursBefore[2]} : null} : /không cần đặt|không yêu cầu đặt/iu.test(text) ? {required: false, advance: null} : null),
    customer: set('customer', /thành viên|member/iu.test(text) ? 'member' : /khách mới|người dùng mới|lần đầu/iu.test(text) ? 'new_customer' : null),
    bank_eligibility: set('bank_eligibility', /ngân hàng|thẻ tín dụng|thẻ ghi nợ|bank/iu.test(text)
      ? {required: true, banks: [...new Set([...text.matchAll(/(?:ngân hàng\s+|thẻ(?:\s+(?:tín dụng|ghi nợ))?\s+)([A-Z][\p{L}\d-]{1,24})/gu)].map(m => m[1].trim()).filter(Boolean))]}
      : null),
    stacks_with_other_promos: set('stacks_with_other_promos', /không áp dụng.{0,35}(?:ưu đãi|khuyến mãi|khuyến mại|chương trình khác)|không cộng dồn/iu.test(text) ? false : /áp dụng đồng thời|cộng dồn/iu.test(text) ? true : null),
    starts_at: set('starts_at', raw.starts_at ?? raw.startsAt ?? null),
    expires_at: set('expires_at', explicitEnds),
    redemption: set('redemption', /zalo\s*(?:oa)?/iu.test(text) ? 'zalo_oa' : /(?:trên|qua|bằng)\s*app|ứng dụng/iu.test(text) ? 'app' : /đọc\s*mã|nhập\s*mã|mã\s*(?:ưu đãi|voucher)/iu.test(text) ? 'code' : null),
  };
  const knownFields = Object.values(parsed).filter(x => x.value !== null).length;
  const usability = evaluateVenueOfferNow(parsed, {now});
  return {schema: 'jayt-venue-offer-conditions-v1', fields: parsed, known_fields: knownFields,
    total_fields: Object.keys(parsed).length, condition_coverage_pct: Math.round(knownFields / Object.keys(parsed).length * 100),
    usable_now: usability.usable_now, usable_now_reason: usability.reason};
}

export function evaluateVenueOfferNow(parsed, {now = Date.now(), holidays = []} = {}) {
  const fields = parsed?.fields ?? parsed ?? {};
  const value = field => field && typeof field === 'object' && Object.hasOwn(field, 'value') ? field.value : field;
  const local = new Date(now + VN_OFFSET_MS);
  const weekday = local.getUTCDay(), minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const todayVn = local.toISOString().slice(0, 10);
  const expiry = value(fields.expires_at) ?? null;
  const start = value(fields.starts_at) ?? null;
  if (start && /^\d{4}-\d{2}-\d{2}$/.test(start) && start > todayVn || start && !/^\d{4}-\d{2}-\d{2}$/.test(start) && Number.isFinite(Date.parse(start)) && Date.parse(start) > now) return {usable_now: false, reason: 'ưu đãi chưa bắt đầu'};
  if (expiry && /^\d{4}-\d{2}-\d{2}$/.test(expiry) && expiry < todayVn || expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry) && Number.isFinite(Date.parse(expiry)) && Date.parse(expiry) <= now) return {usable_now: false, reason: 'ưu đãi đã hết hạn'};
  const days = value(fields.weekdays) ?? null;
  if (Array.isArray(days) && !days.includes(weekday)) return {usable_now: false, reason: 'không đúng ngày áp dụng'};
  const isHoliday = holidays.includes(new Date(now + VN_OFFSET_MS).toISOString().slice(0, 10));
  const holiday = value(fields.holidays);
  if (isHoliday && holiday?.applicable === false) return {usable_now: false, reason: 'không áp dụng ngày lễ'};
  const windows = value(fields.time_windows) ?? null;
  if (Array.isArray(windows) && !windows.some(w => {
    const [sh, sm] = w.start.split(':').map(Number), [eh, em] = w.end.split(':').map(Number);
    const a = sh * 60 + sm, b = eh * 60 + em;
    return b < a ? minute >= a || minute < b : minute >= a && minute < b;
  })) return {usable_now: false, reason: 'ngoài khung giờ áp dụng'};
  const customer = value(fields.customer);
  if (customer) return {usable_now: false, reason: customer === 'member' ? 'cần xác nhận tư cách thành viên' : 'cần xác nhận khách mới'};
  return {usable_now: true, reason: null};
}

export function parseVenueOpeningHours(schedule, {now = Date.now()} = {}) {
  const local = new Date(now + VN_OFFSET_MS), day = local.getUTCDay(), minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const today = Array.isArray(schedule?.week?.[day]) ? schedule.week[day] : null;
  if (today === null) return {open_now: null, closes_at: null, reason: 'thiếu giờ theo thứ hôm nay'};
  for (const pair of today) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [start, end] = pair;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) continue;
    const [sh, sm] = start.split(':').map(Number), [eh, em] = end.split(':').map(Number);
    const a = sh * 60 + sm, b = eh * 60 + em;
    if (b < a ? minute >= a : minute >= a && minute < b) return {open_now: true, closes_at: end, reason: null};
  }
  const upcoming = today.map(pair => pair?.[0]).filter(t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).find(t => {
    const [h,m] = t.split(':').map(Number); return h*60+m > minute;
  });
  return {open_now: false, closes_at: null, reason: upcoming ? 'chưa tới giờ mở cửa' : 'đang ngoài giờ mở cửa'};
}

