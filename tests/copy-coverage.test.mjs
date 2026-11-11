import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy, coverageGate, copyGateV2} from '../scripts/copy-engine.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const build = async () => buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
const regenerate = (snapshot, input = {}) => generateCopy(input, {snapshot, now});

test('coverage: đủ nguồn -> mọi kệ và thẻ có chữ đúng đầu ra', async () => {
 const snapshot = await build(), gate = coverageGate(snapshot.copy, snapshot);
 assert.equal(gate.status, 'PASS');
 assert.equal(gate.shelves, snapshot.shelves.length);
 assert.equal(gate.cards, snapshot.shelves.reduce((n, shelf) => n + shelf.items.length, 0));
 const item = snapshot.shelves[0].items[0];
 assert.equal(snapshot.copy.cards[item.id].evidence, 'Shopee đang treo: 100.000đ.');
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 console.log(`coverage: ${gate.shelves}/${gate.shelves} kệ; ${gate.cards}/${gate.cards} lượt thẻ`);
});

test('evidence: thiếu nguồn -> loại mọi bản sao khỏi trang chủ', async () => {
 const snapshot = await build(), id = snapshot.shelves[0].items[0].id;
 for (const shelf of snapshot.shelves) for (const item of shelf.items) if (item.id === id) delete item.source.label;
 const copy = regenerate(snapshot);
 assert.ok(snapshot.shelves.every(shelf => shelf.items.every(item => item.id !== id)));
 assert.equal(Object.hasOwn(copy.cards, id), false);
 assert.equal(coverageGate(copy, snapshot).status, 'PASS');
});

test('evidence: khóa trùng có bằng chứng khác -> giữ bản đầu, loại giá xung đột', async () => {
 const snapshot = await build(), item = snapshot.shelves[0].items[0];
 snapshot.shelves[0].items.push({...structuredClone(item), priceVnd: item.priceVnd + 1});
 const copy = regenerate(snapshot);
 assert.equal(copy.cards[item.id].evidence, 'Shopee đang treo: 100.000đ.');
 assert.ok(snapshot.shelves.every(shelf => shelf.items.filter(row => row.id === item.id).every(row => row.priceVnd === item.priceVnd)));
});

test('evidence: hết hạn đúng ranh giới -> loại thẻ, không bịa câu', async () => {
 const snapshot = await build(), id = snapshot.shelves[0].items[0].id;
 for (const shelf of snapshot.shelves) for (const item of shelf.items) if (item.id === id) item.expiresAt = new Date(now).toISOString();
 const copy = regenerate(snapshot);
 assert.equal(Object.hasOwn(copy.cards, id), false);
});

test('evidence: tất cả nguồn lỗi -> kệ rỗng có state và không có lối ra bịa', async () => {
 const snapshot = await build();
 for (const shelf of snapshot.shelves) for (const item of shelf.items) item.source.checkedAt = 'invalid';
 const copy = regenerate(snapshot);
 assert.ok(snapshot.shelves.every(shelf => shelf.items.length === 0 && shelf.status === 'EMPTY' && shelf.emptyReason));
 assert.deepEqual(copy.cards, {});
 assert.ok(Object.values(copy.states).every(state => !state.empty.includes(' món).')));
 assert.equal(coverageGate(copy, snapshot).status, 'PASS');
});

test('state.empty: thiếu một kệ -> coverage FAIL, schema FAIL', async () => {
 const snapshot = await build();
 delete snapshot.copy.states.deals.empty;
 assert.equal(coverageGate(snapshot.copy, snapshot).status, 'FAIL');
 assert.ok(schemaErrors(snapshot, schema).some(error => error.includes('required:empty')));
});

test('state.empty: kệ rỗng -> lối ra có số món thật ở kệ gần nhất', async () => {
 const snapshot = await build(), last = snapshot.shelves.at(-1), first = snapshot.shelves.find(shelf => shelf.items.length);
 assert.equal(snapshot.copy.states[last.id].empty,
  `${last.title} hôm nay chưa đủ món đáng chọn. Xem ${first.title} (${first.items.length} món).`);
});

test('coverage: làm hỏng lead, evidence, button, tone -> từng lỗi đều bị bắt', async () => {
 const original = await build();
 for (const mutate of [
  copy => { delete copy.leads.deals; },
  copy => { delete copy.cards[original.shelves[0].items[0].id].evidence; },
  copy => { copy.buttons.open = 'Mở sàn để mua ngay'; },
  copy => { copy.tones.warm.hero = 'Giá rẻ nhất'; }
 ]) {
  const copy = structuredClone(original.copy); mutate(copy);
  assert.equal(coverageGate(copy, original).status, 'FAIL');
 }
});

test('cổng chữ v2: có dấu, câu rỗng được duyệt -> PASS; lời hứa và chữ nội bộ -> FAIL', () => {
 assert.equal(copyGateV2('Sách hôm nay chưa đủ món đáng chọn.', 50), true);
 assert.equal(copyGateV2('Chép mã', 3), true);
 for (const text of ['Rẻ nhất hôm nay', 'Cập nhật dữ liệu', 'Deal sốc', 'Chỉ còn 2 món', '', 'Mở sàn để mua ngay']) {
  assert.equal(copyGateV2(text, 3), false, text);
 }
 // V2-374 bans the filler "a"; use valid Vietnamese to isolate length.
 assert.equal(copyGateV2('món '.repeat(22).trim()), true);
 assert.equal(copyGateV2('món '.repeat(23).trim()), false);
});

test('tones: ba tone dùng bản chung -> đủ từng câu và không URL thô', async () => {
 const {copy} = await build();
 const {hero, leads, cards, states, buttons} = copy;
 for (const tone of Object.values(copy.tones)) assert.deepEqual(tone, {common: true});
 assert.doesNotMatch(JSON.stringify({hero, leads, cards, states, buttons}), /https?:\/\/|\/go\//u);
});

test('schema: field mới sai kiểu hoặc thiếu reason -> FAIL', async () => {
 const original = await build();
 for (const mutate of [
  copy => { copy.hero = 0; }, copy => { copy.leads.deals = null; },
  copy => { delete copy.cards[original.shelves[0].items[0].id].reason; },
  copy => { delete copy.tones.neutral; }
 ]) {
  const snapshot = structuredClone(original); mutate(snapshot.copy);
  assert.ok(schemaErrors(snapshot, schema).length);
 }
});

test('schema copy: thiếu từng nhóm chữ -> FAIL thay vì xuất bản copy thiếu', async () => {
 const original = await build();
 for (const key of ['hero', 'leads', 'cards', 'states', 'buttons', 'tones']) {
  const snapshot = structuredClone(original);
  delete snapshot.copy[key];
  assert.ok(schemaErrors(snapshot, schema).includes('$.copy:required:' + key), key);
 }
});

test('schema copy: nhóm sai kiểu và nhóm rỗng -> schema hoặc coverage FAIL', async () => {
 const original = await build();
 for (const key of ['hero', 'leads', 'cards', 'states', 'buttons', 'tones']) {
  const snapshot = structuredClone(original);
  snapshot.copy[key] = [];
  assert.ok(schemaErrors(snapshot, schema).length, key);
  snapshot.copy[key] = key === 'hero' ? '' : {};
  assert.equal(coverageGate(snapshot.copy, snapshot).status, 'FAIL', key);
 }
});

test('evidence: nhãn nguồn sai kiểu -> loại thẻ lỗi, giữ thẻ có nguồn đúng', async () => {
 const snapshot = await build(), shelf = snapshot.shelves[0], valid = shelf.items[0];
 const invalid = [null, 0, {}, [], true, ''].map((label, i) => ({
  ...structuredClone(valid), id: 'invalid-source-' + i, source: {...valid.source, label}
 }));
 shelf.items.push(...invalid);
 const copy = regenerate(snapshot);
 assert.equal(shelf.items.filter(item => invalid.some(row => row.id === item.id)).length, 0);
 assert.equal(copy.cards[valid.id].evidence, 'Shopee đang treo: 100.000đ.');
 assert.ok(invalid.every(item => !Object.hasOwn(copy.cards, item.id)));
 assert.equal(coverageGate(copy, snapshot).status, 'PASS');
});

test('evidence: nhiều nguồn sai kiểu -> loại hết thẻ lỗi, không chặn phần còn lại', async () => {
 const snapshot = await build(), shelf = snapshot.shelves[0], valid = shelf.items[0];
 const before = shelf.items.length;
 shelf.items.push(...Array.from({length: 1000}, (_, i) => ({
  ...structuredClone(valid), id: 'invalid-load-' + i, source: {...valid.source, label: {}}
 })));
 const copy = regenerate(snapshot);
 assert.equal(shelf.items.length, before);
 assert.ok(Object.keys(copy.cards).every(id => !id.startsWith('invalid-load-')));
 assert.equal(coverageGate(copy, snapshot).status, 'PASS');
});

test('publication: cố ý bỏ state.empty -> FAIL và giữ nguyên bản trước, không ghi D1', () => {
 // Isolated loader mutation exercises the actual automatic build and write path.
 const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
  import assert from 'node:assert/strict';
  import {registerHooks} from 'node:module';
  import {mkdtemp, readFile, rm} from 'node:fs/promises';
  import {tmpdir} from 'node:os';
  import {join} from 'node:path';
  let injected = false;
  registerHooks({load(url, context, next) {
   const result = next(url, context);
   if (url.endsWith('/scripts/copy-engine.mjs')) {
    const source = String(result.source), needle = 'const gate = coverageGate(result, snapshot);';
    assert.ok(source.includes(needle)); injected = true;
    return {...result, source: source.replace(needle,
     'if (globalThis.missingEmpty) delete result.states.deals.empty; ' + needle)};
   }
   return result;
  }});
  const {runBuildSnapshot} = await import('./scripts/build-snapshot.mjs');
  const root = await mkdtemp(join(tmpdir(), 'jayt-copy-coverage-'));
  try {
   let writes = 0, published;
   const options = {root, input: {}, now: Date.parse('2026-11-10T03:00:00Z'),
    outputFile: join(root, 'snapshot.json'), routesFile: join(root, 'routes.json'),
    publish: async (sql, params) => { writes++; published = structuredClone(params); }};
   await runBuildSnapshot(options);
   assert.ok(injected); assert.ok(writes > 0);
   const before = await readFile(options.outputFile, 'utf8');
   const routes = await readFile(options.routesFile, 'utf8');
   const count = writes, previous = structuredClone(published);
   globalThis.missingEmpty = true;
   await assert.rejects(runBuildSnapshot({...options, now: options.now + 1000}),
    /COPY_COVERAGE_FAILED:state:deals/);
   assert.equal(await readFile(options.outputFile, 'utf8'), before);
   assert.equal(await readFile(options.routesFile, 'utf8'), routes);
   assert.equal(writes, count); assert.deepEqual(published, previous);
  } finally { await rm(root, {recursive: true, force: true}); }
 `], {encoding: 'utf8', timeout: 30000});
 assert.equal(child.status, 0, child.stderr || child.stdout);
});
