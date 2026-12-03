import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

// 03/12 Chủ tịch: kệ sách phải hiện tiền bớt thật từ giá gốc Tiki của chính dòng đó.
async function oneBook(patch) {
 const fixture = await snapshotSample(), seed = fixture.books.records[0];
 return {fixtureOnly: true, links: fixture.links, books: {records: [{...structuredClone(seed), id: 'TESTONLY-book-sv', title: 'Sách thử bớt', subType: 'sách', source: 'fixture', ...patch}]}};
}
const book = snapshot => snapshot.shelves.find(shelf => shelf.id === 'books').items[0];
// cuốn không có tiền bớt có thể bị kệ loại; nếu còn thì không được mang tiền bớt.
const noSaving = item => assert.ok(!item || item.saving_vnd === undefined);

test('sách có giá gốc Tiki cao hơn giá bán -> price_original + saving_vnd đúng', async () => {
 const input = await oneBook({price_vnd: 131000, listing_price_vnd: 218000});
 const item = book(buildSnapshot(input, {now, allowFixtures: true}));
 assert.equal(item.priceVnd, 131000);
 assert.equal(item.price_original, 218000);
 assert.equal(item.saving_vnd, 87000);
});

test('giá gốc bằng giá bán -> không có tiền bớt', async () => {
 const input = await oneBook({price_vnd: 131000, listing_price_vnd: 131000});
 const item = book(buildSnapshot(input, {now, allowFixtures: true}));
 noSaving(item);
});

test('thiếu giá gốc -> không bịa tiền bớt', async () => {
 const input = await oneBook({price_vnd: 131000, listing_price_vnd: undefined});
 const item = book(buildSnapshot(input, {now, allowFixtures: true}));
 noSaving(item);
});
