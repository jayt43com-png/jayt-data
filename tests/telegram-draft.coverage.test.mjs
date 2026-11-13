import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildDraft, escapeMarkdown, writeDraft} from '../scripts/telegram-draft.mjs';

const MODULE = new URL('../scripts/telegram-draft.mjs', import.meta.url);
const NOW = Date.parse('2026-11-12T17:00:00.000Z');
const AGE = 72 * 3600000;
const iso = ms => new Date(ms).toISOString();
// In-memory fixtures only: these URLs are labels, never requested.
const route = (destination = 'https://shopee.vn/fixture') =>
 'https://go.isclix.com/deep_link/fixture/123?url=' + encodeURIComponent(destination);
function deal(overrides = {}) {
 return {source: 'fixture', observed_at: iso(NOW), title: 'Áo đẹp', priceVnd: 125000,
  sourceUrl: 'https://shopee.vn/fixture', affiliateUrl: route(), ...overrides};
}
function coupon(overrides = {}) {
 return {...deal(), code: 'MA10', discountValueVnd: 10000, expiresAt: iso(NOW + 1), ...overrides};
}
function snapshot(overrides = {}) {
 return {schema: 'jayt-studio-commerce-snapshot-v1', catalog: {items: []}, ...overrides};
}
const draftDeal = (row, build = buildDraft) => build(snapshot({catalog: {items: [row]}}), NOW);
const draftCoupon = row => buildDraft(snapshot({liveCoupons: [row]}), NOW);
const rows = text => text.split('\n').filter(line => line.includes(' · [Mở]('));
function present(text, label) {
 assert.ok(rows(text).some(line => line.startsWith(escapeMarkdown(label) + ' · ')), label);
}
function absent(text) {
 assert.deepEqual(rows(text), []);
 assert.ok(text.includes(escapeMarkdown('Chưa đủ 3 deal, 2 mã hợp lệ trong giới hạn bài.')));
}

test('Markdown: mọi ký tự đặc biệt -> thoát đúng từng ký tự, giữ tiếng Việt', () => {
 const special = '_*[]()~`>#+-=|{}.!\\';
 assert.equal(escapeMarkdown(special), Array.from(special, char => '\\' + char).join(''));
 assert.equal(escapeMarkdown('Áo đẹp, 10%: 1.000₫'), 'Áo đẹp, 10%: 1\\.000₫');
 assert.equal(escapeMarkdown(''), '');
 assert.equal(escapeMarkdown(null), 'null');
 assert.equal(escapeMarkdown(0), '0');
 assert.equal(escapeMarkdown('a'.repeat(100000)), 'a'.repeat(100000));
});

for (const input of [undefined, null, {}, [], 'broken', {catalog: {}}, {catalog: {items: {}}},
 snapshot({schema: 'site-snapshot-v1'})]) {
 test(`Snapshot: đầu vào hỏng ${JSON.stringify(input)} -> báo lỗi`, () => {
  assert.throws(() => buildDraft(input, NOW), /catalog.items/);
 });
}
for (const now of [NaN, Infinity, -Infinity, '2026-11-12']) {
 test(`Giờ: ${now} -> báo lỗi thay vì xuất bài`, () => {
  assert.throws(() => buildDraft(snapshot(), now), /Giờ tạo bản nháp/);
 });
}

test('Snapshot: mảng rỗng hoặc thiếu schema -> giữ thông báo, nguồn và hoa hồng', () => {
 const input = snapshot();
 delete input.schema;
 const output = buildDraft(input, NOW);
 absent(output);
 assert.ok(output.startsWith('Bản nháp 2026\\-11\\-13 · chờ duyệt\n'));
 assert.ok(output.includes('Giờ Việt Nam\\. Nguồn: sàn qua AccessTrade\\.'));
 assert.ok(output.includes('JayT có thể nhận hoa hồng từ liên kết tiếp thị\\.'));
 assert.ok(output.endsWith('\n'));
});

test('Deal: đủ nguồn, giá và affiliate -> đúng tiền, giờ Việt Nam và link', () => {
 const input = snapshot({catalog: {items: [deal()]}}), before = structuredClone(input);
 const output = buildDraft(input, NOW);
 assert.deepEqual(rows(output), [
  'Áo đẹp · 125\\.000₫ · Shopee · ghi 13/11 00:00 · [Mở](' + route() + ')'
 ]);
 assert.deepEqual(input, before);
});

for (const [label, patch] of [
 ['thiếu giá', {priceVnd: undefined}], ['giá 0', {priceVnd: 0}], ['giá âm', {priceVnd: -1}],
 ['giá lẻ', {priceVnd: 1.5}], ['giá chuỗi', {priceVnd: '125000'}],
 ['giá vô hạn', {priceVnd: Infinity}], ['giá NaN', {priceVnd: NaN}],
 ['giá không an toàn', {priceVnd: Number.MAX_SAFE_INTEGER + 1}],
 ['thiếu tên', {title: undefined}], ['tên rỗng', {title: '\u200b\n '}],
 ['lịch sử', {historical: true}], ['chỉ tham khảo', {commerceObservation: {referenceOnly: true}}],
 ['không hoạt động', {active: false}], ['nền tảng rỗng', {platform: ''}],
 ['thiếu giờ kiểm', {observed_at: undefined}]
]) {
 test(`Deal: ${label} -> loại dòng`, () => absent(draftDeal(deal(patch))));
}
for (const value of [null, false, 0, 'broken', [], {}]) {
 test(`Bản ghi: ${JSON.stringify(value)} -> loại cả deal và mã`, () => {
  absent(draftDeal(value));
  absent(draftCoupon(value));
 });
}

test('Deal: giá 1 và số nguyên an toàn lớn nhất -> giữ đúng giá', () => {
 for (const priceVnd of [1, Number.MAX_SAFE_INTEGER]) {
  assert.ok(draftDeal(deal({priceVnd})).includes(
   escapeMarkdown(new Intl.NumberFormat('vi-VN').format(priceVnd) + '₫')));
 }
});

test('Alias: tên, giá, giờ, URL và danh sách dạng items -> đều được gọi qua buildDraft', () => {
 const row = {source: 'fixture', checkedAt: iso(NOW), name: 'Tên khác', observedPrice: 2000,
  source_url: 'https://tiki.vn/fixture', affiliate_url: route('https://tiki.vn/fixture'), domain: 'Tiki'};
 present(buildDraft(snapshot({liveDeals: {items: [row]}}), NOW), 'Tên khác');
 present(draftDeal({...row, observedPrice: undefined, price_vnd: 3000}), 'Tên khác');
 present(buildDraft(snapshot({liveCoupons: {items: [coupon()]}}), NOW), 'MA10');
 absent(buildDraft(snapshot({liveDeals: {}, liveCoupons: 'broken', shopeeShopCoupons: null}), NOW));
});

function ageContract(build = buildDraft) {
 for (const field of ['observed_at', 'sourceUpdatedAt', 'source_updated_at']) {
  for (const [offset, accepted] of [[0, true], [-AGE, true], [-AGE - 1, false], [1, false]]) {
   const output = draftDeal(deal({[field]: iso(NOW + offset)}), build);
   if (accepted) present(output, 'Áo đẹp');
   else absent(output);
  }
 }
}
test('Bằng chứng: hiện tại, đúng 72 giờ, quá 1 ms và tương lai -> đúng ranh giới', () => ageContract());
for (const field of ['observed_at', 'observedAt', 'sourceUpdatedAt', 'source_updated_at']) {
 for (const value of ['', 'broken', '2026-02-30T00:00:00Z', NOW, null]) {
  test(`Bằng chứng: ${field}=${value} hỏng -> loại dòng`, () => {
   const row = deal({[field]: value});
   if (field === 'observedAt') delete row.observed_at;
   absent(draftDeal(row));
  });
 }
}
for (const field of ['expiresAt', 'expires_at', 'validUntil']) {
 test(`Hạn: ${field} ngay bây giờ, quá hạn, tương lai và hỏng -> đúng biên`, () => {
  for (const offset of [-1, 0]) absent(draftDeal(deal({[field]: iso(NOW + offset)})));
  present(draftDeal(deal({[field]: iso(NOW + 1)})), 'Áo đẹp');
  absent(draftDeal(deal({[field]: 'broken'})));
 });
}
for (const field of ['startsAt', 'starts_at']) {
 test(`Bắt đầu: ${field} tại hiện tại được giữ, tương lai hoặc hỏng bị loại`, () => {
  present(draftDeal(deal({[field]: iso(NOW)})), 'Áo đẹp');
  present(draftDeal(deal({[field]: iso(NOW - 1)})), 'Áo đẹp');
  absent(draftDeal(deal({[field]: iso(NOW + 1)})));
  absent(draftDeal(deal({[field]: 'broken'})));
 });
}
test('Cửa sổ bảo thủ: đầu bằng hiện tại, cuối lớn hơn hiện tại -> giữ; ngoài cửa sổ -> loại', () => {
 const window = {not_before: iso(NOW), stop_display_at: iso(NOW + 1)};
 present(draftDeal(deal({conservative_time_window: window})), 'Áo đẹp');
 absent(draftDeal(deal({conservative_time_window: {...window, stop_display_at: iso(NOW)}})));
 absent(draftDeal(deal({conservative_time_window: {...window, not_before: iso(NOW + 1)}})));
});

for (const [label, affiliateUrl] of [
 ['thiếu', undefined], ['thô', 'https://shopee.vn/fixture'], ['HTTP', route().replace('https:', 'http:')],
 ['host giả', route().replace('go.isclix.com', 'go.isclix.com.evil.test')],
 ['port', route().replace('go.isclix.com', 'go.isclix.com:444')],
 ['username', route().replace('go.isclix.com', 'user@go.isclix.com')],
 ['password', route().replace('go.isclix.com', 'user:pass@go.isclix.com')],
 ['khoảng trắng', route() + ' '], ['control', route() + '\n'],
 ['sai path', route().replace('/deep_link/', '/redirect/')],
 ['publisher rỗng', route().replace('/fixture/123', '/')],
 ['fragment', route() + '#fragment'], ['query lạ', route() + '&x=1'],
 ['hai đích', route() + '&url=https%3A%2F%2Ftiki.vn'],
 ['thiếu đích', 'https://go.isclix.com/deep_link/fixture'],
 ['đích hỏng', route('broken')], ['đích HTTP', route('http://shopee.vn/fixture')],
 ['đích port', route('https://shopee.vn:444/fixture')],
 ['đích user/pass', route('https://user:pass@shopee.vn/fixture')],
 ['đích trắng', route('https://shopee.vn/fixture ')],
 ['đích lệch nguồn', route('https://tiki.vn/fixture')]
]) {
 test(`Affiliate: ${label} -> không xuất link hay dòng`, () => {
  absent(draftDeal(deal({affiliateUrl})));
  absent(draftCoupon(coupon({affiliateUrl})));
 });
}
test('Affiliate: HTTPS port mặc định và không khai source tùy chọn -> giữ link bọc', () => {
 present(draftDeal(deal({affiliateUrl: route().replace('go.isclix.com', 'go.isclix.com:443')})), 'Áo đẹp');
 present(draftDeal(deal({sourceUrl: undefined})), 'Áo đẹp');
 for (const sourceUrl of ['broken', 'https://user@shopee.vn/fixture', 'https://shopee.vn:444/fixture']) {
  absent(draftDeal(deal({sourceUrl})));
 }
});

test('Mã: giảm tiền, phần trăm có trần, tối thiểu 0 và tiêu đề -> đúng lợi ích', () => {
 assert.ok(draftCoupon(coupon({minSpendVnd: 0})).includes('MA10 · giảm 10\\.000₫ từ 0₫'));
 assert.ok(draftCoupon(coupon({discountPercent: 12.5, minimumSpendVnd: 100000})).includes(
  'giảm 12\\.5%, tối đa 10\\.000₫ từ 100\\.000₫'));
 assert.ok(draftCoupon(coupon({discountPercent: 100, discountValueVnd: null})).includes('giảm 100%'));
 assert.ok(draftCoupon(coupon({discountPercent: 0.1, discountValueVnd: undefined})).includes('giảm 0\\.1%'));
 assert.ok(draftCoupon(coupon({discountValueVnd: null, title: 'Miễn phí vận chuyển'})).includes('Miễn phí vận chuyển'));
 assert.ok(draftCoupon(coupon({customer_minimum_spend: 5000})).includes('từ 5\\.000₫'));
});
for (const [label, patch] of [
 ['thiếu code', {code: undefined}], ['code rỗng', {code: ' \n'}], ['code 41 ký tự', {code: 'A'.repeat(41)}],
 ['thiếu lợi ích', {discountValueVnd: undefined, title: undefined}],
 ...[0, -1, 1.5, NaN, Infinity, '100', Number.MAX_SAFE_INTEGER + 1].map(value => ['số tiền ' + value, {discountValueVnd: value}]),
 ...[0, -1, 100.1, NaN, Infinity, '10'].map(value => ['phần trăm ' + value, {discountPercent: value}]),
 ...[-1, 0.1, Infinity, '0', Number.MAX_SAFE_INTEGER + 1].map(value => ['tối thiểu ' + value, {minSpendVnd: value}]),
 ['trần sai khi có phần trăm', {discountPercent: 10, discountValueVnd: 0}]
]) {
 test(`Mã: ${label} -> loại dòng`, () => absent(draftCoupon(coupon(patch))));
}
test('Mã: code 40 ký tự, dấu phẩy và tiếng Việt -> giữ nguyên sau thoát Markdown', () => {
 present(draftCoupon(coupon({code: 'A'.repeat(40)})), 'A'.repeat(40));
 present(draftCoupon(coupon({code: 'MÃ_A,B'})), 'MÃ_A,B');
});
test('Nhãn mã: thiếu hạn hoặc expiryKnown=false -> báo hạn tại sàn; nhánh shop giữ riêng', () => {
 for (const patch of [{expiresAt: undefined}, {expiryKnown: false}]) {
  assert.ok(draftCoupon(coupon(patch)).includes('hạn xem tại sàn'));
 }
 assert.ok(!draftCoupon(coupon()).includes('hạn xem tại sàn'));
 for (const patch of [{shopId: 'fixture'}, {shop_id: 'fixture'}, {shopOnly: true}]) {
  assert.ok(draftCoupon(coupon(patch)).includes('Chỉ áp cho shop này'));
 }
 assert.ok(buildDraft(snapshot({shopeeShopCoupons: {items: [coupon()]}}), NOW).includes('Chỉ áp cho shop này'));
});

test('Văn bản: control, khoảng trắng và emoji -> chuẩn hóa, cắt theo code point', () => {
 const title = '😀'.repeat(25);
 const output = draftDeal(deal({title: '\u200b\n ' + title + '\t', platform: ' A\n B\u200b '}));
 assert.ok(rows(output)[0].startsWith('😀'.repeat(24) + ' · '));
 assert.ok(rows(output)[0].includes(' · A B · '));
 assert.ok(!output.includes('\ufffd'));
 const injected = draftDeal(deal({title: '*[Mua](evil).'}));
 present(injected, '*[Mua](evil).');
 assert.ok(rows(injected)[0].includes('\\*\\[Mua\\]\\(evil\\)\\.'));
});

test('Chọn dòng: ưu tiên liveDeals, trùng link loại; mã trùng code khác link vẫn riêng', () => {
 const another = 'https://tiki.vn/fixture';
 const output = buildDraft(snapshot({liveDeals: [deal({title: 'Đầu tiên'})],
  catalog: {items: [deal({title: 'Bị trùng'}), deal({title: 'Thứ hai', sourceUrl: another, affiliateUrl: route(another)})]},
  liveCoupons: [coupon(), coupon(), coupon({sourceUrl: another, affiliateUrl: route(another)})]}), NOW);
 present(output, 'Đầu tiên');
 present(output, 'Thứ hai');
 assert.ok(!output.includes('Bị trùng'));
 assert.equal(rows(output).filter(line => line.startsWith('MA10 · ')).length, 2);
});
test('Tải lớn: 10000 dòng lỗi rồi dòng tốt -> vẫn chọn được deal và mã', () => {
 const invalid = Array.from({length: 10000}, () => null);
 const output = buildDraft(snapshot({liveDeals: [...invalid, deal()], liveCoupons: [...invalid, coupon()]}), NOW);
 present(output, 'Áo đẹp');
 present(output, 'MA10');
 absent(buildDraft(snapshot({catalog: {items: invalid}, liveCoupons: invalid}), NOW));
});
test('Giới hạn chọn: nhiều dòng tốt -> ba deal, hai mã, không mất thông báo điều kiện', () => {
 const deals = Array.from({length: 20}, (_, i) => deal({title: 'D' + i,
  sourceUrl: 'https://shopee.vn/' + i, affiliateUrl: route('https://shopee.vn/' + i)}));
 const coupons = Array.from({length: 20}, (_, i) => coupon({code: 'C' + i}));
 const output = buildDraft(snapshot({liveDeals: deals, liveCoupons: coupons}), NOW);
 assert.deepEqual(rows(output).map(line => line.split(' · ')[0]), ['D0', 'D1', 'D2', 'C0', 'C1']);
 assert.ok(!output.includes('Chưa đủ'));
 assert.ok(output.includes('Mã · xem điều kiện tại link:'));
});
test('Giới hạn bài: 4095 ký tự được giữ, 4096 bị bỏ và dòng ngắn sau vẫn lên', () => {
 const base = 'https://shopee.vn/fixture?padding=';
 const make = n => deal({sourceUrl: base + 'a'.repeat(n), affiliateUrl: route(base + 'a'.repeat(n))});
 const padding = 4095 - draftDeal(make(0)).length;
 assert.ok(padding > 0);
 assert.equal(draftDeal(make(padding)).length, 4095);
 present(draftDeal(make(padding)), 'Áo đẹp');
 absent(draftDeal(make(padding + 1)));
 const output = buildDraft(snapshot({liveDeals: [make(100000), deal()], liveCoupons: [coupon()]}), NOW);
 present(output, 'Áo đẹp');
 present(output, 'MA10');
 assert.ok(output.length <= 4095);
});
test('Giới hạn chữ: nhãn rất dài -> không vượt 899, vẫn có mã và báo thiếu đúng', () => {
 const deals = Array.from({length: 3}, (_, i) => deal({title: '*'.repeat(24), platform: '*'.repeat(24),
  priceVnd: Number.MAX_SAFE_INTEGER, sourceUrl: 'https://shopee.vn/' + i, affiliateUrl: route('https://shopee.vn/' + i)}));
 const coupons = Array.from({length: 2}, (_, i) => coupon({code: '*'.repeat(39) + i,
  platform: '*'.repeat(24), discountValueVnd: undefined, title: '*'.repeat(48)}));
 const output = buildDraft(snapshot({liveDeals: deals, liveCoupons: coupons}), NOW);
 const withoutUrls = output.replace(/\[Mở\]\([^\n]*\)/g, '[Mở]()');
 assert.ok(withoutUrls.length <= 899);
 assert.ok(rows(output).some(line => line.includes('\\*'.repeat(39))));
 assert.ok(output.includes('Chưa đủ'));
});

async function directory(t) {
 const path = await mkdtemp(join(tmpdir(), 'jayt-telegram-contract-'));
 t.after(() => rm(path, {recursive: true, force: true}));
 return path;
}
test('Ghi nháp: JSON đúng -> tạo thư mục, ngày Việt Nam, UTF-8; ghi lại không đè', async t => {
 const root = await directory(t), input = join(root, 'input.json'), outputDir = join(root, 'nested', 'drafts');
 const data = snapshot({catalog: {items: [deal()]}});
 await writeFile(input, JSON.stringify(data));
 const output = await writeDraft(input, {now: NOW, directory: outputDir});
 assert.equal(output, join(outputDir, '2026-11-13.md'));
 assert.equal(await readFile(output, 'utf8'), buildDraft(data, NOW));
 await assert.rejects(writeDraft(input, {now: NOW, directory: outputDir}), {code: 'EEXIST'});
 assert.equal(await readFile(output, 'utf8'), buildDraft(data, NOW));
 assert.deepEqual(await readdir(outputDir), ['2026-11-13.md']);
});
test('Ghi nháp: JSON hỏng, schema hỏng, file thiếu -> từ chối và không tạo đầu ra', async t => {
 const root = await directory(t), input = join(root, 'input.json'), outputDir = join(root, 'drafts');
 for (const body of ['{broken', JSON.stringify({catalog: {items: null}})]) {
  await writeFile(input, body);
  await assert.rejects(writeDraft(input, {now: NOW, directory: outputDir}));
  await assert.rejects(readdir(outputDir), {code: 'ENOENT'});
 }
 await assert.rejects(writeDraft(join(root, 'missing'), {now: NOW, directory: outputDir}), {code: 'ENOENT'});
});
test('CLI: thiếu/thừa đối số hoặc file hỏng -> exit 1 và thông báo rõ, không tạo nháp', async t => {
 const root = await directory(t), input = join(root, 'invalid.json');
 await writeFile(input, '{broken');
 for (const args of [[], [input, 'extra'], [input], [join(root, 'missing')]]) {
  const result = spawnSync(process.execPath, [fileURLToPath(MODULE), ...args], {cwd: root, encoding: 'utf8', timeout: 10000});
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, args.length === 1 ? /Không tạo được bản nháp/ : /Cách dùng:/);
 }
 assert.deepEqual(await readdir(root), ['invalid.json']);
});

// Import mutated source in memory; preserve the original base for its CJS dependency.
// The same output assertions run against the real implementation and each mutant.
async function mutated(from, to) {
 const source = await readFile(MODULE, 'utf8');
 assert.equal(source.split(from).length - 1, 1, 'Mutation must change exactly one condition');
 const changed = source.replace(from, to).replace('createRequire(import.meta.url)',
  'createRequire(' + JSON.stringify(MODULE.href) + ')');
 return import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
}
test('Đột biến 1: đổi tuổi >72h thành >=72h -> hợp đồng biên phải bắt lỗi', async () => {
 ageContract(buildDraft);
 const mutant = await mutated('now - observed > MAX_AGE', 'now - observed >= MAX_AGE');
 assert.throws(() => ageContract(mutant.buildDraft), {code: 'ERR_ASSERTION'});
});
function safePriceContract(build) {
 absent(draftDeal(deal({priceVnd: Number.MAX_SAFE_INTEGER + 1}), build));
 present(draftDeal(deal({priceVnd: 1}), build), 'Áo đẹp');
}
test('Đột biến 2: đổi safe integer thành integer -> hợp đồng giá phải bắt lỗi', async () => {
 safePriceContract(buildDraft);
 const mutant = await mutated('Number.isSafeInteger(n)', 'Number.isInteger(n)');
 assert.throws(() => safePriceContract(mutant.buildDraft), {code: 'ERR_ASSERTION'});
});
