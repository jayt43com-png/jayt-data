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
  // A dated submission must never fall back to the recurring schedule branch.
  const dated = kind === 'event' && (row?.starts_at !== undefined || row?.ends_at !== undefined);
  const start = sourceTime(row?.starts_at), end = sourceTime(row?.ends_at);
  const eventKey = dated ? `${typeof title === 'string' ? title.toLocaleLowerCase('vi') : ''}|${row?.location}|${start}` : null;
  const datedValid = dated && /^\d{4}-\d{2}-\d{2}T/.test(row.starts_at) && /^\d{4}-\d{2}-\d{2}T/.test(row.ends_at) &&
   start >= now && start < now + 14 * 86400000 && end > start && !seen.has(eventKey) &&
   timing && timing[1] === new Date(start + 7 * 3600000).toISOString().slice(11, 16) &&
   timing[2] === new Date(end + 7 * 3600000).toISOString().slice(11, 16) &&
   Number.isSafeInteger(row.verified_price_vnd) && row.verified_price_vnd >= 0 &&
   (row.terms == null || plain(row.terms));
  const evidence = {...row, status: row?.verification_status === 'DA_XAC_MINH' ? 'verified' : null};
  const valid = validId(row?.id) && !seen.has(row.id) && plain(title) && plain(row.district) &&
   plain(kind === 'cafe' ? row.address_approx : row.location) && row.can_xac_minh === false &&
   evidenceValid(evidence, now, TTL, fixtureOnly) && observed <= verified && now < observed + TTL &&
   plain(schedule) && (dated ? datedValid : timing && timing[1] !== timing[2] &&
    (kind === 'cafe' ? timing[3] === '' : /^(?: hàng ngày| .*hàng tuần)$/.test(timing[3]))) &&
   (dated && row.image_url == null || safeImage(row.image_url)) &&
   (kind === 'event' || Number.isSafeInteger(row.verified_price_vnd) && row.verified_price_vnd > 0);
  if (!valid) { held.push({id: row?.id ?? null, status: 'CHUA_XAC_MINH'}); continue; }
  seen.add(row.id);
  if (dated) seen.add(eventKey);
  records.push({...evidence, title, price_vnd: kind === 'cafe' || dated ? row.verified_price_vnd : null,
   expires_at: new Date(Math.min(sourceTime(row.expires_at), observed + TTL)).toISOString(),
   selection_reason: `${row.district} · ${schedule}`,
   terms: kind === 'cafe' ? row.address_approx : dated && row.terms ? `${row.location} · ${row.terms}` :
    dated && row.verified_price_vnd === 0 ? `${row.location} · Miễn phí` : row.location});
 }
 // Known free/cheap tickets first; unknown recurring prices keep their original order.
 if (kind === 'event') records.sort((a, b) => (a.price_vnd ?? Infinity) - (b.price_vnd ?? Infinity) ||
  (a.starts_at ?? '').localeCompare(b.starts_at ?? ''));
 return {records, held};
}

// Source failure or a loss of more than half holds the last accepted source.
// The builder still rechecks each retained fact's original evidence window.
export function recoverDanangCards(incoming, previous, options) {
 const fresh = collectDanangCards(incoming, options).records;
 const old = collectDanangCards(previous, options).records;
 return structuredClone(!fresh.length || fresh.length < old.length / 2 ? previous ?? [] : incoming);
}
