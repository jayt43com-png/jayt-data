import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {generateCopy, coverageGate} from '../scripts/copy-engine.mjs';
import bank from '../data/copy/lead-bank-v2.json' with {type: 'json'};
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const localTime = clock => Date.parse(`2026-11-17T${clock}+07:00`);
const morning = localTime('08:00:00');
const fallback = 'Chọn Sách.';
function fixture(now = morning) {
 const checkedAt = new Date(now).toISOString();
 const source = {label: 'fixture', checkedAt, goPath: '/go/snapshot-fixture'};
 return {source: 'fixture', observed_at: checkedAt, generatedAt: checkedAt,
  shelves: [{id: 'books', title: 'Sách', items: [{id: 'book', status: 'AVAILABLE', platform: 'tiki',
   priceVnd: 60000, source, expiresAt: new Date(now + 3600000).toISOString()}]}],
  copyFields: {items: [{shelfId: 'books', itemId: 'book', saving: 142000,
   sources: [{shelfId: 'books', itemId: 'book', ...source}]}]}};
}
function copy(snapshot = fixture(), tone = 'first', now = Date.parse(snapshot.generatedAt)) {
 const result = generateCopy({}, {snapshot, now, tone});
 assert.equal(coverageGate(result, snapshot).status, 'PASS');
 return result;
}
const lead = (snapshot, tone, now) => copy(snapshot, tone, now).leads.books;

test('biến thật: đủ nguồn -> điền đúng số món, tiền và tên khối', () => {
 assert.equal(lead(fixture()), 'Bớt tới 142.000đ: 1 món ở Sách sáng nay.');
 const snapshot = fixture();
 snapshot.copyFields.items[0].saving = 29000;
 snapshot.shelves[0].title = 'Truyện';
 assert.equal(lead(snapshot), 'Bớt tới 29.000đ: 1 món ở Truyện sáng nay.');
});

test('biến thật: thiếu mức bớt hoặc nguồn -> dùng câu dẫn cũ', () => {
 for (const mutate of [s => { delete s.copyFields; }, s => { delete s.copyFields.items[0].saving; },
  s => { s.copyFields.items[0].sources = []; }, s => { s.copyFields.items[0].sources[0].checkedAt = '2026-11-16T00:00:00Z'; },
  s => { s.copyFields.items[0].itemId = 'other'; }, s => { s.copyFields.items[0].shelfId = 'other'; }]) {
  const snapshot = fixture(); mutate(snapshot);
  assert.equal(lead(snapshot), fallback);
 }
});

test('biến thật: mức bớt không dương hoặc không nguyên -> dùng câu dẫn cũ', () => {
 for (const saving of [0, -1, null, '142000', NaN, Infinity, 1.5]) {
  const snapshot = fixture(); snapshot.copyFields.items[0].saving = saving;
  assert.equal(lead(snapshot), fallback);
 }
 const snapshot = fixture(); snapshot.copyFields.items[0].saving = 1;
 assert.equal(lead(snapshot), 'Bớt tới 1đ: 1 món ở Sách sáng nay.');
});

test('biến thật: trùng món và món không có mức bớt -> không tăng số món bớt', () => {
 const snapshot = fixture();
 snapshot.shelves[0].items.push(structuredClone(snapshot.shelves[0].items[0]),
  {...structuredClone(snapshot.shelves[0].items[0]), id: 'without-saving'});
 snapshot.copyFields.items.push(structuredClone(snapshot.copyFields.items[0]));
 assert.equal(lead(snapshot), 'Bớt tới 142.000đ: 1 món ở Sách sáng nay.');
});

test('biến thật: nhiều món có nguồn -> đếm đúng và chọn mức bớt cao nhất', () => {
 const snapshot = fixture(), item = {...structuredClone(snapshot.shelves[0].items[0]), id: 'second'};
 snapshot.shelves[0].items.push(item);
 snapshot.copyFields.items.push({shelfId: 'books', itemId: item.id, saving: 201000,
  sources: [{shelfId: 'books', itemId: item.id, ...item.source}]});
 assert.equal(lead(snapshot), 'Bớt tới 201.000đ: 2 món ở Sách sáng nay.');
});

test('biến thật: khối rỗng hoặc món hết hạn đúng ranh giới -> dùng câu dẫn cũ', () => {
 for (const mutate of [s => { s.shelves[0].items = []; },
  s => { s.shelves[0].items[0].expiresAt = s.generatedAt; },
  s => { s.shelves[0].items[0].source.checkedAt = new Date(morning + 1).toISOString(); },
  s => { s.shelves[0].items[0].status = 'NEEDS_AFFILIATE'; }]) {
  const snapshot = fixture(); mutate(snapshot);
  assert.equal(lead(snapshot), fallback);
 }
});

for (const [clock, situation, label] of [['05:00:00', 'morning', 'sáng nay'], ['11:00:00', 'noon', 'trưa nay'],
 ['14:00:00', 'afternoon', 'chiều nay'], ['18:00:00', 'evening', 'tối nay'], ['22:00:00', 'lateNight', 'khuya']]) {
 test(`giờ Việt Nam: ${clock} -> chọn mẫu ${situation}`, () => {
  const now = localTime(clock), text = lead(fixture(now));
  const candidates = bank.entries.filter(row => row.tone === 'first' && row.situation === situation)
   .map(row => row.text.replaceAll('{count}', '1').replaceAll('{top_saving}', '142.000đ').replaceAll('{block}', 'Sách'));
  assert.ok(candidates.includes(text), text);
  assert.ok(text.includes(label), text);
 });
}

test('giờ Việt Nam: một mili giây trước và sau ranh giới -> đổi đúng khung', () => {
 for (const [clock, previous, next] of [['05:00:00', 'khuya', 'sáng nay'], ['11:00:00', 'sáng nay', 'trưa nay'],
  ['14:00:00', 'trưa nay', 'chiều nay'], ['18:00:00', 'chiều nay', 'tối nay'], ['22:00:00', 'tối nay', 'khuya']]) {
  const now = localTime(clock);
  assert.ok(lead(fixture(now - 1)).includes(previous));
  assert.ok(lead(fixture(now)).includes(next));
 }
 assert.ok(lead(fixture(localTime('00:00:00'))).includes('khuya'));
});

for (const tone of ['first', 'return', 'rush', 'compare', 'browse']) {
 test(`tâm thế: ${tone} -> chọn đúng mẫu từ ngân hàng`, () => {
  const expected = bank.entries.find(row => row.tone === tone && row.situation === 'morning').text
   .replaceAll('{count}', '1').replaceAll('{top_saving}', '142.000đ').replaceAll('{block}', 'Sách');
  assert.equal(lead(fixture(), tone), expected);
  assert.equal(lead(fixture(), tone + '-unknown'), fallback);
 });
}

test('tâm thế: đầu vào riêng được luồng tự động đọc -> dùng giọng đã chọn', () => {
 const snapshot = fixture();
 const result = generateCopy({tone: 'compare'}, {snapshot, now: morning});
 assert.equal(result.leads.books, 'Bớt tới 142.000đ: so 1 món ở Sách sáng nay.');
});

// Replace the imported bank in memory; never edit published data or write fixtures.
function bankProbe(entries, mutation = false, expected = fallback) {
 return spawnSync(process.execPath, ['--input-type=module', '--eval', `
  import assert from 'node:assert/strict';
  import {registerHooks} from 'node:module';
  import {readFileSync} from 'node:fs';
  const bankSource = readFileSync(0, 'utf8');
  registerHooks({load(url, context, next) {
   const result = next(url, context);
   if (url.endsWith('/data/copy/lead-bank-v2.json')) return {...result, source: bankSource};
   if (${mutation} && url.endsWith('/scripts/copy-engine.mjs')) {
    const source = String(result.source), needle = "if (!required.every(";
    assert.ok(source.includes(needle));
    return {...result, source: source.replace(needle, "if (false && !required.every(")};
   }
   return result;
  }});
  globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
  const {generateCopy} = await import('./scripts/copy-engine.mjs');
  const snapshot = ${JSON.stringify(fixture())};
  const text = generateCopy({}, {snapshot, now: ${morning}}).leads.books;
  assert.equal(text, ${JSON.stringify(expected)});
 `], {encoding: 'utf8', timeout: 15000, input: JSON.stringify({entries})});
}
const entry = (text, fields = ['block']) => ({tone: 'first', situation: 'morning', text, fields});

test('mẫu: không còn mẫu hoặc biến lạ chưa khai báo -> bỏ mẫu và dùng câu cũ', () => {
 for (const entries of [[], [entry('Chọn {missing}.')], [entry('Chọn {block}.', ['missing'])],
  [entry('Chọn {constructor}.')], [entry('Chọn {block}!', ['block'])],
  [entry('Chọn ' + 'món '.repeat(14) + '{block}.')], [entry('Chon mon')]]) {
  const child = bankProbe(entries);
  assert.equal(child.status, 0, child.stderr);
 }
});

test('mẫu: nhiều mẫu lỗi phía trước -> vẫn chọn được mẫu đúng phía sau', () => {
 const child = bankProbe([...Array(1000).fill(entry('Chọn {missing}.')), entry('Chọn {block} sáng nay.')], false, 'Chọn Sách sáng nay.');
 assert.equal(child.status, 0, child.stderr);
});

test('phép thử phá điều kiện: bỏ kiểm biến -> test phát hiện câu undefined', () => {
 const child = bankProbe([entry('Chọn {missing}.')], true);
 assert.equal(child.status, 1, child.stderr);
 assert.match(child.stderr, /AssertionError/);
 assert.match(child.stderr, /undefined/);
});

test('snapshot mẫu: build-snapshot gọi copy-engine -> các giờ có leads khác nhau', async () => {
 const output = [];
 for (const hour of [1, 5, 8, 12, 16]) {
  const input = await snapshotSample(), now = sampleNow;
  // Move every fixture capture together to preserve genuine source relationships.
  const target = new Date(now); target.setUTCHours(hour, 0, 0, 0);
  const delta = target.getTime() - now;
  const shifted = JSON.parse(JSON.stringify(input), (_, value) => typeof value === 'string' &&
   /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) ? new Date(Date.parse(value) + delta).toISOString() : value);
  const snapshot = buildSnapshot(shifted, {now: target.getTime(), allowFixtures: true});
  assert.equal(coverageGate(snapshot.copy, snapshot).status, 'PASS');
  output.push(snapshot.copy.leads.deals);
 }
 assert.equal(new Set(output).size, output.length, JSON.stringify(output));
});
