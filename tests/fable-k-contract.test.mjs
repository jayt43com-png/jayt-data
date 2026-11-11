import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy, coverageGate} from '../scripts/copy-engine.mjs';
import {copyGate, lengthGate, toneGate, checkedLabel, honestyGate} from '../lib/copy-gate.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import sourceGate from '../qa/so-co-nguon.cjs';

const root = new URL('../fixtures/fable-k/', import.meta.url);
const load = async name => JSON.parse(await readFile(new URL(name, root), 'utf8'));
const fixture = await load('snapshot-input.json'), gates = await load('gates.json');
const now = Date.parse(fixture.observed_at), HOUR = 3600000;
const iso = value => new Date(value).toISOString();
const clone = value => structuredClone(value);
const build = (input = clone(fixture)) => buildSnapshot(input, {now, allowFixtures: true});
const coupons = input => input.feeds.coupons.records;
const tips = snapshot => snapshot.copy.tips.filter(tip => tip.template === 'tip-v2:platformCoupons');
const regenerate = snapshot => generateCopy(clone(fixture), {snapshot, now});
const first = snapshot => snapshot.shelves.flatMap(shelf => shelf.items)[0];
globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };

test('fixture: đủ cờ -> từng JSON bị chặn khỏi snapshot thật', async () => {
 for (const name of (await readdir(root)).filter(name => name.endsWith('.json'))) {
  const input = await load(name);
  assert.equal(input.fixtureOnly, true, name);
  assert.equal(input.source, 'fixture', name);
  assert.ok(Number.isFinite(Date.parse(input.observed_at)), name);
  assert.deepEqual(sourceGate.jsonIssues(input), [], name);
  assert.throws(() => buildSnapshot(input, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/, name);
 }
});
test('fixture: đủ dữ kiện -> snapshot dựng từ JSON đạt schema ngoại tuyến', () => {
 const snapshot = build();
 assert.equal(snapshot.fixtureOnly, true);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true, links: fixture.links}).status, 'PASS');
 assert.equal(validateSnapshot(snapshot, schema, {now}).status, 'FAIL');
});
test('fixture: bỏ cờ ngoài nhưng giữ cờ con -> cổng thật vẫn chặn', () => {
 const input = clone(fixture); delete input.fixtureOnly;
 assert.throws(() => buildSnapshot(input, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/);
});
test('fixture: đọc bản mẫu bằng đường thật -> không còn món và mẹo mẫu', () => {
 const current = currentSnapshot(build(), {now});
 assert.ok(current.shelves.every(shelf => shelf.items.length === 0));
 assert.deepEqual(current.copy.tips, []);
});
test('fixture: nhiều cờ lồng sâu -> không lọt bản thật', () => {
 assert.throws(() => buildSnapshot({rows: Array.from({length: 200}, () => ({nested: gates}))}, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/);
});

test('copy.tips: trigger đủ -> đúng số mã, số tiền và khuôn ngân hàng', () => {
 const snapshot = build(), selected = tips(snapshot);
 assert.deepEqual(selected.map(tip => tip.values), [{platform: 'Shopee', n: '1', max: '20.000đ'}]);
 for (const tip of selected) {
  assert.equal(tip.text, renderCopy(tip.template, tip.variant, tip.values));
  assert.equal(honestyGate(tip, {snapshot, now}), true);
 }
});
test('copy.tips: thiếu từng điều kiện bắt buộc -> mẹo vắng mặt', () => {
 for (const field of ['minimum_spend', 'all_categories', 'new_customer_only', 'discount_value']) {
  const input = clone(fixture); delete coupons(input)[0].classification[field];
  assert.deepEqual(tips(build(input)), [], field);
 }
});
test('copy.tips: giảm bằng 0 và danh sách rỗng -> không bịa mức giảm', () => {
 const input = clone(fixture); coupons(input)[0].classification.discount_value = 0;
 assert.deepEqual(tips(build(input)), []);
 input.feeds.coupons.records = [];
 assert.deepEqual(tips(build(input)), []);
});
test('copy.tips: mã hết hạn đúng giờ dựng -> không có mẹo', () => {
 const input = clone(fixture); coupons(input)[0].expires_at = iso(now);
 assert.deepEqual(tips(build(input)), []);
});
test('copy.tips: nhiều mã thiếu điều kiện -> giữ đúng mẹo của mã hợp lệ', () => {
 const input = clone(fixture), valid = clone(coupons(input)[0]);
 input.feeds.coupons.records = [...Array.from({length: 100}, (_, i) => {
  const row = clone(valid); row.id = 'TESTONLY-invalid-' + i; delete row.classification.minimum_spend; return row;
 }), valid];
 assert.deepEqual(tips(build(input)).map(tip => tip.values), [{platform: 'Shopee', n: '1', max: '20.000đ'}]);
});

test('copy.cards: có nguồn -> câu giá khớp số trên đầu ra', () => {
 const snapshot = build(), item = first(snapshot);
 assert.equal(item.priceVnd, 100000);
 assert.equal(snapshot.copy.cards[item.id].evidence, 'Shopee đang treo: 100.000đ.');
});
test('copy.cards: thiếu nhãn hoặc giờ nguồn -> không thẻ và không món mồ côi', () => {
 for (const field of ['label', 'checkedAt']) {
  const snapshot = build(), id = first(snapshot).id;
  for (const shelf of snapshot.shelves) for (const item of shelf.items) if (item.id === id) delete item.source[field];
  const copy = regenerate(snapshot);
  assert.equal(Object.hasOwn(copy.cards, id), false, field);
  assert.ok(snapshot.shelves.every(shelf => shelf.items.every(item => item.id !== id)));
 }
});
test('copy.cards: nguồn hết hạn đúng ranh giới -> không thẻ', () => {
 const snapshot = build(), id = first(snapshot).id;
 for (const shelf of snapshot.shelves) for (const item of shelf.items) if (item.id === id) item.expiresAt = iso(now);
 assert.equal(Object.hasOwn(regenerate(snapshot).cards, id), false);
});
test('copy.cards: khóa trùng giá khác -> giữ bằng chứng đầu tiên', () => {
 const snapshot = build(), item = first(snapshot);
 snapshot.shelves[0].items.push({...clone(item), priceVnd: item.priceVnd + 1});
 assert.equal(regenerate(snapshot).cards[item.id].evidence, 'Shopee đang treo: 100.000đ.');
 assert.ok(snapshot.shelves[0].items.filter(row => row.id === item.id).every(row => row.priceVnd === item.priceVnd));
});
test('copy.cards: nhiều nguồn lỗi -> giữ đúng thẻ có nguồn', () => {
 const snapshot = build(), item = first(snapshot), expected = clone(snapshot.copy.cards);
 snapshot.shelves[0].items.push(...Array.from({length: 200}, (_, i) => ({...clone(item), id: 'TESTONLY-invalid-' + i, source: {}})));
 assert.deepEqual(regenerate(snapshot).cards, expected);
});

test('copy.states: đủ mọi kệ -> rỗng và lỗi có chữ qua cổng', () => {
 const snapshot = build();
 assert.deepEqual(Object.keys(snapshot.copy.states).sort(), snapshot.shelves.map(shelf => shelf.id).sort());
 for (const state of Object.values(snapshot.copy.states)) for (const text of Object.values(state)) {
  assert.equal(lengthGate(text, 'state'), true); assert.equal(toneGate(text), true);
 }
 assert.equal(coverageGate(snapshot.copy, snapshot).status, 'PASS');
});
test('copy.states: thiếu empty/error của từng kệ -> coverage chặn đúng kệ', () => {
 const snapshot = build();
 for (const shelf of snapshot.shelves) for (const field of ['empty', 'error']) {
  const copy = clone(snapshot.copy); delete copy.states[shelf.id][field];
  assert.ok(coverageGate(copy, snapshot).errors.includes('state:' + shelf.id));
 }
});
test('copy.states: tất cả kệ rỗng -> không bịa lối ra hoặc số món', () => {
 const snapshot = build({fixtureOnly: true}), copy = snapshot.copy;
 assert.deepEqual(copy.cards, {});
 for (const shelf of snapshot.shelves) {
  assert.equal(copy.states[shelf.id].empty, shelf.title + ' hôm nay chưa đủ món đáng chọn.');
  assert.equal(copy.states[shelf.id].error, 'JayT không tải được ' + shelf.title + '. Thử lại.');
 }
});
test('copy.states: nhiều nguồn sai -> kệ rỗng vẫn có lời giải thích', () => {
 const snapshot = build();
 for (const shelf of snapshot.shelves) for (const item of shelf.items) item.source.checkedAt = 'invalid';
 const copy = regenerate(snapshot);
 assert.deepEqual(copy.cards, {});
 assert.ok(snapshot.shelves.every(shelf => shelf.items.length === 0 && shelf.emptyReason));
 assert.equal(coverageGate(copy, snapshot).status, 'PASS');
});

test('giờ kiểm: mới một giờ -> nhãn chính xác theo giờ Việt Nam', () => {
 assert.equal(build().copy.meta.checked_label, 'Kiểm lúc 10:00');
 assert.equal(checkedLabel(iso(now), iso(now - HOUR)), 'Kiểm lúc 10:00');
});
test('giờ kiểm: thiếu/sai/tương lai -> không sinh nhãn', () => {
 for (const checked of [undefined, null, '', 'invalid', iso(now + 1)]) assert.equal(checkedLabel(iso(now), checked), null);
 assert.equal(Object.hasOwn(build({fixtureOnly: true}).copy, 'meta'), false);
});
test('giờ kiểm: đúng ba giờ và quá một mili giây -> hiện rồi ẩn', () => {
 assert.equal(checkedLabel(iso(now), iso(now - 3 * HOUR)), 'Kiểm lúc 08:00');
 assert.equal(checkedLabel(iso(now), iso(now - 3 * HOUR - 1)), null);
 for (const delta of [0, 1]) {
  const snapshot = build();
  for (const shelf of snapshot.shelves) for (const item of shelf.items) item.source.checkedAt = iso(now - 3 * HOUR - delta);
  const copy = regenerate(snapshot);
  assert.equal(Object.hasOwn(copy, 'meta'), delta === 0);
 }
});
test('giờ kiểm: nhiều giờ cũ -> mọi nhãn đều vắng mặt', () => {
 for (let i = 1; i <= 200; i++) assert.equal(checkedLabel(iso(now), iso(now - 3 * HOUR - i)), null);
});

for (const [kind, limit] of Object.entries(gates.limits)) {
 test(`độ dài ${kind}: đúng ngưỡng/thiếu/vượt/tải nhiều -> cổng đúng hợp đồng`, () => {
  const at = 'món '.repeat(limit).trim();
  assert.equal(lengthGate(at, kind), true);
  for (const text of [undefined, null, '', ' ']) assert.equal(lengthGate(text, kind), false);
  assert.equal(lengthGate(at + ' món', kind), false);
  assert.deepEqual([...Array(200).fill(at + ' món'), at].filter(text => lengthGate(text, kind)), [at]);
 });
}
test('độ dài trạng thái: tiền có dấu chấm, hai câu/ba câu -> đúng ranh giới', () => {
 assert.equal(lengthGate(gates.state, 'state'), true);
 assert.equal(lengthGate(gates.state + ' Thử lại.', 'state'), false);
 assert.equal(lengthGate('', 'state'), false);
 assert.deepEqual([...Array(200).fill(gates.state + ' Thử lại.'), gates.state].filter(text => lengthGate(text, 'state')), [gates.state]);
});
test('từ cấm: nguyên từ có dấu, không dấu, viết hoa -> đều bị chặn', () => {
 for (const word of gates.banned) for (const text of [word, word.toUpperCase(), word.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd')])
  assert.equal(copyGate(text), false, text);
});
test('từ cấm: câu đúng/thiếu/tên chứa chuỗi con/tải nhiều -> giữ câu đúng', () => {
 assert.equal(copyGate(gates.valid), true);
 for (const value of [undefined, null, '', ' ']) assert.equal(copyGate(value), false);
 assert.equal(copyGate('Mở Photoshop.'), true);
 assert.deepEqual([...Array.from({length: 200}, (_, i) => gates.banned[i % gates.banned.length]), gates.valid].filter(text => copyGate(text)), [gates.valid]);
});
test('ngân hàng: thiếu tham số -> không điền chữ mặc định', () => {
 assert.equal(renderCopy('tip-v2:platformCoupons', 0, {platform: 'Shopee', n: '1'}), null);
 const filled = renderCopy('tip-v2:platformCoupons', 0, {platform: 'Shopee', n: '1', max: '20.000đ'});
 assert.ok(filled.includes('Shopee') && filled.includes('20.000đ') && !filled.includes('Xem điều kiện'), filled);
 assert.equal(renderCopy('tip-v2:platformCoupons', -1, {}), null);
});
test('cổng: cố ý làm hỏng điều kiện -> kiểm tra hợp đồng bắt được lỗi', () => {
 const snapshot = build(); delete snapshot.copy.states.deals.empty;
 assert.throws(() => assert.equal(coverageGate(snapshot.copy, snapshot).status, 'PASS'), assert.AssertionError);
 assert.throws(() => assert.equal(copyGate('Deal sốc'), true), assert.AssertionError);
});
test('giờ kiểm: đổi > thành >= trong mã nạp riêng -> test bắt lỗi đúng ba giờ', () => {
 const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
  import assert from 'node:assert/strict';
  import {registerHooks} from 'node:module';
  let injected = false;
  registerHooks({load(url, context, next) {
   const result = next(url, context);
   if (!url.endsWith('/lib/copy-gate.mjs')) return result;
   const needle = 'checked > generated || generated - checked > CHECK_LABEL_MAX_MS';
   assert.ok(String(result.source).includes(needle)); injected = true;
   return {...result, source: String(result.source).replace(needle,
    'checked > generated || generated - checked >= CHECK_LABEL_MAX_MS')};
  }});
  const {checkedLabel} = await import(${JSON.stringify(new URL('../lib/copy-gate.mjs', import.meta.url).href)});
  assert.equal(injected, true);
  assert.equal(checkedLabel('2026-11-07T04:00:00.000Z', '2026-11-07T01:00:00.000Z'), 'Kiểm lúc 08:00');
 `], {encoding: 'utf8', timeout: 15000});
 assert.equal(child.error, undefined);
 assert.equal(child.status, 1);
 assert.match(child.stderr, /AssertionError/);
 assert.match(child.stderr, /Kiểm lúc 08:00/);
});
test('tự động: bộ quét tests theo lịch -> phát hiện test FABLE_K', async () => {
 const runner = await readFile(new URL('../scripts/test-offline.mjs', import.meta.url), 'utf8');
 const workflow = await readFile(new URL('../.github/workflows/purchase-latency.yml', import.meta.url), 'utf8');
 assert.match(runner, /pattern = 'tests\/\*\*\/\*\.test\.\*'/);
 assert.match(workflow, /cron:/);
 assert.match(workflow, /await testOffline\(\)/);
 assert.ok((await readdir(new URL('.', import.meta.url))).includes('fable-k-contract.test.mjs'));
});
