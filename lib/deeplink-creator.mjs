// Automatic AccessTrade deep links for the unknown-link queue (Chairman approved 16/11; QUY_CHUAN 3.6).
// Rules: 500 URLs per Vietnam day, one URL once, https product URLs of approved campaigns only, no personal data sent
// (only the product URL + a fixed sub id), every created link is stored for /go?b=&p= and never shown raw.
export const DAILY_CAP = 500;
export const CAMPAIGNS = Object.freeze({
 'shopee.vn': '4751584435713464237', 'tiki.vn': '4348614231480407268', 'shop.tiktok.com': '6648523843406889655', 'www.tiktok.com': '6648523843406889655',
});
const vnDay = ms => Math.floor((ms + 7 * 3600000) / 86400000);

export function eligibleUrl(raw) {
 let u; try { u = new URL(raw); } catch { return {ok: false, reason: 'URL_INVALID'}; }
 if (u.protocol !== 'https:' || u.username || u.password) return {ok: false, reason: 'URL_NOT_HTTPS'};
 const host = u.hostname.toLowerCase(), campaign = CAMPAIGNS[host];
 if (!campaign) return {ok: false, reason: 'CAMPAIGN_NOT_APPROVED'};
 u.hash = ''; for (const key of [...u.searchParams.keys()]) if (!/^(spid|item|itemid|shopid|region|local)$/i.test(key)) u.searchParams.delete(key);
 return {ok: true, url: u.href, campaign, host};
}

// state: {day, count, done: {url: link}} persisted by the caller; transport(body) -> {status, json}
export async function createDeepLinks(urls, state, {transport, now = Date.now(), cap = DAILY_CAP, subId = 'jayt'} = {}) {
 const day = vnDay(now), s = state?.day === day ? state : {day, count: 0, done: {...(state?.done ?? {})}};
 const links = {}, held = {};
 const hold = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 const todo = [];
 for (const raw of urls ?? []) {
  const e = eligibleUrl(raw);
  if (!e.ok) { hold(e.reason); continue; }
  if (s.done[e.url]) { links[raw] = s.done[e.url]; continue; }
  if (s.count + todo.length >= cap) { hold('DAILY_CAP'); continue; }
  if (!todo.some(row => row.url === e.url)) todo.push({raw, ...e});
 }
 const byCampaign = new Map();
 for (const row of todo) { if (!byCampaign.has(row.campaign)) byCampaign.set(row.campaign, []); byCampaign.get(row.campaign).push(row); }
 for (const [campaign, rows] of byCampaign) for (let i = 0; i < rows.length; i += 50) {
  const batch = rows.slice(i, i + 50);
  const res = await transport({campaign_id: campaign, urls: batch.map(row => row.url), sub1: subId, create_shorten_link: false});
  const data = res?.json?.data?.success_link ?? [];
  if (res?.status !== 200 || !Array.isArray(data)) { for (const _ of batch) hold('API_' + (res?.status ?? 'ERR')); continue; }
  const byUrl = new Map(data.map(row => [row.url_origin ?? row.url, row.aff_link]));
  for (const row of batch) {
   const link = byUrl.get(row.url);
   if (typeof link === 'string' && /^https:\/\/go\.isclix\.com\//.test(link)) { s.done[row.url] = link; links[row.raw] = link; s.count++; } else hold('NO_LINK_RETURNED');
  }
 }
 return {links, held, state: s, createdToday: s.count};
}
