import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {copyGate} from '../lib/copy-gate.mjs';

const load = async name => JSON.parse(await readFile(new URL('../data/copy/' + name + '.json', import.meta.url), 'utf8'));
const rhythms = ['sang', 'trua', 'chieu', 'toi', 'khuya', 'cuoi_tuan'];
const tags = ['tai-chinh', 'ky-nang', 'song-cham', 'kinh-doanh', 'sach-cho-be'];
const fields = ['venue', 'price', 'close', 'distance'];
const words = text => text.trim().split(/\s+/u).length;

// Content contract only: this does not implement the production selector.
function checkLine(entry, required, bookTag) {
 assert.deepEqual([...entry.fields].sort(), [...required].sort());
 assert.equal(new Set(entry.fields).size, required.length);
 assert.equal(copyGate(entry.template), true, entry.id);
 assert.ok(words(entry.template) <= 14, entry.id);
 assert.doesNotMatch(entry.template, /\d/u);
 assert.doesNotMatch(entry.template, /\ufffd/u, 'preserve Vietnamese accents');
 assert.equal(entry.pattern, entry.template);
 assert.equal(entry.text, entry.template);
 const slots = [...entry.template.matchAll(/\{([^{}]+)\}/gu)].map(match => match[1]);
 if (slots.includes('price_original')) assert.deepEqual(entry.requires, {evidence_level: 'original'});
 if (bookTag) {
  assert.equal(entry.tag, bookTag);
  assert.match(entry.template, /^Đọc khi bạn /u);
  assert.doesNotMatch(entry.template, /Lời nhắn do JayT biên soạn/u);
  assert.deepEqual([...new Set(slots)].sort(), [...required].sort());
 } else {
  assert.deepEqual([...slots].sort(), [...required].sort());
 }
 return entry.template;
}

function checkBank(bank, type) {
 const book = type === 'book';
 const groups = book ? bank.tags : bank.rhythms;
 const keys = book ? tags : rhythms;
 assert.deepEqual(Object.keys(groups).sort(), [...keys].sort());
 assert.deepEqual(bank.fields, book ? ['tag', 'price', 'platform', 'price_original', 'minutes'] : fields);
 const result = [];
 for (const key of keys) {
  assert.ok(groups[key].length >= (book ? 3 : 4), key);
  assert.deepEqual(bank[key], groups[key], 'compatibility alias: ' + key);
  for (const entry of groups[key]) {
   const declared = [...new Set([...entry.template.matchAll(/\{(\w+)\}/gu)].map(match => match[1]))];
   assert.ok(declared.every(field => bank.fields.includes(field)));
   result.push({id: entry.id, text: checkLine(entry, declared, book ? key : null)});
  }
 }
 assert.equal(new Set(result.map(entry => entry.id)).size, result.length);
 assert.equal(new Set(result.map(entry => entry.text)).size, result.length);
 assert.ok(result.length >= (book ? 15 : 24));
 if (book) assert.deepEqual(bank.lines, Object.values(groups).flat());
 return result;
}

test('Đà Nẵng: sáu nhịp đủ trường -> mọi mẫu qua cổng', async () => {
 const output = checkBank(await load('danang-rhythm'), 'danang');
 assert.ok(output.length >= rhythms.length * 4);
});

test('Sách: năm book.tags -> mọi mẫu qua cổng và giữ giọng', async () => {
 const output = checkBank(await load('book-lines'), 'book');
 assert.ok(output.length >= tags.length * 3);
});

test('Đà Nẵng: thiếu từng trường khai báo -> hợp đồng bắt lỗi', async () => {
 const original = (await load('danang-rhythm')).rhythms.sang[0];
 for (const field of fields) {
  const changed = {...original, fields: original.fields.filter(key => key !== field)};
  assert.throws(() => checkLine(changed, fields));
 }
});

test('Đà Nẵng: trường lạ hoặc lặp chỗ điền -> hợp đồng bắt lỗi', async () => {
 const original = (await load('danang-rhythm')).rhythms.sang[0];
 for (const slot of ['{unknown}', '{price}', 'quán viết cứng']) {
  const text = original.template.replace('{venue}', slot);
  assert.throws(() => checkLine({...original, template: text, pattern: text, text}, fields));
 }
});

test('Đà Nẵng: tên có dấu bốn từ -> câu đã điền qua cổng, giữ nguyên tên', async () => {
 const output = checkBank(await load('danang-rhythm'), 'danang');
 // Synthetic strings exercise interpolation, without claiming a real open venue.
 const values = {venue: 'Quán thử có dấu', price: '35.000đ', close: '22:00', distance: '0,8'};
 for (const entry of output) {
  const text = entry.text.replace(/\{(\w+)\}/gu, (_, key) => values[key]);
  assert.equal(copyGate(text), true);
  assert.doesNotMatch(text, /[{}]/u);
  // The limit applies to the template; a sourced venue name can add words.
  assert.ok(words(text) <= words(entry.text) + words(values.venue) - 1, text);
 }
});

test('Đà Nẵng: chưa cho vị trí -> mỗi nhịp có mẫu không cần khoảng cách', async () => {
 const bank = await load('danang-rhythm');
 for (const entries of Object.values(bank.rhythms)) {
  const output = entries.filter(entry => !entry.fields.includes('distance'));
  assert.ok(output.length > 0);
  for (const entry of output) assert.equal(copyGate(checkLine(entry, entry.fields)), true);
 }
});

test('Sách: mẫu có giá -> khai báo đúng trường, thiếu hoặc thừa bị chặn', async () => {
 const entries = (await load('book-lines')).lines.filter(entry => entry.fields.includes('price'));
 assert.ok(entries.length >= 16);
 for (const entry of entries) {
  assert.equal(checkLine(entry, entry.fields, entry.tag), entry.template);
  for (const fields of [entry.fields.slice(1), [...entry.fields, 'unknown']]) {
   assert.throws(() => checkLine({...entry, fields}, entry.fields, entry.tag));
  }
 }
});

test('Sách: giá cũ -> chỉ khuôn có yêu cầu bằng chứng original được nhận', async () => {
 const entry = (await load('book-lines')).lines.find(entry => entry.fields.includes('price_original'));
 assert.ok(entry);
 assert.equal(checkLine(entry, entry.fields, entry.tag), entry.template);
 for (const requires of [undefined, {}, {evidence_level: 'none'}, {evidence_level: 'min30'}]) {
  assert.throws(() => checkLine({...entry, requires}, entry.fields, entry.tag));
 }
});

test('Sách: thiếu hoặc sai tag -> hợp đồng bắt lỗi', async () => {
 const entry = (await load('book-lines')).tags['ky-nang'][0];
 for (const tag of [undefined, '', 'ky-nang,song-cham', 'khong-biet']) {
  assert.throws(() => checkLine({...entry, tag}, [], 'ky-nang'));
 }
});

test('Sách: câu cũ hoặc sai lời mở -> hợp đồng bắt lỗi', async () => {
 const original = (await load('book-lines')).tags['song-cham'][0];
 for (const text of ['Lời nhắn do JayT biên soạn', 'Mở khi bạn muốn nghỉ.']) {
  assert.throws(() => checkLine({...original, template: text, pattern: text, text}, [], original.tag));
 }
});

test('Độ dài: mười bốn từ đạt, thêm một từ -> hợp đồng bắt lỗi', async () => {
 const entry = (await load('book-lines')).tags['ky-nang'][0];
 const text = 'Đọc khi bạn muốn dành thời gian rèn một thói quen nhỏ mỗi ngày.';
 assert.equal(words(text), 14);
 assert.equal(checkLine({...entry, template: text, pattern: text, text}, [], entry.tag), text);
 const longer = text + ' nữa';
 assert.throws(() => checkLine({...entry, template: longer, pattern: longer, text: longer}, [], entry.tag));
});

test('Kho câu: mảng rỗng, trùng khóa, lệch bản sao -> hợp đồng bắt lỗi', async () => {
 for (const [name, type, group, key] of [
  ['danang-rhythm', 'danang', 'rhythms', 'sang'], ['book-lines', 'book', 'tags', 'ky-nang']
 ]) {
  const bank = await load(name);
  const empty = structuredClone(bank);
  empty[group][key] = [];
  empty[key] = [];
  assert.throws(() => checkBank(empty, type));
  const duplicate = structuredClone(bank);
  duplicate[group][key][1].id = duplicate[group][key][0].id;
  duplicate[key] = duplicate[group][key];
  if (type === 'book') duplicate.lines = Object.values(duplicate.tags).flat();
  assert.throws(() => checkBank(duplicate, type));
  const drift = structuredClone(bank);
  drift[key][0].text = 'Câu khác';
  assert.throws(() => checkBank(drift, type));
 }
});

test('copyGate: toàn bộ câu lỗi với tải lớn -> không câu nào được nhận', () => {
 const bad = ['Hoa hồng cao', 'Đảm bảo rẻ nhất', '<b>Đọc sách</b>', 'https://example.com', 'Đọc\u200bkhi bạn'];
 const output = Array.from({length: 1000}, (_, index) => bad[index % bad.length]).filter(copyGate);
 assert.deepEqual(output, []);
});

test('Biến đổi lỗi: chèn số cứng hoặc lời hứa -> hợp đồng bắt lỗi', async () => {
 const entry = (await load('danang-rhythm')).rhythms.sang[0];
 for (const text of [entry.template.replace('{price}', '0đ'), entry.template + ' Đảm bảo.', entry.template.replace('Sáng', 'S\ufffdng')]) {
  assert.throws(() => checkLine({...entry, template: text, pattern: text, text}, fields));
 }
});
