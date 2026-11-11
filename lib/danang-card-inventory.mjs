import {evidenceValid, plain, validId} from './recurring-events.mjs';
import {safeImage} from './site-snapshot.mjs';
import {sourceTime} from './data-window.mjs';

const TTL = 72 * 3600000;
const hours = /^((?:[01]\d|2[0-3]):[0-5]\d) - ((?:[01]\d|2[0-3]):[0-5]\d)(.*)$/;
// Candidate lists are evidence submissions, never a fallback catalog.
export function collectDanangCards(input, {kind, now = Date.now(), fixtureOnly = false} = {}) {
 if (!['cafe', 'event'].includes(kind) || !Number.isFinite(now)) throw Error('DANANG_CARDS_INPUT_INVALID');
 const records = [], held = [], seen = new Set();
 for (const row of Array.isArray(input) ? input : []) {
  const schedule = kind === 'cafe' ? row?.verified_hours : row?.schedule_info;
  const title = kind === 'cafe' ? row?.name : row?.title;
  const timing = typeof schedule === 'string' ? hours.exec(schedule) : null;
  const observed = sourceTime(row?.observed_at), verified = sourceTime(row?.verified_at);
  const evidence = {...row, status: row?.verification_status === 'DA_XAC_MINH' ? 'verified' : null};
  const valid = validId(row?.id) && !seen.has(row.id) && plain(title) && plain(row.district) &&
   plain(kind === 'cafe' ? row.address_approx : row.location) && row.can_xac_minh === false &&
   evidenceValid(evidence, now, TTL, fixtureOnly) && observed <= verified && now < observed + TTL &&
   plain(schedule) && timing && timing[1] !== timing[2] &&
   (kind === 'cafe' ? timing[3] === '' : /^(?: hàng ngày| .*hàng tuần)$/.test(timing[3])) &&
   safeImage(row.image_url) &&
   (kind === 'event' || Number.isSafeInteger(row.verified_price_vnd) && row.verified_price_vnd > 0);
  if (!valid) { held.push({id: row?.id ?? null, status: 'CHUA_XAC_MINH'}); continue; }
  seen.add(row.id);
  records.push({...evidence, title, price_vnd: kind === 'cafe' ? row.verified_price_vnd : null,
   expires_at: new Date(Math.min(sourceTime(row.expires_at), observed + TTL)).toISOString(),
   selection_reason: `${row.district} · ${schedule}`,
   terms: kind === 'cafe' ? row.address_approx : row.location});
 }
 return {records, held};
}

// Source failure or a loss of more than half holds the last accepted source.
// The builder still rechecks each retained fact's original evidence window.
export function recoverDanangCards(incoming, previous, options) {
 const fresh = collectDanangCards(incoming, options).records;
 const old = collectDanangCards(previous, options).records;
 return structuredClone(!fresh.length || fresh.length < old.length / 2 ? previous ?? [] : incoming);
}
