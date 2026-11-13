import test from 'node:test';
import assert from 'node:assert/strict';
import {selectUnder50k, under50Ids} from '../lib/under50k.mjs';
import {under50Sample, now} from './fixtures/V2-313/under50k.mjs';

const input = await under50Sample();
const seed = input.catalog.records[0];
const select = rows => selectUnder50k(rows, {now, allowFixtures: true});
const candidate = {id: 'shopee:1', price: 10000};
const item = {id: candidate.id, status: 'AVAILABLE', goPath: '/go/example', priceVnd: candidate.price};
const shelf = items => [{id: 'deals', items}];

test('bản ghi mới nhất: nguồn hợp lệ -> chọn đúng giá', () => {
 const old = {...seed, observed_at: new Date(Date.parse(seed.observed_at ?? seed.observedAt) - 1000).toISOString(), stock: 0};
 const selected = select([old, seed]);
 assert.equal(selected.length, 1);
 assert.equal(selected[0].price, seed.salePrice);
});

test('bản ghi mới nhất: thiếu giờ trong nhóm -> loại cả nhóm', () => {
 assert.deepEqual(select([seed, {...seed, observed_at: null, observedAt: null}]), []);
});

test('bản ghi mới nhất: cùng giờ khác nội dung -> loại xung đột', () => {
 assert.deepEqual(select([seed, {...seed, stock: 0}]), []);
 assert.equal(select([seed, structuredClone(seed)]).length, 1);
});

test('bản ghi mới nhất: nhiều nhóm lỗi trước món hợp lệ -> vẫn chọn món sau', () => {
 const invalid = input.catalog.records.slice(1).map(row => ({...row, observed_at: null, observedAt: null}));
 assert.deepEqual(select([...invalid, seed]).map(row => row.price), [seed.salePrice]);
});

test('món hiển thị: có link và giá khớp -> trả đúng id', () => {
 assert.deepEqual(under50Ids([candidate], shelf([item]), 1), [candidate.id]);
});

test('món hiển thị: thiếu link, sai giá hoặc trạng thái -> loại', () => {
 for (const patch of [{goPath: null}, {priceVnd: 10001}, {status: 'EXPIRED'}]) {
  assert.deepEqual(under50Ids([candidate], shelf([{...item, ...patch}]), 1), []);
 }
 assert.deepEqual(under50Ids([candidate], [{id: 'other', items: [item]}], 1), []);
});

test('món hiển thị: đúng ngưỡng và dưới ngưỡng -> chỉ phát khi đủ', () => {
 assert.deepEqual(under50Ids([candidate], shelf([item]), 1), [candidate.id]);
 assert.deepEqual(under50Ids([candidate], shelf([item]), 2), []);
 assert.deepEqual(under50Ids([], shelf([]), 0), []);
});

test('món hiển thị: nhiều món không hợp lệ trước món hợp lệ -> giữ món hợp lệ', () => {
 const candidates = Array.from({length: 100}, (_, i) => ({id: `missing:${i}`, price: 1}));
 assert.deepEqual(under50Ids([...candidates, candidate], shelf([item]), 1), [candidate.id]);
});

test('ngưỡng mặc định: tám món hợp lệ trên kệ sách -> giữ đúng các id', () => {
 const candidates = Array.from({length: 8}, (_, i) => ({id: `tiki:${i}`, price: 10000 + i}));
 const items = candidates.map(row => ({id: row.id, status: 'AVAILABLE', goPath: '/go/example', priceVnd: row.price}));
 assert.deepEqual(under50Ids(candidates, [{id: 'books', items}]), candidates.map(row => row.id));
});

test('ngưỡng mặc định: một món thiếu link -> ẩn toàn bộ bảy món còn lại', () => {
 const candidates = Array.from({length: 8}, (_, i) => ({id: `tiki:${i}`, price: 10000 + i}));
 const items = candidates.map((row, i) => ({id: row.id, status: 'AVAILABLE', goPath: i ? '/go/example' : null, priceVnd: row.price}));
 assert.deepEqual(under50Ids(candidates, shelf(items)), []);
});

test('thứ tự: cùng mức tiết kiệm và giá -> sắp theo id', () => {
 const records = input.catalog.records.slice(0, 3).map(row => ({...row, salePrice: 10000, observedPrice: 10000,
  listingPrice: 20000, discountEvidence: {...row.discountEvidence, salePrice: 10000, observedPrice: 10000, listingPrice: 20000}}));
 const selected = select([...records].reverse());
 assert.equal(selected.length, records.length);
 assert.ok(selected.every(row => row.price === 10000 && row.savingVnd === 10000));
 assert.deepEqual(selected.map(row => row.id), selected.map(row => row.id).sort((a, b) => a.localeCompare(b)));
});

test('ngưỡng mặc định: nhiều ứng viên thiếu kệ trước tám món hợp lệ -> giữ tám món', () => {
 const candidates = Array.from({length: 8}, (_, i) => ({id: `tiki:${i}`, price: 10000 + i}));
 const items = candidates.map(row => ({id: row.id, status: 'AVAILABLE', goPath: '/go/example', priceVnd: row.price}));
 const missing = Array.from({length: 100}, (_, i) => ({id: `missing:${i}`, price: 1}));
 assert.deepEqual(under50Ids([...missing, ...candidates], shelf(items)), candidates.map(row => row.id));
});
