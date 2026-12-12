import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {docNhuCau, dungNhuCau, chonTuQuet} from '../lib/nhu-cau-mon.mjs';
import {layTheoNhuCau, chay, RA} from '../scripts/nhu-cau-mon-job.mjs';
import {appendHistoryCandidates} from '../scripts/cloud-feed-jobs.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now as mauNow} from '../fixtures/site-snapshot.sample.mjs';

const now = Date.parse('2026-12-12T10:00:00Z'), gio = h => new Date(now - h * 3600000).toISOString();
const doc = them => ({schema: 'jayt-nhu-cau-mon-v1', nhu_cau: [{id: 'toeic-duoi-150k', san: 'tiki.vn', bat_buoc: ['sach'], mot_trong: ['toeic'], gia_toi_da_vnd: 150000, suat: 24}, ...(them ?? [])]});
const [toeic] = docNhuCau(doc());
const mon = (so, name, gia, goc = gia * 2) => ({domain: 'tiki.vn', product_id: '62_' + so, name, price_original: goc, price_vnd: gia, pct: Math.round((goc - gia) * 100 / goc),
 image: `https://salt.tikicdn.com/ts/tmp/a1/${so}.jpg`, url: `https://tiki.vn/sach-p${so}9.html?spid=${so}`,
 aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(`https://tiki.vn/sach-p${so}9.html?spid=${so}`), cate: '', update_time: '12-12-2026T06:19:33'});
const khoi = (items, {k = 0, at = gio(2), ten} = {}) => ({ten: ten ?? `tiki.vn-b${k}.json`, doc: {domain: 'tiki.vn', at, items}});
// Máy chủ giả: gia[so] = giá đang bán, 'het' = hết hàng, số HTTP khi là chuỗi 'HTTP_xxx'.
const tiki = gia => async url => {
 const so = new URL(url).searchParams.get('spid'), g = gia[so];
 if (/^HTTP_/.test(g)) return new Response('', {status: Number(g.slice(5))});
 return new Response(JSON.stringify({id: Number(so + '9'), price: g === 'het' ? 50000 : g, inventory_status: g === 'het' ? 'out_of_stock' : 'available',
  current_seller: {product_id: Number(so), price: g === 'het' ? 50000 : g}}), {headers: {'content-type': 'application/json', date: new Date(now).toUTCString()}});
};

test('khớp nhu cầu: đúng tên không dấu hay có dấu, đúng trần giá', () => {
 assert.ok(dungNhuCau({name: 'Sách Tomato TOEIC Compact', price_vnd: 150000}, toeic));
 assert.ok(!dungNhuCau({name: 'Sách Tomato TOEIC Compact', price_vnd: 150001}, toeic));
 assert.ok(!dungNhuCau({name: 'Sách Tự học IELTS', price_vnd: 90000}, toeic));
 assert.ok(!dungNhuCau({name: 'Khóa học TOEIC online', price_vnd: 90000}, toeic));
 assert.ok(!dungNhuCau({name: 'Sách Photoeica', price_vnd: 90000}, toeic));
});
test('cấu hình sai thì báo lỗi, không chạy im lặng', () => {
 for (const sai of [{san: 'lazada.vn'}, {suat: 31}, {gia_toi_da_vnd: '150000'}, {mot_trong: []}, {id: 'toeic-duoi-150k'}])
  assert.throws(() => docNhuCau(doc([{id: 'ielts', san: 'tiki.vn', mot_trong: ['ielts'], gia_toi_da_vnd: 200000, suat: 5, ...sai}])), /NHU_CAU_SAI/);
});
test('chỉ nhận khối máy trên mây quét, trong 24 giờ; trùng mã lấy lượt quét mới', () => {
 const a = mon('1001', 'Sách TOEIC A', 90000), moi = mon('1001', 'Sách TOEIC A', 80000);
 const kq = chonTuQuet([khoi([a], {at: gio(5)}), khoi([moi], {k: 1, at: gio(1)}), khoi([mon('1002', 'Sách TOEIC cũ', 70000)], {k: 2, at: gio(25)}),
  khoi([mon('1003', 'Sách TOEIC máy nhà', 60000)], {ten: 'tiki.vn.json'})], toeic, {now});
 assert.deepEqual(kq.mon.map(x => [x.product_id, x.price_vnd]), [['62_1001', 80000]]);
 assert.deepEqual(kq.boKhoi, ['tiki.vn-b2.json']);
});
test('đi đúng bước kiểm: sai giá, hết hàng, link lạ thì bỏ; nhu cầu thêm bằng cấu hình chạy ngay', async () => {
 const la = {...mon('1005', 'Sách TOEIC link lạ', 90000), aff_link: 'https://vidu.vn/x'};
 const nhuCau = docNhuCau(doc([{id: 'ielts-duoi-200k', san: 'tiki.vn', mot_trong: ['ielts'], gia_toi_da_vnd: 200000, suat: 1}]));
 const {records, bao} = await layTheoNhuCau({nhuCau, now, khoi: [khoi([mon('1001', 'Sách TOEIC tốt', 90000), mon('1002', 'Sách TOEIC sai giá', 90000), mon('1003', 'Sách TOEIC hết hàng', 90000), la,
  mon('1006', 'Sách IELTS một', 120000), mon('1007', 'Sách IELTS hai', 130000)])], fetchImpl: tiki({1001: 90000, 1002: 120000, 1003: 'het', 1006: 120000, 1007: 130000})});
 assert.deepEqual(records.map(r => [r.id, r.platform, r.nhu_cau, r.price_vnd]), [['tiki.vn:62_1001', 'tiki', 'toeic-duoi-150k', 90000], ['tiki.vn:62_1006', 'tiki', 'ielts-duoi-200k', 120000]]);
 assert.equal(bao[0].truot.TIKI_PRICE_MISMATCH, 1); assert.equal(bao[0].truot.OUT_OF_STOCK, 1); assert.equal(bao[0].truot.AFFILIATE_LINK_INVALID, 1);
 assert.equal(bao[1].vuot_suat, 1);
});
test('sàn không trả lời: giữ bản đã kiểm với giờ cũ, không làm mới giờ; quá 24 giờ hoặc sai giá thì bỏ', async () => {
 const items = ['1001', '1002', '1003'].map(s => mon(s, 'Sách TOEIC ' + s, 90000)), k = [khoi(items)];
 const {records: goc} = await layTheoNhuCau({nhuCau: [toeic], khoi: k, now, fetchImpl: tiki({1001: 90000, 1002: 90000, 1003: 90000})});
 const cu = goc.map(r => ({...r, observed_at: r.product_id === '62_1002' ? gio(25) : gio(3)}));
 const {records} = await layTheoNhuCau({nhuCau: [toeic], khoi: k, cu, now, fetchImpl: tiki({1001: 'HTTP_503', 1002: 'HTTP_503', 1003: 'het'})});
 assert.deepEqual(records.map(r => [r.product_id, r.observed_at]), [['62_1001', gio(3)]]);
});
test('0 món thì HELD và không ghi đè tệp cũ', async t => {
 const root = await mkdtemp(join(tmpdir(), 'nhucau-')); t.after(() => rm(root, {recursive: true, force: true}));
 for (const d of ['config', 'state/out', 'quet']) await mkdir(join(root, d), {recursive: true});
 await writeFile(join(root, 'config/nhu-cau-mon.json'), JSON.stringify(doc()));
 await writeFile(join(root, RA), '{"records":[]}');
 await writeFile(join(root, 'quet/tiki.vn-b0.json'), JSON.stringify(khoi([mon('1001', 'Sách TOEIC', 90000)]).doc));
 const kq = await chay({root, now, execute: true, scanDir: join(root, 'quet'), fetchImpl: tiki({1001: 'het'})});
 assert.equal(kq.status, 'HELD'); assert.equal(kq.reason, 'NHU_CAU_0_MON');
 assert.equal(await readFile(join(root, RA), 'utf8'), '{"records":[]}');
 const dat = await chay({root, now, execute: true, scanDir: join(root, 'quet'), fetchImpl: tiki({1001: 90000})});
 assert.equal(dat.records, 1); assert.equal(JSON.parse(await readFile(join(root, RA), 'utf8')).records[0].nhu_cau, 'toeic-duoi-150k');
});
test('vào catalog: chỉ thêm, món Tiki đã có thì giữ dòng sẵn có', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'nhucau-')); t.after(() => rm(dir, {recursive: true, force: true}));
 const r = (so, h) => ({id: 'tiki.vn:62_' + so, product_id: '62_' + so, platform: 'tiki', price_vnd: 90000, observed_at: gio(h), fixtureOnly: false});
 await writeFile(join(dir, 'nhu-cau-history-candidates.json'), JSON.stringify({records: [r('1', 1), r('2', 1), r('3', 25)]}));
 const catalog = {records: [{...r('1', 4), id: '62_1'}]};
 await appendHistoryCandidates(catalog, {now, directory: dir, lazadaDirectory: join(dir, 'khong-co')});
 assert.deepEqual(catalog.records.map(x => x.id), ['62_1', 'tiki.vn:62_2']);
});
test('suất riêng trên kệ: sách TOEIC lên kệ dù điểm thấp hơn, và không món nào bị mất chỗ', async () => {
 const input = await snapshotSample(), seed = input.catalog.records.find(r => r.platform === 'tiki');
 const lam = (id, name, gia, goc) => { const at = new Date(mauNow - 3600000).toISOString();
  return {...structuredClone(seed), id: 'TESTONLY-' + id, name, title: undefined, observed_at: at, observedAt: at, price_vnd: gia, observedPrice: gia, salePrice: gia, listingPrice: goc, fixtureOnly: true,
   discountEvidence: {basis: 'SAME_LISTING_SAME_OBSERVATION', sourceKind: 'TEST_API', sourceUrl: seed.product_url || seed.priceSource?.source_url, observedAt: at, observedPrice: gia, listingPrice: goc}}; };
 const chu = ['Balo', 'Vở', 'Bút', 'Đèn', 'Quạt', 'Ô', 'Ví', 'Gối', 'Khăn', 'Lược', 'Chảo', 'Nồi', 'Thớt', 'Ly', 'Bát'], mau = ['đỏ', 'xanh', 'vàng', 'tím', 'trắng'];
 const khac = chu.flatMap((c, i) => mau.map((m, j) => lam(`khac-${i}-${j}`, `${c} ${m} kiểu ${i * 5 + j}`, 110000 + (i * 5 + j) * 3000, 700000 + (i * 5 + j) * 20000)));
 const sach = ['Listening nghe sâu', 'Grammar ngữ pháp', 'Reading đọc hiểu'];
 const them = loai => sach.map((s, i) => lam(`${loai}-${i}`.toLowerCase(), `Sách ${loai} ${s}`, 130000 + i * 9000, 200000 + i * 15000));
 const dung = rows => { const doc = structuredClone(input); doc.catalog.records = rows; return buildSnapshot(doc, {now: mauNow, allowFixtures: true}).shelves.find(s => s.id === 'deals').items.map(i => i.title); };
 const truoc = dung(khac), coToeic = dung([...khac, ...them('TOEIC')]), doiChung = dung([...khac, ...them('HSK')]);
 const so = {truoc: truoc.length, toeic: coToeic.filter(x => /TOEIC/.test(x)).length, hsk: doiChung.filter(x => /HSK/.test(x)).length};
 assert.ok(truoc.length >= 10, JSON.stringify(so));
 assert.equal(so.hsk, 0, 'đối chứng: không có nhu cầu thì không lên kệ ' + JSON.stringify(so));
 assert.equal(so.toeic, 3, JSON.stringify(so));
 assert.deepEqual(truoc.filter(x => !coToeic.includes(x)), []);
});