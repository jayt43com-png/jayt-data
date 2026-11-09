import permissions from '../config/campaign-permissions.json' with {type: 'json'};

// Reviewed permission must still refer to the exact literal terms fetched now.
export function applyImageTermsReviews(terms, reviews, {now = Date.now()} = {}) {
 if (reviews?.fixtureOnly === true && !terms.fixtureOnly) return terms;
 return {...terms, campaigns: terms.campaigns.map(row => {
  const matches = reviews?.campaigns?.filter(review => review.platform === row.platform && review.campaignId === row.campaignId) ?? [];
  const review = matches.length === 1 ? matches[0] : null, checked = Date.parse(review?.reviewed_at);
  if (!row.terms || review?.terms !== row.terms || review?.source_url !== row.source_url ||
   review.permission !== 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY' || !review.reviewer?.trim() ||
   !(checked <= now && Date.parse(review.valid_until) > now)) return row;
  return {...row, permission: review.permission, status: 'VERIFIED', reviewed_at: review.reviewed_at,
   valid_until: review.valid_until, reason: 'EXACT_SOURCE_TERMS_REVIEWED'};
 })};
}
export function campaignImageTermsReason(terms, image, {now = Date.now(), fixtureOnly = false} = {}) {
 if (terms?.schema !== 'jayt-campaign-image-terms-v1' || !Array.isArray(terms.campaigns)) return 'CAMPAIGN_IMAGE_TERMS_MISSING';
 if (terms.fixtureOnly && !fixtureOnly) return 'CAMPAIGN_IMAGE_TERMS_FIXTURE';
 const rows = terms.campaigns.filter(row => row.platform === image.platform && row.campaignId === image.campaignId);
 if (rows.length !== 1) return 'CAMPAIGN_IMAGE_TERMS_MISSING_OR_DUPLICATE';
 const row = rows[0], checked = Date.parse(row.checked_at);
 const expected = permissions.channels[image.platform]?.campaignId;
 if (!expected || expected !== row.campaignId || row.status !== 'VERIFIED' || row.permission !== 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY' ||
  !row.terms?.trim() || row.source_url !== 'https://api.accesstrade.vn/v1/campaigns' || !row.reviewed_at) return 'CAMPAIGN_IMAGE_TERMS_NOT_VERIFIED';
 if (!(checked <= now && now - checked < 86400000 && Date.parse(row.reviewed_at) <= now && Date.parse(row.valid_until) > now)) return 'CAMPAIGN_IMAGE_TERMS_STALE';
 return null;
}
