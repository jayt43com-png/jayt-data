import {showtimes as base, evidence} from '../../../fixtures/entertainment.sample.mjs';

export {now} from '../../../fixtures/entertainment.sample.mjs';
export const showtimes = base.flatMap((row, index) => ['T18', 'P', 'T13', 'K', 'T16', 'C'].map((age_rating, i) => ({
 ...row, movie: `Phim mẫu ${index}, ${age_rating}`, movie_id: `${row.cinema_id}-${age_rating}`, age_rating,
 showtimes: i % 2 ? '19:30|22:00' : '18:00|22:00', source: 'fixture', observed_at: row.verified_at
})));
export const ledger = {fixtureOnly: true, records: base.map(row => ({...evidence, source: 'fixture', observed_at: evidence.verified_at,
 type: 'cinema_price', venue_id: row.cinema_id, field: 'ticket:2d', unit: 'VND/ticket', value: 65000}))};
export const registry = {schema: 'jayt-image-registry-v1', images: showtimes.map((row, index) => ({
 id: `poster-${index}`, kind: 'movie-poster', subjectId: row.movie_id, url: `https://images.example.invalid/poster-${index}.jpg`,
 sourceUrl: row.source_url, source: 'fixture', observed_at: row.observed_at, observedAt: row.observed_at,
 aiGenerated: false, permission: 'WRITTEN_PERMISSION', publication: 'HELD_FIXTURE', fixtureOnly: true,
 width: 600, height: 900, rights: {status: 'APPROVED', subjectId: row.movie_id, reviewedBy: 'fixture',
  reviewedAt: row.verified_at, expiresAt: '2027-01-02T00:00:00Z', evidenceUrl: 'https://rights.example.invalid/TEST_ONLY'}
}))};
