import {TIKI_COLUMNS} from '../lib/importers/tiki-csv-stream.mjs';
import {BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {mkdir, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {resolve, relative, isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Synthetic test data only. Same eight columns as tiki.vn.csv; book attributes
// use the HTML description/API specification shapes already present in the feed.
export const fixtureNow = '2026-11-08T03:00:00Z';
export const fixtureObserved = '2026-11-08T02:00:00Z';
const quote = value => /[",\r\n]/.test(String(value)) ? '"' + String(value).replaceAll('"', '""') + '"' : String(value);
export const csvRecord = cells => cells.map(quote).join(',');
export const fixtureSku = i => String(900000 + i);
export function fixtureIsbn(i) {
 if (i === 0) return '0-306-40615-2';
 const prefix = '9780000' + String(i).padStart(5, '0');
 return prefix + (10 - [...prefix].reduce((sum, c, index) => sum + Number(c) * (index % 2 ? 3 : 1), 0) % 10) % 10;
}

export function fixtureBookRow(i) {
 const sku = fixtureSku(i), title = 'Sách mẫu kiểm thử ' + i + (i === 5 ? ', "có dấu"\nvà xuống dòng' : '');
 const url = 'https://tiki.vn/sach-mau-p' + sku + '.html?spid=' + sku;
 const book = i < 90;
 const isbn = i >= 70 && i < 80 ? '9780000000000' : fixtureIsbn(i);
 const desc = '<table>' + [['ISBN', isbn], ['Tác giả', 'Tác giả mẫu kiểm thử'], ['Nhà xuất bản', 'NXB mẫu kiểm thử'],
  ['Số trang', '120'], ['Loại bìa', 'Bìa mềm']].map(([key, value]) => '<tr><td>' + key + '</td><td>' + value + '</td></tr>').join('') + '</table>';
 return [sku, title, url, '100000', i >= 60 && i < 70 ? '81000' : '80000',
  'https://vcdn.tikicdn.com/fixture-only/book-' + i + '.jpg', desc,
  book ? 'Nhà Sách Tiki &gt; Sách tiếng Việt &gt; ' + (i % 5 === 4 ? 'Sách thiếu nhi' : BOOK_NEEDS[i % 5]) : 'Văn phòng phẩm'];
}

export function* tikiBooksCsv() {
 yield csvRecord(TIKI_COLUMNS) + '\n';
 for (let i = 0; i < 2000; i++) yield csvRecord(fixtureBookRow(i)) + '\n';
}

export function tikiBooksBundle() {
 const responses = {}, affiliates = {}, blurbs = {};
 for (let i = 0; i < 90; i++) {
  const row = fixtureBookRow(i), sku = row[0];
  affiliates[sku] = 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent(row[2]);
  const body = {id: Number(sku), name: row[1], price: i === 1 ? 81000 : 80000, original_price: 100000,
   inventory_status: i === 0 ? 'out_of_stock' : 'available',
   current_seller: {name: 'Nhà bán mẫu kiểm thử', product_id: i === 2 ? 1 : Number(sku), price: i === 1 ? 81000 : 80000},
   authors: i >= 80 ? [] : [{name: 'Tác giả mẫu kiểm thử'}], images: [{base_url: row[5]}],
   specifications: [{name: 'Thông tin', attributes: [
    {code: 'isbn13', name: 'ISBN', value: i === 3 ? '9780000000000' : fixtureIsbn(i)},
    {code: 'publisher_vn', name: 'Nhà xuất bản', value: 'NXB mẫu kiểm thử'},
    {code: 'number_of_page', name: 'Số trang', value: '120'}, {code: 'book_cover', name: 'Loại bìa', value: 'Bìa mềm'}]}]};
  responses['https://tiki.vn/api/v2/products/' + sku + '?spid=' + sku] = {
   status: i === 4 ? 500 : 200, headers: {'content-type': 'application/json'}, observed_at: fixtureObserved, body};
 }
 blurbs[fixtureSku(5)] = {approved: true, text: 'Đọc khi bạn… muốn tập quản lý tiền.'};
 blurbs[fixtureSku(6)] = {approved: false, text: 'Đọc khi bạn… CHƯA DUYỆT.'};
 blurbs[fixtureSku(7)] = {approved: 'true', text: 'Đọc khi bạn… CỜ KHÔNG HỢP LỆ.'};
 return {fixtureOnly: true, now: fixtureNow, csvFile: 'tiki-books-2000.csv', responses, affiliates, curated: {}, blurbs};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 if (process.argv.length !== 4 || process.argv[2] !== '--out-dir') throw Error('FIXTURE_OUTPUT_REQUIRED');
 const folder = resolve(process.argv[3]), location = relative(process.cwd(), folder);
 if (location.startsWith('..') || isAbsolute(location)) throw Error('FIXTURE_OUTPUT_OUTSIDE_REPO');
 await mkdir(folder, {recursive: true});
 await pipeline(Readable.from(tikiBooksCsv()), createWriteStream(join(folder, 'tiki-books-2000.csv')));
 await writeFile(join(folder, 'tiki-books-api.json'), JSON.stringify(tikiBooksBundle(), null, 1) + '\n');
 process.stdout.write('FIXTURE_ONLY: 2000 CSV records; no real catalog data\n');
}
