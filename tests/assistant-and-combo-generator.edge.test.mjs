import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {generateAssistant, currentAssistant} from '../lib/assistant-and-combo-generator.mjs';
import {assistantSample, config} from '../fixtures/assistant-combos.sample.mjs';

const now = Date.parse('2026-11-09T11:45:00+07:00');
const options = {now, fixtureOnly: true, config};
const build = input => generateAssistant(input, options);

test('địa điểm: đủ bằng chứng -> có bữa và quán dự phòng khác nhau', async () => {
 const input = await assistantSample(now), meal = build(input).meals.trua;
 assert.equal(meal.status, 'READY');
 assert.notEqual(meal.answer.primary.id, meal.answer.backup.id);
 assert.ok(meal.answer.distanceKm <= 3);
});

test('địa điểm: thiếu vị trí hoặc trùng khóa -> không có bữa', async () => {
 const input = await assistantSample(now);
 for (const change of [rows => rows.splice(0), rows => rows.push(...structuredClone(rows))]) {
  const copy = structuredClone(input); change(copy.assistantLocations.records);
  assert.equal(build(copy).meals.trua.reason, 'NO_OPEN_SAME_DISTRICT_BACKUP');
 }
});

test('địa điểm: hết hạn đúng thời điểm -> loại; trước một mili giây -> còn bữa', async () => {
 const input = await assistantSample(now);
 for (const row of input.assistantLocations.records) row.expires_at = new Date(now + 1).toISOString();
 assert.equal(build(input).meals.trua.status, 'READY');
 for (const row of input.assistantLocations.records) row.expires_at = new Date(now).toISOString();
 assert.equal(build(input).meals.trua.status, 'EMPTY');
});

test('tải: nhiều sản phẩm lỗi trước sản phẩm hợp lệ -> vẫn chọn đúng giá', async () => {
 const input = await assistantSample(now);
 input.products.unshift(...Array.from({length: 2000}, () => ({name: '', stock: 0})));
 assert.equal(build(input).budgets[100000].answer.finalPriceVnd, 70000);
 input.products.pop();
 assert.ok(Object.values(build(input).budgets).every(cell => cell.answer === null));
});

test('đột biến: cho phép gói hết hạn đúng ranh giới -> phép kiểm phát hiện', async () => {
 const path = new URL('../lib/assistant-and-combo-generator.mjs', import.meta.url);
 const original = await readFile(path, 'utf8');
 const before = 'Date.parse(bundle.expiresAt) <= now';
 assert.equal(original.split(before).length, 2);
 const source = original.replace(before, 'Date.parse(bundle.expiresAt) < now')
  .replace(/from '(\.\/[^']+)'/g, (_, relative) => `from '${new URL(relative, path).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const input = await assistantSample(now), bundle = build(input), atExpiry = Date.parse(bundle.expiresAt);
 bundle.budgets[100000].answer.expiresAt = new Date(atExpiry + 1).toISOString();
 const runtime = {now: atExpiry, links: input.links, allowFixtures: true, config};
 assert.equal(currentAssistant(bundle, runtime).budgets[100000].status, 'EMPTY');
 assert.throws(() => assert.equal(mutant.currentAssistant(bundle, runtime).budgets[100000].status, 'EMPTY'), assert.AssertionError);
});

test('backup: removing the first location selects two remaining distinct restaurants', async () => {
 const input = await assistantSample(now), original = build(input).meals.trua.answer;
 input.assistantLocations.records = input.assistantLocations.records.filter(row => row.id !== original.primary.id);
 const replacement = build(input).meals.trua;
 assert.equal(replacement.status, 'READY');
 assert.notEqual(replacement.answer.primary.id, original.primary.id);
 assert.notEqual(replacement.answer.primary.id, replacement.answer.backup.id);
 assert.ok(replacement.answer.distanceKm <= 3);
});

test('mutation: allowing the primary restaurant as its own backup is caught', async () => {
 const path = new URL('../lib/assistant-and-combo-generator.mjs', import.meta.url);
 const original = await readFile(path, 'utf8');
 const before = 'row.id !== primary.id && near(primary, row)';
 assert.equal(original.split(before).length, 2);
 const source = original.replace(before, 'near(primary, row)')
  .replace(/from '(\.\/[^']+)'/g, (_, relative) => `from '${new URL(relative, path).href}'`);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
 const input = await assistantSample(now);
 const check = output => assert.notEqual(output.meals.trua.answer.primary.id, output.meals.trua.answer.backup.id);
 check(build(input));
 assert.throws(() => check(mutant.generateAssistant(input, options)), assert.AssertionError);
});
