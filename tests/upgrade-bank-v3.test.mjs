import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {copyGate, viGate, toneGate, lengthGate} from '../lib/copy-gate.mjs';

const bank = JSON.parse(await readFile(new URL('../data/copy/upgrade-bank-v3.json', import.meta.url), 'utf8'));
const G = bank.groups;
const words = text => text.trim().split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
const slots = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
const sample = {title_short: 'Cáp sạc Baseus 20W', saving: '40.000đ', price: '199.000đ', price_original: '239.000đ', platform: 'Shopee', platform_b: 'Tiki',
 checked_time: '15:48', diff: '12.000đ', days: '14', code: 'TESONH', code_saving: '40.000đ', basket: '100K', n: '78', k: '2', max: '100.000đ',
 budget: '300K', total: '285.000đ', n1: 'Cáp sạc', n2: 'Chuột không dây', n3: 'Đế laptop', other: 'Tiki', other_n: '12', deal_n: '9', avg_diff: '18.000đ'};
const fill = text => text.replace(/\{(\w+)\}/g, (_, key) => sample[key]);
const everyLine = () => {
 const out = [];
 const take = (group, lines, limit) => lines.forEach(line => out.push({group, line, limit}));
 take('hero', G.hero.lines, G.hero.limitWords);
 take('heroReason', G.heroReason.lines, G.heroReason.limitWords);
 take('heroCode', G.heroCode.lines, G.heroCode.limitWords);
 take('codeLead.single', G.codeLead.single, G.codeLead.limitWords);
 take('codeLead.multi', G.codeLead.multi, G.codeLead.limitWords);
 take('budget.button', G.budget.button.lines, G.budget.button.limitWords);
 take('budget.buttonNames', G.budget.buttonNames.lines, G.budget.buttonNames.limitWords);
 take('budget.comboSub', G.budget.comboSub.lines, G.budget.comboSub.limitWords);
 take('evidence', G.evidence.lines, G.evidence.limitWords);
 take('chipEmpty.withOther', G.chipEmpty.withOther, 40);
 take('chipEmpty.withDeals', G.chipEmpty.withDeals, 40);
 return out;
};

test('V3 bank: every line is gated, filled text passes, fields declared, word limit kept', () => {
 const lines = everyLine();
 assert.ok(lines.length >= 30, 'lines: ' + lines.length);
 for (const {group, line, limit} of lines) {
  const where = group + ' ' + line.id + ': ' + line.text;
  assert.ok(copyGate(line.text) && viGate(fill(line.text)), where);
  assert.ok(toneGate(fill(line.text)) && copyGate(fill(line.text)), 'filled ' + where);
  assert.ok(words(fill(line.text)) <= limit, 'words ' + where);
  assert.ok(slots(line.text).every(slot => line.fields.includes(slot) && bank.fields.includes(slot)), 'fields ' + where);
  assert.ok(line.fields.every(field => slots(line.text).includes(field)), 'unused field ' + where);
  assert.ok(Array.isArray(line.requires) && line.requires.length > 0, 'requires ' + where);
 }
 assert.equal(new Set(lines.map(row => row.line.id)).size, lines.length, 'ids unique');
});

test('V3 bank: size per group (hero >= 4, reason >= 4, code >= 3, lead single/multi >= 3, evidence >= 5, empty >= 3)', () => {
 assert.ok(G.hero.lines.length >= 4 && G.heroReason.lines.length >= 4 && G.heroCode.lines.length >= 3);
 assert.ok(G.codeLead.single.length >= 3 && G.codeLead.multi.length >= 3);
 assert.ok(G.evidence.lines.length >= 5);
 assert.ok(G.chipEmpty.withOther.length + G.chipEmpty.withDeals.length >= 3);
});

test('V3 hero: the "most savings" claim needs the max-savings requirement; hero code line matches the agreed shape', () => {
 const claim = G.hero.lines.filter(line => /nhiều nhất/u.test(line.text));
 assert.ok(claim.length >= 1);
 for (const line of claim) assert.ok(line.requires.some(rule => /max\(/.test(rule)), line.id);
 assert.equal(fill(G.heroCode.lines[0].text), 'Có mã −40.000đ cho giỏ 100K.');
});

test('V3 time chips: 4 slots cover 05-24h without overlap, text matches the agreed labels, slots map to Da Nang rhythm keys', async () => {
 const chips = G.timeChips.slots;
 assert.deepEqual(chips.map(slot => slot.text), ['Sáng nay ăn gì', 'Trưa nay ăn gì', 'Chiều cà phê đâu', 'Tối nay ăn gì']);
 let at = 5;
 for (const slot of chips) { assert.equal(slot.from, at, slot.slot); assert.ok(slot.to > slot.from); at = slot.to; }
 assert.equal(at, 24);
 for (const slot of chips) assert.ok(copyGate(slot.text) && viGate(slot.text) && words(slot.text) <= G.timeChips.limitWords, slot.text);
 const rhythm = JSON.parse(await readFile(new URL('../data/copy/danang-rhythm.json', import.meta.url), 'utf8'));
 for (const slot of chips) for (const key of slot.danangSlots) assert.ok(Array.isArray(rhythm.rhythms[key]), 'danang slot ' + key);
 assert.equal(G.timeChips.target, 'danang');
});

test('V3 code lead: single-platform form matches the agreed sentence and the banned header never appears anywhere', () => {
 assert.equal(fill(G.codeLead.single[0].text), 'Hôm nay Shopee có 78 mã; lời nhất bớt 100.000đ.');
 const raw = JSON.stringify(G);
 for (const banned of bank.banned) assert.ok(!raw.includes(banned), 'banned text present: ' + banned);
 assert.ok(!/hoa\s*hồng|affiliate|commission/iu.test(raw));
});

test('V3 budget: button names <= 3 words per item, combo titles carry the three themes, titles pass gates', () => {
 for (const row of [{n1: 'Cáp sạc', n2: 'Chuột không dây', n3: 'Đế laptop'}]) for (const name of Object.values(row)) assert.ok(words(name) <= G.budget.buttonNames.maxWordsPerName);
 assert.deepEqual(G.budget.comboThemes.map(row => row.theme), ['ban-hoc', 'di-tap', 'sach-ca-phe']);
 for (const row of G.budget.comboThemes) {
  assert.ok(copyGate(fill(row.title)) && viGate(fill(row.title)) && words(fill(row.title)) <= row.limitWords, row.title);
  assert.ok(row.requires.length > 0);
 }
 assert.ok(words(G.budget.comboSub.saveAll.text) <= G.budget.comboSub.saveAll.limitWords && copyGate(G.budget.comboSub.saveAll.text));
});

test('V3 evidence: each label needs a real field; 30-day text needs a 30-day window, shorter window uses the real day count', () => {
 for (const line of G.evidence.lines) assert.ok(line.requires.length >= 1 && lengthGate(fill(line.text), 'card.evidence'), line.id);
 const fixed = G.evidence.lines.find(line => line.text === 'Thấp nhất 30 ngày');
 assert.ok(fixed.requires.includes('price_min_30d.window_days>=30') && fixed.requires.includes('price_min_30d.point_count>=7'));
 const short = G.evidence.lines.find(line => line.fields.includes('days'));
 assert.ok(short.requires.some(rule => /window_days<30/.test(rule)));
});

test('V3 empty chip states: at most two sentences, each carries a way forward, none states a fault of JayT', () => {
 for (const line of [...G.chipEmpty.withOther, ...G.chipEmpty.withDeals]) {
  const sentences = fill(line.text).replace(/(?<=\d)\.(?=\d)/gu, '').split(/[.!?…]+/u).filter(part => /[\p{L}\p{N}]/u.test(part)).length;
  assert.ok(sentences <= 2, line.id);
  assert.ok(/(Xem|Mở|có) /u.test(line.text), 'way forward: ' + line.id);
  assert.ok(!/lỗi|không tải|hạn chế|thiếu dữ liệu/iu.test(line.text), line.id);
 }
});
