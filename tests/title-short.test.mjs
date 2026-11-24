import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 buildTitleShort,
 applyLeadingTitleShort,
 DEFAULT_HERO_MAX_LENGTH,
 DEFAULT_CARD_MAX_LENGTH,
 DEFAULT_LEADING_COUNT,
 MAX_TITLE_SHORT_LENGTH
} from '../lib/title-short.mjs';
import {titleShortGate} from '../lib/title-shortener.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const fixture = JSON.parse(
 await readFile(new URL('./fixtures/V2-10754/titles.json', import.meta.url), 'utf8')
);
const titleShortSchema = schema.$defs.item.properties.title_short;

test('title_short mặc định: đủ hero và 8 thẻ tiếp theo, giữ nguyên thẻ thứ 10', () => {
 const cards = fixture.cases.map(row => ({id: row.id, title: row.title}));
 const tail = {id: 'outside-leading', title: fixture.cases[8].title};
 const out = applyLeadingTitleShort([...cards, tail]);

 assert.equal(out.applied, 9);
 assert.equal(out.skipped, 0);
 assert.equal(out.items[0].title_short, fixture.cases[0].expected_hero);
 assert.equal(out.items[8].title_short, fixture.cases[8].expected_card);
 assert.equal(out.items[9], tail);
 assert.equal(out.items[9].title_short, undefined);
});

test('title_short dương: thẻ hero và 8 thẻ đầu từ fixture -> đúng giá trị, qua cổng và schema', () => {
 assert.equal(fixture.source, 'fixture');
 assert.ok(Date.parse(fixture.observed_at) > 0);
 const cards = fixture.cases.map(row => ({
  id: row.id,
  title: row.title,
  source: row.source,
  observed_at: row.observed_at
 }));
 const before = structuredClone(cards);
 const out = applyLeadingTitleShort(cards);

 assert.deepEqual(cards, before, 'không được thay đổi mảng đầu vào');
 assert.equal(out.items.length, cards.length);
 assert.equal(out.applied + out.skipped, Math.min(DEFAULT_LEADING_COUNT, cards.length));
 assert.equal(out.applied, Math.min(DEFAULT_LEADING_COUNT, cards.length));
 assert.equal(out.skipped, 0);

 assert.equal(out.items[0].title_short, fixture.cases[0].expected_hero);
 assert.ok(out.items[0].title_short.length <= DEFAULT_HERO_MAX_LENGTH);

 for (let i = 0; i < Math.min(DEFAULT_LEADING_COUNT, out.items.length); i++) {
  const item = out.items[i];
  const expected = i === 0 ? fixture.cases[i].expected_hero : fixture.cases[i].expected_card;
  assert.equal(item.title, fixture.cases[i].title);
  assert.equal(item.title_short, expected);
  assert.equal(titleShortGate(item.title, item.title_short), true);
  assert.deepEqual(schemaErrors(item.title_short, titleShortSchema, schema), []);
 }

 for (let i = DEFAULT_LEADING_COUNT; i < out.items.length; i++) {
  assert.equal(out.items[i].title_short, undefined, 'thẻ sau 8 thẻ đầu phải giữ nguyên');
 }
});

test('title_short âm: thiếu tên, chuỗi rỗng hoặc nội dung không an toàn -> vắng mặt và xóa giá trị cũ', () => {
 const badTitles = [
  undefined,
  null,
  0,
  123,
  '',
  '   ',
  'Deal <script>alert(1)</script>',
  'Xem tại https://example.com/item',
  'javascript:alert(1)',
  'data:text/html,hi',
  'Sách … tiếng Việt',
  'Sách... tiếng Việt',
  'Dòng một\nDòng hai',
  'a'.repeat(MAX_TITLE_SHORT_LENGTH + 1)
 ];
 for (const bad of badTitles) {
  assert.equal(buildTitleShort(bad), undefined, String(bad));
 }

 const cards = [
  {id: 'bad-0', title: '', title_short: 'Giá trị cũ'},
  {id: 'bad-1', title: null, title_short: 'Giá trị cũ'},
  {id: 'bad-2', title: 'Sách … mẫu', title_short: 'Giá trị cũ'},
  {id: 'ok-3', title: 'Củ sạc Anker 30W Nano 3 A2147'}
 ];
 const out = applyLeadingTitleShort(cards, {count: 4});
 assert.equal(out.applied, 1);
 assert.equal(out.skipped, 3);
 assert.equal(out.applied + out.skipped, 4);
 for (const index of [0, 1, 2]) {
  assert.equal(Object.hasOwn(out.items[index], 'title_short'), false);
 }
 assert.equal(out.items[3].title_short, 'Củ sạc Anker 30W Nano 3 A2147');
});

test('title_short biên dữ liệu: ranh giới độ dài hero 48, thẻ 52, trần 60 và từ nối lửng', () => {
 const exact48 = 'a'.repeat(DEFAULT_HERO_MAX_LENGTH);
 assert.equal(buildTitleShort(exact48, {maxLength: DEFAULT_HERO_MAX_LENGTH}), exact48);
 assert.equal(buildTitleShort('a'.repeat(DEFAULT_HERO_MAX_LENGTH - 1) + ' b', {maxLength: DEFAULT_HERO_MAX_LENGTH}), 'a'.repeat(DEFAULT_HERO_MAX_LENGTH - 1));
 assert.equal(buildTitleShort('a'.repeat(DEFAULT_HERO_MAX_LENGTH + 1), {maxLength: DEFAULT_HERO_MAX_LENGTH}), undefined);

 const exact52 = 'b'.repeat(DEFAULT_CARD_MAX_LENGTH);
 assert.equal(buildTitleShort(exact52, {maxLength: DEFAULT_CARD_MAX_LENGTH}), exact52);
 assert.equal(buildTitleShort('c'.repeat(MAX_TITLE_SHORT_LENGTH), {maxLength: 80}), 'c'.repeat(MAX_TITLE_SHORT_LENGTH));

 // Dangling Vietnamese connector trimmed cleanly at cut boundary.
 const danglingTitle = 'Bình giữ nhiệt LocknLock dung tích 500ml bằng thép không gỉ cao cấp';
 const danglingShort = buildTitleShort(danglingTitle, {maxLength: 46});
 assert.equal(danglingShort, 'Bình giữ nhiệt LocknLock dung tích 500ml');
 assert.equal(titleShortGate(danglingTitle, danglingShort), true);
 assert.deepEqual(schemaErrors(danglingShort, titleShortSchema, schema), []);

 // Unclosed parenthesis at cut boundary unwound; stray closing paren does not chop valid title.
 const openParen = 'Tai nghe chụp tai Baseus Bowie H1i (Phiên bản quốc tế chống ồn ANC)';
 const openParenShort = buildTitleShort(openParen, {maxLength: 42});
 assert.equal(openParenShort, 'Tai nghe chụp tai Baseus Bowie H1i');
 assert.equal(titleShortGate(openParen, openParenShort), true);

 const strayClose = '1) Tai nghe Baseus Bowie H1i chống ồn chủ động dung lượng pin lớn';
 const strayCloseShort = buildTitleShort(strayClose, {maxLength: 40});
 assert.equal(strayCloseShort, '1) Tai nghe Baseus Bowie H1i chống ồn');
 assert.equal(titleShortGate(strayClose, strayCloseShort), true);
});

test('title_short biên dữ liệu: mảng rỗng, count = 0, count > độ dài, trùng tên và count lỗi', () => {
 assert.deepEqual(applyLeadingTitleShort([]), {items: [], applied: 0, skipped: 0});
 assert.deepEqual(applyLeadingTitleShort(null), {items: [], applied: 0, skipped: 0});

 const dup = [
  {id: 'a', title: '[Mall] Sạc nhanh Baseus 30W'},
  {id: 'b', title: '[Mall] Sạc nhanh Baseus 30W'}
 ];
 const zero = applyLeadingTitleShort(dup, {count: 0});
 assert.equal(zero.applied, 0);
 assert.equal(zero.skipped, 0);
 assert.equal(zero.items[0].title_short, undefined);

 const over = applyLeadingTitleShort(dup, {count: 20});
 assert.equal(over.applied, dup.length);
 assert.equal(over.skipped, 0);
 assert.equal(over.items[0].title_short, 'Sạc nhanh Baseus 30W');
 assert.equal(over.items[1].title_short, 'Sạc nhanh Baseus 30W');

 assert.throws(() => applyLeadingTitleShort(dup, {count: -1}), RangeError);
 assert.throws(() => applyLeadingTitleShort(dup, {count: 1.5}), RangeError);
});

test('title_short biên tải: 200 thẻ và 1000 bản ghi lỗi -> chỉ xử lý 8 thẻ đầu, không ảnh hưởng phần còn lại', () => {
 const mixed = Array.from({length: 200}, (_, index) => (
  index % 3 === 0
   ? {id: `bad-${index}`, title: null}
   : {id: `ok-${index}`, title: `[Chính Hãng] Củ sạc nhanh Baseus 65W mẫu ${index} - Sạc đa thiết bị công suất cao`}
 ));
 const out = applyLeadingTitleShort(mixed);
 const leading = out.items.slice(0, DEFAULT_LEADING_COUNT);
 const tail = out.items.slice(DEFAULT_LEADING_COUNT);

 assert.equal(out.applied + out.skipped, DEFAULT_LEADING_COUNT);
 assert.equal(out.applied, leading.filter(item => item.title_short !== undefined).length);
 assert.equal(out.skipped, leading.filter(item => item.title_short === undefined).length);
 assert.ok(leading.filter(item => item.title_short !== undefined).every(item =>
  titleShortGate(item.title, item.title_short) &&
  schemaErrors(item.title_short, titleShortSchema, schema).length === 0
 ));
 assert.ok(tail.every(item => item.title_short === undefined));

 const brokenBatch = [
  ...Array.from({length: 1000}, () => ({id: 'broken', title: undefined})),
  {id: 'valid-last', title: 'Củ sạc Anker 30W Nano 3 A2147'}
 ];
 const batchOut = applyLeadingTitleShort(brokenBatch, {count: brokenBatch.length});
 assert.equal(batchOut.applied, 1);
 assert.equal(batchOut.skipped, 1000);
 assert.equal(batchOut.items.at(-1).title_short, 'Củ sạc Anker 30W Nano 3 A2147');
});

test('title_short đột biến: giảm giới hạn hero 48 -> 47 thì ca biên 48 ký tự thất bại', async () => {
 const source = await readFile(new URL('../lib/title-short.mjs', import.meta.url), 'utf8');
 const broken = source.replace('DEFAULT_HERO_MAX_LENGTH = 48', 'DEFAULT_HERO_MAX_LENGTH = 47');
 assert.notEqual(broken, source);
 const shortenerSource = await readFile(new URL('../lib/title-shortener.mjs', import.meta.url), 'utf8');
 const shortenerUrl = 'data:text/javascript;base64,' + Buffer.from(shortenerSource).toString('base64');
 const mutated = broken.replace("'./title-shortener.mjs'", JSON.stringify(shortenerUrl));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));

 const hero48 = 'a'.repeat(48);
 assert.equal(applyLeadingTitleShort([{id: 'h', title: hero48}]).items[0].title_short, hero48);
 assert.throws(
  () => assert.equal(mutant.applyLeadingTitleShort([{id: 'h', title: hero48}]).items[0].title_short, hero48),
  assert.AssertionError
 );
});
