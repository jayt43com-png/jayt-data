import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {applyFixes, cleanPhrase, normalizeFixes, violationsOf} from '../lib/voucher-danang-copy-clean.mjs';

const real = JSON.parse((await readFile(new URL('../data/copy/danang-phrase-fixes.json', import.meta.url), 'utf8')).replace(/^﻿/, ''));
// Fixture-only entry (source is a fixture URL): proves the restoration path; the shipped table never invents this name.
const withBua = {...real, entries: [...real.entries, {raw: 'Bua No Nhau', fixed: 'Bữa No Nhau', source_url: 'https://example.test/fixture-source'}]};
const snap = (title, extra = {}) => ({shelves: [{id: 'danang-places', items: [{title, source: {label: 'www.openstreetmap.org'}, ...extra}]}], voucherHub: {segments: {under50k: [{scopeLabel: 'Mã của Shop: Test', terms: 'Giảm 20.000đ'}]}}});

test('restores a verified phrase: Bua No Nhau/Da Nang -> Bữa No Nhau/Đà Nẵng, source kept in the table', () => {
 const out = applyFixes(snap('Bua No Nhau/Da Nang'), withBua);
 assert.equal(out.snapshot.shelves[0].items[0].title, 'Bữa No Nhau/Đà Nẵng');
 assert.equal(out.report.fixed_count, 1); assert.deepEqual(out.report.fixed[0].rules, ['Da Nang', 'Bua No Nhau']);
 assert.equal(out.report.violation_count, 0);
});
test('shipped table: Da Nang is restored, but Bua No Nhau (no verified source) is NOT given invented diacritics and is reported', () => {
 const out = applyFixes(snap('Bua No Nhau'), real);
 assert.equal(out.snapshot.shelves[0].items[0].title, 'Bua No Nhau');
 assert.deepEqual(out.report.violations.map(v => v.code), ['NO_DIACRITIC_VI']);
 assert.deepEqual(out.report.pending, ['Bua No Nhau']);
 assert.equal(cleanPhrase('Cafe Da Nang', normalizeFixes(real)).text, 'Cafe Đà Nẵng');
});
test('valid English proper names stay untouched and raise no violation', () => {
 for (const name of ['Highlands Coffee', 'The Coffee House', 'Starbucks Da Nang']) assert.deepEqual(violationsOf(cleanPhrase(name, normalizeFixes(real)).text, normalizeFixes(real)), []);
 assert.equal(cleanPhrase('Highlands Coffee', normalizeFixes(real)).text, 'Highlands Coffee');
});
test('detects Vietnamese without diacritics, but accented Vietnamese and one-word names pass', () => {
 const fixes = normalizeFixes(real);
 assert.deepEqual(violationsOf('Quan an ngon Da Nang', fixes), ['NO_DIACRITIC_VI']);
 assert.deepEqual(violationsOf('Quán ăn ngon Đà Nẵng', fixes), []);
 assert.deepEqual(violationsOf('Katinat', fixes), []);
});
test('detects forbidden words (I9) and mojibake', () => {
 const fixes = normalizeFixes(real);
 assert.deepEqual(violationsOf('Nhận hoa hồng khi mua', fixes), ['FORBIDDEN_WORD:hoa hồng']);
 assert.deepEqual(violationsOf('Chưa có mã', fixes), ['FORBIDDEN_WORD:chưa có']);
 assert.ok(violationsOf('Quán Ä‘Ăn', fixes).includes('MOJIBAKE'));
 assert.ok(violationsOf('Giảm �', fixes).includes('MOJIBAKE'));
});
test('an entry without https source, or whose fixed form is a different word, is ignored', () => {
 const bad = normalizeFixes({entries: [{raw: 'Hue', fixed: 'Huế', source_url: 'http://x.test'}, {raw: 'Hue', fixed: 'Đà Nẵng', source_url: 'https://x.test'}, {raw: 'Hue', fixed: 'Huế', source_url: 'https://x.test'}]});
 assert.equal(bad.entries.length, 1); assert.equal(cleanPhrase('Hue', bad).text, 'Huế');
});
test('scope: only Da Nang and voucher blocks (shelves + voucherHub) are touched; input snapshot is not mutated; fields outside the text list are untouched', () => {
 const input = {shelves: [{id: 'deals', items: [{title: 'Da Nang Phone'}]}, {id: 'danang-places', items: [{title: 'Cafe Da Nang', goPath: '/go/x', source: {label: 'Da Nang'}}]}], voucherHub: {segments: {under50k: [{terms: 'Nhận hoa hồng'}]}}};
 const before = JSON.stringify(input), out = applyFixes(input, real);
 assert.equal(JSON.stringify(input), before);
 assert.equal(out.snapshot.shelves[0].items[0].title, 'Da Nang Phone');
 assert.equal(out.snapshot.shelves[1].items[0].title, 'Cafe Đà Nẵng'); assert.equal(out.snapshot.shelves[1].items[0].goPath, '/go/x'); assert.equal(out.snapshot.shelves[1].items[0].source.label, 'Đà Nẵng');
 assert.deepEqual(out.report.violations.map(v => v.code), ['FORBIDDEN_WORD:hoa hồng']);
});
test('report counts: strings fixed and strings still violating; second pass fixes nothing more', () => {
 const once = applyFixes(snap('Bua No Nhau/Da Nang'), withBua), twice = applyFixes(once.snapshot, withBua);
 assert.equal(twice.report.fixed_count, 0); assert.equal(twice.report.violation_count, 0); assert.ok(once.report.strings_checked >= 3);
});
