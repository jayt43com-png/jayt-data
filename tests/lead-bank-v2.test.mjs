import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {copyGate} from '../lib/copy-gate.mjs';

const bank = JSON.parse(readFileSync(new URL('../data/copy/lead-bank-v2.json', import.meta.url), 'utf8'));
const tones = ['first', 'return', 'rush', 'compare', 'browse'];
const situations = ['morning', 'noon', 'afternoon', 'evening', 'lateNight', 'weekday'];
const contextWords = {morning: 'sáng nay', noon: 'trưa nay', afternoon: 'chiều nay',
  evening: 'tối nay', lateNight: 'khuya nay', weekday: 'ngày thường'};
const fields = ['block', 'count', 'top_saving'];
const words = text => text.trim().split(/\s+/u).length;
const slots = text => [...text.matchAll(/\{(\w+)\}/gu)].map(match => match[1]);
const fixture = {source: 'fixture', observed_at: '2026-11-10T03:00:00Z',
  values: {count: '8', top_saving: '142.000đ', block: 'Đồ dùng'}};

// Test the rendered output as well as the bank contract. This adapter is only
// an offline contract probe; it does not connect the bank to publication.
function render(entry, values) {
  if (!Array.isArray(entry.fields) || entry.fields.some(field => typeof values[field] !== 'string' || !values[field].trim())) return null;
  const text = entry.text.replace(/\{(\w+)\}/gu, (_, field) => values[field] ?? `{${field}}`);
  return copyGate(text) && words(text) <= 14 && !/[{}]/u.test(text) ? text : null;
}

function errors(candidate) {
  const result = [];
  if (candidate.name !== 'LEAD_BANK_V2' || !Array.isArray(candidate.entries)) return ['bank'];
  const ids = new Set(), texts = new Set();
  for (const entry of candidate.entries) {
    const fail = rule => result.push(`${entry.id}:${rule}`);
    if (!tones.includes(entry.tone) || !situations.includes(entry.situation)) fail('context');
    if (!entry.text.includes(contextWords[entry.situation]) ||
        Object.entries(contextWords).some(([situation, label]) => situation !== entry.situation && entry.text.includes(label))) fail('contextText');
    if (!entry.id || ids.has(entry.id)) fail('id');
    if (texts.has(entry.text)) fail('duplicate');
    ids.add(entry.id); texts.add(entry.text);
    if (!Array.isArray(entry.fields) || new Set(entry.fields).size !== entry.fields.length ||
        JSON.stringify([...entry.fields].sort()) !== JSON.stringify(fields) ||
        JSON.stringify([...new Set(slots(entry.text))].sort()) !== JSON.stringify(fields)) fail('fields');
    if (!copyGate(entry.text)) fail('copyGate');
    if (words(entry.text) > 14) fail('length');
    if (!/[À-ỹ]/u.test(entry.text) || entry.text !== entry.text.normalize('NFC')) fail('accents');
    if (/^(?:Ghé|Cân nhắc|Dành chút)/iu.test(entry.text)) fail('opening');
    const literal = entry.text.replace(/\{\w+\}/gu, '');
    if (/[\d!?{}]|shopee|tiktok|lazada|tiki|cellphones/iu.test(literal)) fail('literal');
    if (render(entry, fixture.values) === null) fail('render');
  }
  if (candidate.entries.length < 45) result.push('minimum');
  for (const tone of tones) for (const situation of situations) {
    if (candidate.entries.filter(entry => entry.tone === tone && entry.situation === situation).length < 3)
      result.push(`coverage:${tone}:${situation}`);
  }
  return result;
}

const mutate = change => {
  const candidate = structuredClone(bank);
  change(candidate);
  return errors(candidate);
};

test('ngân hàng: mọi mẫu dựng thành câu qua copyGate và đủ ma trận -> đạt', () => {
  assert.deepEqual(errors(bank), []);
  for (const entry of bank.entries) {
    const output = render(entry, fixture.values);
    assert.equal(copyGate(output), true, entry.id);
    assert.equal(words(output) <= 14, true, entry.id);
    for (const value of Object.values(fixture.values)) assert.ok(output.includes(value), entry.id);
  }
});

test('trường bắt buộc: thiếu từng trường của mọi mẫu -> không dựng câu', () => {
  for (const entry of bank.entries) for (const field of entry.fields) {
    const values = {...fixture.values}; delete values[field];
    assert.equal(render(entry, values), null, `${entry.id}:${field}`);
  }
});

test('khai báo trường: thiếu, thừa, trùng và chỗ trống lạ -> bị bắt', () => {
  for (const change of [entry => entry.fields.pop(), entry => entry.fields.push('price'),
    entry => entry.fields.push('count'), entry => { entry.text += ' {price}'; }]) {
    assert.ok(mutate(candidate => change(candidate.entries[0])).some(error => error.endsWith(':fields')));
  }
});

test('độ dài: đúng mười bốn từ -> nhận; thêm một từ -> loại', () => {
  const entry = {fields: ['count'], text: '{count} ' + Array(13).fill('món').join(' ')};
  assert.equal(words(render(entry, {count: '8'})), 14);
  assert.equal(render({...entry, text: entry.text + ' nữa'}, {count: '8'}), null);
});

test('câu mở: mọi mẫu thật và câu đã thay biến không bắt đầu bằng Ghé, Cân nhắc, Dành chút', () => {
  for (const entry of bank.entries) {
    assert.doesNotMatch(entry.text, /^(?:Ghé|Cân nhắc|Dành chút)/iu, entry.id);
    const output = render(entry, fixture.values);
    assert.notEqual(output, null, entry.id);
    assert.doesNotMatch(output, /^(?:Ghé|Cân nhắc|Dành chút)/iu, entry.id);
  }
});

test('câu mở: Ghé, Cân nhắc, Dành chút -> đều bị bắt', () => {
  for (const opening of ['Ghé', 'Cân nhắc', 'Dành chút'])
    assert.ok(mutate(candidate => { candidate.entries[0].text = opening + ' ' + candidate.entries[0].text; })
      .some(error => error.endsWith(':opening')));
});

test('giọng: chữ cấm, số cứng và tên sàn -> bị bắt', () => {
  assert.ok(mutate(candidate => { candidate.entries[0].text += ' affiliate'; }).some(error => error.endsWith(':copyGate')));
  for (const literal of ['1đ', 'Shopee', 'TikTok Shop', 'Lazada', 'Tiki', 'CellphoneS'])
    assert.ok(mutate(candidate => { candidate.entries[0].text += ' ' + literal; }).some(error => error.endsWith(':literal')));
});

test('biên tiếng Việt: mất dấu -> bị bắt; chữ có dấu và dấu phẩy -> giữ nguyên', () => {
  assert.ok(mutate(candidate => {
    candidate.entries[0].text = candidate.entries[0].text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd');
  }).some(error => error.endsWith(':accents')));
  assert.equal(render(bank.entries[0], fixture.values), 'Bớt tới 142.000đ: 8 món ở Đồ dùng sáng nay.');
});

test('biên ma trận: mảng rỗng, thiếu biến thể, tone và giờ lạ -> bị bắt', () => {
  assert.ok(errors({...bank, entries: []}).includes('minimum'));
  assert.ok(mutate(candidate => candidate.entries.splice(0, 1)).includes('coverage:first:morning'));
  for (const key of ['tone', 'situation'])
    assert.ok(mutate(candidate => { candidate.entries[0][key] = 'unknown'; }).some(error => error.endsWith(':context')));
});

test('biên trùng: lặp khóa hoặc câu -> bị bắt', () => {
  assert.ok(mutate(candidate => { candidate.entries[1].id = candidate.entries[0].id; }).some(error => error.endsWith(':id')));
  assert.ok(mutate(candidate => { candidate.entries[1].text = candidate.entries[0].text; }).some(error => error.endsWith(':duplicate')));
});

test('biên đầu ra: giá trị rỗng, nội dung cấm và tên khối quá dài -> không dựng câu', () => {
  for (const block of ['', ' ', 'affiliate', 'món '.repeat(20)])
    assert.equal(render(bank.entries[0], {...fixture.values, block}), null);
});

test('tên kệ: từ một đến bốn từ có dấu -> mọi câu vẫn qua cổng và tối đa mười bốn từ', () => {
  for (const block of ['Sách', 'Đồ dùng', 'Đồ gia dụng', 'Đồ dùng nhà bếp']) {
    for (const entry of bank.entries) {
      const output = render(entry, {...fixture.values, block});
      assert.notEqual(output, null, `${entry.id}:${block}`);
      assert.equal(copyGate(output), true, entry.id);
      assert.equal(words(output) <= 14, true, entry.id);
      assert.ok(output.includes(block), entry.id);
    }
  }
});

test('biên tải: lặp cả ngân hàng hoặc tất cả câu lỗi -> cổng bắt từng câu lỗi', () => {
  const repeated = errors({...bank, entries: [...bank.entries, ...structuredClone(bank.entries)]});
  assert.equal(repeated.filter(error => error.endsWith(':id')).length, bank.entries.length);
  assert.equal(repeated.filter(error => error.endsWith(':duplicate')).length, bank.entries.length);
  const broken = structuredClone(bank);
  for (const entry of broken.entries) entry.text += ' affiliate';
  assert.equal(errors(broken).filter(error => error.endsWith(':copyGate')).length, broken.entries.length);
});

test('tình huống: mỗi câu dựng đúng giờ đã khai báo -> đạt', () => {
  for (const entry of bank.entries)
    assert.ok(render(entry, fixture.values).includes(contextWords[entry.situation]), entry.id);
});

test('tình huống: mất giờ, sai giờ, lẫn hai giờ hoặc đổi nhãn -> bị bắt', () => {
  for (const change of [
    entry => { entry.text = entry.text.replace('sáng nay', ''); },
    entry => { entry.text = entry.text.replace('sáng nay', 'trưa nay'); },
    entry => { entry.text += ' trưa nay'; },
    entry => { entry.situation = 'noon'; }
  ]) assert.ok(mutate(candidate => change(candidate.entries[0])).some(error => error.endsWith(':contextText')));
});

test('khai báo trường: vắng, null, chuỗi hoặc mảng rỗng -> bị bắt không làm dừng cổng', () => {
  for (const value of [undefined, null, 'count', []]) {
    const failures = mutate(candidate => { candidate.entries[0].fields = value; });
    assert.ok(failures.some(error => error.endsWith(':fields')));
  }
});
