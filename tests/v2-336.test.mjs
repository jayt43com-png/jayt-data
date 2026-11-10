import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildDailyPicks} from '../lib/daily-picks.mjs';
import {publishMorningPicks} from '../scripts/cloud-feed-jobs.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-336/evidence.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-10T23:00:00Z');
function offer(patch = {}) {
 const source_url = 'https://shopee.vn/fixture-only';
 const affiliate_url = `https://go.isclix.com/deep_link/${permissions.publisherId}/${permissions.channels.shopee.campaignId}?url=${encodeURIComponent(source_url)}`;
 return {...fixture, id: 'fixture', name: 'Món kiểm thử', platform: 'shopee', source_url, affiliate_url,
  redirectEvidence: {affiliate_url, final_url: source_url + '?test_tracking=fixture', observed_at: fixture.observed_at,
   publisher_id: permissions.publisherId, tracking: {parameter: 'test_tracking', value: 'fixture'}}, ...patch};
}
const build = rows => buildDailyPicks({deals: rows}, {now});
const input = records => ({catalog: {records}});

test('daily evidence: nhãn có số trong item -> giữ số đúng trên đầu ra', () => {
 const item = build([offer({evidence_label: 'Mốc 100.000đ'})]).page.deal;
 assert.equal(item.price_min_30d, 100000);
 assert.equal(item.reason, 'Nguồn: Mốc 100.000đ · bớt 40.000đ so với 100.000đ.');
});

test('daily evidence: số ngoài item hoặc cách viết số sai -> bỏ món và chọn món khác', () => {
 for (const label of ['Đáy 30 ngày', 'Mốc 100,000đ', 'Mốc 100.000,5đ', 'Mốc ١٢đ']) {
  const item = build([offer({id: 'bad', evidence_label: label}), offer()]).page.deal;
  assert.equal(item.id, 'fixture', label);
  assert.equal(item.savingVnd, 40000);
 }
});

test('daily evidence: đủ trường -> lý do và tiền tiết kiệm khớp đầu ra', () => {
 const result = build([offer()]), item = result.page.deal;
 assert.equal(item.savingVnd, 40000);
 assert.equal(item.reason, 'Nguồn: Giá đáy đã kiểm · bớt 40.000đ so với 100.000đ.');
 const values = [item.priceVnd, item.price_min_30d, item.savingVnd];
 for (const token of item.reason.match(/\d[\d.]*/g)) assert.ok(values.includes(Number(token.replaceAll('.', ''))));
 assert.ok(result.markdown.includes('40\\.000đ'));
 assert.equal(item.href, item.sourceUrl);
});

test('daily evidence: thiếu từng trường -> bỏ món và chọn món khác', () => {
 for (const field of ['evidence_label', 'price_min_30d', 'expires_at', 'observed_at', 'source_url', 'redirectEvidence']) {
  const bad = offer({id: 'bad'}); delete bad[field];
  assert.equal(build([bad, offer()]).page.deal.id, 'fixture', field);
 }
});

test('daily evidence: số không, bằng giá, quá hạn và nhãn sai -> bỏ món', () => {
 for (const patch of [{price_min_30d: 0}, {price_min_30d: 60000}, {price_min_30d: 59999},
  {price_min_30d: '100000'}, {expires_at: new Date(now).toISOString()}, {expiry_known: false},
  {evidence_label: 'Giảm 999.000đ'}, {evidence_label: 'Giá\nđáy'}, {evidence_label: '<b>Giá</b>'}])
  assert.equal(build([offer(patch)]).page.deal, null, JSON.stringify(patch));
});

test('daily evidence: nhiều món lỗi và mảng rỗng -> không chặn món đủ bằng chứng', () => {
 const rows = Array.from({length: 500}, (_, i) => offer({id: String(i), price_min_30d: null}));
 assert.equal(build([...rows, offer()]).page.deal.id, 'fixture');
 assert.equal(build(rows).page.deal, null);
 assert.equal(build([]).page.deal, null);
});

test('daily evidence: tiền tuyệt đối lớn hơn tỷ lệ giảm -> chọn tiết kiệm nhiều hơn', () => {
 const small = offer({id: 'small', price_vnd: 10000, price_min_30d: 30000});
 const large = offer({id: 'large', price_vnd: 100000, price_min_30d: 150000});
 const item = build([small, large]).page.deal;
 assert.equal(item.id, 'large'); assert.equal(item.savingVnd, 50000);
 assert.equal(item.reason, 'Nguồn: Giá đáy đã kiểm · bớt 50.000đ so với 150.000đ.');
});

test('daily evidence: sàn khác tiết kiệm nhiều hơn -> vượt ưu tiên luân phiên', () => {
 const other = offer({id: 'other', platform: 'tiktokshop', price_min_30d: 160000});
 other.source_url = 'https://tiktok.com/fixture-only';
 other.affiliate_url = `https://go.isclix.com/deep_link/${permissions.publisherId}/${permissions.channels.tiktokshop.campaignId}?url=${encodeURIComponent(other.source_url)}`;
 other.redirectEvidence = {...other.redirectEvidence, affiliate_url: other.affiliate_url,
  final_url: other.source_url + '?test_tracking=fixture'};
 const result = build([offer(), other]);
 assert.equal(result.page.deal.id, 'other'); assert.equal(result.page.deal.savingVnd, 100000);
});

test('morning job: 06 giờ đủ bằng chứng -> ghi cùng lý do vào daily_picks', async () => {
 const calls = [], query = async (...args) => { calls.push(args); };
 assert.deepEqual(await publishMorningPicks(input([offer()]), query, {now}), {status: 'PUBLISHED', day: '2026-11-11'});
 assert.match(calls[0][0], /INSERT INTO daily_picks/);
 assert.equal(JSON.parse(calls[0][1][1]).deal.reason, build([offer()]).page.deal.reason);
});

test('morning job: ngoài giờ, thiếu bằng chứng, fixture, mảng rỗng -> giữ bản cũ', async () => {
 const query = async () => assert.fail('Must retain previous selection');
 assert.equal((await publishMorningPicks(input([offer()]), query, {now: now - 1})).status, 'OUTSIDE_MORNING');
 for (const records of [[], [offer({price_min_30d: null})], [offer({fixtureOnly: true})]])
  assert.equal((await publishMorningPicks(input(records), query, {now})).status, 'HELD_EVIDENCE');
});

test('morning job: sát ranh giới giờ và lỗi lưu trữ -> giữ trạng thái rõ ràng', async () => {
 const query = async () => { throw Error('fixture storage unavailable'); };
 assert.equal((await publishMorningPicks(input([offer()]), query, {now: now + 3599999})).status, 'HELD_STORAGE');
 assert.equal((await publishMorningPicks(input([offer()]), query, {now: now + 3600000})).status, 'OUTSIDE_MORNING');
});
