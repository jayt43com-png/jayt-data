import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildTikTokCampaignGap, runTikTokCampaignGap} from '../scripts/tiktok-campaign-gap.mjs';

const at = '2026-11-20T00:00:00Z', now = Date.parse(at);
const row = (patch = {}) => ({id: 'one', platform: 'tiktokshop', merchant: 'tiktokshop', campaign_id: 'campaign-1',
 sales_price: 120000, source: 'fixture', observed_at: at, ...patch});
const campaign = (patch = {}) => ({id: 'campaign-1', merchant: 'tiktokshop', source: 'fixture', observed_at: at, ...patch});
const build = (rows = [row()], campaigns = [campaign()]) => buildTikTokCampaignGap(rows, campaigns, {now});

test('ghép chiến dịch: đúng merchant và id -> có chiến dịch, đủ giá thật', () => {
 assert.deepEqual(build().counts, {total_records: 1, with_campaign: 1, without_campaign: 0, expired_campaign: 0, missing_real_sale_price: 0});
 for (const patch of [{merchant: 'tiktok'}, {campaign_id: undefined}, {merchant: undefined},
  {merchant: undefined, campaign_id: undefined, merchant_id: 'merchant-1'}]) {
  assert.equal(build([row(patch)], [campaign({merchant_id: 'merchant-1'})]).counts.with_campaign, 1);
 }
});

test('ghép chiến dịch: thiếu hoặc sai khóa -> không ghép nhờ tên sàn', () => {
 for (const campaigns of [[], [campaign({id: 'other'})], [campaign({merchant: 'shopee'})], [campaign({id: undefined})]]) {
  const result = build([row()], campaigns).counts;
  assert.equal(result.without_campaign, 1);
  assert.equal(result.with_campaign, 0);
 }
 assert.equal(build([row({merchant_id: 'a'})], [campaign({merchant_id: 'b'})]).counts.with_campaign, 0);
 assert.equal(build([row({merchant: undefined, campaign_id: undefined})]).counts.with_campaign, 0);
});

test('hạn chiến dịch: trước, đúng và sau ranh giới -> chỉ hạn thật đã tới được đếm', () => {
 for (const key of ['expires_at', 'end_time', 'end_date', 'stop_time']) {
  for (const [value, expected] of [['2026-11-19T23:59:59Z', 1], [at, 1], ['2026-11-20T00:00:01Z', 0], [null, 0], ['invalid', 0]]) {
   const counts = build([row()], [campaign({[key]: value})]).counts;
   assert.equal(counts.expired_campaign, expected, key + ':' + value);
   assert.equal(counts.with_campaign, 1);
  }
 }
 assert.equal(build([row()], [campaign({refresh_by: at})]).counts.expired_campaign, 0);
 assert.equal(build([row({campaign_id: undefined})], [campaign({expires_at: at}), campaign({id: 'active'})]).counts.expired_campaign, 0);
});

test('giá bán thật: giá dương có nguồn và giờ -> đủ; thiếu, số không, giả giá gốc, khoảng giá -> thiếu', () => {
 for (const sales_price of [1, '120000', Number.MAX_SAFE_INTEGER]) assert.equal(build([row({sales_price})]).counts.missing_real_sale_price, 0);
 for (const patch of [{sales_price: undefined}, {sales_price: 0}, {sales_price: -1}, {sales_price: true},
  {sales_price: '1,000'}, {sales_price: Infinity}, {sales_price: Number.MAX_SAFE_INTEGER + 1},
  {sales_price: undefined, original_price: 200000}, {source: undefined}, {observed_at: undefined},
  {observed_at: '2026-11-20T00:00:01Z'}, {priceKind: 'VARIANT_RANGE'}, {priceMin: 10, priceMax: 20}]) {
  assert.equal(build([row(patch)]).counts.missing_real_sale_price, 1, JSON.stringify(patch));
 }
 for (const key of ['salePrice', 'sale_price', 'sale_price_vnd', 'observedPrice', 'price_vnd', 'priceVnd', 'price']) {
  assert.equal(build([row({sales_price: undefined, [key]: 1})]).counts.missing_real_sale_price, 0, key);
 }
 assert.equal(build([row({source: undefined, observed_at: undefined, priceSource: {source_url: 'fixture', observed_at: at}})]).counts.missing_real_sale_price, 0);
});

test('dữ liệu rỗng và sai sàn: không có bản ghi TikTok -> mọi số đếm bằng không', () => {
 for (const rows of [[], [null, row({platform: 'shopee'})]]) {
  assert.deepEqual(build(rows).counts, {total_records: 0, with_campaign: 0, without_campaign: 0, expired_campaign: 0, missing_real_sale_price: 0});
 }
 assert.throws(() => buildTikTokCampaignGap([], [], {now: NaN}), /CLOCK_INVALID/);
 assert.throws(() => buildTikTokCampaignGap(null), /ROWS_INVALID/);
});

test('trùng id: deal và ứng viên cùng món -> giữ quan sát mới nhất, không đổi đầu vào', () => {
 const rows = [row({id: 'tiktokshop-1', observed_at: '2026-11-19T00:00:00Z', sales_price: null}),
  row({id: 'other', product_id: '1'}), row({id: 'tiktok-1', sales_price: null})];
 const before = JSON.stringify(rows), result = build(rows);
 assert.equal(result.input_records, rows.length);
 assert.equal(result.counts.total_records, 1);
 assert.equal(result.duplicate_records, rows.length - result.counts.total_records);
 assert.equal(result.counts.missing_real_sale_price, 0);
 assert.equal(JSON.stringify(rows), before);
 assert.equal(build([row({id: undefined}), row({id: undefined})]).counts.total_records, 2);
 assert.equal(build([row()], [campaign(), campaign()]).counts.with_campaign, 1);
});

test('nhiều bản ghi lỗi: mọi dòng thiếu vẫn được phân loại, hai lý do được đếm độc lập', () => {
 const rows = Array.from({length: 1500}, (_, id) => row({id: String(id), sales_price: 0}));
 const {counts} = build(rows, []);
 assert.equal(counts.total_records, rows.length);
 assert.equal(counts.without_campaign, counts.total_records);
 assert.equal(counts.missing_real_sale_price, counts.total_records);
 assert.equal(counts.with_campaign + counts.without_campaign, counts.total_records);
});

test('đọc độc lập: tệp deal, ứng viên, chiến dịch đã tải -> bảng đúng, không ghi hay gọi mạng', async () => {
 const directory = await mkdtemp(new URL('./fixtures/V2-10784-', import.meta.url));
 const originalFetch = globalThis.fetch;
 globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
 try {
  await mkdir(join(directory, 'out'));
  await mkdir(join(directory, 'partners'));
  const files = {
   'out/tiktok-deals.json': {records: [row(), row({id: 'missing', campaign_id: 'absent', sales_price: null}), row({id: 'expired', campaign_id: 'old'})]},
   'out/tiktok-history-candidates.json': {records: [row(), row({id: 'candidate', platform: undefined})]},
   'partners/at-campaigns.json': {data: [campaign(), campaign({id: 'old', expires_at: at})]},
   'partners/at-campaign-status.json': {unrelated: true}
  };
  // Undefined platform is omitted in serialized source, exercising filename inference.
  for (const [file, value] of Object.entries(files)) await writeFile(join(directory, file), JSON.stringify(value));
  const before = await readdir(directory, {recursive: true});
  const result = await runTikTokCampaignGap({stateDir: directory, now});
  assert.deepEqual(result.counts, {total_records: 4, with_campaign: 3, without_campaign: 1, expired_campaign: 1, missing_real_sale_price: 1});
  assert.equal(result.duplicate_records, 1);
  assert.equal(result.campaign_files.length, 1);
  assert.deepEqual(result.warnings, []);
  const cli = spawnSync(process.execPath, ['scripts/tiktok-campaign-gap.mjs', '--state-dir', directory, '--now', at, '--json'], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout).counts, result.counts);
  const table = spawnSync(process.execPath, ['scripts/tiktok-campaign-gap.mjs', '--state-dir', directory, '--now', at], {encoding: 'utf8'});
  assert.equal(table.status, 0, table.stderr);
  for (const key of Object.keys(result.counts)) assert.ok(table.stdout.includes(key), key);
  assert.deepEqual(JSON.parse(table.stdout.trim().split('\n').at(-1)).counts, result.counts);
  assert.deepEqual(await readdir(directory, {recursive: true}), before);
  for (const [file, value] of Object.entries(files)) assert.equal(await readFile(join(directory, file), 'utf8'), JSON.stringify(value));
  await assert.rejects(runTikTokCampaignGap({stateDir: directory, campaignsFile: join(directory, 'missing.json'), now}), /ENOENT/);
  await writeFile(join(directory, 'out/tiktok-broken.json'), '{');
  await assert.rejects(runTikTokCampaignGap({stateDir: directory, now}), SyntaxError);
 } finally { globalThis.fetch = originalFetch; await rm(directory, {recursive: true, force: true}); }
});

test('nguồn vắng: không có tệp -> đếm không và báo thiếu nguồn, không bịa dữ liệu', async () => {
 const directory = await mkdtemp(new URL('./fixtures/V2-10784-', import.meta.url));
 try {
  const result = await runTikTokCampaignGap({stateDir: directory, now});
  assert.equal(result.counts.total_records, 0);
  assert.deepEqual(result.warnings, ['TIKTOK_FILES_MISSING', 'CAMPAIGN_FILES_MISSING']);
  assert.deepEqual(await readdir(directory), []);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('phép thử làm hỏng: bỏ so merchant -> ca merchant sai bắt được hồi quy', async () => {
 const url = new URL('../scripts/tiktok-campaign-gap.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 const condition = '(!name || name === merchantName(campaign))';
 assert.ok(source.includes(condition));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(condition, 'true')).toString('base64'));
 const result = mutant.buildTikTokCampaignGap([row()], [campaign({merchant: 'shopee'})], {now});
 assert.throws(() => assert.equal(result.counts.without_campaign, 1), assert.AssertionError);
});
