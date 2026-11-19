import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import soCoNguon from '../qa/so-co-nguon.cjs';
import {
 GROUPS,
 MAX_AGE_DAYS,
 MAX_PRICE_VND,
 MAX_SAMPLE_IDS,
 SCHEMA,
 buildPriceRefAudit,
 classifyVenuePriceRef,
 runPriceRefAudit,
 summarizePriceRefAudit
} from '../scripts/danang-price-ref-audit.mjs';

const DAY = 86400000;
const NOW = Date.parse('2026-11-19T12:00:00Z');
const atDaysAgo = days => new Date(NOW - days * DAY).toISOString();
const atMsAgo = ms => new Date(NOW - ms).toISOString();
const scriptFile = fileURLToPath(new URL('../scripts/danang-price-ref-audit.mjs', import.meta.url));
const realOsmFile = fileURLToPath(new URL('../state/out/danang-osm-venues.json', import.meta.url));

const byGroup = report => Object.fromEntries(report.nhom.map(item => [item.nhom, item]));
const totalInGroups = report => report.nhom.reduce((sum, item) => sum + item.so_luong, 0);

function makeHours() {
 return {
  source_url: 'https://www.openstreetmap.org/node/1',
  observed_at: atDaysAgo(1)
 };
}

function makePriceRef(amount, extra = {}) {
 return {
  item: 'Cà phê sữa',
  price_vnd: amount,
  source: 'fixture',
  source_url: 'https://example.org/menu',
  observed_at: atDaysAgo(1),
  ...extra
 };
}

function makeVenue(id, priceRef, extra = {}) {
 const row = {
  id,
  name: `Quán mẫu ${id}`,
  category: 'cafe',
  source: 'fixture',
  observed_at: atDaysAgo(1),
  hours: makeHours(),
  ...extra
 };
 if (priceRef !== undefined) row.price_ref = priceRef;
 return row;
}

async function makeTempDir(t) {
 const dir = await mkdtemp(join(tmpdir(), 'danang-price-ref-'));
 t.after(() => rm(dir, {recursive: true, force: true}));
 return dir;
}

test('hợp lệ: giá > 0 và <= 2 triệu, đủ nguồn và trong 90 ngày -> xếp vào HOP_LE', () => {
 const withSourceOnly = makePriceRef(35000);
 delete withSourceOnly.source_url;
 const withUrlOnly = makePriceRef(45000);
 delete withUrlOnly.source;
 const withObjSource = makePriceRef(55000, {source: {label: 'Menu tại quán'}});
 delete withObjSource.source_url;
 const venues = [
  makeVenue('v-url', withUrlOnly),
  makeVenue('v-src', withSourceOnly),
  makeVenue('v-obj-src', withObjSource),
  makeVenue('v-min', makePriceRef(1, {observed_at: atMsAgo(0)})),
  makeVenue('v-max-2m', makePriceRef(MAX_PRICE_VND, {observed_at: atDaysAgo(MAX_AGE_DAYS)})),
  makeVenue('v-scalar', 28000, {source: 'fixture', observed_at: atDaysAgo(5)})
 ];
 const before = structuredClone(venues);
 const report = buildPriceRefAudit({venues}, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(report.schema, SCHEMA);
 assert.equal(report.status, 'READY');
 assert.equal(report.source, 'fixture');
 assert.equal(report.observed_at, new Date(NOW).toISOString());
 assert.equal(report.tong, venues.length);
 assert.equal(report.hop_le, venues.length);
 assert.equal(map.HOP_LE.so_luong, venues.length);
 assert.deepEqual(map.HOP_LE.id_mau, venues.map(v => v.id));
 for (const name of GROUPS.filter(g => g !== 'HOP_LE')) {
  assert.equal(map[name].so_luong, 0, name);
  assert.deepEqual(map[name].id_mau, [], name);
 }
 assert.deepEqual(venues, before);
 assert.deepEqual(soCoNguon.jsonIssues(report), []);
});

test('thiếu nguồn: có giá hợp lệ nhưng thiếu source và source_url -> xếp vào THIEU_NGUON, không mượn hours hay venue', () => {
 const missingBoth = makePriceRef(30000);
 delete missingBoth.source;
 delete missingBoth.source_url;
 const blankBoth = makePriceRef(30000, {source: '   ', source_url: ''});
 const badUrl = makePriceRef(30000, {source_url: 'javascript:alert(1)'});
 delete badUrl.source;
 const emptySourceObj = makePriceRef(30000, {source: {}});
 delete emptySourceObj.source_url;
 const scalarNoSource = makeVenue('v-scalar-no-src', 30000);
 delete scalarNoSource.source;
 delete scalarNoSource.source_url;

 const venues = [
  makeVenue('v-no-src', missingBoth),
  makeVenue('v-blank-src', blankBoth),
  makeVenue('v-bad-url', badUrl),
  makeVenue('v-empty-obj', emptySourceObj),
  scalarNoSource
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(report.tong, venues.length);
 assert.equal(report.hop_le, 0);
 assert.equal(map.THIEU_NGUON.so_luong, venues.length);
 assert.deepEqual(map.THIEU_NGUON.id_mau, venues.map(v => v.id));
 assert.equal(map.HOP_LE.so_luong, 0);
});

test('nguồn object: một trường rỗng hoặc sai không che nguồn thay thế hợp lệ -> đếm đúng nguồn', () => {
 const sources = [
  {label: '', name: 'fixture'},
  {label: '   ', name: 'fixture'},
  {url: '', source_url: 'https://example.org/menu'},
  {url: 'javascript:alert(1)', source_url: 'https://example.org/menu'},
  {label: '', name: '   '},
  {url: '', source_url: 'javascript:alert(1)'}
 ];
 const venues = sources.map((source, index) => makeVenue(`source-${index}`,
  makePriceRef(35000, {source, source_url: undefined})));
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);
 assert.equal(report.hop_le, 4);
 assert.equal(map.THIEU_NGUON.so_luong, 2);
 assert.deepEqual(map.HOP_LE.id_mau, venues.slice(0, 4).map(venue => venue.id));
 assert.deepEqual(map.THIEU_NGUON.id_mau, venues.slice(4).map(venue => venue.id));
 assert.equal(totalInGroups(report), venues.length);
});

test('quá 90 ngày: ngày ghi quá 90 ngày, thiếu ngày, sai lịch hoặc tương lai -> xếp vào QUA_CU', () => {
 const missingDate = makePriceRef(35000);
 delete missingDate.observed_at;
 const venues = [
  makeVenue('v-90d-1ms', makePriceRef(35000, {observed_at: atMsAgo(MAX_AGE_DAYS * DAY + 1)})),
  makeVenue('v-91d', makePriceRef(35000, {observed_at: atDaysAgo(91)})),
  makeVenue('v-no-date', missingDate),
  makeVenue('v-bad-cal-feb', makePriceRef(35000, {observed_at: '2026-02-29T00:00:00Z'})),
  makeVenue('v-bad-cal-apr', makePriceRef(35000, {observed_at: '2026-04-31T00:00:00Z'})),
  makeVenue('v-bad-str', makePriceRef(35000, {observed_at: 'khong-hop-le'})),
  makeVenue('v-date-only', makePriceRef(35000, {observed_at: '2026-11-18'})),
  makeVenue('v-future', makePriceRef(35000, {observed_at: atMsAgo(-1)}))
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(report.tong, venues.length);
 assert.equal(report.hop_le, 0);
 assert.equal(map.QUA_CU.so_luong, venues.length);
 assert.deepEqual(map.QUA_CU.id_mau, venues.map(v => v.id));
 assert.equal(map.HOP_LE.so_luong, 0);
});

test('giá 0: price_ref bằng 0 hoặc âm -> xếp vào VO_LY', () => {
 const venues = [
  makeVenue('v-zero', makePriceRef(0)),
  makeVenue('v-neg-1', makePriceRef(-1)),
  makeVenue('v-neg-big', makePriceRef(-25000)),
  makeVenue('v-scalar-zero', 0)
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(report.tong, venues.length);
 assert.equal(report.hop_le, 0);
 assert.equal(map.VO_LY.so_luong, venues.length);
 assert.deepEqual(map.VO_LY.id_mau, venues.map(v => v.id));
});

test('giá 5 triệu: price_ref vượt 2 triệu hoặc không phải số hữu hạn -> xếp vào VO_LY', () => {
 const venues = [
  makeVenue('v-5m', makePriceRef(5000000)),
  makeVenue('v-2m-plus-1', makePriceRef(MAX_PRICE_VND + 1)),
  makeVenue('v-scalar-5m', 5000000),
  makeVenue('v-nan', makePriceRef(Number.NaN)),
  makeVenue('v-inf', makePriceRef(Number.POSITIVE_INFINITY)),
  makeVenue('v-str', makePriceRef('25000'))
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(report.tong, venues.length);
 assert.equal(report.hop_le, 0);
 assert.equal(map.VO_LY.so_luong, venues.length);
 assert.deepEqual(map.VO_LY.id_mau, venues.map(v => v.id));
});

test('không có price_ref: thiếu trường, null, chuỗi rỗng hoặc object không có giá -> xếp vào KHONG_CO_GIA', () => {
 const venues = [
  makeVenue('v-absent', undefined),
  makeVenue('v-null', null),
  makeVenue('v-empty-str', ''),
  makeVenue('v-space-str', '   '),
  makeVenue('v-empty-obj', {}),
  makeVenue('v-null-vnd', makePriceRef(null))
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(report.tong, venues.length);
 assert.equal(report.hop_le, 0);
 assert.equal(map.KHONG_CO_GIA.so_luong, venues.length);
 assert.deepEqual(map.KHONG_CO_GIA.id_mau, venues.map(v => v.id));
});

test('danh sách rỗng: không có quán nào -> 5 nhóm đều 0, id_mau rỗng; đầu vào hoặc đồng hồ sai -> lỗi', () => {
 for (const emptyInput of [[], {venues: []}]) {
  const report = buildPriceRefAudit(emptyInput, {now: NOW, source: 'fixture'});
  assert.equal(report.tong, 0);
  assert.equal(report.hop_le, 0);
  assert.deepEqual(report.nhom.map(item => item.nhom), GROUPS);
  for (const item of report.nhom) {
   assert.equal(item.so_luong, 0);
   assert.deepEqual(item.id_mau, []);
  }
 }
 for (const badInput of [null, undefined, {}, {venues: 'bad'}]) {
  assert.throws(() => buildPriceRefAudit(badInput, {now: NOW}), /PRICE_REF_INPUT_INVALID/);
 }
 for (const badClock of [Number.NaN, Number.POSITIVE_INFINITY, '2026-02-30T00:00:00Z', 'bad', 9e15]) {
  assert.throws(() => buildPriceRefAudit([], {now: badClock}), /PRICE_REF_CLOCK_INVALID/);
 }
});

test('ưu tiên phân nhóm: vi phạm nhiều điều kiện -> phân đúng 1 nhóm, tổng khớp tong', () => {
 const zeroNoSrcOld = makePriceRef(0, {observed_at: atDaysAgo(120)});
 delete zeroNoSrcOld.source;
 delete zeroNoSrcOld.source_url;

 const over2mNoSrcOld = makePriceRef(5000000, {observed_at: atDaysAgo(120)});
 delete over2mNoSrcOld.source;
 delete over2mNoSrcOld.source_url;

 const noSrcAndOld = makePriceRef(35000, {observed_at: atDaysAgo(120)});
 delete noSrcAndOld.source;
 delete noSrcAndOld.source_url;

 const venues = [
  makeVenue('v-multi-zero', zeroNoSrcOld),
  makeVenue('v-multi-5m', over2mNoSrcOld),
  makeVenue('v-multi-nosrc-old', noSrcAndOld),
  makeVenue('v-only-old', makePriceRef(35000, {observed_at: atDaysAgo(120)})),
  makeVenue('v-valid', makePriceRef(35000)),
  makeVenue('v-none', undefined)
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(totalInGroups(report), report.tong);
 assert.equal(report.tong, venues.length);
 assert.equal(map.VO_LY.so_luong, 2);
 assert.deepEqual(map.VO_LY.id_mau, ['v-multi-zero', 'v-multi-5m']);
 assert.equal(map.THIEU_NGUON.so_luong, 1);
 assert.deepEqual(map.THIEU_NGUON.id_mau, ['v-multi-nosrc-old']);
 assert.equal(map.QUA_CU.so_luong, 1);
 assert.deepEqual(map.QUA_CU.id_mau, ['v-only-old']);
 assert.equal(map.HOP_LE.so_luong, 1);
 assert.deepEqual(map.HOP_LE.id_mau, ['v-valid']);
 assert.equal(map.KHONG_CO_GIA.so_luong, 1);
 assert.deepEqual(map.KHONG_CO_GIA.id_mau, ['v-none']);
});

test('biên tải: nhiều hơn 10 quán mỗi nhóm -> đếm đủ so_luong, giữ tối đa 10 id_mau đúng thứ tự', () => {
 const noSrcRef = () => {
  const ref = makePriceRef(30000);
  delete ref.source;
  delete ref.source_url;
  return ref;
 };
 const venues = [
  ...Array.from({length: 15}, (_, i) => makeVenue(`ok-${i}`, makePriceRef(25000))),
  ...Array.from({length: 25}, (_, i) => makeVenue(`ns-${i}`, noSrcRef())),
  ...Array.from({length: 11}, (_, i) => makeVenue(`old-${i}`, makePriceRef(25000, {observed_at: atDaysAgo(95)}))),
  ...Array.from({length: 12}, (_, i) => makeVenue(`bad-${i}`, makePriceRef(0))),
  ...Array.from({length: 13}, (_, i) => makeVenue(`none-${i}`, undefined))
 ];
 const report = buildPriceRefAudit(venues, {now: NOW, source: 'fixture'});
 const map = byGroup(report);

 assert.equal(totalInGroups(report), report.tong);
 assert.equal(map.HOP_LE.so_luong, 15);
 assert.equal(map.THIEU_NGUON.so_luong, 25);
 assert.equal(map.QUA_CU.so_luong, 11);
 assert.equal(map.VO_LY.so_luong, 12);
 assert.equal(map.KHONG_CO_GIA.so_luong, 13);
 for (const item of report.nhom) assert.equal(item.id_mau.length, MAX_SAMPLE_IDS);
 assert.deepEqual(map.THIEU_NGUON.id_mau, Array.from({length: 10}, (_, i) => `ns-${i}`));
});

test('ghi tệp và chỉ đọc: runPriceRefAudit xuất JSON hợp đồng, không sửa nguồn, chặn ghi đè tệp lạ', async t => {
 const dir = await makeTempDir(t);
 const input = join(dir, 'venues.json');
 const output = join(dir, 'audit.json');
 const content = '\uFEFF' + JSON.stringify({
  schema: 'jayt-dn-venues-v1',
  venues: [makeVenue('v-ok', makePriceRef(40000)), makeVenue('v-none', undefined)]
 });
 await writeFile(input, content, 'utf8');

 const dryReport = await runPriceRefAudit({input, output, now: NOW, dryRun: true});
 assert.equal(dryReport.hop_le, 1);
 assert.equal(dryReport.tong, 2);
 await assert.rejects(readFile(output), {code: 'ENOENT'});

 const report = await runPriceRefAudit({input, output, now: NOW});
 const saved = JSON.parse(await readFile(output, 'utf8'));
 assert.deepEqual(saved, report);
 assert.deepEqual(soCoNguon.jsonIssues(saved), []);
 assert.equal(await readFile(input, 'utf8'), content);

 await assert.rejects(runPriceRefAudit({input, output: input, now: NOW}), /OVERWRITES_SOURCE/);

 const alien = join(dir, 'other.json');
 await writeFile(alien, '{"schema":"unrelated"}', 'utf8');
 await assert.rejects(runPriceRefAudit({input, output: alien, now: NOW}), /OUTPUT_CONFLICT/);
 assert.equal(await readFile(alien, 'utf8'), '{"schema":"unrelated"}');
});

test('CLI: đối số hợp lệ -> in HOP_LE/tong và ghi tệp; cờ sai -> thoát lỗi', async t => {
 const dir = await makeTempDir(t);
 const input = join(dir, 'venues.json');
 const output = join(dir, 'audit.json');
 await writeFile(input, JSON.stringify({
  venues: [makeVenue('v-ok', makePriceRef(40000)), makeVenue('v-zero', makePriceRef(0))]
 }), 'utf8');

 const ok = spawnSync(process.execPath, [
  scriptFile, '--input', input, '--output', output, '--now', new Date(NOW).toISOString()
 ], {encoding: 'utf8', timeout: 10000});
 assert.equal(ok.status, 0, ok.stderr);
 const saved = JSON.parse(await readFile(output, 'utf8'));
 assert.equal(ok.stdout.trim(), summarizePriceRefAudit(saved));
 assert.match(ok.stdout, /HOP_LE=1\/2/);

 for (const badArgs of [['--unknown'], ['--input'], ['--now', 'bad'], ['--dry-run', '--dry-run']]) {
  const bad = spawnSync(process.execPath, [scriptFile, ...badArgs], {encoding: 'utf8', timeout: 10000});
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
 }
});

test('hồi quy: cố ý làm hỏng ranh 2 triệu hoặc 90 ngày -> hợp đồng bắt được lỗi và không có dữ liệu viết cứng', async t => {
 const dir = await makeTempDir(t);
 const code = await readFile(scriptFile, 'utf8');
 assert.deepEqual(soCoNguon.moduleIssues(code), []);

 const dataWindowUrl = new URL('../lib/data-window.mjs', import.meta.url).href;
 const rebased = code.replace("'../lib/data-window.mjs'", JSON.stringify(dataWindowUrl));
 assert.notEqual(rebased, code);

 const mutants = [
  ['amount > MAX_PRICE_VND', 'amount >= MAX_PRICE_VND', makeVenue('edge-2m', makePriceRef(MAX_PRICE_VND))],
  ['ageMs > MAX_AGE_MS', 'ageMs >= MAX_AGE_MS', makeVenue('edge-90d', makePriceRef(35000, {observed_at: atDaysAgo(MAX_AGE_DAYS)}))]
 ];
 for (const [index, [before, after, sample]] of mutants.entries()) {
  const changed = rebased.replace(before, after);
  assert.notEqual(changed, rebased);
  const mutantFile = join(dir, `mutant-${index}.mjs`);
  await writeFile(mutantFile, changed, 'utf8');
  const mutant = await import(pathToFileURL(mutantFile).href);
  assert.equal(classifyVenuePriceRef(sample, {now: NOW}), 'HOP_LE');
  assert.notEqual(mutant.classifyVenuePriceRef(sample, {now: NOW}), 'HOP_LE');
 }
});

test('dữ liệu thật (chỉ đọc): dry-run trên state/out/danang-osm-venues.json -> báo HOP_LE/tong, không sửa nguồn', async t => {
 const dir = await makeTempDir(t);
 const tempOutput = join(dir, 'danang-price-ref-audit.json');
 const before = await readFile(realOsmFile, 'utf8');
 const report = await runPriceRefAudit({input: realOsmFile, output: tempOutput, dryRun: true});
 const map = byGroup(report);

 assert.equal(report.status, 'READY');
 assert.equal(report.nhom.length, GROUPS.length);
 assert.equal(totalInGroups(report), report.tong);
 assert.equal(report.hop_le, map.HOP_LE.so_luong);
 for (const item of report.nhom) assert.ok(item.id_mau.length <= MAX_SAMPLE_IDS);
 assert.deepEqual(soCoNguon.jsonIssues(report), []);
 assert.equal(await readFile(realOsmFile, 'utf8'), before);
 await assert.rejects(readFile(tempOutput), {code: 'ENOENT'});
 console.log(summarizePriceRefAudit(report));
});
