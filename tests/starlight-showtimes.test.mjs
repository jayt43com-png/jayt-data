import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStarlightFilms, parseStarlightDates, parseStarlightTimes, readStarlightDay} from '../lib/starlight-showtimes.mjs';

const box = (name, rows) => '<div class="select-box__current">' + rows.map(([id, value]) => `<div class="select-box__value"><input class="select-box__input" type="radio" id="${id}" value="${value}" name="${name}" checked="checked" /><p>${value}</p></div>`).join('') + `<div class="select-box__value"><input class="select-box__input" type="radio" id="t0" value="0" name="${name}" checked="checked" /></div></div>`;

test('phim: tach ten + nhan tuoi, bo dong 0 va dong khong ten', () => {
 const films = parseStarlightFilms(box('inputFilm', [['a1', 'TRẠI GIAM HẠNH PH&#218;C (T16)'], ['a2', 'HEXE: THẾ GIỚI PH&#201;P THUẬT (LT) (P)'], ['a3', 'PHIM KHÔNG NHÃN'], ['', 'KHONG ID']]));
 assert.deepEqual(films, [{id: 'a1', title: 'TRẠI GIAM HẠNH PHÚC', rating: 'T16'}, {id: 'a2', title: 'HEXE: THẾ GIỚI PHÉP THUẬT (LT)', rating: 'P'}, {id: 'a3', title: 'PHIM KHÔNG NHÃN', rating: null}]);
});

test('ngay dd/mm/yyyy -> yyyy-mm-dd; sai dang thi bo', () => {
 assert.deepEqual(parseStarlightDates(box('inputDate', [['10/12/2026', '10/12/2026'], ['x', '2026-12-11'], ['11/12/2026', '11/12/2026']])),
  [{param: '10/12/2026', date: '2026-12-10'}, {param: '11/12/2026', date: '2026-12-11'}]);
});

test('gio chi nhan HH:MM', () => {
 assert.deepEqual(parseStarlightTimes(box('inputTime', [['g1', '21:40'], ['g2', 'sap chieu'], ['g3', '09:15']])), ['21:40', '09:15']);
});

test('khong doc duoc danh sach phim thi bao loi, khong ghi rap rong', async () => {
 await assert.rejects(() => readStarlightDay(async () => '<html>System Busy</html>', '2026-12-10', {now: Date.now()}), /STARLIGHT_NO_FILMS/);
});

test('doc 1 ngay: chi suat chua chieu, xep gio, bo phim khong co ngay do', async () => {
 const pages = {
  '/Home/GetFilm?id=2': box('inputFilm', [['f1', 'PHIM A (T13)'], ['f2', 'PHIM B (P)']]),
  '/Home/GetDate/?server_id=2&id=f1': box('inputDate', [['10/12/2026', '10/12/2026']]),
  '/Home/GetDate/?server_id=2&id=f2': box('inputDate', [['11/12/2026', '11/12/2026']]),
  '/Home/GetTime/?server_id=2&id=f1&date=10%2F12%2F2026': box('inputTime', [['s1', '21:40'], ['s2', '10:00'], ['s3', '19:30']])
 };
 const now = Date.parse('2026-12-10T12:00:00Z'); // 19:00 giờ Việt Nam
 const movies = await readStarlightDay(async p => { if (!(p in pages)) throw Error('404 ' + p); return pages[p]; }, '2026-12-10', {now});
 assert.equal(movies.length, 1);
 assert.equal(movies[0].title, 'PHIM A');
 assert.deepEqual(movies[0].slots.map(s => s.time), ['19:30', '21:40']);
});
