import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED_KEYS = [
  'id',
  'product_id',
  'title',
  'verdict',
  'whenToRead',
  'whyChoose',
  'value',
  'future',
  'forWho',
  'notFor',
  'quote',
  'basis'
];

const EXISTING_IDS = [
  'money',
  'communication',
  'alchemist',
  'outliers',
  'less-travelled',
  'neighbour'
];

const NEW_PRODUCT_IDS = [
  'tiki:273844978:167940011',
  'tiki:8885999:8886000',
  'tiki:76013378:76013379',
  'tiki:109017985:109017987',
  'tiki:72202103:72102027',
  'tiki:74021317:74021318',
  'tiki:189643105:189643110',
  'tiki:4780917:4781791',
  'tiki:3954355:3955615',
  'tiki:3304875:3304877'
];

const FORBIDDEN_PATTERNS = [
  { name: 'dấu chấm than', regex: /!/u },
  { name: 'cụm hoa hồng', regex: /hoa\s+hồng/iu },
  { name: 'tiểu từ nhé/ạ/nha', regex: /(?<![\p{L}\p{N}])(?:nhé|ạ|nha)(?![\p{L}\p{N}])/iu },
  {
    name: 'từ tâng bốc hoặc khẩu hiệu',
    regex: /(?:siêu phẩm|tuyệt vời|đỉnh cao|kinh điển nhất|chắc chắn thành công|bắt buộc phải đọc|best-?seller)/iu
  }
];

function resolveDataPath() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'data/review-jayt/sach.json'),
    path.resolve(here, '../data/review-jayt/sach.json'),
    path.resolve(here, 'data/review-jayt/sach.json')
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  assert.ok(found, `Không tìm thấy data/review-jayt/sach.json trong: ${candidates.join(', ')}`);
  return found;
}

function collectTextFields(item) {
  if (!item || typeof item !== 'object') return [];
  const fields = [
    item.title,
    item.verdict,
    item.whenToRead,
    item.whyChoose,
    item.future,
    item.forWho,
    item.notFor,
    ...(Array.isArray(item.value) ? item.value : []),
    ...(Array.isArray(item.basis) ? item.basis : [])
  ];
  return fields.filter((v) => typeof v === 'string');
}

function countWords(text) {
  if (typeof text !== 'string' || !text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

function loadReviewData() {
  const raw = fs.readFileSync(resolveDataPath(), 'utf8');
  return JSON.parse(raw);
}

test('schema chuẩn jayt-review-v1 và đủ 16 bài cùng khóa mẫu', () => {
  const data = loadReviewData();
  assert.equal(data?.schema, 'jayt-review-v1');
  assert.equal(data?.type, 'sach');
  assert.ok(Array.isArray(data?.items), 'items phải là mảng');
  assert.ok(data.items.length >= 16, 'ít nhất 16 bài (6 cũ + 10 lô 1); 06/12 TĐH: thêm 73 bài phủ đủ kệ');

  for (const item of data.items) {
    assert.deepEqual(
      Object.keys(item).sort(),
      [...REQUIRED_KEYS].sort(),
      `Khóa của bài ${item.id} không khớp mẫu`
    );
    for (const key of ['id', 'title', 'verdict', 'whenToRead', 'whyChoose', 'future', 'forWho', 'notFor']) {
      assert.equal(typeof item[key], 'string', `${item.id}.${key} phải là chuỗi`);
      assert.ok(item[key].trim().length > 0, `${item.id}.${key} không được rỗng`);
    }
    assert.ok(Array.isArray(item.value) && item.value.length === 3, `${item.id}.value phải có 3 ý`);
    assert.ok(Array.isArray(item.basis) && item.basis.length >= 1 && item.basis.length <= 6, `${item.id}.basis phải có 1–6 dòng`);
    for (const line of [...item.value, ...item.basis]) {
      assert.equal(typeof line, 'string');
      assert.ok(line.trim().length > 0);
    }
    assert.equal(item.quote, null, `${item.id}.quote phải là null`);
  }
});

test('16 id duy nhất, 6 bài cũ giữ đầu danh sách, 10 product_id mới duy nhất đúng dạng tiki:<id>:<spid>', () => {
  const data = loadReviewData();
  const items = Array.isArray(data?.items) ? data.items : [];

  const ids = items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, 'id phải duy nhất');
  assert.deepEqual(ids.slice(0, 6), EXISTING_IDS, '6 bài cũ phải giữ nguyên thứ tự');

  const nonNullProductIds = items
    .map((item) => item.product_id)
    .filter((pid) => pid !== null);
  assert.equal(
    new Set(nonNullProductIds).size,
    nonNullProductIds.length,
    'Mọi product_id khác null phải duy nhất'
  );
  assert.equal(nonNullProductIds.length, items.length - 1, 'mọi bài có product_id trừ 1 bài cũ (alchemist) là null');

  const newItems = items.slice(6);
  assert.ok(newItems.length >= 10, 'ít nhất 10 bài mới');
  assert.deepEqual(
    newItems.slice(0, 10).map((item) => item.product_id),
    NEW_PRODUCT_IDS,
    '10 bài mới phải khớp đủ 10 product_id từ danh sách sách trên kệ'
  );
  for (const item of newItems) {
    assert.match(item.product_id, /^(?:tiki:\d+:\d+|lazada:lazada:\d+)$/, `product_id sai định dạng: ${item.product_id}`);
  }
});

test('độ dài whyChoose của 10 bài mới <= 30 từ và < 140 ký tự, mở đầu giọng JayT', () => {
  const data = loadReviewData();
  const items = Array.isArray(data?.items) ? data.items : [];
  const newItems = items.slice(6);

  for (const item of items) {
    assert.ok(item.whyChoose.startsWith('JayT '), `${item.id}.whyChoose phải mở đầu bằng JayT`);
  }

  for (const item of newItems) {
    const words = countWords(item.whyChoose);
    const chars = item.whyChoose.length;
    assert.ok(words <= 30, `${item.id}.whyChoose vượt 30 từ (${words} từ)`);
    assert.ok(chars < 140, `${item.id}.whyChoose không nhỏ hơn 140 ký tự (${chars} ký tự)`);
  }
});

test('0 dấu chấm than, quote null và không có chữ cấm trên toàn bộ 16 bài', () => {
  const data = loadReviewData();
  const items = Array.isArray(data?.items) ? data.items : [];

  for (const item of items) {
    assert.equal(item.quote, null, `${item.id}.quote phải là null`);
    const texts = collectTextFields(item);
    for (const text of texts) {
      for (const rule of FORBIDDEN_PATTERNS) {
        assert.equal(
          rule.regex.test(text),
          false,
          `${item.id} vi phạm quy tắc ${rule.name}: "${text}"`
        );
      }
    }
  }
});

test('10 bài mới sạch tiêu đề sàn và helper chịu được dữ liệu thiếu', () => {
  const data = loadReviewData();
  const newItems = Array.isArray(data?.items) ? data.items.slice(6) : [];

  for (const item of newItems) {
    assert.equal(/^Sách\s+/i.test(item.title), false, `${item.id}.title không nên giữ tiền tố 'Sách '`);
    assert.equal(/tái bản|bìa mềm|bookmark/i.test(item.title), false, `${item.id}.title còn rác tiêu đề sàn`);
  }

  assert.deepEqual(collectTextFields(null), []);
  assert.deepEqual(collectTextFields(undefined), []);
  assert.equal(countWords(null), 0);
  assert.equal(countWords(''), 0);
});
