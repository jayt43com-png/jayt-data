import {sourceTime} from './data-window.mjs';
import {evaluateHours, validateHours} from './editorial-ledger-hours.mjs';
import {validEventPayload} from './recurring-events.mjs';

const DAY = 86400000;
export const TYPES = ['venue_price', 'venue_hours', 'cafe_attr', 'cinema_price', 'unit_price', 'event_once'];
const SOURCES = ['official_site', 'menu_photo_by_jayt', 'partner_email', 'gov_portal'];
const ATTRS = ['wifi', 'outlets', 'air_conditioning', 'parking', 'quiet'];
const ID = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const validId = value => typeof value === 'string' && ID.test(value);
const RANGE = {venue_price: [1000, 2000000], cinema_price: [10000, 1000000], unit_price: [1000, 2000000]};
const keyOf = row => JSON.stringify([row.venue_id, row.type, row.field]);
const plain = text => typeof text === 'string' && text.trim().length > 0 && !/[<>\u0000-\u001f]/.test(text);

function sourceUrl(raw, fixtureOnly) {
 try {
  const url = new URL(raw);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
   (fixtureOnly || !/(?:^|\.)(?:invalid|test|example|example\.com|example\.org|example\.net|localhost)$/.test(url.hostname)) &&
   !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) && url.hostname.includes('.');
 } catch { return false; }
}

// Explicit adapter contract: preview {venues:[{id,kind:restaurant|cafe|cinema|event}]}.
// Unknown layouts fail closed rather than matching fuzzy names.
export function previewVenues(preview) {
 if (!preview || !Array.isArray(preview.venues)) return [];
 const ids = new Set();
 for (const venue of preview.venues) {
  if (!validId(venue?.id) || !['restaurant', 'cafe', 'cinema', 'event'].includes(venue.kind) || ids.has(venue.id)) throw Error('PREVIEW_IDENTITY_INVALID');
  ids.add(venue.id);
 }
 return preview.venues;
}

function validateRow(row, venues, {now, fixtureOnly}) {
 if (!row || !TYPES.includes(row.type)) return 'TYPE_INVALID';
 const venue = venues.get(row.venue_id);
 if (!venue) return 'VENUE_ID_NOT_IN_PREVIEW';
 if (row.status !== 'verified') return row.status === 'draft_agy' ? 'DRAFT_NOT_PUBLISHABLE' : 'STATUS_INVALID';
 if (!sourceUrl(row.source_url, fixtureOnly)) return 'SOURCE_URL_REQUIRED_OR_INVALID';
 if (!SOURCES.includes(row.source_type)) return 'SOURCE_TYPE_INVALID';
 if (!plain(row.verified_by)) return 'VERIFIER_REQUIRED';
 if (!/^\d{4}-\d{2}-\d{2}T/.test(row.verified_at) || row.expires_at && !/^\d{4}-\d{2}-\d{2}T/.test(row.expires_at)) return 'TIME_INVALID';
 const verified = sourceTime(row.verified_at), explicit = row.expires_at ? sourceTime(row.expires_at) : null;
 const ttl = (row.type === 'cinema_price' ? 7 : 30) * DAY;
 if (!Number.isFinite(verified) || verified > now || explicit !== null && (!Number.isFinite(explicit) || explicit <= verified)) return 'TIME_INVALID';
 if (row.type === 'event_once') {
  let value;
  try { value = JSON.parse(row.value); } catch { return 'EVENT_PAYLOAD_INVALID'; }
  if (venue.kind !== 'event' || row.field !== 'schedule' || row.unit !== 'Asia/Ho_Chi_Minh' ||
      !['official_site', 'partner_email', 'gov_portal'].includes(row.source_type) || !validEventPayload(value, {fixtureOnly})) return 'EVENT_PAYLOAD_INVALID';
  const end = sourceTime(value.ends_at);
  if (explicit !== end) return 'EVENT_EXPIRY_MUST_EQUAL_END';
  if (end <= now) return 'EXPIRED';
  return {...row, value, verified_at: new Date(verified).toISOString(), observed_at: new Date(verified).toISOString(), expires_at: new Date(end).toISOString()};
 }
 if (venue.kind === 'event') return 'EVENT_TYPE_REQUIRED';
 const expires = Math.min(explicit ?? Infinity, verified + ttl);
 if (expires <= now) return 'EXPIRED';
 if (!plain(row.field) || !plain(row.unit)) return 'FIELD_OR_UNIT_INVALID';
 if (row.type === 'cafe_attr') {
  if (venue.kind !== 'cafe' || !ATTRS.includes(row.field) || row.unit !== 'boolean' || !['true', 'false'].includes(row.value)) return 'CAFE_ATTR_INVALID';
 } else if (row.type === 'venue_hours') {
  if (row.field !== 'weekly' || row.unit !== 'Asia/Ho_Chi_Minh') return 'HOURS_INVALID';
  try { if (!validateHours(JSON.parse(row.value))) return 'HOURS_INVALID'; } catch { return 'HOURS_INVALID'; }
 } else {
  if (typeof row.value !== 'string' || !/^\d+$/.test(row.value)) return 'PRICE_INVALID';
  const price = Number(row.value), [min, max] = RANGE[row.type];
  if (!Number.isSafeInteger(price) || price < min || price > max) return 'PRICE_OUTSIDE_GROUP_RANGE';
  if (row.type === 'venue_price' && (venue.kind === 'cinema' || !/^(?:price_per_person|dish:[a-z0-9_-]+)$/.test(row.field) || row.unit !== 'VND/person')) return 'PERSON_PRICE_UNIT_REQUIRED';
  if (row.type === 'cinema_price' && (venue.kind !== 'cinema' || !/^ticket:[a-z0-9_-]+$/.test(row.field) || row.unit !== 'VND/ticket')) return 'CINEMA_UNIT_INVALID';
  if (row.type === 'unit_price' && (!validId(row.field) || !/^VND\/[a-z0-9_-]+$/.test(row.unit))) return 'CONVERSION_UNIT_INVALID';
 }
 return {...row, value: row.type === 'venue_hours' ? JSON.parse(row.value) : row.type === 'cafe_attr' ? row.value === 'true' : Number(row.value),
  verified_at: new Date(verified).toISOString(), observed_at: new Date(verified).toISOString(), expires_at: new Date(expires).toISOString()};
}

export function collectEditorialLedger(rows, {preview, units = {units: []}, now = Date.now(), fixtureOnly = false} = {}) {
 if (!Array.isArray(rows) || !Number.isFinite(now)) throw Error('LEDGER_INPUT_INVALID');
 fixtureOnly = fixtureOnly || preview?.fixtureOnly === true || units?.fixtureOnly === true;
 if (!Array.isArray(units?.units) || units.units.some(unit => !validId(unit?.id)) || new Set(units.units.map(unit => unit.id)).size !== units.units.length) throw Error('UNITS_INPUT_INVALID');
 const identities = previewVenues(preview), venues = new Map(identities.map(venue => [venue.id, venue]));
 const held = [], candidates = [], unitIds = new Set(units.units.map(unit => unit.id));
 rows.forEach((row, index) => {
  const value = validateRow(row, venues, {now, fixtureOnly});
  if (typeof value === 'string') held.push({row: index + 2, venue_id: row?.venue_id ?? null, reason: value});
  else if (value.type === 'unit_price' && (!unitIds.has(value.field) || value.unit !== `VND/${value.field}`)) held.push({row: index + 2, venue_id: row.venue_id, reason: 'UNIT_NOT_IN_REGISTRY'});
  else candidates.push({row: index + 2, record: value});
 });
 // Conflicting verified rows require an editor decision; input order never wins.
 const groups = new Map();
 for (const candidate of candidates) {
  const key = keyOf(candidate.record);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(candidate);
 }
 let records = [];
 for (const group of groups.values()) {
  if (group.length > 1) for (const candidate of group) held.push({row: candidate.row, venue_id: candidate.record.venue_id, reason: 'DUPLICATE_VERIFIED_FIELD'});
  else records.push(group[0].record);
 }
 // Same denomination/type only. Three other verified peers are needed before
 // the median can hold an unusual price; drafts and expired rows never vote.
 const unusual = new Set();
 for (const row of records.filter(record => RANGE[record.type])) {
  const peers = records.filter(other => other !== row && other.type === row.type && other.unit === row.unit &&
   (row.type !== 'venue_price' || other.field === row.field)).map(other => other.value).sort((a, b) => a - b);
  if (peers.length < 3) continue;
  const mid = Math.floor(peers.length / 2), median = peers.length % 2 ? peers[mid] : (peers[mid - 1] + peers[mid]) / 2;
  if (row.value > median * 5 || row.value < median / 5) unusual.add(row);
 }
 for (const row of unusual) held.push({row: candidates.find(candidate => candidate.record === row).row, venue_id: row.venue_id, reason: 'PRICE_OUTLIER_VS_GROUP'});
 records = records.filter(row => !unusual.has(row));
 // Conversion units are a reviewed registry; a priced row cannot invent a unit.
 const conversionUnits = units.units.map(unit => {
  const matches = records.filter(row => row.type === 'unit_price' && row.field === unit.id && row.unit === `VND/${unit.id}`);
  if (matches.length !== 1) return {id: unit.id, needsPrice: true, reason: matches.length ? 'AMBIGUOUS_UNIT_PRICE' : 'SOURCED_UNIT_PRICE_MISSING'};
  const row = matches[0];
  return {id: unit.id, needsPrice: false, price_vnd: row.value, venue_id: row.venue_id, source_url: row.source_url,
   verified_by: row.verified_by, observed_at: row.observed_at, expires_at: row.expires_at};
 });
 const venueStates = identities.map(venue => {
  const facts = records.filter(row => row.venue_id === venue.id);
  const hours = facts.find(row => row.type === 'venue_hours');
  const missing = [];
  if (venue.kind === 'event') return {id: venue.id, kind: venue.kind, missing: facts.some(row => row.type === 'event_once') ? [] : ['event_once']};
  if (!hours) missing.push('venue_hours');
  if (venue.kind === 'cinema') { if (!facts.some(row => row.type === 'cinema_price')) missing.push('cinema_price'); }
  else if (!facts.some(row => row.type === 'venue_price' && row.field === 'price_per_person')) missing.push('price_per_person');
  if (venue.kind === 'restaurant' && !facts.some(row => row.type === 'venue_price' && row.field.startsWith('dish:'))) missing.push('dish_price');
  if (venue.kind === 'cafe') for (const attr of ATTRS.slice(0, 2)) if (!facts.some(row => row.type === 'cafe_attr' && row.field === attr)) missing.push(attr);
  if (venue.kind === 'cafe' && facts.filter(row => row.type === 'cafe_attr').length < 3) missing.push('cafe_attr_min_3');
  return {id: venue.id, kind: venue.kind, missing, ...(hours ? evaluateHours(hours.value, now) : {openNow: null, openLate: null, closeAt: null})};
 });
 const missing = venueStates.filter(venue => venue.missing.length).map(({id, kind, missing}) => ({venue_id: id, kind, missing}));
 const honestyGate = records.every(row => row.status === 'verified' && row.source_url && sourceTime(row.verified_at) <= now && sourceTime(row.expires_at) > now) ? 'PASS' : 'FAIL';
 return {schema: 'jayt-dn-ledger-v1', item: 'V2-259', mode: 'DRY_RUN', writes: 0, prepared_at: new Date(now).toISOString(),
  fixtureOnly, publication: fixtureOnly ? 'HELD_FIXTURE' : !identities.length ? 'HELD_MISSING_PREVIEW' : 'READY_OFFLINE', link_policy: 'INTERNAL_EVIDENCE_ONLY', publicLinks: {},
  records, held, venues: venueStates, conversionUnits, missing,
  opc: {status: !identities.length ? 'MISSING_PREVIEW' : missing.length ? 'MISSING_DATA' : 'READY_OFFLINE', honestyGate,
   accepted_count: records.length, rejected_count: held.length, venue_count: identities.length, missing_count: missing.length,
   missing, needsPrice: conversionUnits.filter(unit => unit.needsPrice).map(unit => unit.id)}};
}

const sqlString = value => `'${String(value).replaceAll("'", "''")}'`;
export function ledgerSql(result) {
 const header = '-- V2-259 dry-run only. No D1 connection. Raw sources are internal evidence.\n';
 if (result.fixtureOnly) return header + '-- HELD_FIXTURE: no publishable SQL.\n';
 if (result.opc.status === 'MISSING_PREVIEW') return header + '-- MISSING_PREVIEW: keep existing snapshot; no SQL mutations.\n';
 return header + `BEGIN;\nCREATE TABLE IF NOT EXISTS dn_editorial_ledger (
 venue_id TEXT NOT NULL, type TEXT NOT NULL, field TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), expires_at TEXT NOT NULL,
 PRIMARY KEY(venue_id,type,field));\nDELETE FROM dn_editorial_ledger;\n` + result.records.map(row =>
  `INSERT INTO dn_editorial_ledger (venue_id,type,field,payload,expires_at) VALUES (${[row.venue_id, row.type, row.field, JSON.stringify(row), row.expires_at].map(sqlString).join(',')});`
 ).join('\n') + '\nCOMMIT;\n';
}
