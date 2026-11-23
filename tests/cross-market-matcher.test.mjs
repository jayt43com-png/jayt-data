import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {crossMarketIdentity, matchCrossMarketProducts, crossMarketCounts, writeCrossMarketGroups} from '../lib/cross-market-matcher.mjs';
import {specKey, sameSpec} from '../lib/cross-market-spec-guard.mjs';

const now = Date.parse('2026-11-17T05:00:00Z'), ttl = 72 * 3600000;
const row = (platform = 'tiki', patch = {}) => ({platform, id: platform + ':15', name: 'Apple iPhone 15 128GB',
 price_vnd: 15000000, source: 'fixture', observed_at: new Date(now - 1000).toISOString(), evidence_tier: 'original', ...patch});
const match = rows => matchCrossMarketProducts(rows, {now});
async function workspace(t) {
 const root = new URL('./fixtures/V2-10645/', import.meta.url);
 await mkdir(root, {recursive: true});
 const directory = await mkdtemp(new URL('run-', root));
 t.after(() => rm(directory, {force: true, recursive: true}));
 return directory;
}

test('ghép: cùng model khác dung lượng -> hai nhóm riêng', () => {
 const groups = match([row(), row('shopee', {name: 'iPhone 15 256GB'})]);
 assert.equal(groups.length, 2);
 assert.deepEqual(groups.map(group => group.marketplaces_count), [1, 1]);
});
test('ghép: từ quảng cáo và dấu câu -> cùng nhóm, giữ đúng giá và bằng chứng', () => {
 const groups = match([row(), row('cellphones', {name: '[SIÊU SALE] Điện thoại iPhone 15 - 128 GB chính hãng, bảo hành 12 tháng', price_vnd: 14000000})]);
 assert.equal(groups.length, 1);
 assert.equal(groups[0].marketplaces_count, 2);
 assert.deepEqual(groups[0].members.map(member => member.price), [14000000, 15000000]);
 assert.ok(groups[0].members.every(member => member.evidence_tier === 'original' && member.source === 'fixture'));
});
test('ghép: khác thương hiệu cùng mã -> không ghép', () => {
 const groups = match([row('tiki', {brand: 'Anker', model: 'A1234', name: 'Anker A1234 10000mAh'}),
  row('lazada', {brand: 'Baseus', model: 'A1234', name: 'Baseus A1234 10000mAh'})]);
 assert.equal(groups.length, 2);
 assert.ok(groups.every(group => group.marketplaces_count === 1));
});
test('ghép: phụ kiện nhắc iPhone 15 -> không ghép với máy kể cả có model', () => {
 const groups = match([row(), row('shopee', {name: 'Ốp lưng iPhone 15 128GB', model: 'iPhone 15'})]);
 assert.equal(groups.length, 1);
 assert.equal(groups[0].members.length, 1);
 assert.equal(groups[0].members[0].marketplace, 'tiki');
});
test('ghép: nhiều SKU cùng một sàn -> một nhóm và một sàn', () => {
 const groups = match([row(), row('tiki', {id: 'other'})]);
 assert.equal(groups.length, 1);
 assert.equal(groups[0].members.length, 2);
 assert.equal(groups[0].marketplaces_count, 1);
});
test('ghép: năm sàn và bí danh TikTok -> đếm sàn duy nhất, không nâng bằng chứng', () => {
 const groups = match(['tiki', 'cellphones', 'shopee', 'tiktok', 'lazada'].map(platform => row(platform, {evidence_tier: undefined})));
 assert.equal(groups.length, 1);
 assert.equal(groups[0].marketplaces_count, 5);
 assert.equal(groups[0].members.find(member => member.sku === 'tiktok:15').marketplace, 'tiktokshop');
 assert.ok(groups[0].members.every(member => member.evidence_tier === 'none'));
 assert.deepEqual(crossMarketCounts(groups), {groups_total: 1, groups_2_plus: 1, groups_3_plus: 1});
});
test('ghép: tên có dấu và không dấu, dung lượng có khoảng trắng -> cùng khóa', () => {
 assert.equal(crossMarketIdentity(row('tiki', {name: 'Điện thoại Samsung Galaxy A55 256 GB màu đen'})).key,
  crossMarketIdentity(row('shopee', {name: 'Dien thoai Samsung Galaxy A55 256GB mau den'})).key);
});
test('ghép: thiếu model hoặc thiếu thương hiệu -> loại khỏi nhóm', () => {
 assert.deepEqual(match([row('tiki', {name: 'Điện thoại Apple 128GB'}), row('shopee', {name: 'Điện thoại 128GB', model: 'A1234'})]), []);
});
test('ghép: model pro, pro max, plus và 5G -> giữ từng biến thể', () => {
 const names = ['iPhone 15 128GB', 'iPhone 15 Pro 128GB', 'iPhone 15 Pro Max 128GB', 'iPhone 15 Plus 128GB',
  'Samsung Galaxy A55 128GB', 'Samsung Galaxy A55 5G 128GB'];
 const groups = match(names.map((name, index) => row('tiki', {id: String(index), name})));
 assert.equal(new Set(groups.map(group => group.key)).size, names.length);
});
test('ghép: màu khác hoặc chưa rõ -> cùng nhóm khi cùng model và cấu hình', () => {
 const records = [row(), row('shopee', {color: 'đen'}), row('tiktok', {name: 'iPhone 15 128GB Black'}),
  row('lazada', {name: 'iPhone 15 128GB trắng'})];
 const groups = match(records);
 assert.equal(groups.length, 1);
 assert.equal(groups[0].marketplaces_count, 4);
 assert.equal(groups[0].members.length, 4);
 assert.deepEqual(match([...records].reverse()), groups);
 assert.deepEqual(match(records), groups);
});
test('ghép: RAM và bộ nhớ với dấu gạch chéo -> cùng khóa, RAM khác -> tách', () => {
 const groups = match([row('tiki', {name: 'Samsung Galaxy A55 8/128GB'}), row('shopee', {name: 'Samsung Galaxy A55 8GB 128GB'}),
  row('lazada', {name: 'Samsung Galaxy A55 12GB 128GB'})]);
 assert.equal(groups.length, 2);
 assert.equal(groups.find(group => group.marketplaces_count === 2).members.length, 2);
});
test('ghép: model mâu thuẫn hoặc thiếu dung lượng -> không đoán', () => {
 assert.deepEqual(match([row('tiki', {model: 'iPhone 14'}), row('shopee', {name: 'iPhone 15'}),
  row('lazada', {name: 'iPhone 14 và iPhone 15 128GB'})]), []);
});
test('ghép: nhiều lựa chọn dung lượng hoặc màu -> loại danh tính mơ hồ', () => {
 assert.deepEqual(match([row('tiki', {name: 'iPhone 15 128GB / 256GB'}),
  row('shopee', {name: 'iPhone 15 128GB', storage: '256GB'}),
  row('lazada', {name: 'iPhone 15 128GB đen trắng'}), row('tiktok', {color: 'đen', name: 'iPhone 15 128GB trắng'})]), []);
});
for (const field of ['source', 'observed_at', 'id', 'price_vnd']) test(`nguồn giá: thiếu ${field} -> loại, không điền mặc định`, () => {
 const invalid = row('shopee'); delete invalid[field];
 const groups = match([row(), invalid]);
 assert.equal(groups[0].marketplaces_count, 1);
 assert.equal(groups[0].members.length, 1);
});
test('nguồn giá: 0, âm, chuỗi, vô hạn, nguồn rỗng và sàn lạ -> loại', () => {
 assert.deepEqual(match([0, -1, '100', Infinity].map(price_vnd => row('shopee', {price_vnd}))
  .concat([row('other'), row('lazada', {source: ''}), row('lazada', {observed_at: 'invalid'})])), []);
});
test('nguồn giá: sát 72 giờ, đúng hạn, tương lai và hết hạn -> chỉ giữ mẫu còn mới', () => {
 const groups = match([row('tiki', {observed_at: new Date(now - ttl + 1).toISOString()}),
  row('shopee', {observed_at: new Date(now - ttl).toISOString()}), row('tiktok', {observed_at: new Date(now + 1).toISOString()}),
  row('lazada', {expires_at: new Date(now).toISOString()})]);
 assert.equal(groups[0].members.length, 1);
 assert.equal(groups[0].members[0].marketplace, 'tiki');
});
test('khóa: trùng SKU -> lấy giá mới nhất, đầu vào đảo thứ tự -> cùng nhóm và id', () => {
 const rows = [row(), row('tiki', {price_vnd: 16000000, observed_at: new Date(now - 2000).toISOString()}), row('shopee')];
 assert.deepEqual(match(rows), match([...rows].reverse()));
 const group = match(rows)[0];
 assert.equal(group.members.length, 2);
 assert.equal(group.members.find(member => member.marketplace === 'tiki').price, 15000000);
 assert.match(group.group_id, /^cross-market-[a-f0-9]{24}$/);
});
test('tải: rỗng, toàn lỗi và 20000 mẫu lỗi trước mẫu đúng -> không mất mẫu cuối', () => {
 assert.deepEqual(match([]), []);
 const bad = Array.from({length: 20000}, (_, i) => row('shopee', {id: String(i), source: null}));
 assert.deepEqual(match(bad), []);
 assert.deepEqual(match([...bad, row()]), match([row()]));
 assert.throws(() => match(null), /CROSS_MARKET_RECORDS_INVALID/);
});
test('đếm nhóm: 1, 2, 3 sàn và rỗng -> đúng ngưỡng riêng', () => {
 const groups = match([row(), ...['tiki', 'shopee'].map(p => row(p, {name: 'iPhone 15 256GB', id: p + ':256'})),
  ...['tiki', 'lazada', 'tiktok'].map(p => row(p, {name: 'iPhone 15 512GB', id: p + ':512'}))]);
 assert.deepEqual(crossMarketCounts(groups), {groups_total: 3, groups_2_plus: 2, groups_3_plus: 1});
 assert.deepEqual(crossMarketCounts([]), {groups_total: 0, groups_2_plus: 0, groups_3_plus: 0});
});
test('ghi nhóm: mặc định dry run -> không ghi; execute -> JSON có nguồn và giờ', async t => {
 const directory = await workspace(t), outFile = join(directory, 'cross-market-groups.json');
 assert.equal((await writeCrossMarketGroups([row()], {now, outFile})).status, 'DRY_RUN');
 await assert.rejects(readFile(outFile), {code: 'ENOENT'});
 assert.equal((await writeCrossMarketGroups([row(), row('shopee')], {now, outFile, dryRun: false})).status, 'WRITTEN');
 const result = JSON.parse(await readFile(outFile, 'utf8'));
 assert.equal(result.groups_2_plus, 1);
 assert.equal(result.generated_at, new Date(now).toISOString());
 assert.equal(result.groups[0].members[0].source, 'fixture');
});
test('ghi nhóm: đầu vào rỗng hoặc tụt quá nửa -> giữ bản trước; đúng nửa -> ghi', async t => {
 const directory = await workspace(t), outFile = join(directory, 'groups.json'), options = {now, outFile, dryRun: false};
 await writeCrossMarketGroups(['tiki', 'shopee', 'lazada', 'tiktok'].map(p => row(p)), options);
 const original = await readFile(outFile, 'utf8');
 assert.equal((await writeCrossMarketGroups([], options)).status, 'HELD');
 assert.equal((await writeCrossMarketGroups([row()], options)).status, 'HELD');
 assert.equal(await readFile(outFile, 'utf8'), original);
 assert.equal((await writeCrossMarketGroups([row(), row('shopee')], options)).status, 'WRITTEN');
});
test('ghi nhóm: tệp trước hỏng -> báo lỗi, không ghi đè', async t => {
 const directory = await workspace(t), outFile = join(directory, 'groups.json');
 await writeFile(outFile, '{');
 await assert.rejects(writeCrossMarketGroups([row()], {now, outFile, dryRun: false}), SyntaxError);
 assert.equal(await readFile(outFile, 'utf8'), '{');
});
test('đột biến: bỏ dung lượng khỏi khóa cũ -> bộ chặn vẫn tách đúng', async () => {
 const code = await readFile(new URL('../lib/cross-market-matcher.mjs', import.meta.url), 'utf8');
 const mutant = code.replace("'./cross-market-spec-guard.mjs'", JSON.stringify(new URL('../lib/cross-market-spec-guard.mjs', import.meta.url).href))
  .replace('JSON.stringify([productBrand, model, capacity])', 'JSON.stringify([productBrand, model])');
 assert.notEqual(mutant, code);
 const module = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 assert.equal(module.matchCrossMarketProducts([row(), row('shopee', {name: 'iPhone 15 256GB'})], {now}).length, 2);
});

for (const [label, left, right, expected] of [
 ['128GB khác 256GB', 'iPhone 15 128GB', 'iPhone 15 256GB', false],
 ['bản thường khác Pro', 'iPhone 15 128GB', 'iPhone 15 Pro 128GB', false],
 ['Pro khác Pro Max', 'iPhone 15 Pro 128GB', 'iPhone 15 Pro Max 128GB', false],
 ['khác thế hệ', 'iPhone 14 128GB', 'iPhone 15 128GB', false],
 ['khác màu vẫn cùng cấu hình', 'iPhone 15 128GB đen', 'iPhone 15 128GB trắng', true],
 ['thiếu dung lượng một bên', 'iPhone 15', 'iPhone 15 128GB', false],
 ['thiếu dung lượng cả hai bên', 'iPhone 15', 'iPhone 15', false],
 ['tiếng Việt và viết tắt G', 'Điện thoại iPhone 15 bộ nhớ 128 G', 'iPhone 15 128GB', true],
 ['số thập phân dấu phẩy', 'Apple A123 1,5 TB', 'Apple A123 1.5TB', true],
 ['số thập phân khác nhau', 'Apple A123 1.5TB', 'Apple A123 1.6TB', false],
 ['đổi đơn vị TB và GB', 'Apple A123 1TB', 'Apple A123 1024GB', true],
 ['trùng khớp hoàn toàn', 'iPhone 15 Pro 128GB', 'iPhone 15 Pro 128GB', true],
 ['chuỗi rỗng', '', '', false],
 ['sai kiểu', null, 123, false],
 ['RAM khác nhau', 'Galaxy A55 RAM 8GB 128GB', 'Galaxy A55 RAM 12GB 128GB', false],
 ['RAM thiếu một bên', 'Galaxy A55 RAM 8GB 128GB', 'Galaxy A55 128GB', false],
 ['RAM viết tắt và dấu gạch', 'Galaxy A55 8/128G', 'Galaxy A55 8GB 128GB', true],
 ['RAM nhãn sau', 'Galaxy A55 8GB RAM 128GB', 'Galaxy A55 RAM 8GB 128GB', true],
 ['5G không phải dung lượng', 'Galaxy A55 5G 128GB', 'Galaxy A55 5G 128 GB', true],
 ['nhiều dung lượng không rõ lựa chọn', 'iPhone 15 128GB/256GB', 'iPhone 15 128GB/256GB', false],
 ['dung lượng bằng không', 'iPhone 15 0GB', 'iPhone 15 0GB', false],
 ['Plus khác Mini', 'iPhone 15 Plus 128GB', 'iPhone 15 Mini 128GB', false],
 ['Ultra khác thường', 'Galaxy S24 Ultra 256GB', 'Galaxy S24 256GB', false]
]) test(`cấu hình: ${label} -> ${expected}`, () => {
 assert.equal(sameSpec(left, right), expected);
 assert.equal(sameSpec(right, left), expected);
});

test('trích cấu hình: có dung lượng, RAM, phiên bản và màu -> trả giá trị chuẩn hóa', () => {
 assert.deepEqual(specKey('Điện thoại Samsung Galaxy S24 Ultra RAM 12GB 256G màu đen'),
  {capacity: ['256gb'], ram: ['12gb'], version: ['ultra'], model: 'galaxys24', color: ['den']});
 assert.deepEqual(specKey(''), {capacity: [], ram: [], version: [], model: null, color: []});
});

test('nối bộ chặn: cùng mã model riêng khác phiên bản -> tách, giữ mọi thành viên', () => {
 const rows = ['Anker A1234 10000mAh', 'Anker A1234 Pro 10000mAh', 'Anker A1234 Pro Max 10000mAh']
  .flatMap(name => ['tiki', 'shopee'].map(platform => row(platform, {id: name, name, model: 'A1234'})));
 const groups = match(rows);
 assert.equal(groups.length, 3);
 assert.ok(groups.every(group => group.marketplaces_count === 2 && group.members.length === 2));
 assert.deepEqual(match(rows), match([...rows].reverse()));
 assert.deepEqual(match(rows), groups);
});

test('nhóm đúng: cấu hình thống nhất -> giữ nguyên khóa và mã nhóm', () => {
 const records = [row(), row('shopee')], identity = crossMarketIdentity(records[0]);
 const groups = match(records);
 assert.equal(groups.length, 1);
 assert.equal(groups[0].key, identity.key);
 assert.deepEqual(match(records), match(records));
 assert.equal(groups[0].members.length, records.length);
});

test('bộ chặn: model con dùng mã riêng -> không ghép X100 với X100V', () => {
 const groups = match(['Sony X100 128GB', 'Sony X100V 128GB'].map((name, index) =>
  row(index ? 'shopee' : 'tiki', {name, model: 'X100'})));
 assert.equal(groups.length, 2);
 assert.ok(groups.every(group => group.marketplaces_count === 1));
});

test('tải bộ chặn: 1000 SKU đúng và một biến thể -> giữ nhóm đúng, tách biến thể', () => {
 const records = Array.from({length: 1000}, (_, index) => row(index % 2 ? 'tiki' : 'shopee',
  {id: String(index), name: 'Sony X100 128GB', model: 'X100'}));
 const groups = match([...records, row('lazada', {name: 'Sony X100 Pro 128GB', model: 'X100'})]);
 assert.equal(groups.length, 2);
 assert.equal(groups.reduce((count, group) => count + group.members.length, 0), records.length + 1);
 assert.equal(groups.find(group => group.marketplaces_count === 2).members.length, records.length);
});

test('đột biến cấu hình: bỏ kiểm phiên bản -> test bắt được ghép Pro với Pro Max', async () => {
 const code = await readFile(new URL('../lib/cross-market-spec-guard.mjs', import.meta.url), 'utf8');
 const mutant = code.replace('spec.capacity, spec.ram, spec.version, spec.model', 'spec.capacity, spec.ram, spec.model');
 assert.notEqual(mutant, code);
 const module = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 assert.throws(() => assert.equal(module.sameSpec('iPhone 15 Pro 128GB', 'iPhone 15 Pro Max 128GB'), false), assert.AssertionError);
});

test('đo catalog: chạy trước và sau bộ chặn -> báo nhóm đa sàn và nhóm bị tách', async t => {
 const {snapshotInputs} = await import('../scripts/build-snapshot.mjs');
 const code = await readFile(new URL('../lib/cross-market-matcher.mjs', import.meta.url), 'utf8');
 const unguarded = code.replace("'./cross-market-spec-guard.mjs'", JSON.stringify(new URL('../lib/cross-market-spec-guard.mjs', import.meta.url).href))
  .replace(/guardCrossMarketGroups\(\[\.\.\.groups.values\(\)\], member =>\s*latest.get\(JSON.stringify\(\[member.marketplace, member.sku.trim\(\)\]\)\)\?\.row\)/, '[...groups.values()]');
 assert.ok(unguarded.includes('return [...groups.values()]'));
 const before = await import('data:text/javascript;base64,' + Buffer.from(unguarded).toString('base64'));
 const measure = (records, at) => {
  const original = before.matchCrossMarketProducts(records, {now: at}), guarded = matchCrossMarketProducts(records, {now: at});
  const split = original.filter(group => group.marketplaces_count >= 2 &&
   guarded.filter(candidate => candidate.members.some(member => group.members.some(old =>
    member.marketplace === old.marketplace && member.sku === old.sku))).length > 1).length;
  return {records: records.length, before: crossMarketCounts(original).groups_2_plus,
   after: crossMarketCounts(guarded).groups_2_plus, split};
 };
 const at = Date.now(), input = await snapshotInputs({tolerateSourceErrors: true, now: at});
 const catalog = measure(input.catalog?.records ?? [], at);
 t.diagnostic('catalog cục bộ: ' + JSON.stringify(catalog));
 const fixture = ['Sony X100 128GB', 'Sony X100 Pro 128GB', 'Sony X100 Pro Max 128GB']
  .flatMap(name => ['tiki', 'shopee'].map(platform => row(platform, {id: name, name, model: 'X100'})));
 const result = measure(fixture, now);
 assert.deepEqual(result, {records: fixture.length, before: 1, after: 3, split: 1});
 t.diagnostic('fixture có nguồn: ' + JSON.stringify(result));
});
test('CLI: catalog và hai tệp lịch sử -> đếm ba sàn, mặc định không ghi', async t => {
 const directory = await workspace(t), input = join(directory, 'catalog.json'), outFile = join(directory, 'groups.json');
 const fresh = (platform, extra = {}) => row(platform, {observed_at: new Date().toISOString(), ...extra});
 await writeFile(input, JSON.stringify({catalog: {records: [fresh('tiki')]}}));
 await writeFile(join(directory, 'shopee-history-candidates.json'), JSON.stringify({records: [fresh('shopee')]}));
 await writeFile(join(directory, 'tiktok-history-candidates.json'), JSON.stringify({records: [fresh('tiktok')]}));
 const run = spawnSync(process.execPath, ['lib/cross-market-matcher.mjs', '--input', input, '--history-dir', directory, '--out', outFile], {encoding: 'utf8'});
 assert.equal(run.status, 0, run.stderr);
 assert.deepEqual(JSON.parse(run.stdout), {status: 'DRY_RUN', records: 3, groups_total: 1, groups_2_plus: 1, groups_3_plus: 1});
 await assert.rejects(readFile(outFile), {code: 'ENOENT'});
});
