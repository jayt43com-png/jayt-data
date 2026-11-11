import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyGate, lengthGate, honestyGate, validateCopy} from '../lib/copy-gate.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';

const words = count => Array(count).fill('chọn').join(' ');
const banned415 = ['đối tác', 'nhà tài trợ', 'niêm yết nguồn', 'tiền hàng', 'phân loại', 'cập nhật', 'dữ liệu',
 'hệ thống', 'snapshot', 'kiểm toán', 'chưa xác định', 'chưa thể', 'sốc', 'hot', 'siêu', 'khủng', 'đừng bỏ lỡ', 'cơ hội cuối', 'nhé', 'ạ', 'nha'];
const fold415 = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd');
test('copyGate từ cấm: nguyên từ có dấu, không dấu, hoa và NFD -> chặn', () => {
 for (const word of banned415) for (const variant of [word, fold415(word), word.toUpperCase(), word.normalize('NFD')])
  assert.equal(copyGate(`Chọn (${variant}).`), false, variant);
});
test('copyGate từ cấm: nằm trong từ dài hoặc khác dấu của tiểu từ -> nhận', () => {
 for (const value of ['Photoshop', 'Hotline', 'Snapshotter', 'Nhà sách', 'Nhẹ nhàng', 'Chọn món đáng tiền'])
  assert.equal(copyGate(value), true, value);
});
test('copyGate từ cấm: thiếu chữ, dấu câu và khoảng trắng phân cách -> chặn', () => {
 for (const value of [null, undefined, '', '  ', 'đối   tác', 'DỮ\u00a0LIỆU', 'nhé,', '(Ạ)', 'a.', 'NHA'])
  assert.equal(copyGate(value), false, String(value));
});
test('copyGate từ cấm: nhiều câu lỗi rồi câu đúng -> giữ đúng câu cuối', () => {
 const values = [...Array.from({length: 1000}, (_, i) => banned415[i % banned415.length]), 'Nhà sách'];
 assert.deepEqual(values.filter(value => copyGate(value)), ['Nhà sách']);
});
test('copyGate so giá: đủ hai đến bốn giá nguyên dương -> nhận đúng số sàn', () => {
 for (let count = 2; count <= 4; count++) {
  const price_by_platform = Object.fromEntries(['shopee', 'tiktokshop', 'lazada', 'tiki'].slice(0, count).map(key => [key, 1]));
  assert.equal(copyGate(`Rẻ nhất trong ${count} sàn`, {price_by_platform}), true);
 }
});
test('copyGate so giá: thiếu giá hoặc giá sai kiểu, không dương -> chặn', () => {
 for (const price_by_platform of [undefined, null, [], {}, {shopee: 1}, {shopee: 0, tiki: 2},
  {shopee: -1, tiki: 2}, {shopee: 1.5, tiki: 2}, {shopee: '1', tiki: 2}, {shopee: NaN, tiki: 2}])
  assert.equal(copyGate('Rẻ nhất trong 2 sàn', {price_by_platform}), false);
});
test('copyGate so giá: số sàn sai hoặc thêm khẳng định không chứng cứ -> chặn', () => {
 const context = {price_by_platform: {shopee: 1, tiki: 2}};
 for (const value of ['Rẻ nhất trong 0 sàn', 'Rẻ nhất trong 1 sàn', 'Rẻ nhất trong 3 sàn',
  'Rẻ nhất trong 02 sàn', 'Rẻ nhất trong 2 sàn, rẻ nhất mọi nơi', 'Rẻ nhất trong 2 sàn nhé'])
  assert.equal(copyGate(value, context), false, value);
});
test('copyGate so giá: nhiều câu thiếu bằng chứng -> không ảnh hưởng câu có bằng chứng', () => {
 const values = [...Array(1000).fill('Rẻ nhất trong 3 sàn'), 'Rẻ nhất trong 2 sàn'];
 assert.deepEqual(values.filter(value => copyGate(value, {price_by_platform: {shopee: 1, tiki: 2}})), ['Rẻ nhất trong 2 sàn']);
});

test('honestyGate so giá: bằng chứng của món đi qua mọi cổng tới copy snapshot', () => {
 const now = Date.parse('2026-11-11T03:00:00Z'), checkedAt = new Date(now).toISOString();
 const expiresAt = new Date(now + 3600000).toISOString();
 const source = {label: 'fixture', checkedAt, goPath: '/go/snapshot-fixture'};
 const item = {id: 'fixture', status: 'AVAILABLE', source, goPath: source.goPath, expiresAt};
 const snapshot = {generatedAt: checkedAt, shelves: [{id: 'deals', items: [item]}]};
 const values = {block: 'Rẻ nhất trong 2 sàn'};
 const entry = {id: 'lead:deals', template: 'lead:neutral', variant: 4, values,
  text: renderCopy('lead:neutral', 4, values), sources: [{shelfId: 'deals', itemId: item.id, ...source}], checkedAt, expiresAt};
 const copy = {generatedAt: checkedAt, tips: [], blockLeads: {deals: entry}};
 for (const [prices, expected] of [
  [{shopee: 100000, tiki: 120000}, true],
  [undefined, false], [{shopee: 100000}, false], [{shopee: 100000, tiki: 0}, false],
  [{shopee: 100000, tiki: 120000, lazada: 110000}, false]
 ]) {
  item.price_by_platform = prices;
  assert.equal(honestyGate(entry, {snapshot, now}), expected);
  assert.equal(validateCopy(copy, {snapshot, now}), expected);
 }
 item.price_by_platform = {shopee: 100000, tiki: 120000};
 entry.sources[0].itemId = 'unrelated';
 assert.equal(validateCopy(copy, {snapshot, now}), false);
});
test('copyGate tiểu từ: tắt điều kiện -> test bắt được lỗi', () => {
 const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
  import assert from 'node:assert/strict';
  import {registerHooks} from 'node:module';
  registerHooks({load(url, context, next) {
   const result = next(url, context);
   if (!url.endsWith('/lib/copy-gate.mjs')) return result;
   const source = String(result.source), needle = '!forbiddenParticles.test';
   assert.ok(source.includes(needle));
   return {...result, source: source.replace(needle, '!!forbiddenParticles.test')};
  }});
  const {copyGate} = await import('./lib/copy-gate.mjs');
  assert.equal(copyGate('Chọn nhé'), false);
 `], {encoding: 'utf8', timeout: 15000});
 assert.equal(child.status, 1, child.stderr);
 assert.match(child.stderr, /true !== false/u);
});
for (const [kind, limit] of [['hero.line', 22], ['lead', 14], ['tip', 22], ['card.evidence', 6], ['button', 3]]) {
 test(`lengthGate ${kind}: dưới ngưỡng -> nhận`, () => assert.equal(lengthGate(words(limit - 1), kind), true));
 test(`lengthGate ${kind}: thiếu chữ -> chặn`, () => {
  for (const value of [undefined, null, 0, {}, [], '', ' \n\t ', '...']) assert.equal(lengthGate(value, kind), false);
 });
 test(`lengthGate ${kind}: đúng ${limit} từ -> nhận, thêm một từ -> chặn`, () => {
  assert.equal(lengthGate(words(limit), kind), true);
  assert.equal(lengthGate(words(limit + 1), kind), false);
  assert.equal(lengthGate(words(limit).replaceAll(' ', ' \t\n '), kind), true);
  assert.equal(lengthGate(words(limit).normalize('NFD'), kind), true);
 });
 test(`lengthGate ${kind}: 20.000 từ -> chặn`, () => assert.equal(lengthGate(words(20000), kind), false));
}

test('lengthGate button: bốn từ có giá -> nhận', () => {
 for (const price of ['1.234.000đ', '20,5₫', '20000đ']) assert.equal(lengthGate(`Mở mua giá ${price}`, 'button'), true);
 assert.equal(lengthGate('Mở mua 20.000 VND', 'button'), true);
});
test('lengthGate button: bốn từ không có giá -> chặn', () => {
 for (const value of ['Mở món bạn chọn', 'Mở mã 20000 lần', 'Mở giá x20000đ này', 'Mở giá 20000đabc này'])
  assert.equal(lengthGate(value, 'button'), false, value);
});
test('lengthGate button: giá không miễn giới hạn năm từ -> chặn', () => {
 assert.equal(lengthGate('Mở mua món giá 20.000đ', 'button'), false);
});
test('lengthGate button: toàn bộ nút dài có giá -> chặn', () => {
 assert.equal(lengthGate(words(20000) + ' 20.000đ', 'button'), false);
});
test('lengthGate state: một câu hoặc hai câu -> nhận', () => {
 assert.equal(lengthGate('Chọn món đáng tiền.', 'state'), true);
 assert.equal(lengthGate('Món hôm nay đáng chọn. Ghé kệ khác.', 'state'), true);
});
test('lengthGate state: thiếu chữ hoặc ba câu -> chặn', () => {
 assert.equal(lengthGate('', 'state'), false);
 assert.equal(lengthGate('Ghé kệ khác. Chọn món. Lưu món.', 'state'), false);
});
test('lengthGate state: giá, dấu kết câu lặp và câu cuối thiếu dấu -> đếm đúng', () => {
 assert.equal(lengthGate('Giá 1.234.000đ. Ghé xem 20.000đ', 'state'), true);
 assert.equal(lengthGate('Chọn món... Ghé xem?!', 'state'), true);
 assert.equal(lengthGate('Chọn món. Ghé xem? Lưu món', 'state'), false);
});
test('lengthGate state: nhiều câu -> chặn', () => {
 assert.equal(lengthGate(Array(20000).fill('Chọn món.').join(' '), 'state'), false);
});
test('lengthGate: loại chữ không xác định -> chặn', () => {
 for (const kind of [undefined, null, 'unknown', 'toString', '__proto__']) assert.equal(lengthGate('Chọn món', kind), false);
});
test('honestyGate lead: đúng 14 từ -> nhận, 15 từ -> chặn dù khớp mẫu và đủ nguồn', () => {
 const now = Date.parse('2026-11-11T03:00:00Z'), checkedAt = new Date(now).toISOString();
 const expiresAt = new Date(now + 3600000).toISOString();
 const source = {label: 'fixture', checkedAt, goPath: '/go/snapshot-fixture'};
 const item = {id: 'fixture', status: 'AVAILABLE', source, goPath: source.goPath, expiresAt};
 const snapshot = {generatedAt: checkedAt, shelves: [{id: 'deals', items: [item]}]};
 const entry = count => ({id: 'lead:deals', template: 'lead:neutral', variant: 4, values: {block: words(count)},
  text: renderCopy('lead:neutral', 4, {block: words(count)}), sources: [{shelfId: 'deals', itemId: item.id, ...source}], checkedAt, expiresAt});
 assert.equal(honestyGate(entry(10), {snapshot, now}), true);
 assert.equal(honestyGate(entry(11), {snapshot, now}), false);
});
