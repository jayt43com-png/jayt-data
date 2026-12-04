import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyCandidateLinks} from '../scripts/cloud-feed-jobs.mjs';
import {marketRows, marketTransport} from './fixtures/V2-11498/redirects.mjs';
import {observedAt} from './fixtures/local-delta-sync.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse(observedAt) + 3600000;
const options = http => ({now, http, wait: async () => {}});

// 04/12 TĐH: dòng fixtureOnly bị candidateLinkRecords lọc từ trước khi vào lô; ca cần đếm là dòng quá 72 giờ trong lô.
test('dòng quá 72 giờ bị loại và số dòng không tươi được ghi lại', async () => {
 const records = marketRows('lazada', 3);
 const http = marketTransport(records);
 const fake = {...records[0], observed_at: new Date(now - 80 * 3600000).toISOString()};
 const warns = [];
 const original = console.warn;
 console.warn = (...args) => { warns.push(args.join(' ')); };
 try {
  const result = await verifyCandidateLinks([fake, ...records.slice(1)], null, [], options(http));
  assert.ok(!result.catalogRecords.some(r => r.id === fake.id));
 } finally {
  console.warn = original;
 }
 assert.ok(warns.some(w => w.includes('CANDIDATE_LINKS_STALE_DROPPED')));
});

test('lô toàn dòng tươi không phát cảnh báo dòng cũ', async () => {
 const records = marketRows('lazada', 3);
 const http = marketTransport(records);
 const warns = [];
 const original = console.warn;
 console.warn = (...args) => { warns.push(args.join(' ')); };
 try {
  await verifyCandidateLinks(records, null, [], options(http));
 } finally {
  console.warn = original;
 }
 assert.ok(!warns.some(w => w.includes('CANDIDATE_LINKS_STALE_DROPPED')));
});
