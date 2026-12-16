// 17/12 M1 (TĐH P0, lặp lần 2 sau 14/12): 400 link AT deep deals trượt kiểm làm lô 'catalog' dưới 60% -> giữ CẢ kho (deals 241 -> 63).
// Hợp đồng: món AT deep deals kiểm riêng từng món, trượt thì chỉ bỏ món đó; kho chính vẫn giữ ngưỡng 60%.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyCandidateLinks, theoSanTruot} from '../scripts/cloud-feed-jobs.mjs';
import {marketRows, marketTransport} from './fixtures/V2-11498/redirects.mjs';
import {observedAt} from './fixtures/local-delta-sync.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse(observedAt) + 3600000, opt = http => ({now, http, wait: async () => {}});
const sau = (rows, tag) => rows.map(r => ({...r, id: r.id + tag, source: 'at-deep-deals', product_url: r.product_url.replace('.html', tag + '.html'), aff_link: r.aff_link.replace('.html', tag + '.html')}));
// Link AT deep hỏng: bước cuối trả 403 (như máy GitHub bị chặn).
const hong = (http, bad) => ({async get(url, o) { const r = await http.get(url, o); if (bad.some(b => url.includes(encodeURIComponent(b)) || url.includes(b)) && !/isclix/.test(url)) return {status: 403, headers: {}}; return r; }});

test('dương: kho chính đạt, 3/4 món AT deep hỏng -> kho chính giữ đủ, chỉ bỏ 3 món hỏng', async () => {
 const chinh = marketRows('lazada', 6), deep = sau(marketRows('tiki', 4), 'x');
 const bad = deep.slice(1).map(r => r.product_url);
 const r = await verifyCandidateLinks([...chinh, ...deep], null, [], opt(hong(marketTransport([...chinh, ...deep]), bad)));
 assert.deepEqual(r.catalogRecords.map(x => x.id).sort(), [...chinh, deep[0]].map(x => x.id).sort());
 assert.equal(r.snapshotLinks.length, 7);
});
test('biên: toàn bộ món AT deep hỏng (0%) -> không ném lỗi, kho chính vẫn đủ', async () => {
 const chinh = marketRows('lazada', 5), deep = sau(marketRows('tiki', 5), 'y');
 const r = await verifyCandidateLinks([...chinh, ...deep], null, [], opt(hong(marketTransport([...chinh, ...deep]), deep.map(x => x.product_url))));
 assert.deepEqual(r.catalogRecords.map(x => x.id).sort(), chinh.map(x => x.id).sort());
});
test('âm: kho chính dưới 60% vẫn bị giữ cả lô như cũ (ngưỡng không nới)', async () => {
 const chinh = marketRows('lazada', 5), deep = sau(marketRows('tiki', 2), 'z');
 const r = await verifyCandidateLinks([...chinh, ...deep], null, [], opt(hong(marketTransport([...chinh, ...deep]), chinh.slice(0, 3).map(x => x.product_url))));
 assert.deepEqual(r.catalogRecords.map(x => x.id).sort(), deep.map(x => x.id).sort());
});
test('báo theo sàn: lý do + host bước cuối + mã HTTP', () => {
 assert.deepEqual(theoSanTruot([{platform: 'tiki'}, {platform: 'cellphones'}], [{index: 0, reason: 'FINAL_HTTP_ERROR', last_step_host: 'tiki.vn', http_status: 403}, {index: 1, reason: 'UNSAFE_REDIRECT', host: 'cellphones.com.vn', ip_sensitive: true}]),
  {'tiki FINAL_HTTP_ERROR tiki.vn 403': 1, 'cellphones UNSAFE_REDIRECT cellphones.com.vn - ip_sensitive': 1});
});