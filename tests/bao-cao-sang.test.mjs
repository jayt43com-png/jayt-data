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

test('đủ nguồn: ≤ 15 dòng, đủ 4 mục, số đúng, không chữ cấm', () => {
  const t = lapBaoCao(v);
  const L = t.split('\n');
  assert.ok(L.length <= 15);
  assert.match(t, /CHƯA ĐẠT \(hụt: ma-moi-san-10\)/);
  assert.match(t, /Lượt bấm mua hôm qua 11\/12: 5 — Shopee 3 · Tiki 2/);
  assert.match(t, /deals 3 · không gắn khối 2/);
  assert.match(t, /1\/2 nhóm đạt; chưa đạt: sach/);
  assert.match(t, /2 workflow đỏ trong 24 giờ: A/);
  assert.match(t, /Tuổi deal: Shopee 15 phút/);
  assert.match(t, /Tuổi mã: .*Tiki 3 giờ/);
  assert.doesNotMatch(t, /hoa hồng/i);
});

test('thiếu nguồn: ghi "chưa có số", không bịa', () => {
  const t = lapBaoCao({now, khachThay: null, bam: null, nhom: null, kvTuoi: null, doDo: null});
  assert.equal((t.match(/chưa có số/g) || []).length, 6);
  assert.doesNotMatch(t, /\d+ workflow đỏ/);
});

test('0 lượt bấm: nói rõ bộ đếm chưa ghi', () => {
  assert.match(lapBaoCao({...v, bam: []}), /: 0 \(bộ đếm chưa ghi/);
});
void day;
