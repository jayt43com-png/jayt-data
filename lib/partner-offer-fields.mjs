import {plain} from './fixture-http.mjs';

// Retain source-supplied offer conditions only. Missing expiry stays missing;
// the publication filter must never turn a capture TTL into voucher validity.
export function partnerOfferFields(row, destination) {
 const terms = plain(row.terms ?? row.description ?? row.content);
 if (!terms) return {};
 // Keep every supplied boundary, including invalid/empty values, so the
 // publication gate can reject them rather than silently extend validity.
 const windows = Object.fromEntries(['expires_at', 'expiresAt', 'provider_expires_at',
  'provider_end_time', 'end_at', 'ends_at', 'not_before', 'provider_start_time',
  'conservative_time_window'].filter(key => row[key] != null).map(key => [key, row[key]]));
 const identity = Object.fromEntries(['brand', 'publisher'].map(key => [key, plain(row[key])]).filter(([, value]) => value));
 return {terms, source_url: destination, ...identity, ...windows};
}
