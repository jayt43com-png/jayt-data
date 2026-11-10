import {filterPartnerOffers} from '../lib/partner-offer-filter.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {https, freshTime} from '../lib/importers/shopee-csv-importer.mjs';
import {readFixtureJson, plain, offlineResult, fixtureCli} from '../lib/fixture-http.mjs';
import {windowFor} from '../src/normalize.js';
import {readCampaignStatus, campaignStatusReason} from '../lib/partner-campaign-status.mjs';

export const PARTNER_OFFERS_ENDPOINT = 'https://api.accesstrade.vn/v1/offers_informations/coupon?limit=50&page=1&is_next_day_coupon=false';
// Names identify approved campaign witnesses; never guess campaign IDs or deeplinks.
export const PARTNERS = [
 {key: 'gogi', name: 'GoGi', match: /\bgogi(?:\s*house)?\b/i, category: 'Quán/Địa điểm'},
 {key: 'kichi', name: 'Kichi', match: /\bkichi(?:\s*kichi)?\b/i, category: 'Quán/Địa điểm'},
 {key: 'manwah', name: 'Manwah', match: /\bmanwah\b/i, category: 'Quán/Địa điểm'},
 {key: 'poseidon', name: 'Poseidon', match: /\bposeidon\b/i, category: 'Quán/Địa điểm'},
 {key: 'isushi', name: 'iSushi', match: /\bi\s*sushi\b/i, category: 'Quán/Địa điểm'},
 {key: 'sumo', name: 'Sumo', match: /\bsumo(?:\s*yakiniku)?\b/i, category: 'Quán/Địa điểm'},
 {key: 'goldengate', name: 'Golden Gate', match: /\bgolden\s*gate\b/i, category: 'Quán/Địa điểm'},
 {key: 'starbucks', name: 'Starbucks', match: /\bstarbucks\b/i, category: 'Quán/Địa điểm'},
 {key: 'everyhalf', name: 'Every Half', match: /\bevery\s*half\b/i, category: 'Quán/Địa điểm'},
 {key: 'highlands', name: 'Highlands Coffee', match: /highlands/i, category: 'Quán/Địa điểm'},
 {key: 'thecoffeehouse', name: 'The Coffee House', match: /the\s*coffee\s*house/i, category: 'Quán/Địa điểm'},
 {key: 'phela', name: 'Phê La', match: /ph[êe]\s*la/iu, category: 'Quán/Địa điểm'},
 {key: 'kimdong', name: 'NXB Kim Đồng', match: /kim\s*(?:đồng|dong)/iu, category: 'Sách'},
 {key: 'samsungstudent', name: 'Samsung Student', match: /samsung.*student/i, category: 'Điện tử'},
 {key: 'vexere', name: 'Vexere', match: /vexere/i, category: 'Đi lại'},
 {key: 'agoda', name: 'Agoda', match: /\bagoda\b/i, category: 'Du lịch'}
];

function parseOffer(row, campaigns, observed_at, now, campaignStatus) {
 const campaign = campaigns.find(c => c.id === row.campaign_id && c.merchant === row.merchant && c.approval === 'successful' && String(c.status) === '1');
 const partner = campaign && PARTNERS.find(p => p.match.test(campaign.name));
 if (!partner) throw Error('APPROVED_PARTNER_CAMPAIGN_MISSING');
 if (row.status !== 1) throw Error('OFFER_INACTIVE');
 const source = https(row.link);
 if (!source || !row.domain || ![row.domain, 'www.' + row.domain].includes(source.hostname)) throw Error('OFFER_DESTINATION_INVALID');
 const title = plain(row.name), terms = plain(row.content);
 if (!title || !terms) throw Error('OFFER_TERMS_MISSING');
 const timeWindow = windowFor(row, now);
 if (!timeWindow || now < Date.parse(timeWindow.not_before) || now >= Date.parse(timeWindow.stop_display_at)) throw Error('OFFER_WINDOW_INVALID_OR_EXPIRED');
 const channel = {domain: row.domain, campaignId: campaign.id, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'};
 const guard = guardRecord({merchant: partner.key, source_url: source.href, aff_link: row.aff_link, publicLinks: {source: row.aff_link}},
  {now, config: {...permissions, channels: {[partner.key]: channel}}});
 if (guard.status !== 'AVAILABLE') throw Error('AFFILIATE_INVALID');
 const campaignReason = campaignStatusReason(campaignStatus, campaign, row.domain, {now, fixtureOnly: true});
 if (campaignReason) throw Error(campaignReason);
 const codes = (Array.isArray(row.coupons) ? row.coupons : []).map(c => c?.coupon_code).filter(code => typeof code === 'string' && /^[A-Za-z0-9_-]{2,100}$/.test(code));
 // Hours/locations are source text, never inferred from brand-wide opening hours.
 // The adapter's optional structured applicability must retain the same source terms.
 const applicability = {hours: row.applicability?.hours || terms.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\s*(?:-|–|đến)\s*(?:[01]\d|2[0-3]):[0-5]\d\b/u)?.[0],
  locations: row.applicability?.locations || terms.match(/(?:áp dụng tại|cửa hàng áp dụng|địa điểm áp dụng)[:\s]+[^.;]+/iu)?.[0]};
 if (partner.category === 'Quán/Địa điểm' && (!plain(applicability?.hours) || !plain(applicability?.locations) ||
     !terms.includes(plain(applicability.hours)) || !terms.includes(plain(applicability.locations)))) throw Error('CAFE_HOURS_OR_LOCATIONS_MISSING');
 return {id: String(row.id), platform: partner.key, source_url: source.href, partner: partner.key, name: title, category: partner.category,
  kind: codes.length ? 'COPY_CODE' : 'PARTNER_OFFER', codes, terms,
  applicability: applicability ? {hours: plain(applicability.hours) || null, locations: plain(applicability.locations) || null} : null,
  provider_start_time: row.start_date || row.start_time || null, provider_end_time: row.end_date || row.end_time || null, conservative_time_window: timeWindow,
  aff_link: row.aff_link, sourceUrl: row.aff_link, publicLinks: {source: row.aff_link}, observed_at,
  provenance: {provider: 'ACCESSTRADE', source_url: source.href, endpoint: PARTNER_OFFERS_ENDPOINT, campaign_id: campaign.id, merchant: row.merchant},
  campaign_checked_at: campaignStatus.campaigns.find(c => c.campaign === campaign.id && c.merchant === campaign.merchant).checked_at,
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED'};
}

export async function runPartnerOffersJob({http, campaigns, campaignStatus, records: feedRecords, links = [], fixtureOnly = false, now = Date.now()} = {}) {
 if (!Number.isFinite(now)) throw Error('PARTNER_CLOCK_INVALID');
 // Permitted adapters are collected by the scheduled partner/cloud jobs. Recheck
 // their original clocks, terms and exact final-tracking bindings before snapshot.
 if (feedRecords !== undefined) {
  if (!Array.isArray(feedRecords) || !Array.isArray(links)) throw Error('PARTNER_FEED_INVALID');
  const result = filterPartnerOffers(feedRecords, {links, now, fixtureOnly});
  return {...result, job: 'partner-offers', fixtureOnly, writes: 0,
   status: result.records.length ? 'READY' : 'HELD',
   publication: fixtureOnly ? 'HELD_FIXTURE' : 'SNAPSHOT_INPUT_ONLY'};
 }
 if (http?.fixtureOnly !== true) throw Error('MOCK_HTTP_REQUIRED');
 const gate = campaignStatus === undefined ? await readCampaignStatus() : campaignStatus;
 const {data, observed_at} = await readFixtureJson(http, PARTNER_OFFERS_ENDPOINT, now);
 if (!Array.isArray(data?.data) || data.data.length > 50 || data.success === false) throw Error('PARTNER_FEED_INVALID');
 const records = [], held = [], seen = new Set();
 const approved = freshTime(campaigns?.observed_at, now) && Array.isArray(campaigns?.data) ? campaigns.data : [];
 for (const [index, row] of data.data.entries()) {
  try {
   if (!row || typeof row.id !== 'string' || !row.id.trim()) throw Error('OFFER_ID_INVALID');
   const key = row.merchant + ':' + row.id;
   if (seen.has(key)) throw Error('DUPLICATE_OFFER');
   seen.add(key); records.push(parseOffer(row, approved, observed_at, now, gate));
  } catch (error) {
   held.push({row: index + 1, partner: PARTNERS.find(p => p.match.test(campaigns?.data?.find(c => c.id === row?.campaign_id)?.name || ''))?.key,
    reason: /^(?:CAMPAIGN_[A-Z_]+|APPROVED_PARTNER_CAMPAIGN_MISSING|OFFER_\w+|AFFILIATE_INVALID|CAFE_HOURS_OR_LOCATIONS_MISSING|DUPLICATE_OFFER)$/.test(error.message) ? error.message : 'PARTNER_PARSE_FAILED'});
  }
 }
 const availability = PARTNERS.map(partner => ({partner: partner.key, status: records.some(r => r.partner === partner.key) ? 'AVAILABLE_OFFLINE' : 'MISSING',
  reason: records.some(r => r.partner === partner.key) ? null : 'NO_VERIFIED_OFFER_IN_FIXTURE'}));
 return {...offlineResult('partner-offers', records, held), availability, campaignStatusFixtureOnly: gate?.fixtureOnly === true,
  complete: Number.isSafeInteger(data.count) && data.count === data.data.length};
}

await fixtureCli(import.meta.url, runPartnerOffersJob);
