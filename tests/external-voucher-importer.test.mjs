import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {importExternalVouchers} from '../lib/vouchers/external-voucher-importer.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Synthetic offline portal/redirect captures; never evidence of a live voucher.
globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const at = '2026-11-16T03:00:00Z', now = Date.parse(at);
function fixture(platform = 'shopee', provider = 'SHOPEE_AFFILIATE') {
 const channel = permissions.channels[platform], sourceUrl = `https://${channel.domain}/m/voucher`;
 const aff = provider === 'SHOPEE_AFFILIATE' ? 'https://s.shopee.vn/FixtureOnly' : provider === 'LAZAFFILIATE' ?
  'https://s.lazada.vn/s.FixtureOnly' : `https://go.isclix.com/deep_link/${permissions.publisherId}/${channel.campaignId}?url=${encodeURIComponent(sourceUrl)}`;
 const proof = provider === 'SHOPEE_AFFILIATE' ? {provider, account: channel.affiliateAccount, issuedLink: aff} :
  provider === 'LAZAFFILIATE' ? {provider, memberId: permissions.channels.lazaffiliate.memberId, issuedLink: aff} : undefined;
 const final = sourceUrl + '?af_siteid=' + permissions.publisherId;
 const result = {source_url: sourceUrl, start_url: aff, final_url: final, status: 'PASS', http_status: 200,
  ...(proof ? {affiliateEvidence: proof} : {}), steps: [{url: aff, status: 302, location: final}, {url: final, status: 200}]};
 const link = {platform, campaign_id: channel.campaignId, network: proof?.provider ?? 'ACCESSTRADE', checked_at: at,
  goPath: '/go/snapshot-fixture-voucher', destination_url: sourceUrl,
  aff_link: aff, status: 'verified', fixtureOnly: true, ...(proof ? {affiliateEvidence: proof} : {}),
  redirect_report: {schema: 'jayt-redirect-evidence-v1', channel: platform, checked_at: at, fixtureOnly: true, mode: 'FIXTURE', results: [result]}};
 const row = {voucher_id: 'fixture-1', code: 'FIXTURE_ONLY', title: 'Mã thử ngoại tuyến', description: 'Chỉ dùng trong test',
  source_url: sourceUrl, go_path: link.goPath, scope: 'platform_wide',
  start_time: '2026-11-15T03:00:00Z', end_time: '2026-11-17T03:00:00Z', discount_value: 20000, min_spend: 100000};
 return {fixtureOnly: true, links: [link], sources: [{provider, platform, source: 'fixture', observed_at: at, data: [row]}]};
}
const run = (input, options) => importExternalVouchers(input, {now, ...options});
const first = input => input.sources[0].data[0];
test('external voucher inbox reaches snapshot shelves offline, including code-less hubs', async () => {
 const root = await mkdtemp(join(tmpdir(), 'external-vouchers-'));
 try {
  const external = fixture();
  // Snapshot precheck now needs explicit source conditions, including segments.
  first(external).description = 'Giảm 20000đ cho đơn từ 100000đ, mọi ngành, mọi khách hàng';
  const hub = {...first(external), voucher_id: 'hub-1'};
  delete hub.code;
  external.sources.push({...external.sources[0], provider: 'VOUCHER_HUB', data: [hub]});
  await mkdir(join(root, 'state/inbox'), {recursive: true});
  await writeFile(join(root, 'state/inbox/external-vouchers.json'), JSON.stringify(external));
  await writeFile(join(root, 'state/snapshot-links.json'), JSON.stringify(external.links));
  const input = await snapshotInputs({root, now});
  const snapshot = buildSnapshot(input, {now, allowFixtures: true});
  const items = snapshot.shelves.find(shelf => shelf.id === 'vouchers-shopee').items;
  assert.equal(items.length, 2, JSON.stringify(items));
  assert.equal(items.find(item => item.code === 'FIXTURE_ONLY')?.status, 'AVAILABLE');
  assert.equal(items.find(item => item.code === null)?.goPath, external.links[0].goPath);
  first(input.externalVouchers).description = 'Chỉ dùng trong test';
  const unknown = buildSnapshot(input, {now, allowFixtures: true});
  assert.deepEqual(unknown.shelves.find(shelf => shelf.id === 'vouchers-shopee').items.map(item => item.code), [null]);
  first(input.externalVouchers).code = '';
  input.externalVouchers.sources[1].data[0].end_time = at;
  const blocked = buildSnapshot(input, {now, allowFixtures: true});
  assert.deepEqual(blocked.shelves.find(shelf => shelf.id === 'vouchers-shopee').items, []);
 } finally { await rm(root, {recursive: true, force: true}); }
});
function csv(rows) {
 const headers = Object.keys(rows[0]);
 const cell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
 return '\uFEFF' + [headers, ...rows.map(row => headers.map(key => row[key]))].map(row => row.map(cell).join(',')).join('\r\n');
}

for (const [platform, provider] of [['shopee', 'SHOPEE_AFFILIATE'], ['lazada', 'LAZAFFILIATE'], ['tiktokshop', 'TIKTOK_SHOP']]) {
 for (const format of ['json', 'csv']) test(`cổng Affiliate: ${platform} ${format} đủ nguồn -> cùng schema coupon`, () => {
  const input = fixture(platform, provider), source = input.sources[0];
  source.format = format;
  source.data = format === 'csv' ? csv(source.data) : JSON.stringify({records: source.data});
  const result = run(input);
  assert.deepEqual(result.held, []);
  assert.deepEqual(result.sourceErrors, []);
  const [record] = result.records;
  assert.equal(record.voucher_id, 'fixture-1');
  assert.equal(record.code, 'FIXTURE_ONLY');
  assert.equal(record.platform, platform);
  assert.equal(record.discount_value, 20000);
  assert.equal(record.minimum_spend, 100000);
  assert.equal(record.scope, 'toan_san');
  assert.equal(record.source, 'fixture');
  assert.equal(record.observed_at, new Date(now).toISOString());
  assert.equal(record.publicLinks.source, record.go_path);
  assert.equal(record.publication, 'HELD_FIXTURE');
  assert.ok(!Object.hasOwn(record, 'remain'));
 });
}

test('Hub chính thức: link có chứng cứ -> hub riêng, không chế code hay mức giảm', () => {
 const input = fixture('tiki', 'VOUCHER_HUB');
 delete first(input).code; delete first(input).discount_value; delete first(input).min_spend;
 const result = run(input);
 assert.deepEqual(result.held, []);
 assert.deepEqual(result.records, []);
 assert.equal(result.hubs[0].kind, 'COLLECTIBLE_HUB');
 assert.equal(result.hubs[0].code, null);
 assert.equal(result.hubs[0].goPath, input.links[0].goPath);
 assert.ok(!Object.hasOwn(result.hubs[0], 'discount_value'));
 first(input).code = 'FIXTURE_ONLY';
 assert.equal(run(input).held[0].reason, 'CODE_INVALID');
});

for (const field of ['voucher_id', 'code', 'title', 'scope', 'source_url', 'go_path', 'start_time', 'end_time']) {
 test(`trường bắt buộc: thiếu ${field} -> loại dòng, không mặc định`, () => {
  const input = fixture(); delete first(input)[field];
  const result = run(input);
  assert.deepEqual(result.records, []); assert.equal(result.held.length, 1);
 });
}
test('nguồn: thiếu nguồn hoặc giờ kiểm, thời gian tương lai và đúng 24 giờ -> loại', () => {
 for (const change of [s => { delete s.source; }, s => { delete s.observed_at; },
  s => { s.observed_at = new Date(now + 1).toISOString(); }, s => { s.observed_at = new Date(now - 86400000).toISOString(); }]) {
  const input = fixture(); change(input.sources[0]);
  assert.equal(run(input).held[0].reason, 'SOURCE_MISSING_OR_STALE');
 }
 const input = fixture(); input.sources[0].observed_at = new Date(now - 86400000 + 1).toISOString();
 assert.equal(run(input).records[0].minimum_spend, 100000);
});

test('nguồn: không trộn nguồn và giờ kiểm ở hai cấp -> chỉ nhận cặp cùng cấp', () => {
 for (const evidence of [{source: 'fixture'}, {observed_at: at}, {source: '', observed_at: at}]) {
  const input = fixture(); Object.assign(first(input), evidence);
  assert.equal(run(input).held[0].reason, 'SOURCE_MISSING_OR_STALE');
 }
 const input = fixture(); Object.assign(first(input), {source: 'fixture', observed_at: at});
 assert.equal(run(input).records[0].source, 'fixture');
});

test('campaign: pending bị chặn dù cờ Lazada AT vẫn true -> không tự nâng approved', () => {
 const input = fixture('lazada', 'VOUCHER_HUB'); delete first(input).code;
 for (const campaign of ['PENDING_APPROVAL', 'NOT_VERIFIED', undefined]) {
  const config = structuredClone(permissions); config.channels.lazada.campaign = campaign;
  assert.equal(config.lazada_at_approved, true);
  const result = run(input, {config});
  assert.deepEqual(result.hubs, []); assert.equal(result.held[0].reason, 'CAMPAIGN_NOT_APPROVED');
 }
 const config = structuredClone(permissions); config.channels.lazada.publication = 'HELD';
 assert.equal(run(input, {config}).held[0].reason, 'CAMPAIGN_NOT_APPROVED');
 assert.equal(run(input).hubs[0].platform, 'lazada');
});

test('registry: thiếu, sai hoặc trùng /go và campaign -> loại; không lấy link trần thay', () => {
 for (const change of [i => { i.links = []; }, i => { i.links.push(structuredClone(i.links[0])); },
  i => { delete i.links[0].campaign_id; }, i => { i.links[0].campaign_id = 'wrong'; },
  i => { first(i).campaign_id = 'wrong'; }, i => { first(i).go_path = first(i).source_url; },
  i => { i.links[0].platform = 'lazada'; }, i => { delete i.links[0].network; },
  i => { delete i.links[0].checked_at; }, i => { i.links[0].network = 'UNKNOWN'; },
  i => { i.links[0].checked_at = new Date(now + 1).toISOString(); }]) {
  const input = fixture(); change(input);
  assert.deepEqual(run(input).records, []);
 }
});

test('affiliate: mất tracking, sai chủ, sai sàn, đứt chuỗi, quá hai chuyển hướng -> loại', () => {
 for (const change of [i => { i.links[0].redirect_report.results[0].final_url = first(i).source_url; },
  i => { i.links[0].affiliateEvidence.account = 'other'; },
  i => { first(i).source_url = 'https://example.invalid/voucher'; },
  i => { i.links[0].redirect_report.results[0].steps[0].location = 'https://example.invalid'; },
  i => { const steps = i.links[0].redirect_report.results[0].steps; const final = steps[1].url;
   const hop1 = 'https://shopee.vn/redirect-one', hop2 = 'https://shopee.vn/redirect-two';
   steps[0].location = hop1; steps.splice(1, 0, {url: hop1, status: 302, location: hop2}, {url: hop2, status: 302, location: final}); }]) {
  const input = fixture(); change(input); assert.deepEqual(run(input).records, []);
 }
 const input = fixture(), steps = input.links[0].redirect_report.results[0].steps, final = steps[1].url;
 const hop = 'https://shopee.vn/redirect'; steps[0].location = hop; steps.splice(1, 0, {url: hop, status: 302, location: final});
 assert.equal(run(input).records[0].code, 'FIXTURE_ONLY');
});

test('danh tính: cùng code khác id/shop giữ cả hai, trùng voucher_id mới loại', () => {
 const input = fixture(), original = first(input);
 input.sources[0].data.push({...original, voucher_id: 'fixture-2'}, {...original});
 const result = run(input);
 assert.deepEqual(result.records.map(r => r.voucher_id), ['fixture-1', 'fixture-2']);
 assert.deepEqual(result.records.map(r => r.code), ['FIXTURE_ONLY', 'FIXTURE_ONLY']);
 assert.equal(result.held[0].reason, 'DUPLICATE_VOUCHER');
 const shops = fixture(); first(shops).scope = 'shop'; first(shops).shop_id = '11';
 shops.sources[0].data.push({...first(shops), voucher_id: 'fixture-2', shop_id: '22'});
 assert.deepEqual(run(shops).records.map(r => r.shop_id), ['11', '22']);
});

test('scope: shop thiếu id, id 0 và toàn sàn mang id shop -> loại; thiếu điều kiện giữ null', () => {
 for (const [scope, shop_id] of [['shop', undefined], ['shop', 0], ['platform_wide', '42'], ['unknown', null]]) {
  const input = fixture(); Object.assign(first(input), {scope, shop_id});
  assert.equal(run(input).held[0].reason, 'SCOPE_INVALID');
 }
 const input = fixture(); delete first(input).min_spend;
 const record = run(input).records[0];
 assert.equal(record.minimum_spend, null);
 assert.equal(record.classification.new_customer_only, null);
 assert.equal(record.classification.categories, null);
 first(input).min_spend = 0; assert.equal(run(input).records[0].minimum_spend, 0);
});

test('lượt còn lại: chỉ nhận remain_true đúng và số nguyên không âm, giữ được 0', () => {
 for (const remain_true of [undefined, false, 'false', 1]) {
  const input = fixture(); Object.assign(first(input), {remain: 999, remain_true});
  assert.ok(!Object.hasOwn(run(input).records[0], 'remain'));
 }
 for (const remain of [0, '0', 10]) {
  const input = fixture(); Object.assign(first(input), {remain, remain_true: true});
  assert.equal(run(input).records[0].remain, Number(remain));
 }
 for (const remain of [undefined, null, -1, 1.5, '1,000']) {
  const input = fixture(); Object.assign(first(input), {remain, remain_true: 'true'});
  assert.equal(run(input).held[0].reason, 'REMAIN_INVALID');
 }
});

test('mức giảm: phần trăm thiếu trần, âm, hơn 100 hoặc mơ hồ -> loại; có trần -> giữ số thật', () => {
 for (const benefit of [{discount_value: null, discount_percentage: 10}, {discount_value: -1},
  {discount_value: null, discount_percentage: 101, max_discount: 30000}, {discount_percentage: 10}]) {
  const input = fixture(); Object.assign(first(input), benefit);
  assert.equal(run(input).held[0].reason, 'BENEFIT_INVALID');
 }
 const input = fixture(); Object.assign(first(input), {discount_value: null, discount_percentage: 10, max_discount: 30000});
 assert.equal(run(input).records[0].max_value, 30000);
});

test('hạn: hết hạn đúng ranh giới hoặc chưa bắt đầu -> loại; bắt đầu đúng giờ -> giữ', () => {
 for (const changes of [{end_time: at}, {start_time: new Date(now + 1).toISOString()}, {end_time: '2038-01-18T00:00:00Z'}]) {
  const input = fixture(); Object.assign(first(input), changes);
  assert.equal(run(input).held[0].reason, 'TIME_WINDOW_INVALID');
 }
 const input = fixture(); first(input).start_time = at;
 assert.equal(run(input).records[0].not_before, new Date(now).toISOString());
});

test('CSV: dấu phẩy, xuống dòng, ngoặc kép và tiếng Việt -> giữ đúng; lỗi cột -> không nhập', () => {
 const input = fixture(), source = input.sources[0];
 first(input).title = 'Đà Nẵng, "mã thử"'; first(input).description = 'Dòng một\nDòng hai';
 source.format = 'csv'; source.data = csv(source.data);
 assert.equal(run(input).records[0].title, 'Đà Nẵng, "mã thử"');
 assert.equal(run(input).records[0].description, 'Dòng một\nDòng hai');
 source.data = 'voucher_id,code\n"không đóng'; assert.equal(run(input).sourceErrors.length, 1);
 source.data = 'id,id\na,b'; assert.equal(run(input).sourceErrors.length, 1);
 source.data = 'id,code\na'; assert.equal(run(input).held[0].reason, 'ROW_INVALID');
});

test('biên tải: nguồn rỗng/lỗi và 200 dòng hỏng -> vẫn xử lý dòng hợp lệ sau cùng', () => {
 const input = fixture(), row = first(input);
 input.sources[0].data = [...Array.from({length: 200}, () => ({...row, code: ''})), row];
 input.sources.unshift({provider: 'VOUCHER_HUB', data: 'invalid json'}, {provider: 'UNKNOWN', data: []});
 const result = run(input);
 assert.equal(result.held.length, 200); assert.equal(result.sourceErrors.length, 2);
 assert.equal(result.records[0].voucher_id, row.voucher_id);
 assert.deepEqual(run({sources: []}), {records: [], hubs: [], held: [], sourceErrors: []});
 input.sources[2].data = []; assert.deepEqual(run(input).records, []);
});

test('đầu vào: null, mảng, sources sai và đồng hồ sai -> từ chối rõ lý do', () => {
 for (const input of [null, [], {sources: {}}, {links: {}}]) {
  assert.throws(() => run(input), /EXTERNAL_VOUCHER_INPUT_INVALID/);
 }
 assert.throws(() => run(fixture(), {now: NaN}), /EXTERNAL_VOUCHER_INPUT_INVALID/);
});

test('ngoại tuyến: không có transport trong importer và đầu ra không có tuyên bố hoa hồng', async () => {
 const source = await readFile(new URL('../lib/vouchers/external-voucher-importer.mjs', import.meta.url), 'utf8');
 assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(|(?:node:)?https?['"]/);
 const input = fixture(); first(input).commission = 'guaranteed';
 assert.ok(!Object.hasOwn(run(input).records[0], 'commission'));
 first(input).title = 'Hoa hồng chắc chắn'; assert.equal(run(input).held[0].reason, 'EXCLUDED_OFFER');
});
