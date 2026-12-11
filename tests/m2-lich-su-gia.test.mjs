import test from 'node:test';
import assert from 'node:assert/strict';
import {tomTatLichSu, ganLichSu, dongLichSuMoi, RUN_LICH_SU} from '../lib/lich-su-gia.mjs';
import {soSanh, tuCuaTen, mauCuaTen, ganSoSan} from '../lib/so-san.mjs';

const NOW = Date.parse('2026-12-12T05:00:00Z');
const d = n => new Date(NOW - n * 86400000).toISOString();

test('duoi 7 ngay gia thi khong ghi (khong uoc)', () => {
  assert.equal(tomTatLichSu([{price_vnd: 100000, observed_at: d(6)}], 90000, NOW), null);
  assert.equal(tomTatLichSu([], 90000, NOW), null);
});

test('gia thap nhat 30 ngay kem ngay bat dau muc gia, gia tuan truoc, co', () => {
  const t = tomTatLichSu([{price_vnd: 64300, observed_at: d(40)}, {price_vnd: 47600, observed_at: d(20)}, {price_vnd: 64300, observed_at: d(11)}, {price_vnd: 41000, observed_at: d(3)}], 41000, NOW);
  assert.deepEqual(t, {gia_min_30n: 41000, gia_min_30n_ngay: new Date(NOW - 3 * 86400000 + 7 * 3600e3).toISOString().slice(0, 10), gia_tuan_truoc: 64300, so_ngay_lich_su: 40, gia_doi_30n: true, dang_thap_nhat_30n: true});
});

test('gia dang cao hon tuan truoc; muc thap da qua van la min', () => {
  const t = tomTatLichSu([{price_vnd: 100000, observed_at: d(25)}, {price_vnd: 80000, observed_at: d(15)}, {price_vnd: 120000, observed_at: d(2)}], 120000, NOW);
  assert.equal(t.gia_min_30n, 80000); assert.equal(t.gia_tuan_truoc, 80000);
  assert.equal(t.dang_cao_hon_tuan_truoc, true); assert.equal(t.dang_thap_nhat_30n, undefined);
});

test('gia ngoai cua so 30 ngay khong tinh vao min; gia dau cua so co tinh', () => {
  const t = tomTatLichSu([{price_vnd: 50000, observed_at: d(60)}, {price_vnd: 90000, observed_at: d(45)}, {price_vnd: 95000, observed_at: d(10)}], 95000, NOW);
  assert.equal(t.gia_min_30n, 90000);
});

test('gan vao dong deal theo domain|product_id, xoa truong cu khi het du lieu', () => {
  const rows = [{payload: JSON.stringify({id: 'tiki:tiki.vn:62_1', domain: 'tiki.vn', priceVnd: 41000, gia_min_30n: 1})}, {payload: JSON.stringify({id: 'tiki:tiki.vn:62_2', domain: 'tiki.vn', priceVnd: 5000, gia_min_30n: 1})}];
  const hist = new Map([['tiki.vn|62_1', {ds: [{price_vnd: 41000, observed_at: d(9)}]}]]);
  const r = ganLichSu(rows, hist, (dm, id) => `${dm}|${String(id).split(':').pop()}`, NOW);
  assert.equal(r.gan, 1);
  assert.equal(JSON.parse(r.rows[0].payload).so_ngay_lich_su, 9);
  assert.equal(JSON.parse(r.rows[1].payload).gia_min_30n, undefined);
});

test('ghi lich su Shopee/Lazada/TikTok chi khi gia doi; Tiki khong ghi (job rieng)', () => {
  const key = (dm, id) => `${dm}|${String(id).split(':').pop()}`;
  const rows = [
    {platform: 'Shopee', observed_at: d(0), payload: JSON.stringify({id: 'shopee:shopee.vn:1_2', domain: 'shopee.vn', priceVnd: 100, discountRate: 30})},
    {platform: 'Lazada', observed_at: d(0), payload: JSON.stringify({id: 'lazada:lazada.vn:9', domain: 'lazada.vn', priceVnd: 200})},
    {platform: 'Tiki', observed_at: d(0), payload: JSON.stringify({id: 'tiki:tiki.vn:62_1', domain: 'tiki.vn', priceVnd: 300})}];
  const hist = new Map([['lazada.vn|9', {ds: [{price_vnd: 200, observed_at: d(2)}]}]]);
  assert.deepEqual(dongLichSuMoi(rows, hist, key, 'P'), [['shopee.vn', '1_2', 100, 30, d(0), RUN_LICH_SU + 'P']]);
});

test('so san: giu dau tieng Viet khi so ten, can dung luong/mau', () => {
  assert.notDeepEqual(tuCuaTen('Cáp sạc Anker 1m A8011'), tuCuaTen('Cấp sạc Anker 1m A8011'));
  assert.deepEqual(mauCuaTen('Sữa tắm 535ml'), ['535ml']);
  const a = {id: 's1', platform: 'Shopee', name: '[Freeship] Sữa tắm Lifebuoy bảo vệ vượt trội 850g chính hãng', priceVnd: 150000, goPath: '/go/s1'};
  const b = {id: 'l1', platform: 'Lazada', name: 'Sữa tắm Lifebuoy bảo vệ vượt trội 850g', priceVnd: 135000, goPath: '/go/l1'};
  const c = {id: 'k1', platform: 'Tiki', name: 'Sữa tắm Lifebuoy bảo vệ vượt trội 500g', priceVnd: 90000};
  const r = soSanh([a, b, c]);
  assert.equal(r.soNhom, 1);
  assert.deepEqual(r.theoId.get('s1'), {so_san: [{san: 'Lazada', gia: 135000, goPath: '/go/l1', id: 'l1'}]});
  assert.deepEqual(r.theoId.get('l1'), {so_san: [{san: 'Shopee', gia: 150000, goPath: '/go/s1', id: 's1'}], re_nhat_trong_n: 2});
  assert.equal(r.theoId.has('k1'), false);
});

test('so san: khong ghep khi thieu dung luong, cung san, hoac chenh gia > 2 lan', () => {
  const x = (id, platform, name, priceVnd) => ({id, platform, name, priceVnd});
  assert.equal(soSanh([x('a', 'Shopee', 'Kính mát chống tia nam nữ thời trang', 1), x('b', 'Lazada', 'Kính mát chống tia nam nữ thời trang', 1)]).soNhom, 0);
  assert.equal(soSanh([x('a', 'Shopee', 'Mì sợi Jinmailang sợi tròn 500g', 50000), x('b', 'Shopee', 'Mì sợi Jinmailang sợi tròn 500g', 40000)]).soNhom, 0);
  assert.equal(soSanh([x('a', 'Shopee', 'Mì sợi Jinmailang sợi tròn 500g', 50000), x('b', 'Lazada', 'Mì sợi Jinmailang sợi tròn 500g', 23300)]).soNhom, 0);
  const g = ganSoSan([{payload: JSON.stringify(x('a', 'Shopee', 'Mì sợi Jinmailang sợi tròn 500g', 30000))}, {payload: JSON.stringify(x('b', 'Lazada', 'Mì sợi Jinmailang sợi tròn 500g', 25000))}]);
  assert.equal(g.gan, 2); assert.equal(JSON.parse(g.rows[1].payload).re_nhat_trong_n, 2);
});
