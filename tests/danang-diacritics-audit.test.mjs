import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildDiacriticsAudit, runDiacriticsAudit} from '../scripts/danang-diacritics-audit.mjs';

const row = (name, tags = {}) => ({id: 'fixture-name', name, tags, source: 'fixture', observed_at: '2026-11-18T00:00:00Z'});
for (const [label, name, tags, group, reason] of [
 ['tên có dấu', 'Cà phê Đà Nẵng', {}, 'CO_DAU', null],
 ['chỉ chữ Đ có dấu', 'ĐEN', {}, 'CO_DAU', null],
 ['Unicode tổ hợp', 'Cà phê'.normalize('NFD'), {}, 'CO_DAU', null],
 ['ASCII có nguồn Việt', 'Ca phe', {'name:vi': 'Cà phê'}, 'KHONG_DAU_CO_NAME_VI', null],
 ['ASCII có tag Việt ASCII', 'ABC', {'name:vi': 'ABC'}, 'KHONG_DAU_CO_NAME_VI', null],
 ['ASCII thiếu nguồn', 'Ca phe', {}, 'KHONG_DAU_THIEU_NGUON', null],
 ['tag Việt trống', 'Ca phe', {'name:vi': '  '}, 'KHONG_DAU_THIEU_NGUON', null],
 ['tag Việt sai kiểu', 'Ca phe', {'name:vi': 123}, 'KHONG_DAU_THIEU_NGUON', null],
 ['chữ hoa ASCII', 'CA PHE', {}, 'KHONG_DAU_THIEU_NGUON', null],
 ['chữ hoa có dấu', 'CÀ PHÊ ĐÀ NẴNG', {}, 'CO_DAU', null],
 ['số và ký hiệu', '123 & !', {}, null, 'NO_LETTERS'],
 ['tên rỗng', '  ', {}, null, 'EMPTY_NAME'],
 ['thiếu tên', undefined, {}, null, 'EMPTY_NAME'],
 ['tên sai kiểu', 123, {}, null, 'EMPTY_NAME'],
 ['tiếng Anh nguyên văn', 'The Coffee House', {'name:en': 'The Coffee House'}, null, 'ENGLISH_ORIGINAL'],
 ['tag Anh khác tên', 'Ca phe', {'name:en': 'Coffee'}, 'KHONG_DAU_THIEU_NGUON', null],
 ['tag Anh trống', 'Coffee', {'name:en': ' '}, 'KHONG_DAU_THIEU_NGUON', null],
 ['tag Việt ưu tiên khi có tag Anh', 'Coffee', {'name:en': 'Coffee', 'name:vi': 'Cà phê'}, 'KHONG_DAU_CO_NAME_VI', null]
]) test(`phân loại: ${label} -> ${group ?? reason}`, () => {
 const input = row(name, tags), before = structuredClone(input);
 const report = buildDiacriticsAudit([input], []);
 assert.equal(report.names[0].group, group);
 assert.equal(report.names[0].reason, reason);
 assert.equal(report.names[0].name, name ?? null);
 assert.equal(report.counts.KHONG_DAU_THIEU_NGUON, group === 'KHONG_DAU_THIEU_NGUON' ? 1 : 0);
 assert.equal(report.first20.length, report.counts.KHONG_DAU_THIEU_NGUON);
 assert.deepEqual(input, before);
});

test('thống kê: quán và sự kiện có tên trùng -> giữ từng dòng, tổng khớp nhóm và miễn trừ', () => {
 const event = {...row(undefined), title: 'Lễ hội'};
 const report = buildDiacriticsAudit([row('CA PHE'), row('Coffee', {'name:en': 'Coffee'}), row('123')], [event, {...event}]);
 assert.deepEqual(report.counts, {CO_DAU: 2, KHONG_DAU_CO_NAME_VI: 0, KHONG_DAU_THIEU_NGUON: 1});
 assert.equal(report.total, report.classified + Object.values(report.skipped).reduce((a, b) => a + b, 0));
 assert.deepEqual(report.names.slice(3).map(entry => entry.kind), ['event', 'event']);
});

test('danh sách: hơn 20 tên lỗi -> đếm hết, chỉ lấy 20 tên đầu đúng thứ tự', () => {
 const venues = Array.from({length: 1001}, (_, i) => ({...row('CA PHE ' + i), id: String(i)}));
 const report = buildDiacriticsAudit(venues, []);
 assert.equal(report.counts.KHONG_DAU_THIEU_NGUON, venues.length);
 assert.deepEqual(report.first20.map(entry => entry.id), venues.slice(0, 20).map(entry => entry.id));
 assert.deepEqual(buildDiacriticsAudit([], []).counts, {CO_DAU: 0, KHONG_DAU_CO_NAME_VI: 0, KHONG_DAU_THIEU_NGUON: 0});
 assert.throws(() => buildDiacriticsAudit({}, []), /NAMES_INPUT_INVALID/);
 assert.throws(() => buildDiacriticsAudit([], null), /NAMES_INPUT_INVALID/);
});

async function fixture(t) {
 const directory = await mkdtemp(join('tests/fixtures/', 'V2-10694-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const options = {input: join(directory, 'venues.json'), events: join(directory, 'events.json'), output: join(directory, 'audit.json')};
 await writeFile(options.input, JSON.stringify({venues: [row('Ca phe')], cinemas: [row('Rạp Lê Độ')]}));
 await writeFile(options.events, JSON.stringify({shelves: [{id: 'other', items: [row('IGNORE')]},
  {id: 'danang-events', items: [{...row(undefined), title: 'Lễ hội'}]}]}));
 return options;
}

test('chạy lại: nguồn snapshot và rạp -> byte đầu ra không đổi, không sửa nguồn', async t => {
 const options = await fixture(t), before = await Promise.all([readFile(options.input), readFile(options.events)]);
 const report = await runDiacriticsAudit(options), first = await readFile(options.output);
 assert.deepEqual(report.counts, {CO_DAU: 2, KHONG_DAU_CO_NAME_VI: 0, KHONG_DAU_THIEU_NGUON: 1});
 assert.deepEqual(await runDiacriticsAudit(options), report);
 assert.deepEqual(await readFile(options.output), first);
 assert.deepEqual(await Promise.all([readFile(options.input), readFile(options.events)]), before);
});

test('nguồn sự kiện: object events và mảng -> đều đọc title, không đổi tên', async t => {
 const options = await fixture(t), events = [{...row(undefined), title: 'Festival', tags: {'name:en': 'Festival'}}];
 for (const data of [{events}, events]) {
  await writeFile(options.events, '\uFEFF' + JSON.stringify(data));
  const report = await runDiacriticsAudit(options);
  assert.equal(report.skipped.ENGLISH_ORIGINAL, 1);
  assert.equal(report.counts.KHONG_DAU_THIEU_NGUON, 1);
 }
});

test('nguồn lỗi: thiếu file, JSON hỏng, thiếu kệ hoặc sai kiểu -> HELD, giữ bản audit trước', async t => {
 const options = await fixture(t);
 await runDiacriticsAudit(options);
 const before = await readFile(options.output);
 for (const invalid of ['{', '{}', '{"events":null}', '{"events":{}}']) {
  await writeFile(options.events, invalid);
  const report = await runDiacriticsAudit(options);
  assert.equal(report.status, 'HELD');
  assert.equal(report.counts, null);
  assert.deepEqual(await readFile(options.output), before);
 }
 await rm(options.input);
 const report = await runDiacriticsAudit(options);
 assert.equal(report.inputs[0].reason, 'ENOENT');
 assert.deepEqual(await readFile(options.output), before);
});

test('bảo vệ nguồn: output trùng nguồn và dry-run -> không ghi vào nguồn hay audit', async t => {
 const options = await fixture(t);
 for (const output of [options.input, options.events]) await assert.rejects(runDiacriticsAudit({...options, output}), /OUTPUT_OVERWRITES_SOURCE/);
 assert.equal((await runDiacriticsAudit({...options, dryRun: true})).status, 'READY');
 await assert.rejects(readFile(options.output), {code: 'ENOENT'});
});

test('CLI: đối số đúng -> xuất audit; sai cờ -> thoát lỗi', async t => {
 const options = await fixture(t);
 const result = spawnSync(process.execPath, ['scripts/danang-diacritics-audit.mjs', '--input', options.input,
  '--events', options.events, '--output', options.output], {encoding: 'utf8', timeout: 10000});
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout).counts, JSON.parse(await readFile(options.output, 'utf8')).counts);
 const bad = spawnSync(process.execPath, ['scripts/danang-diacritics-audit.mjs', '--unknown'], {encoding: 'utf8', timeout: 10000});
 assert.equal(bad.status, 1);
 assert.match(bad.stderr, /Usage/);
});
