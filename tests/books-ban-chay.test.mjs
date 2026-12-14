// 15/12 M1 (TĐH S53): góc sách và kệ sách xếp theo lượt bán Tiki.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBooksCorner, NEED_BAN_CHAY, CAU_BAN_CHAY} from '../lib/books-inventory.mjs';
import {buildSnapshot, ganLuotBanSach} from '../scripts/build-snapshot.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {cornerInput, now} from './fixtures/V2-11062/books.mjs';

const chon = (rows, o = {}) => buildBooksCorner(rows, {now, action: row => '/go/snapshot-' + row.id, ...o});
const ban = (row, sold, rating = 4.8) => { row.popularity = {sold, rating, reviews: 9, category: 'x', source: 'TIKI_TOP_SELLER'}; return row; };
const gioDoc = (row, gio) => { const t = now - gio * 3600000, at = new Date(t).toISOString(); row.observed_at = row.confirmed_at = row.price_source.observed_at = at; row.expires_at = new Date(t + 72 * 3600000).toISOString(); return row; };
const rows = async () => (await cornerInput()).books.records.map(r => gioDoc(structuredClone(r), 2));

test('xep theo luot ban giam dan, khong giu cho theo nhu cau; sach khong co luot ban dung sau', async () => {
 const r = await rows(); ban(r[0], 150); ban(r[7], 9000); ban(r[13], 700);
 const out = chon(r);
 assert.deepEqual(out.slice(0, 3).map(b => b.popularity?.sold), [9000, 700, 150]);
 assert.ok(out.slice(3).every(b => !b.popularity)); assert.equal(out[0].popularity.rating, 4.8);
 assert.deepEqual(schemaErrors(out, schema.properties.books, schema), []);
});
test('gia doc trong 24 gio len truoc sach ban nhieu hon ma gia cu hon', async () => {
 const r = await rows(); gioDoc(ban(r[0], 9000), 25); gioDoc(ban(r[1], 200), 24);
 assert.deepEqual(chon(r.slice(0, 2)).map(b => b.popularity.sold), [200, 9000]);
});
test('sach ban chay ngoai 5 nhu cau: tu 100 luot ban thi vao voi cau rieng; 99 luot thi khong', async () => {
 const lam = (r, sold) => { r.editorial = {need: NEED_BAN_CHAY}; r.category = 'Văn học'; r.title = 'Sách Cây Cam Ngọt ' + sold; return ban(r, sold); };
 const r = await rows(), out = chon([lam(r[0], 100), lam(r[1], 99)]);
 assert.equal(out.length, 1); assert.deepEqual([out[0].need, out[0].read_when, out[0].popularity.sold], [NEED_BAN_CHAY, CAU_BAN_CHAY, 100]);
 assert.ok(copyGate(CAU_BAN_CHAY)); assert.deepEqual(schemaErrors(out, schema.properties.books, schema), []);
});
test('tran 48 cuon lay dung cuon ban nhieu nhat; trung ten thi giu ban ban nhieu hon', async () => {
 const source = await cornerInput([60, 8, 8, 8, 8]), r = source.books.records.map((x, i) => ban(gioDoc(structuredClone(x), 1), i + 1));
 const out = chon(r); assert.equal(out.length, 48); assert.equal(out[0].popularity.sold, r.length); assert.equal(out.at(-1).popularity.sold, r.length - 47);
 const a = ban(structuredClone(r[0]), 120), b = ban({...structuredClone(r[0]), id: 'ban-khac'}, 5000);
 assert.deepEqual(chon([a, b]).map(x => x.popularity.sold), [5000]);
});
test('ca goi: ke books xep cung thu tu luot ban voi goc sach', async () => {
 const source = await cornerInput(); source.books.records.forEach((x, i) => ban(x, (i * 37) % 101 + 100));
 const s = buildSnapshot(source, {now, allowFixtures: true}), ke = s.shelves.find(x => x.id === 'books').items;
 assert.ok(s.books.length >= 30); for (const ds of [s.books, ke]) { const v = ds.map(b => b.popularity.sold); assert.deepEqual(v, [...v].sort((a, b) => b - a)); }
 assert.equal(ke[0].id, s.books[0].id); assert.equal(ke[0].rank, 1);
});
test('sach trong ke deal: trung spid va ten moi gan luot ban', () => {
 const kho = [{spid: '55', title: 'Sách A', popularity: {sold: 300, rating: 4.7}}];
 const ke = [{id: 'deals', items: [{id: 'tiki:tiki.vn:62_55', title: 'Sách  A'}, {id: 'tiki:tiki.vn:62_55', title: 'Sách B'}, {id: 'lazada:lazada.vn:55', title: 'Sách A'}]}];
 assert.equal(ganLuotBanSach(ke, kho), 1); assert.deepEqual(ke[0].items.map(i => i.popularity?.sold), [300, undefined, undefined]);
 assert.equal(ganLuotBanSach(undefined, undefined), 0);
});
