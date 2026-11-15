import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {copyGate, viGate, toneGate} from '../lib/copy-gate.mjs';

const bank = JSON.parse(await readFile(new URL('../data/copy/card-pdp-bank-v3.json', import.meta.url), 'utf8'));
const groups = Object.entries(bank.groups);
const words = text => text.trim().split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
const slots = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
const sample = {saving: '40.000đ', price: '199.000đ', price_original: '239.000đ', platform: 'Lazada', platform_a: 'Shopee', platform_b: 'Tiki',
 price_a: '189.000đ', price_b: '199.000đ', checked_time: '15:48', diff: '12.000đ', days: '14', code: 'TESONH', code_saving: '40.000đ',
 final_price: '159.000đ', rating: '4,8', review_count: '159', sold: '1.200', freeship_cap: '30.000đ', min: '185.000đ', max: '230.000đ',
 min_spend: '150.000đ', shop: 'Baseus', similar_n: '3', new_price: '170.000đ', old_price: '199.000đ'};
const fill = text => text.replace(/\{(\w+)\}/g, (_, key) => sample[key]);
const lines = groups.flatMap(([name, group]) => group.lines.map(line => ({name, group, line})));

test('card/PDP v3: every line passes copyGate, viGate, toneGate, word limit, declared fields and has a data requirement', () => {
 assert.ok(lines.length >= 50, 'lines: ' + lines.length);
 for (const {name, group, line} of lines) {
  const where = name + ' ' + line.id + ': ' + line.text;
  assert.ok(copyGate(line.text) && viGate(fill(line.text)), where);
  assert.ok(toneGate(fill(line.text)) && copyGate(fill(line.text)), 'filled ' + where);
  assert.ok(words(fill(line.text)) <= group.limitWords, 'words ' + where);
  assert.ok(slots(line.text).every(slot => line.fields.includes(slot) && bank.fields.includes(slot)), 'fields ' + where);
  assert.ok(line.fields.every(field => slots(line.text).includes(field)), 'unused field ' + where);
  assert.ok(Array.isArray(line.requires) && line.requires.length > 0, 'requires ' + where);
 }
 assert.equal(new Set(lines.map(row => row.line.id)).size, lines.length, 'ids unique');
});

test('card/PDP v3: no commission talk, no fake urgency or stock, no percent, no legacy tails', () => {
 const raw = JSON.stringify(bank.groups);
 for (const banned of bank.banned) assert.ok(!raw.toLowerCase().includes(banned.toLowerCase()), 'banned present: ' + banned);
 assert.ok(!/affiliate|commission|%|tồn kho|nhanh tay|mua ngay/iu.test(raw));
 for (const {line} of lines) assert.doesNotMatch(line.text, /\d/u, 'no number written into a template: ' + line.text);
});

test('card/PDP v3: five platforms are equal citizens (price lines use a platform slot, never a platform name)', () => {
 for (const {name, line} of lines) assert.doesNotMatch(line.text, /Shopee|Lazada|Tiki|TikTok|CellphoneS/u, name + ' ' + line.id);
});

test('card/PDP v3: evidence needing history requires >= 7 points; shown check time requires <= 3 hours; sold/rating need real source', () => {
 for (const {line} of lines) {
  if (line.fields.includes('checked_time')) assert.ok(line.requires.some(rule => /<=3h/.test(rule)), line.id);
  if (/tuần trước|ngày qua/u.test(line.text)) assert.ok(line.requires.some(rule => />=7/.test(rule)), line.id);
  if (line.fields.includes('sold')) assert.ok(line.requires.some(rule => /real/.test(rule)), line.id);
  if (line.fields.includes('rating')) assert.ok(line.requires.some(rule => /rating/.test(rule)), line.id);
 }
});

test('card/PDP v3: coverage - card has saving, source, chip, meta, buttons; PDP has headings, compare, single-price, note, series, similar, rating, trust, buy bar, expired', () => {
 const need = ['cardSaving', 'cardSource', 'cardCouponChip', 'cardMeta', 'cardButtons', 'cardChanged', 'pdpHeadings', 'pdpPriceCompare', 'pdpSinglePrice', 'pdpNote', 'pdpSeries', 'pdpSimilar', 'pdpRating', 'pdpTrust', 'pdpBuyBar', 'pdpExpired'];
 for (const key of need) assert.ok(bank.groups[key]?.lines?.length >= 2 || key === 'pdpHeadings', key);
 assert.equal(bank.groups.pdpHeadings.lines.length, 6);
 assert.ok(bank.groups.pdpSinglePrice.lines.every(line => !/sẽ so|sắp|sớm/iu.test(line.text)), 'no empty promise');
});
