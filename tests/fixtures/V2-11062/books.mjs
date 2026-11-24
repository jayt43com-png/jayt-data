import {snapshotSample, now} from '../../../fixtures/site-snapshot.sample.mjs';
import {BOOK_NEEDS} from '../../../lib/books-inventory.mjs';
export {now};

// Offline source and redirect evidence are synthetic, never production evidence.
export async function cornerInput(counts = [6, 6, 6, 6, 6]) {
 const fixture = await snapshotSample(), seed = fixture.books.records[0];
 const titles = ['Tiết kiệm', 'Kỹ năng sống', 'Tâm hồn tích cực', 'Kinh doanh', 'Truyện cho bé'];
 const records = counts.flatMap((count, group) => Array.from({length: count}, (_, i) => ({
  ...structuredClone(seed), id: `TESTONLY-corner-${group}-${i}`, title: `${titles[group]} mãkiểm${group}v${i}`,
  bucket: 'books', category: BOOK_NEEDS[group], source: 'fixture', book: {author: 'Tác giả kiểm thử'},
  confirmed_at: seed.observed_at, price_source: {provider: 'fixture', observed_at: seed.observed_at}
 })));
 return {fixtureOnly: true, links: fixture.links, books: {records}};
}
