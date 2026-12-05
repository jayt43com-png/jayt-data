// 05/12 TĐH: deal-tiki HELD 4 lượt liền vì PRICE_HISTORY_SHRINK. Gốc: dailyPoints gộp theo (món, ngày) nên điểm
// mới cùng món cùng ngày nhưng khác biến thể/người bán THAY điểm cũ; cổng chống co đếm theo (món, biến thể, người bán)
// nên thấy chuỗi cũ mất một điểm và chặn cả lượt. Thật: tên sách Tiki đổi ("tái bản" có/không) làm đổi variant_key.
// Hợp đồng: mỗi định danh (món, biến thể, người bán) giữ điểm thấp nhất trong ngày của riêng nó; không định danh nào mất điểm.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as api from '../lib/feed-price-history.mjs';

const seed = JSON.parse(await readFile(new URL('./fixtures/V2-334/price.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-11T05:00:00Z');
const at = hours => new Date(now - hours * 3600000).toISOString();
const record = (hours, extra = {}) => ({...seed, observed_at: at(hours), ...extra});
async function temp(fn) {
 const directory = await mkdtemp(join(tmpdir(), 'feed-identity-'));
 try { return await fn(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const read = async (directory, file) => (await readFile(join(directory, file), 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
async function seedStored(directory, extra) {
 // Ghi một điểm cũ trong cùng ngày Việt Nam, đúng định dạng tệp, nhưng định danh khác điểm sắp ghi.
 await api.appendFeedPriceHistory([record(2)], {directory, now});
 const [file] = await readdir(directory);
 const rows = await read(directory, file);
 assert.equal(rows.length, 1);
 const stored = {...rows[0], ...extra};
 await writeFile(join(directory, file), JSON.stringify(stored) + '\n');
 return {file, stored};
}

for (const [name, extra] of [['biến thể', {variant_key: 'tái bản cũ'}], ['người bán', {seller_key: 'shop-cu'}]]) {
 test(`cùng ngày, ${name} khác, giá bằng và mới hơn -> giữ cả hai chuỗi, không PRICE_HISTORY_SHRINK`, () => temp(async directory => {
  const {file, stored} = await seedStored(directory, extra);
  const fresh = record(1);
  assert.equal(await api.appendFeedPriceHistory([fresh], {directory, now}), 1);
  const rows = await read(directory, file);
  assert.equal(rows.length, 2);
  assert.ok(rows.some(row => row.variant_key === stored.variant_key && row.seller_key === stored.seller_key && row.observed_at === stored.observed_at));
  assert.ok(rows.some(row => row.observed_at === fresh.observed_at));
 }));
 test(`cùng ngày, ${name} khác, giá thấp hơn -> chuỗi cũ vẫn còn điểm của nó`, () => temp(async directory => {
  const {file, stored} = await seedStored(directory, extra);
  assert.equal(await api.appendFeedPriceHistory([record(1, {price: 1, sale_price: 1, price_vnd: 1})], {directory, now}), 1);
  const rows = await read(directory, file);
  assert.ok(rows.some(row => row.variant_key === stored.variant_key && row.seller_key === stored.seller_key && row.price_vnd === stored.price_vnd));
 }));
}

test('cùng định danh, cùng ngày, giá thấp hơn -> vẫn chỉ một điểm, giữ giá thấp (luật cũ không đổi)', () => temp(async directory => {
 await api.appendFeedPriceHistory([record(2)], {directory, now});
 const [file] = await readdir(directory);
 const before = await read(directory, file);
 await api.appendFeedPriceHistory([record(1)], {directory, now});
 const after = await read(directory, file);
 assert.equal(after.length, 1);
 assert.equal(after[0].price_vnd, before[0].price_vnd);
 assert.equal(after[0].observed_at, at(1));
}));
