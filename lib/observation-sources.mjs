// 21/11 root cause: the price observations of the AccessTrade datafeeds carry the AFFILIATE link as source_url, while the snapshot looked a row's
// history up by its product-page URL only, so no deal ever matched its own history (no sparkline, no 30-day low, no evidence tier).
// A row's observations are the ones whose source_url is its product page URL or the affiliate link the row itself carries.
export function observationSources(row, destinationUrl) {
 return new Set([destinationUrl, row?.aff_link, row?.affiliate_url, row?.affiliateUrl].filter(value => typeof value === 'string' && value));
}
export const observationMatchesRow = (point, row, destinationUrl) => typeof point?.source_url === 'string' && observationSources(row, destinationUrl).has(point.source_url);
