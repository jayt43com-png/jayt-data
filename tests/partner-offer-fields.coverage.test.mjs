import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {partnerOfferFields} from '../lib/partner-offer-fields.mjs';

// Inline synthetic inputs keep this test-only change in one file. No feed or HTTP.
const destination = 'https://partner.invalid/fixture?tracking=jayt';
const provenance = {source: 'fixture', observed_at: '2026-11-12T00:00:00Z'};
const terms = 'Áp dụng tại Đà Nẵng, Huế';
const windows = ['expires_at', 'expiresAt', 'provider_expires_at',
 'provider_end_time', 'end_at', 'ends_at', 'not_before', 'provider_start_time',
 'conservative_time_window'];
const base = {terms, source_url: destination};

test('terms: đủ điều kiện, danh tính và mốc nguồn -> giữ đúng đầu ra', () => {
 const row = {...provenance, terms: ' <b>Áp dụng</b> tại Đà Nẵng, Huế ',
  brand: ' <b>Thương hiệu</b> ', publisher: '\n Nhà xuất bản\tViệt Nam ',
  expires_at: '2026-11-13T00:00:00Z', not_before: '2026-11-12T00:00:00Z'};
 assert.deepEqual(partnerOfferFields(row, destination), {...base,
  brand: 'Thương hiệu', publisher: 'Nhà xuất bản Việt Nam',
  expires_at: row.expires_at, not_before: row.not_before});
});

for (const [label, row, expected] of [
 ['terms ưu tiên', {terms: 'A', description: 'B', content: 'C'}, 'A'],
 ['terms null', {terms: null, description: 'B', content: 'C'}, 'B'],
 ['description thiếu', {content: 'C'}, 'C'],
 ['hai trường null', {terms: null, description: null, content: 'C'}, 'C']
]) test(`terms: ${label} -> chọn đúng trường nguồn`, () => {
 assert.deepEqual(partnerOfferFields({...provenance, ...row}, destination),
  {terms: expected, source_url: destination});
});

for (const value of ['', ' \n\t ', '<b></b>', '<script>x()</script><style>b{}</style>',
 0, false, [], {}, NaN]) {
 test(`terms: giá trị không dùng được ${JSON.stringify(value)} -> không xuất trường`, () => {
  assert.deepEqual(partnerOfferFields({...provenance, terms: value,
   description: terms, content: terms, brand: 'Không được lọt', expires_at: ''}, destination), {});
 });
}

test('terms: object rỗng hoặc chỉ có danh tính và hạn -> object rỗng', () => {
 for (const row of [{}, {...provenance}, {brand: 'Fixture', expires_at: ''},
  {terms: null, description: null, content: null}]) {
  assert.deepEqual(partnerOfferFields(row, destination), {});
 }
});

test('row: null hoặc undefined -> TypeError rõ ràng, kiểu nguyên thủy -> object rỗng', () => {
 for (const row of [null, undefined]) assert.throws(() => partnerOfferFields(row, destination), TypeError);
 for (const row of [false, 0, 42, '', 'terms', [], NaN]) {
  assert.deepEqual(partnerOfferFields(row, destination), {});
 }
});

test('plain: script, style, thẻ và khoảng trắng -> chữ tiếng Việt sạch', () => {
 const dirty = ' <script>ẩn()</script><STYLE>ẩn</STYLE><p>Áp dụng</p>\n tại\tĐà Nẵng, Huế <> ';
 assert.deepEqual(partnerOfferFields({terms: dirty, brand: dirty, publisher: dirty}, destination),
  {...base, brand: terms, publisher: terms});
});

for (const field of ['brand', 'publisher']) {
 test(`${field}: có chữ hợp lệ -> giữ danh tính đã làm sạch`, () => {
  assert.deepEqual(partnerOfferFields({terms, [field]: ' <b>NXB Kim Đồng</b> '}, destination),
   {...base, [field]: 'NXB Kim Đồng'});
 });
 test(`${field}: thiếu, rỗng hoặc sai kiểu -> vắng mặt, không mặc định`, () => {
  for (const value of [undefined, null, '', '  ', '<i></i>', 0, false, [], {}]) {
   assert.deepEqual(partnerOfferFields({terms, [field]: value}, destination), base);
  }
 });
}

function assertEmptyBoundaryRetained(select) {
 assert.deepEqual(select({terms, expires_at: ''}, destination), {...base, expires_at: ''});
}

function assertNoExpiryInvented(select) {
 assert.deepEqual(select({terms, refresh_by: '2026-11-15T00:00:00Z',
  observed_at: provenance.observed_at}, destination), base);
}

test('hạn: chuỗi rỗng -> giữ để cổng xuất bản loại', () => {
 assertEmptyBoundaryRetained(partnerOfferFields);
});
test('hạn: chỉ có giờ quan sát và refresh_by -> không tự sinh hạn', () => {
 assertNoExpiryInvented(partnerOfferFields);
});

for (const field of windows) {
 test(`${field}: mốc hợp lệ, sai, rỗng, zero hoặc object -> giữ nguyên giá trị nguồn`, () => {
  for (const value of ['2026-11-12T00:00:00Z', 'invalid-date', '', 0, false,
   [], {}, {not_before: '', stop_display_at: 'invalid-date'}]) {
   assert.deepEqual(partnerOfferFields({terms, [field]: value}, destination),
    {...base, [field]: value}, `${field}: ${JSON.stringify(value)}`);
  }
 });
 test(`${field}: thiếu hoặc null -> trường vắng mặt`, () => {
  for (const value of [null, undefined]) {
   assert.deepEqual(partnerOfferFields({terms, [field]: value}, destination), base);
  }
 });
}

test('hạn: nhiều mốc mâu thuẫn -> giữ mọi mốc, không chọn hoặc đổi hạn', () => {
 const supplied = Object.fromEntries(windows.map((key, i) => [key,
  key === 'conservative_time_window' ? {stop_display_at: ''} : `invalid-${i}`]));
 assert.deepEqual(partnerOfferFields({terms, ...supplied}, destination), {...base, ...supplied});
});

test('nguồn: destination được truyền -> giữ nguyên, không lấy link từ row', () => {
 for (const target of [destination, '', null, undefined]) {
  assert.deepEqual(partnerOfferFields({terms, source_url: 'https://other.invalid',
   url: 'https://ignored.invalid', arbitrary: 'ignored', ...provenance}, target),
  {terms, source_url: target});
 }
});

test('bất biến: đầu vào đóng băng -> không đổi row, kết quả độc lập mỗi lần gọi', () => {
 const window = Object.freeze({stop_display_at: ''});
 const row = Object.freeze({...provenance, terms, conservative_time_window: window});
 const before = structuredClone(row);
 const first = partnerOfferFields(row, destination);
 const second = partnerOfferFields(row, destination);
 assert.deepEqual(first, {...base, conservative_time_window: {stop_display_at: ''}});
 assert.deepEqual(row, before);
 assert.notStrictEqual(first, second);
 first.terms = 'Đã đổi';
 assert.equal(second.terms, terms);
 assert.equal(row.terms, terms);
});

test('tải: chuỗi một MiB -> không cắt hoặc làm mất dấu tiếng Việt', () => {
 const large = 'Đà Nẵng, Huế '.repeat(100000).trim();
 assert.ok(Buffer.byteLength(large) > 1024 * 1024);
 assert.deepEqual(partnerOfferFields({...provenance, terms: large,
  brand: large, publisher: large}, destination),
 {terms: large, source_url: destination, brand: large, publisher: large});
});

test('tải: mười nghìn row hỏng, mã trùng -> không ảnh hưởng row hợp lệ tiếp theo', () => {
 const rows = Array.from({length: 10000}, (_, i) => ({...provenance,
  code: 'TRUNG', id: `fixture-${i}`, terms: i % 2 ? '' : {bad: true}}));
 const output = rows.map(row => partnerOfferFields(row, destination));
 assert.ok(output.every(row => Object.keys(row).length === 0));
 for (const id of ['fixture-a', 'fixture-b']) {
  assert.deepEqual(partnerOfferFields({...provenance, id, code: 'TRUNG', terms}, destination), base);
 }
});

// Mutate only an in-memory copy of the real module. Reuse the same contract
// assertions above: each must throw ERR_ASSERTION for the changed condition.
async function mutant(from, to) {
 const original = await readFile(new URL('../lib/partner-offer-fields.mjs', import.meta.url), 'utf8');
 assert.ok(original.includes(from), 'mutation target must exist');
 const source = original.replace(from, to).replace("'./fixture-http.mjs'",
  JSON.stringify(new URL('../lib/fixture-http.mjs', import.meta.url).href));
 return (await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)).partnerOfferFields;
}

test('đột biến 1: lọc bằng truthy thay nullish -> hợp đồng giữ hạn rỗng bắt lỗi', async () => {
 const select = await mutant('row[key] != null', 'Boolean(row[key])');
 assert.throws(() => assertEmptyBoundaryRetained(select), {code: 'ERR_ASSERTION'});
});

test('đột biến 2: lấy refresh_by làm expires_at -> hợp đồng không sinh hạn bắt lỗi', async () => {
 const select = await mutant('...identity, ...windows',
  '...identity, ...windows, ...(row.refresh_by ? {expires_at: row.refresh_by} : {})');
 assert.throws(() => assertNoExpiryInvented(select), {code: 'ERR_ASSERTION'});
});
