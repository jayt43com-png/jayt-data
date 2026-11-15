import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectShowtimes} from '../lib/showtimes.mjs';
import {now, showtimes} from '../fixtures/entertainment.sample.mjs';

test('showtimes load: valid and invalid rows -> each input is accounted for without a fixed count', () => {
 const rows = Array.from({length: 25}, (_, index) => ({...showtimes[0], movie: `Film ${index}`}));
 const missing = rows.filter((_, index) => index % 3 === 0);
 for (const row of missing) row.source_url = '';
 const result = collectShowtimes(rows, {now, fixtureOnly: true});
 assert.equal(result.records.length, rows.length - missing.length);
 assert.equal(result.held.length, missing.length);
 assert.deepEqual(result.held.map(row => row.row), rows.flatMap((row, index) => row.source_url ? [] : [index + 2]));
 assert.ok(result.held.every(row => row.reason === 'SHOWTIME_EVIDENCE_INVALID'));
 assert.deepEqual(new Set(result.records.map(row => row.movie)), new Set(rows.filter(row => row.source_url).map(row => row.movie)));
});
