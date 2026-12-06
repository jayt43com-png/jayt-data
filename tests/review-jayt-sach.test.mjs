import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TIKI_PRODUCT_ID_RE, isValidReviewQuote } from '../lib/book-jayt-review.mjs';

const DATA_URL = new URL('../data/review-jayt/sach.json', import.meta.url);
const EXPECTED_PRODUCT_IDS = {
  money: 'tiki:273819808:75953558',
  communication: 'tiki:271118010:271118013',
  alchemist: null,
  outliers: 'tiki:214186191:214186193',
  'less-travelled': 'tiki:274363543:274363544',
  neighbour: 'tiki:278856619:278856628'
};
const EXPECTED_IDS = Object.keys(EXPECTED_PRODUCT_IDS);

const BANNED_PHRASES = [
  'hoa hồng', 'tiếp thị', 'affiliate', 'đối tác', 'niêm yết nguồn',
  'chưa có', 'đang cập nhật', 'chưa xác định', 'chưa thể', 'không thể',
  'chỉ còn', 'sắp hết', 'rẻ nhất', 'đảm bảo', 'chắc chắn',
  '100%', 'sốc', 'hot', 'siêu', 'khủng', 'cơ hội cuối', 'đừng bỏ lỡ'
];
const BANNED_PARTICLES = ['nhé', 'ạ', 'nha'];
const DISHONEST_PHRASES = [
  'đã đọc', 'đọc xong', 'đã ăn', 'đã ghé thử', 'đã dùng',
  'đã xem', 'đi xem rồi', 'cầm trên tay', 'trải nghiệm thực tế'
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(text, term) {
  const pattern = new RegExp('(^|[^\\p{L}\\p{N}_])' + escapeRegExp(term) + '(?=$|[^\\p{L}\\p{N}_])', 'iu');
  return pattern.test(text);
}

function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

test('data/review-jayt/sach.json dung luoc do jayt-review-v1 va du 6 bai sach', () => {
  const doc = JSON.parse(readFileSync(DATA_URL, 'utf8'));
  assert.equal(doc.schema, 'jayt-review-v1');
  assert.equal(doc.type, 'sach');
  assert.ok(Array.isArray(doc.items));
  assert.deepEqual(doc.items.map((x) => x.id), EXPECTED_IDS);

  for (const item of doc.items) {
    assert.equal(Object.prototype.hasOwnProperty.call(item, 'product_id'), true, `Thieu product_id o ${item.id}`);
    for (const key of ['title', 'verdict', 'whenToRead', 'whyChoose', 'future', 'forWho', 'notFor']) {
      assert.equal(typeof item[key], 'string', `Thieu ${key} o ${item.id}`);
      assert.ok(item[key].trim().length > 0, `Rong ${key} o ${item.id}`);
    }
    assert.ok(Array.isArray(item.value) && item.value.length >= 1 && item.value.length <= 3, `value khong hop le o ${item.id}`);
    assert.ok(Array.isArray(item.basis) && item.basis.length >= 1, `basis khong hop le o ${item.id}`);
  }
});

test('whyChoose <= 35 tu, 0 dau cham than, 0 tu cam va quote null hoac verified true', () => {
  const doc = JSON.parse(readFileSync(DATA_URL, 'utf8'));
  for (const item of doc.items) {
    assert.ok(countWords(item.verdict) <= 14, `verdict qua 14 tu o ${item.id}`);
    assert.ok(countWords(item.whyChoose) <= 35, `whyChoose qua 35 tu o ${item.id}`);
    for (const key of ['whenToRead', 'future', 'forWho', 'notFor']) {
      assert.ok(countWords(item[key]) <= 22, `${key} qua 22 tu o ${item.id}`);
    }
    for (const line of item.value) {
      assert.ok(countWords(line) <= 22, `value qua 22 tu o ${item.id}`);
    }
    assert.equal(isValidReviewQuote(item.quote), true, `quote khong hop le o ${item.id}`);

    const texts = [
      item.title, item.verdict, item.whenToRead, item.whyChoose,
      item.future, item.forWho, item.notFor, ...item.value, ...item.basis
    ];
    for (const text of texts) {
      assert.equal(text.includes('!'), false, `Co dau cham than o ${item.id}: ${text}`);
      for (const term of BANNED_PHRASES) {
        assert.equal(containsWholeTerm(text, term), false, `Tu cam "${term}" o ${item.id}`);
      }
      for (const particle of BANNED_PARTICLES) {
        assert.equal(containsWholeTerm(text, particle), false, `Tieu tu cam "${particle}" o ${item.id}`);
      }
      for (const phrase of DISHONEST_PHRASES) {
        assert.equal(containsWholeTerm(text, phrase), false, `Gia trai nghiem "${phrase}" o ${item.id}`);
      }
    }
  }
});

test('product_id khop ^tiki:\\d+:\\d+$ hoac null va dung ma 6 sach', () => {
  const doc = JSON.parse(readFileSync(DATA_URL, 'utf8'));
  const seen = new Set();

  for (const item of doc.items) {
    assert.equal(item.product_id, EXPECTED_PRODUCT_IDS[item.id], `Sai product_id o ${item.id}`);
    if (item.product_id !== null) {
      assert.match(item.product_id, TIKI_PRODUCT_ID_RE, `Sai dinh dang product_id o ${item.id}`);
      assert.equal(seen.has(item.product_id), false, `Trung product_id ${item.product_id}`);
      seen.add(item.product_id);
    }
  }
  assert.equal(seen.size, 5);
});
