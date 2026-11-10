import {leadWeek, platformLeadByCategory} from './platform-lead-by-category.mjs';
import {sourceTime} from './data-window.mjs';

export function captureLeadWeek(records, previous, {now = Date.now(), allowFixtures = false} = {}) {
 if (previous?.week === leadWeek(now) && sourceTime(previous.computed_at) <= now) return previous;
 return {week: leadWeek(now), computed_at: new Date(now).toISOString(),
  fixtureOnly: records.some(row => row?.fixtureOnly || row?.source === 'fixture'),
  entries: platformLeadByCategory(records, {now, allowFixtures})};
}

