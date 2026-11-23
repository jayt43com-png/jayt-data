import test from 'node:test';
import assert from 'node:assert/strict';
import {shockCandidates, tikiShockRecord, tikiIds} from '../lib/tiki-shock.mjs';
import {runTikiShockJob} from '../scripts/tiki-shock-job.mjs';

const NOW = Date.parse('2026-11-23T12:00:00+07:00'), DAY = 86400000;
const url = spid => `https://tiki.vn/ao-thun-p${Number(spid) - 4}.html?spid=${spid}`;
const link = spid => 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent(url(spid));
const series = (spid, prices) => prices.map((price, i) => ({item_id: 'tiki:62_' + spid, platform: 'tiki', price_vnd: price, observed_at: new Date(NOW - (prices.length - 1 - i) * DAY).toISOString(), source: link(spid), fixtureOnly: false}));
const flat = (n, p) => Array(n).fill(p);

test('dương: 8 ngày giá 200.000 rồi 120.000 hôm nay (60%) -> ứng viên sốc, kèm trung vị và URL sản phẩm', () => {
 const {candidates} = shockCandidates(series('1000010', [...flat(8, 200000), 120000]), {now: NOW});
 assert.equal(candidates.length, 1); const c = candidates[0];
 assert.equal(c.median, 200000); assert.equal(c.price, 120000); assert.equal(c.shock, true); assert.equal(c.spid, '1000010'); assert.equal(c.product_url, url('1000010'));
});
test('âm/biên: dưới 7 ngày, không sâu đủ (>80%), chênh <10.000đ, sàn giá nghi ngờ (<35%), quá cũ, thiếu link AccessTrade đều bị giữ lại', () => {
 const none = rows => shockCandidates(rows, {now: NOW}).candidates.length;
 assert.equal(none(series('1000020', [...flat(5, 200000), 100000])), 0);
 assert.equal(none(series('1000021', [...flat(8, 200000), 170000])), 0);
 assert.equal(none(series('1000022', [...flat(8, 30000), 24000])), 0);
 assert.equal(none(series('1000023', [...flat(8, 200000), 60000])), 0);
 assert.equal(none(series('1000024', [...flat(8, 200000), 120000]).map(r => ({...r, observed_at: new Date(NOW - 5 * DAY + Date.parse(r.observed_at) - NOW).toISOString()}))), 0);
 assert.equal(none(series('1000025', [...flat(8, 200000), 120000]).map(r => ({...r, source: 'https://evil.example/x'}))), 0);
 assert.equal(shockCandidates(series('1000026', [...flat(8, 200000), 160000]), {now: NOW}).candidates[0].shock, false, '80% là sâu nhưng chưa sốc');
});
test('xếp hạng: món giảm sâu nhất đứng đầu; giới hạn số lượng', () => {
 const rows = [...series('1000030', [...flat(8, 100000), 75000]), ...series('1000031', [...flat(8, 100000), 50000]), ...series('1000032', [...flat(8, 100000), 78000])];
 assert.deepEqual(shockCandidates(rows, {now: NOW}).candidates.map(c => c.spid), ['1000031', '1000030', '1000032']);
 assert.equal(shockCandidates(rows, {now: NOW, limit: 2}).candidates.length, 2);
});
const product = (extra = {}) => ({name: 'Áo thun', price: 120000, inventory_status: 'available', rating_average: 4.5, review_count: 10, quantity_sold: {value: 40}, images: [{base_url: 'https://salt.tikicdn.com/ts/a.jpg'}], ...extra});
const cand = () => shockCandidates(series('1000040', [...flat(8, 200000), 120000]), {now: NOW}).candidates[0];
test('bản ghi Tiki: giá hiện hành khớp, còn hàng, có sao/lượt bán, ảnh tikicdn -> bằng chứng lịch sử tự quan sát (không phải giá gốc suy ra)', () => {
 const r = tikiShockRecord(cand(), product()); assert.equal(r.ok, true);
 assert.equal(r.record.discountEvidence.basis, 'HISTORICAL_SELF_OBSERVED'); assert.equal(r.record.listing_price_vnd, 200000); assert.equal(r.record.id, 'tiki.vn:62_1000040'); assert.equal(r.record.fixtureOnly, false);
});
test('bản ghi Tiki âm: hết hàng, giá lệch >2%, sao thấp, không có sao/lượt bán, thiếu ảnh, ảnh ngoài tikicdn', () => {
 for (const [extra, why] of [[{inventory_status: 'out_of_stock'}, 'NOT_AVAILABLE'], [{price: 150000}, 'PRICE_NOT_CURRENT'], [{price: 100000}, 'PRICE_NOT_CURRENT'], [{rating_average: 3, review_count: 20, quantity_sold: {value: 0}}, 'NO_RATING_OR_SALES_PROOF'],
  [{rating_average: 0, review_count: 0, quantity_sold: {value: 5}}, 'NO_RATING_OR_SALES_PROOF'], [{images: []}, 'NO_FEED_IMAGE'], [{images: [{base_url: 'https://evil.example/a.jpg'}]}, 'NO_FEED_IMAGE']]) {
  assert.deepEqual(tikiShockRecord(cand(), product(extra)), {ok: false, reason: why}, JSON.stringify(extra));
 }
 assert.equal(tikiShockRecord(cand(), null).ok, false);
 assert.equal(tikiIds('https://tiki.vn/x-p123.html?spid=456').spid, '456'); assert.equal(tikiIds('https://tiki.vn/x-p123.html?spid=4a'), null);
});
test('job: chặn 403 dừng ngay và báo blocked; không gọi quá một lần mỗi lượt khi bị chặn; ghi file kể cả khi rỗng', async () => {
 const {mkdtemp, readFile} = await import('node:fs/promises'), {tmpdir} = await import('node:os'), {join} = await import('node:path');
 const root = await mkdtemp(join(tmpdir(), 'tiki-shock-')); let calls = 0;
 const rows = [...series('1000050', [...flat(8, 200000), 100000]), ...series('1000051', [...flat(8, 200000), 100000])];
 const out = await runTikiShockJob({root, now: NOW, rows, wait: async () => {}, fetchImpl: async () => { calls++; return {status: 403, headers: {get: () => 'text/html'}}; }});
 assert.equal(out.blocked, 'TIKI_API_403'); assert.equal(calls, 1); assert.equal(out.records, 0);
 assert.deepEqual(JSON.parse(await readFile(join(root, 'state/out/tiki-history-candidates.json'), 'utf8')).records, []);
 const ok = await runTikiShockJob({root, now: NOW, rows: series('1000052', [...flat(8, 200000), 120000]), wait: async () => {}, fetchImpl: async () => ({status: 200, headers: {get: () => 'application/json'}, json: async () => product()})});
 assert.equal(ok.records, 1); assert.equal(ok.blocked, null);
});
