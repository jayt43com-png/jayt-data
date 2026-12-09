#!/usr/bin/env node
// Offline inventory for the five Da Nang tools. Reads local artifacts only; never fetches or writes D1.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const DISTRICTS = ['Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn', 'Liên Chiểu', 'Cẩm Lệ', 'Hòa Vang'];
const asRows = value => Array.isArray(value) ? value : Array.isArray(value?.venues) ? value.venues : [];
const uniq = values => [...new Set(values.filter(Boolean))].sort();
const ratio = (n,d) => d ? Math.round(n / d * 100) : 0;
const districtOf = row => DISTRICTS.find(name => `${row?.district ?? ''} ${row?.address ?? ''} ${row?.address_approx ?? ''}`.includes(name)) ?? null;
const sourcesOf = rows => uniq(rows.map(row => row?.source_url ?? row?.source ?? row?.sourceUrl));
const hoursOverlap = (label, from, to) => [...String(label ?? '').matchAll(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/gu)].some(m => {
  const [sh, sm] = m[1].split(':').map(Number), [eh, em] = m[2].split(':').map(Number);
  const a = sh * 60 + sm, b = eh * 60 + em;
  return b < a ? a < to * 60 || b > from * 60 : a < to * 60 && b > from * 60;
});

export function auditDanangTools({foodRows = [], cafeRows = [], promoDoc = {}, pasgoDoc = {}, cinemaDoc = null, liveDoc = null} = {}) {
  const readback = [...asRows(foodRows), ...asRows(cafeRows)];
  const promoItems = Array.isArray(promoDoc.items) ? promoDoc.items : [];
  const pasgo = asRows(pasgoDoc);
  const cinema = Array.isArray(cinemaDoc?.records) ? cinemaDoc.records : [];
  const offers = [...promoItems, ...pasgo.flatMap(v => Array.isArray(v.venue_promos) ? v.venue_promos : [])];
  const conditionComplete = offers.filter(p => p.offer_conditions?.condition_coverage_pct === 100).length;
  const hourDayCount = pasgo.filter(v => v.opening_hours_by_day?.week && Object.keys(v.opening_hours_by_day.week).length === 7).length;
  const missing = readback.map(row => ({row, fields: [
    ...(!/^https:\/\//i.test(String(row.source_url ?? '')) ? ['source_url'] : []),
    ...(!String(row.source_quote ?? '').trim() ? ['source_quote'] : []),
    ...(!districtOf(row) ? ['district/address'] : []),
  ]})).filter(entry => entry.fields.length);
  const missingByField = Object.fromEntries(['source_url', 'source_quote', 'district/address'].map(field => [field, missing.filter(entry => entry.fields.includes(field)).length]));
  const sourceList = {
    readback: sourcesOf(readback), promos: sourcesOf(promoItems), pasgo: sourcesOf(pasgo), cinema: sourcesOf(cinema),
    live: sourcesOf([...(liveDoc?.places ?? []), ...(liveDoc?.sources?.records ?? [])]),
  };
  return {
    schema: 'jayt-danang-tool-audit-v1',
    tools: {
      readback: {read: readback.length - missing.length, total: readback.length, reviewed: readback.filter(r => r.source_quote && r.source_url && (r.observed_at || r.verified_at)).length,
        districts: uniq(readback.map(districtOf)), district_count: uniq(readback.map(districtOf)).length, sources: sourceList.readback,
        missing: {source_or_quote_or_district: missing.length, by_field: missingByField,
          rows: missing.map(({row, fields}) => ({id: row.id ?? null, name: row.name ?? 'không có tên', fields})).slice(0, 40)}},
      venue_promos: {offers: promoItems.length, usable_now: promoItems.filter(p => p.offer_conditions?.usable_now === true).length,
        offers_with_all_conditions: conditionComplete, conditions_pct: ratio(conditionComplete, offers.length), sources: sourceList.promos,
        missing: offers.length - conditionComplete},
      pasgo_venues: {venues: pasgo.length, venues_with_offer: pasgo.filter(v => v.venue_promos?.length).length,
        venues_with_week_hours: hourDayCount, hours_by_weekday_pct: ratio(hourDayCount, pasgo.length),
        venues_with_today_hours: pasgo.filter(v => v.open_label || v.opening_hours_by_day).length,
        hours_by_slot: {lunch_pct: ratio(pasgo.filter(v => hoursOverlap(v.open_label, 11, 14) || Object.values(v.opening_hours_by_day?.week || {}).some(day => day.some(([a,b]) => hoursOverlap(`${a}-${b}`,11,14)))).length, pasgo.length),
          evening_pct: ratio(pasgo.filter(v => hoursOverlap(v.open_label, 17, 23) || Object.values(v.opening_hours_by_day?.week || {}).some(day => day.some(([a,b]) => hoursOverlap(`${a}-${b}`,17,23)))).length, pasgo.length)},
        price_reference_count: pasgo.filter(v => v.price_range?.source_url && v.price_range?.observedAt).length, districts: uniq(pasgo.map(districtOf)), sources: sourceList.pasgo,
        missing: {week_hours: pasgo.length - hourDayCount, offers_without_conditions: offers.filter(p => !p.offer_conditions || p.offer_conditions.condition_coverage_pct < 100).length}},
      cinema_showtimes: {showtimes: cinema.length, cinemas: uniq(cinema.map(r => r.cinema_id)), prices: cinema.filter(r => Array.isArray(r.ticket_prices)).length,
        prices_missing: cinema.filter(r => !Array.isArray(r.ticket_prices)).length, promotions: cinema.filter(r => Array.isArray(r.promotions) && r.promotions.length).length,
        sources: sourceList.cinema, missing: cinema.length ? cinema.filter(r => !Array.isArray(r.ticket_prices) || !r.promotions?.length).length : 'đầu ra chưa có trong state/out'},
      danang_live: {places: liveDoc?.places?.length ?? 0, live_coverage: liveDoc?.coverage ?? null, sources: sourceList.live,
        missing: liveDoc ? (liveDoc.coverage?.restaurants ?? 0) + (liveDoc.coverage?.cafes ?? 0) : 'đầu ra chưa có trong state/out'},
    },
    overall: {source_count: uniq(Object.values(sourceList).flat()).length, sources: uniq(Object.values(sourceList).flat()),
      district_count: uniq(readback.map(districtOf)).length, districts_missing_from_readback: DISTRICTS.filter(d => !readback.some(r => districtOf(r) === d)),
      condition_coverage_pct: ratio(conditionComplete, offers.length), hours_by_weekday_pct: ratio(hourDayCount, pasgo.length)},
  };
}

async function json(root, file) { try { return JSON.parse(await readFile(resolve(root, file), 'utf8')); } catch { return null; } }
export async function runDanangToolAudit({root = '.', now = Date.now()} = {}) {
  const [foodRows, cafeRows, promoDoc, pasgoDoc, cinemaDoc, liveDoc] = await Promise.all([
    json(root, 'data/danang/quan_an_60.json'), json(root, 'data/danang/cafe_40_argon.json'),
    json(root, 'state/out/venue-promos.json'), json(root, 'state/out/pasgo-venues.json'),
    json(root, 'state/out/cinema-showtimes.json'), json(root, 'state/out/danang-live-feed.json'),
  ]);
  return {...auditDanangTools({foodRows, cafeRows, promoDoc, pasgoDoc, cinemaDoc, liveDoc}), generated_at: new Date(now).toISOString(), fixtureOnly: true};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await runDanangToolAudit(), null, 2)); }
  catch (error) { console.error('DANANG_TOOL_AUDIT_FAILED:', error.message); process.exitCode = 1; }
}
