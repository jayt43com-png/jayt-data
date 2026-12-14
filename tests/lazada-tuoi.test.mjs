// 13/12 M1: Lazada đứng giờ vì lượt quét bị treo và cầu nối tính món cũ là đủ kệ.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chon, LAZADA_TUOI_MS} from '../scripts/cau-noi-lazada-tiktok.mjs';
import {canQuet, lucDoGanNhat} from '../scripts/lazada-can-quet.mjs';
import {viTriBatDau} from '../scripts/lazada-catalog-cloud.mjs';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const NOW = Date.parse('2026-12-13T07:00:00Z'), gio = (h) => new Date(NOW - h * 3600e3).toISOString();
const deal = (i, h, pct = 40) => ({ids: ['lazada:' + i], platform: 'Lazada', domain: 'lazada.vn', name: 'Mon Lazada ' + i, category: null, priceVnd: 60000, listingPriceVnd: 100000, discountRate: pct, sourceUrl: 'https://www.lazada.vn/products/pdp-i' + i + '.html', image: 'https://lzd-img-global.slatic.net/a.jpg', sourceUpdatedAt: gio(h), docLuc: gio(h), extra: {}});
const cu = (n, h) => new Map([...Array(n)].map((_, i) => ['lazada:c' + i, {observed_at: gio(h), d: {id: 'lazada:c' + i, priceVnd: 1}}]));
test('ke 340 mon doc tu 10 gio truoc: mon vua doc duoc vao het, uu tien hon mon doc cu giam sau hon', async () => {
  const {dong, so} = await chon([...Array(85)].map((_, i) => deal(i, 0.1)).concat([...Array(250)].map((_, i) => deal('x' + i, 20, 80))), cu(340, 10), {now: NOW, target: 300, tuoiMs: LAZADA_TUOI_MS});
  assert.equal(dong.filter((d) => d.observed_at === gio(0.1)).length, 85); assert.ok(so.them <= 300);
  assert.ok(dong.every((d) => d.observed_at === gio(0.1) || d.observed_at === gio(20))); // giờ ghi = giờ đọc thật
});
test('ke con du 300 mon tuoi thi khong them mon moi', async () => {
  assert.equal((await chon([deal(1, 0.1)], cu(300, 2), {now: NOW, target: 300, tuoiMs: LAZADA_TUOI_MS})).so.them, 0);
});
test('nhip quet: con moi thi nghi, luot truoc khong doc duoc thi gio sau quet lai', () => {
  const c = (h) => ({records: [{observed_at: gio(30)}, {observed_at: gio(h)}]});
  assert.equal(canQuet(c(1), NOW).can, false); assert.equal(canQuet(c(2), NOW).can, true); assert.equal(canQuet(null, NOW).can, true);
  // NOW = 07h (giờ lẻ): lượt trước captcha hoặc không rõ thì chờ giờ chẵn
  for (const luotTruoc of ['failure', 'khong-ro']) { assert.equal(canQuet(c(5), NOW, {luotTruoc}).can, false); assert.equal(canQuet(c(5), NOW + 3600e3, {luotTruoc}).can, true); }
});

test('15/12: nghi 75 phut sau luot doc duoc; luot do captcha nghi du 2 gio ke ca khi luot ke la luot bo qua mau xanh', () => {
  const c = (phut) => ({records: [{observed_at: new Date(NOW - phut * 60000).toISOString()}]});
  assert.equal(canQuet(c(74), NOW).can, false); assert.equal(canQuet(c(76), NOW).can, true);
  const runs = (phut) => [{conclusion: 'success', created_at: gio(0.5)}, {conclusion: 'failure', created_at: new Date(NOW - phut * 60000).toISOString()}];
  assert.equal(canQuet(c(300), NOW, {lucDo: lucDoGanNhat(runs(119))}).can, false);
  assert.equal(canQuet(c(300), NOW, {lucDo: lucDoGanNhat(runs(121))}).can, true);
  assert.equal(lucDoGanNhat([{conclusion: 'success', created_at: gio(1)}]), 0);
});
test('15/12: luot sau doc tiep tu khoa luot truoc dung; tep cu hay sai thi xoay theo gio', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lz-xoay-')), f = join(dir, 'a.json');
  try {
    for (const [v, muon] of [[18, 18], [0, 0], [999, 0], ['3', 0]]) { await writeFile(f, JSON.stringify({next_query: v})); assert.equal(await viTriBatDau(f, 0), muon); }
    assert.equal(await viTriBatDau(join(dir, 'khong-co.json'), 3 * 3600e3), 3);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
