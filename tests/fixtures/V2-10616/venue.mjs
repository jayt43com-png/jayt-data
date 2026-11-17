import {parseOsmHours} from '../../../lib/osm-hours.mjs';

export const now = Date.parse('2026-11-17T03:00:00Z'); // Tuesday, 10:00 in Vietnam.
export function venue(schedule = 'Mo-Su 08:00-22:00') {
 const proof = {source: 'fixture', observed_at: '2026-11-17T02:00:00Z', expires_at: '2026-11-20T02:00:00Z',
  source_url: 'https://www.openstreetmap.org/node/1'};
 return {id: 'osm-node-1', name: 'Ca phe', category: 'cafe', tags: {'name:vi': 'Cà phê Đà Nẵng', opening_hours: schedule},
  ...proof, dishes: [], hours: {...proof, intervals: parseOsmHours(schedule)},
  price_ref: {...proof, item: 'Cà phê sữa', price_vnd: 25000, source_url: 'https://example.org/menu'}};
}
