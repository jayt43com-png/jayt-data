import {plain} from './fixture-http.mjs';

// Retain source-supplied offer conditions only. Missing expiry stays missing;
// the publication filter must never turn a capture TTL into voucher validity.
export function partnerOfferFields(row, destination) {
 const terms = plain(row.terms ?? row.description ?? row.content);
 if (!terms) return {};
 return {terms, source_url: destination,
  ...(row.expires_at ? {expires_at: row.expires_at} : {}),
  ...(row.not_before ? {not_before: row.not_before} : {})};
}
