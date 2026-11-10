const HOUR = 3600000;
const WEATHER_CODES = new Set([0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]);
export const DANANG_TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const WEATHER_SOURCE = 'https://api.open-meteo.com/v1/forecast?latitude=16.0544&longitude=108.2022&current=temperature_2m,precipitation,weather_code&timezone=UTC';
const iso = time => new Date(time).toISOString();
const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

// Weather is evidence, never a seasonal guess. Expired/missing/fixture captures
// cannot assert current weather. Calendar triggers work without any transport.
export function danangContext({now = Date.now(), weather, allowFixtures = false} = {}) {
 if (!Number.isFinite(now)) throw Error('DANANG_CONTEXT_CLOCK_INVALID');
 const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone: DANANG_TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short'})
  .formatToParts(now).map(part => [part.type, part.value]));
 const day = Number(parts.day), hour = Number(parts.hour), weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
 const localDate = `${parts.year}-${parts.month}-${parts.day}`;
 const midnight = Date.parse(localDate + 'T00:00:00+07:00');
 const next = [5, 11, 14, 18, 22, 24].map(h => midnight + h * HOUR).find(time => time > now);
 const checked = Date.parse(weather?.checkedAt), observed = Date.parse(weather?.observedAt);
 const expires = Date.parse(weather?.expiresAt);
 const available = weather?.source === WEATHER_SOURCE && weather?.city === 'da-nang' &&
  (!weather.fixtureOnly || allowFixtures) && observed <= checked && checked <= now && now - observed < 2 * HOUR &&
  expires > now && expires <= observed + 2 * HOUR &&
  Number.isFinite(weather.temperatureC) && weather.temperatureC >= -10 && weather.temperatureC <= 55 &&
  Number.isFinite(weather.precipitationMm) && weather.precipitationMm >= 0 &&
  WEATHER_CODES.has(weather.weatherCode);
 const rainCodes = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99];
 const rain = available && (weather.precipitationMm > 0 || rainCodes.includes(weather.weatherCode));
 const hot = available && !rain && weather.temperatureC >= 35;
 const payday = [5, 10, 15].includes(day) || day >= 25 && day <= 30;
 const friday = weekday === 5 && hour >= 14 && hour < 22;
 const weekend = weekday === 0 || weekday === 6;
 const period = hour >= 5 && hour < 11 ? 'morning' : hour < 14 && hour >= 11 ? 'noon' :
  hour >= 14 && hour < 18 ? 'afternoon' : hour >= 18 && hour < 22 ? 'evening' : 'lateNight';
 const tags = [rain && 'rain', hot && 'hot', friday && 'friday', payday && 'payday', weekend && 'weekend'].filter(Boolean);
 const contextTag = tags[0] ?? period;
 return {schema: 'jayt-danang-context-v1', city: 'da-nang', timeZone: DANANG_TIME_ZONE, localDate, hour, weekday,
  payday, friday, weekend, period, tags, contextTag, updatedAt: iso(now),
  expiresAt: iso(Math.min(now + 2 * HOUR, next, available ? expires : Infinity)),
  source: {calendar: 'Asia/Ho_Chi_Minh; office-pay-cycle:05,10,15,25-30; Friday:14-22',
   weather: available ? WEATHER_SOURCE : null},
  weather: available ? {mode: 'OBSERVED', observedAt: iso(observed), checkedAt: iso(checked), expiresAt: iso(expires),
   temperatureC: weather.temperatureC, precipitationMm: weather.precipitationMm, weatherCode: weather.weatherCode,
   fixtureOnly: weather.fixtureOnly === true} : {mode: 'OFFLINE', reason: 'NO_CURRENT_VERIFIED_WEATHER'},
  lead: rain ? 'Đà Nẵng có mưa: cân nhắc chỗ trong nhà và đồ chống mưa.' :
   hot ? 'Đà Nẵng nắng nóng: cân nhắc chỗ máy lạnh và đồ chống nắng.' :
   friday ? 'Kèo Thứ Sáu: Ăn → Cà phê → Phim, cùng cân ngân sách.' :
   payday ? 'Theo lịch ngày lương: xem món đã lưu trong tầm 300.000–1.000.000đ.' :
   weekend ? 'Cuối tuần, chọn kèo vừa túi tiền.' :
   ({morning: 'Buổi sáng, chọn đáng tiền.', noon: 'Nghỉ trưa, cân ngân sách.', afternoon: 'Buổi chiều, chọn vừa túi tiền.',
    evening: 'Buổi tối, thong thả chọn.', lateNight: 'Giờ khuya, cân nhắc món cần dùng.'})[period]};
}

// Reconstruct instead of trusting cached flags/wording. Also used by copy gates.
export function validDanangContext(context, {now = Date.now(), allowFixtures = false} = {}) {
 if (!context || !(Date.parse(context.updatedAt) <= now && Date.parse(context.expiresAt) > now)) return false;
 const weather = context.weather?.mode === 'OBSERVED' ? {...context.weather, city: 'da-nang', source: context.source?.weather} : undefined;
 const expected = danangContext({now: Date.parse(context.updatedAt), weather, allowFixtures});
 return JSON.stringify(expected) === JSON.stringify(context);
}

export function contextPriority(row, context, {savedItemIds = []} = {}) {
 const name = fold([row.name, row.title, row.category, row.subType, row.sub_type].join(' '));
 const price = row.finalPrice ?? row.finalPriceVnd ?? row.salePrice ?? row.priceVnd ?? row.price_vnd ?? row.price;
 const platform = row.platform ?? row.merchant;
 const id = String(row.id).startsWith(platform + ':') ? String(row.id) : `${platform}:${row.id}`;
 const saved = row.saved === true || savedItemIds.includes(id);
 const tags = [];
 if (context.tags.includes('rain') && (row.indoor === true || /ao mua|binh giu nhiet|may say giay|do giu am|chong mua|trong nha|khong gian kin|ca phe am/.test(name) || /lẩu/iu.test(row.name ?? row.title ?? ''))) tags.push('rain');
 if (context.tags.includes('hot') && (row.airConditioned === true || /quat mini|kem chong nang|ca phe may lanh/.test(name))) tags.push('hot');
 if (context.payday && saved && price >= 300000 && price <= 1000000) tags.push('payday');
 if (context.friday && (['restaurant', 'cafe', 'combo'].includes(row.kind) || row.showtime)) tags.push('friday');
 if (context.weekend && ['restaurant', 'cafe', 'combo'].includes(row.kind)) tags.push('weekend');
 return {contextTag: tags[0] ?? null, contextScore: tags.reduce((sum, tag) => sum + ({rain: 1800, hot: 1800, payday: 1400, friday: 1000, weekend: 400})[tag], 0)};
}

export const recommendationOrder = context => context.friday ? ['tonight', 'meals', 'budgets'] :
 context.tags.some(tag => ['rain', 'hot'].includes(tag)) ? ['meals', 'budgets', 'tonight'] : ['budgets', 'meals', 'tonight'];

export function currentDanangContext(context, {now = Date.now(), allowFixtures = false} = {}) {
 if (validDanangContext(context, {now, allowFixtures})) return context;
 const trusted = context && validDanangContext(context, {now: Date.parse(context.updatedAt), allowFixtures});
 const weather = trusted && context.weather.mode === 'OBSERVED' ?
  {...context.weather, city: 'da-nang', source: context.source.weather} : undefined;
 return danangContext({now, weather, allowFixtures});
}

export async function captureDanangWeather({fetchImpl, now = Date.now()} = {}) {
 if (!fetchImpl) return null;
 try {
  const response = await fetchImpl(WEATHER_SOURCE, {signal: AbortSignal.timeout(8000)});
  if (!response.ok) return null;
  const data = await response.json(), current = data.current;
  if (data.latitude < 15.8 || data.latitude > 16.3 || data.longitude < 107.8 || data.longitude > 108.4 ||
   !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude) || data.utc_offset_seconds !== 0 ||
   data.current_units?.temperature_2m !== '°C' || data.current_units?.precipitation !== 'mm' ||
   !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(current?.time)) return null;
  const observed = Date.parse(current.time + 'Z');
  if (!Number.isFinite(observed)) return null;
  const weather = {city: 'da-nang', source: WEATHER_SOURCE, observedAt: iso(observed), checkedAt: iso(now),
   expiresAt: iso(observed + 2 * HOUR), temperatureC: current.temperature_2m,
   precipitationMm: current.precipitation, weatherCode: current.weather_code, fixtureOnly: false};
  return danangContext({now, weather}).weather.mode === 'OBSERVED' ? weather : null;
 } catch { return null; }
}
