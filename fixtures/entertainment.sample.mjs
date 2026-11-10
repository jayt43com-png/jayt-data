import {CINEMAS} from '../lib/showtimes.mjs';

// Invented test data, never real offers, movie rankings, schedules or affiliate proof.
export const now = Date.parse('2026-12-30T10:00:00Z');
export const evidence = {status: 'verified', source_type: 'official_site', source_url: 'https://calendar.example.invalid/TEST_ONLY',
 verified_by: 'TEST_ONLY', verified_at: '2026-12-30T00:30:00Z', expires_at: '2027-01-20T00:30:00Z'};
export const showtimes = Object.keys(CINEMAS).map(cinema_id => ({cinema_id, movie: 'Phim mẫu kiểm thử', age_rating: 'T16',
 show_date: '2026-12-30', showtimes: '18:00|19:30|22:00', booking_url: `https://${cinema_id}.example.invalid/TEST_ONLY`, ...evidence}));
export const fallback = [
 ...Object.keys(CINEMAS).map(cinema_id => ({id: `shortcut-${cinema_id}`, kind: 'cinema_shortcut', cinema_id,
  title: `Lối tắt mẫu ${cinema_id}`, destination_url: `https://${cinema_id}.example.invalid/TEST_ONLY`, ...evidence})),
 {id: 'cheap-day', kind: 'cheap_day', cinema_id: 'metiz', title: 'Ngày vé rẻ mẫu', days: [3], price_vnd: 50000, // no-source-ok: synthetic offline price, never published.
  conditions: 'CHỈ KIỂM THỬ: vé mẫu 2D, không áp dụng thực tế', destination_url: 'https://metiz.example.invalid/TEST_ONLY', ...evidence},
 {id: 'hot-movie', kind: 'hot_movie', cinema_id: 'cgv', title: 'Phim hot mẫu', movie: 'Phim mẫu kiểm thử', age_rating: 'T16',
  selection_reason: 'Danh sách biên tập giả lập, không phải doanh thu', destination_url: 'https://cgv.example.invalid/TEST_ONLY', ...evidence}
];
export const rule = {id: 'fixture-weekend', title: 'Sự kiện định kỳ mẫu', location: 'Địa điểm kiểm thử', days: [0, 5, 6],
 start_time: '21:00', end_time: '21:15', ends_next_day: false, season: {from: '2026-12-01', through: '2027-02-28'}, ...evidence};
export const exceptions = [
 {event_id: rule.id, date: '2027-01-01', action: 'cancel', ...evidence, source_url: 'https://calendar.example.invalid/TEST_ONLY_CANCEL'},
 {event_id: rule.id, date: '2027-01-02', action: 'reschedule', start_time: '20:00', end_time: '20:30', ends_next_day: false,
  ...evidence, source_url: 'https://calendar.example.invalid/TEST_ONLY_CHANGED'}
];
export const eventRow = {type: 'event_once', venue_id: 'fixture-one-off', field: 'schedule', unit: 'Asia/Ho_Chi_Minh',
 value: JSON.stringify({title: 'Sự kiện một lần mẫu', location: 'Địa điểm kiểm thử', starts_at: '2026-12-30T18:00:00+07:00', ends_at: '2026-12-30T22:00:00+07:00'}),
 ...evidence, source_type: 'partner_email', expires_at: '2026-12-30T22:00:00+07:00'};
export const preview = {fixtureOnly: true, venues: [{id: 'fixture-one-off', kind: 'event'}]};
export const input = {fixtureOnly: true, showtimes, fallback, recurring: {rules: [rule], exceptions}};
export const linkConfig = {publisherId: '9999999999999999999', channels: Object.fromEntries(Object.keys(CINEMAS).map(id => [id,
 {domain: `${id}.example.invalid`, campaignId: '123456789', campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'}]))};
export const links = Object.keys(CINEMAS).map(platform => {
 const destination_url = `https://${platform}.example.invalid/TEST_ONLY`;
 const aff_link = `https://go.isclix.com/deep_link/${linkConfig.publisherId}/123456789?url=${encodeURIComponent(destination_url)}`;
 const final_url = `${destination_url}?af_siteid=${linkConfig.publisherId}`;
 return {platform, destination_url, goPath: `/go/TEST_ONLY-${platform}`, aff_link, status: 'verified', fixtureOnly: true,
  redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true, channel: platform, checked_at: evidence.verified_at,
   results: [{status: 'PASS', source_url: destination_url, start_url: aff_link, final_url, http_status: 200, page_check: 'CONFIRMED',
    steps: [{url: aff_link, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}]}};
});
