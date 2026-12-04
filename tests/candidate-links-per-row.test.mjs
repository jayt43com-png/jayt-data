// 04/12 TĐH: từ 14:10 mỗi lượt dựng gói ghi CANDIDATE_LINKS_HELD:catalog CLOUD_HONESTY_GATE_HELD {"pending":344}.
// Một dòng ứng viên thiếu giờ quan sát / quá 72 giờ / đã hết hạn làm publicationGate giữ CẢ LÔ -> mọi deal ứng viên Shopee/Lazada/TikTok rơi khỏi kệ.
// Hợp đồng: dòng hỏng bị loại riêng (không bao giờ lên kệ), các dòng tươi vẫn đi qua kiểm link như cũ.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyCandidateLinks} from '../scripts/cloud-feed-jobs.mjs';
import {marketRows, marketTransport} from './fixtures/V2-11498/redirects.mjs';
import {observedAt} from './fixtures/local-delta-sync.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse(observedAt) + 3600000;
const options = http => ({now, http, wait: async () => {}});

test('dương: một dòng thiếu giờ quan sát + một dòng hết hạn -> chỉ loại hai dòng đó, phần còn lại được kiểm link', async () => {
 const records = ['tiki', 'lazada'].flatMap(platform => marketRows(platform, 6));
 const http = marketTransport(records);
 const noObs = {...records[0]}; delete noObs.observed_at;
 const expired = {...records[1], expires_at: new Date(now - 60000).toISOString()};
 const result = await verifyCandidateLinks([noObs, expired, ...records.slice(2)], null, [], options(http));
 assert.deepEqual(result.catalogRecords.map(r => r.id), records.slice(2).map(r => r.id));
 assert.equal(result.snapshotLinks.length, records.length - 2);
 assert.ok(result.snapshotLinks.every(link => link.aff_link !== noObs.aff_link && link.aff_link !== expired.aff_link));
});

test('âm: dòng quan sát quá 72 giờ hoặc ở tương lai không bao giờ lên kệ', async () => {
 const records = marketRows('lazada', 4);
 const http = marketTransport(records);
 const old = {...records[0], observed_at: new Date(now - 73 * 3600000).toISOString()};
 const future = {...records[1], observed_at: new Date(now + 3600000).toISOString()};
 const result = await verifyCandidateLinks([old, future, ...records.slice(2)], null, [], options(http));
 assert.deepEqual(result.catalogRecords.map(r => r.id), records.slice(2).map(r => r.id));
});

test('biên: cả lô đều hỏng -> không có link nào, không ném lỗi', async () => {
 const records = marketRows('tiki', 3).map(r => { const x = {...r}; delete x.observed_at; return x; });
 const result = await verifyCandidateLinks(records, null, [], options(marketTransport(records)));
 assert.equal(result.snapshotLinks.length, 0);
 assert.equal(result.catalogRecords.length, 0);
});
