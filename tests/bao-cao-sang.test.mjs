import test from 'node:test';
import assert from 'node:assert/strict';
import {lapBaoCao} from '../scripts/bao-cao-sang.mjs';

const now = Date.parse('2026-12-12T01:15:00Z');
const day = '2026-12-11';
const v = {
  now,
  khachThay: {verdict: 'FAIL', failed: ['ma-moi-san-10'], at: '2026-12-12T01:09:00Z', so: {deal: {Shopee: 200, Lazada: 111, TikTok: 40, Tiki: 242, CellphoneS: 207}, dealSau30: {Shopee: 95}, ma: {Shopee: 148}, quan: 30}},
  bam: [{kind: 'snap:deals', platform: 'shopee', clicks: 3}, {kind: 'snap', platform: 'Tiki', clicks: 2}],
  nhom: {gate: {sach: {dat: false}, 'an-vat-do-uong': {dat: true}}},
  kvTuoi: [{key: 'deals:shopee', generated_at: '2026-12-12T01:00:00Z'}, {key: 'ma:tiki', generated_at: '2026-12-11T22:15:00Z'}],
  doDo: [{name: 'A'}, {name: 'A'}]
};

test('Ä‘á»§ nguá»“n: â‰¤ 15 dĂ²ng, Ä‘á»§ 4 má»¥c, sá»‘ Ä‘Ăºng, khĂ´ng chá»¯ cáº¥m', () => {
  const t = lapBaoCao(v);
  const L = t.split('\n');
  assert.ok(L.length <= 15);
  assert.match(t, /CHÆ¯A Äáº T \(há»¥t: ma-moi-san-10\)/);
  assert.match(t, /LÆ°á»£t báº¥m mua hĂ´m qua 11\/12: 5 â€” Shopee 3 Â· Tiki 2/);
  assert.match(t, /deals 3 Â· khĂ´ng gáº¯n khá»‘i 2/);
  assert.match(t, /1\/2 nhĂ³m Ä‘áº¡t; chÆ°a Ä‘áº¡t: sach/);
  assert.match(t, /2 workflow Ä‘á» trong 24 giá»: A/);
  assert.match(t, /Tuá»•i deal: Shopee 15 phĂºt/);
  assert.match(t, /Tuá»•i mĂ£: .*Tiki 3 giá»/);
  assert.doesNotMatch(t, /hoa há»“ng/i);
});

test('thiáº¿u nguá»“n: ghi "chÆ°a cĂ³ sá»‘", khĂ´ng bá»‹a', () => {
  const t = lapBaoCao({now, khachThay: null, bam: null, nhom: null, kvTuoi: null, doDo: null});
  assert.equal((t.match(/chÆ°a cĂ³ sá»‘/g) || []).length, 6);
  assert.doesNotMatch(t, /\d+ workflow Ä‘á»/);
});

test('0 lÆ°á»£t báº¥m: nĂ³i rĂµ bá»™ Ä‘áº¿m chÆ°a ghi', () => {
  assert.match(lapBaoCao({...v, bam: []}), /: 0 \(bá»™ Ä‘áº¿m chÆ°a ghi/);
});
void day;
