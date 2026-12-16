import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {BAC, HOAN, cauGhi, docSoGhi, quyetGhi, tenJob, tranGio, xetGhi} from '../lib/tran-ghi-d1.mjs';
import {runGuard} from '../scripts/d1-budget-guard.mjs';
import {chayCong} from '../scripts/cong-d1-phu.mjs';
import {couponStateDir} from '../scripts/cloud-feed-jobs.mjs';
import {ghepPayload} from '../scripts/radar-ma.mjs';
import {chonMaChoMon} from '../lib/chon-ma.mjs';

// 16/12 M2 (TĐH). Không mạng, không D1.
const gql = (rowsRead, rowsWritten) => async (u, init) => ({ok: true, json: async () => ({data: {viewer: {accounts: [{d1AnalyticsAdaptiveGroups: [{sum: /rowsWritten/.test(init.body) ? {rowsWritten} : {rowsRead}}]}]}}})});
const ref = w => `jayt43com-png/jayt-data/.github/workflows/${w}.yml@refs/heads/main`;
const env = w => ({CLOUDFLARE_API_TOKEN: 'bimat', CLOUDFLARE_ACCOUNT_ID: 'a', JAYT_CLOUD_FEED_ENABLED: 'true', GITHUB_WORKFLOW_REF: ref(w)});

test('trần giờ 3.500 x (h+1) + 6.000: 0h = 9.500, 23h = 90.000', () => {
  assert.equal(tranGio(0), 9500); assert.equal(tranGio(23), 90000);
});

test('vượt trần giờ: hoãn lần lượt anh-cat, pdp-enrich, flash-multi, at-full-scan; job khác và job khách vẫn chạy', () => {
  assert.deepEqual(HOAN, ['anh-cat', 'pdp-enrich', 'flash-multi', 'at-full-scan']);
  const gio = 5, t = tranGio(gio), hoan = rows => HOAN.filter(job => quyetGhi({rows, job, gio}).ghi === false);
  assert.deepEqual(hoan(t), []);
  assert.deepEqual(hoan(t + 1), HOAN.slice(0, 1));
  assert.deepEqual(hoan(t + BAC + 1), HOAN.slice(0, 2));
  assert.deepEqual(hoan(t + 2 * BAC + 1), HOAN.slice(0, 3));
  assert.deepEqual(hoan(t + 3 * BAC + 1), HOAN);
  for (const job of ['san-live-price-m2', '', 'radar-ma']) assert.equal(quyetGhi({rows: t + 20000, job, gio}).ghi, true, job);
});

test('trần ngày 90.000 cho mọi job; dữ liệu khách thấy tới 97.000', () => {
  for (const job of [...HOAN, 'san-live-price-m2', 'feed-jobs', '']) { assert.equal(quyetGhi({rows: 90000, job, gio: 23}).ghi, false, job); assert.equal(quyetGhi({rows: 89999, job, gio: 23}).ghi, true, job); }
  for (const job of ['radar-ma', 'kv-ma-refresh', 'coupon-shopee-hourly', 'kv-deals-refresh', 'vong-du-lieu-cloud']) { assert.equal(quyetGhi({rows: 96999, job, gio: 1}).ghi, true, job); assert.equal(quyetGhi({rows: 97000, job, gio: 23}).ghi, false, job); }
});

test('không có số: ghi = null kèm câu nói rõ; hoãn luôn có lý do, không in khóa', async () => {
  assert.equal(quyetGhi({rows: null}).ghi, null); assert.equal(quyetGhi({}).ghi, null); assert.equal(quyetGhi({rows: NaN}).ghi, null);
  for (const f of [async () => ({ok: false}), async () => { throw Error('mang'); }]) assert.equal(await docSoGhi({fetchImpl: f, token: 't', accountId: 'a'}), null);
  const dong = [];
  const d = await xetGhi({env: env('anh-cat'), fetchImpl: gql(0, 95000), now: new Date('2026-12-16T03:00:00Z'), write: x => dong.push(x)});
  assert.equal(d.ghi, false); assert.equal(d.job, 'anh-cat');
  assert.ok(dong.some(x => x.startsWith('::warning') && x.includes('95000/90000')));
  assert.doesNotMatch(dong.join(), /bimat/);
  assert.match(cauGhi(quyetGhi({rows: 20000, job: 'anh-cat', gio: 1})), /HOÃN GHI anh-cat: vượt trần ghi tới 1 giờ UTC/);
  assert.equal(tenJob({GITHUB_WORKFLOW_REF: ref('pdp-enrich')}), 'pdp-enrich'); assert.equal(tenJob({}), '');
});

test('cổng gói (d1-budget-guard): đọc còn nhưng ghi hết, hoặc không đọc được số ghi -> không chạy, nói rõ lý do', async () => {
  const chay = async (w, f) => { const dong = []; const d = await runGuard({env: env(w), fetchImpl: f, now: new Date('2026-12-16T12:00:00Z'), write: x => dong.push(x)}); return {d, t: dong.join('\n')}; };
  const a = await chay('vong-du-lieu-cloud', gql(1000, 97000));
  assert.equal(a.d.run_live, false); assert.equal(a.d.reason, 'HET_TRAN_GHI_KHACH'); assert.match(a.t, /KHÔNG GHI GÓI: hết trần ghi ngày \(D1 hôm nay đã ghi 97000\/97000/);
  assert.equal((await chay('vong-du-lieu-cloud', gql(1000, 95000))).d.run_live, true);
  assert.equal((await chay('feed-jobs', gql(1000, 95000))).d.reason, 'HET_TRAN_GHI_NGAY');
  const mu = async (u, init) => /rowsWritten/.test(init.body) ? {ok: false} : gql(1000, 0)(u, init);
  assert.equal((await chay('vong-du-lieu-cloud', mu)).d.reason, 'KHONG_DOC_DUOC_SO_GHI');
});

test('cổng job phụ: job có ghi bị hoãn theo trần ghi; bộ dò chỉ đọc vẫn chạy; không đọc được số ghi thì chạy kèm cảnh báo', async () => {
  const chay = async (w, f) => { const dong = []; const d = await chayCong({env: env(w), fetchImpl: f, now: new Date('2026-12-16T03:00:00Z'), write: x => dong.push(x)}); return {chay: d.chay, t: dong.join('\n')}; };
  const a = await chay('anh-cat', gql(1000, 20001)); assert.equal(a.chay, false); assert.match(a.t, /bo qua: tran ghi D1 \(VUOT_TRAN_GHI_GIO, hom nay da ghi 20001\/20000/);
  assert.equal((await chay('pdp-enrich', gql(1000, 20001))).chay, true);
  assert.equal((await chay('khach-thay', gql(1000, 99000))).chay, true);
  assert.equal((await chay('chon-mon-trang-chu', gql(1000, 90000))).chay, false);
  const mu = await chay('anh-cat', async (u, init) => /rowsWritten/.test(init.body) ? {ok: false} : gql(1000, 0)(u, init));
  assert.equal(mu.chay, true); assert.match(mu.t, /::warning/);
});

test('nối dây: radar-ma, publish-ma-kv, flash-multi xét trần trước khi ghi', async () => {
  const doc = f => readFile(new URL('../scripts/' + f, import.meta.url), 'utf8');
  for (const [f, ghi] of [['radar-ma.mjs', 'chayRadar({sources'], ['publish-ma-kv.mjs', 'publishMaKv(bundle, {query'], ['flash-multi-job.mjs', "await d1Upsert(doc); console"]]) {
    const t = await doc(f), i = t.indexOf('xetGhi({job:'); assert.ok(i > 0 && i < t.lastIndexOf(ghi), f);
  }
});

test('coupon_feed_shopee: vòng máy nhà ghi thật dùng chung sổ với coupon-job; vòng mây và job khác giữ sổ riêng', () => {
  const root = resolve('state/cloud'), rieng = join(root, 'hash-cache');
  assert.equal(couponStateDir('coupon-shopee', {root, local: true, dryPublish: false}), resolve('state/hash-cache'));
  assert.equal(couponStateDir('coupon-shopee', {root, local: true, dryPublish: true}), rieng);
  assert.equal(couponStateDir('coupon-shopee', {root, local: false, dryPublish: false}), rieng);
  assert.equal(couponStateDir('deal-tiki', {root, local: true, dryPublish: false}), rieng);
  assert.equal(couponStateDir('coupon-shopee', {root: resolve('.tmp-x'), local: true, dryPublish: false}), join(resolve('.tmp-x'), 'hash-cache'));
});

const NOW = Date.parse('2026-12-15T07:00:00Z'), het = '2026-12-15T16:59:59.000Z';
const ma = them => ({id: 'shopee:radar-1', platform: 'shopee', radar: true, ma_ngay: true, status: 'AVAILABLE', title: 'Mã Shopee SHOPEESALE1512 giảm 30% tối đa 100.000đ đơn từ 0đ', terms: 'Áp toàn sàn. 1 nguồn cùng ghi.', kind: 'PERCENT', value: 30, max_discount: 100000, min_spend: 0, scope: 'platform_wide', loai_pham_vi: 'toan_san', code: 'SHOPEESALE1512', goPath: '/go/a', expiresAt: het, expires_at: het, so_nguon: 1, nguon_ds: ['tg-magiamgiashopee'], source: {label: 'k', goPath: '/go/a', checkedAt: new Date(NOW).toISOString()}, ...them});

test('2 nguồn độc lập: bài nguồn thứ hai trôi khỏi trang vẫn được nhớ; một kênh nhắc lại vẫn là 1 nguồn', () => {
  const moi = [{item: ma(), route: {goPath: '/go/a'}}];
  const nho = ghepPayload({items: [ma({so_nguon: 2, nguon_ds: ['tg-magiamgiashopee', 'tg-hoisanma1']})], routes: []}, moi, {now: NOW}).payload.items[0];
  assert.equal(nho.so_nguon, 2); assert.equal(nho.du_2_nguon, true); assert.match(nho.terms, /2 nguồn cùng ghi/);
  const mot = ghepPayload({items: [ma()], routes: []}, moi, {now: NOW}).payload.items[0];
  assert.equal(mot.so_nguon, 1); assert.equal(mot.du_2_nguon, false);
  const khac = ghepPayload({items: [ma({id: 'shopee:radar-khac', nguon_ds: ['tg-hoisanma1']})], routes: []}, moi, {now: NOW}).payload.items[0];
  assert.equal(khac.so_nguon, 1, 'mã khác không được cộng nguồn');
});

test('giá cuối: mã kênh 1 nguồn không được tính, 2 nguồn thì được; nguồn chính thức không đổi', () => {
  const mon = {platform: 'shopee', title: 'Món', priceVnd: 200000}, chon = x => chonMaChoMon(mon, [{...ma(), pham_vi: 'toan_san', ...x}], NOW).chon;
  assert.equal(chon({}), null);
  assert.equal(chon({so_nguon: 2}).gia_sau_du_kien, 140000);
  assert.equal(chon({radar: undefined, so_nguon: undefined}), null, 'mã theo ngày chưa có nguồn thứ hai');
  assert.equal(chon({radar: undefined, ma_ngay: undefined, so_nguon: undefined}).gia_sau_du_kien, 140000);
});
test('TĐH 16/12: ô nổi bật = toàn sàn còn hạn + (2 nguồn | máy xác nhận | nguồn chính thức)', async () => {
  const {datNoiBat, themPhamVi, phamVi} = await import('../lib/ma-pham-vi.mjs');
  const now = Date.parse('2026-12-16T02:00:00Z'), con = '2026-12-16T16:00:00Z';
  const g = x => datNoiBat({pham_vi: 'toan_san', status: 'AVAILABLE', expiresAt: con, ...x}, now);
  const ng = (platform, label, url = 'https://shopee.vn/x') => g({platform, source: {label, url}});
  for (const [p, l] of [['shopee', 'shopee.vn'], ['lazada', 'lazada.vn'], ['tiki', 'tiki.vn'], ['tiktokshop', 'shop.tiktok.com'], ['cellphones', 'cellphones.com.vn']]) assert.equal(ng(p, l), true, l);
  for (const [p, l] of [['shopee', 'bloggiamgia.vn (tổng hợp)'], ['shopee', 'shopee.vn (tổng hợp)'], ['shopee', 'magiamgia.com'], ['shopee', 't.me/magiamgiashopee'], ['lazada', 'iprice.vn'], ['lazada', 'dealngon.vn'], ['tiki', 'iprice.vn (tổng hợp)'], ['lazada', 'shopee.vn'], ['shopee', 'shopee.vn.vidu.com'], ['shopee', '']]) assert.equal(ng(p, l), false, l);
  assert.equal(g({}), false, 'không ghi nguồn');
  assert.equal(g({nguon_chinh_thuc: true}), true, 'API đối tác chính thức');
  assert.equal(g({so_nguon: 2, terms: 'Mã áp gần toàn sàn Shopee. Mỗi tài khoản dùng 1 lần.'}), false, 'nguồn ghi gần toàn sàn');
  assert.equal(g({platform: 'lazada', source: {label: 'iprice.vn'}, so_nguon: 2}), true);
  assert.equal(phamVi({platform: 'cellphones', title: '[Nam Á Bank] Voucher CellphoneS giảm 5% tối đa 1 Triệu cho đơn hàng từ 10 Triệu', scope: 'platform_wide', kind: 'PERCENT', value: 5}), 'chuong_trinh');
  assert.equal(phamVi({platform: 'lazada', title: 'Voucher Lazada Max giảm 10% tối đa 75K đơn hàng từ 250K', scope: 'platform_wide', kind: 'PERCENT', value: 10}), 'toan_san');
  assert.equal(g({radar: true, so_nguon: 1}), false);
  assert.equal(g({radar: true, so_nguon: 2}), true);
  assert.equal(g({ma_ngay: true, so_nguon: 1, may_xac_nhan: true}), true);
  assert.equal(g({expiresAt: '2026-12-16T01:00:00Z'}), false, 'hết hạn');
  assert.equal(datNoiBat({pham_vi: 'rieng_shop', expiresAt: con}, now), false);
  const r = themPhamVi([{id: 'a', platform: 'lazada', title: 'Giảm 10%', terms: 'Áp toàn sàn', scope: 'platform_wide', status: 'AVAILABLE', expiresAt: '2099-01-01T00:00:00Z', kind: 'PERCENT', value: 10, max_discount: 20000, min_spend: 0}], {deals: []});
  assert.equal(typeof r.items[0].dat_noi_bat, 'boolean');
});

test('TĐH 16/12: radar-ma tính lại dat_noi_bat của mã mang theo, không giữ cờ cũ, không rơi mã', async () => {
  const {ghepPayload} = await import('../scripts/radar-ma.mjs');
  const cu = {id: 'a', platform: 'shopee', code: '7311250K', status: 'AVAILABLE', expiresAt: '2099-01-01T00:00:00Z', pham_vi: 'toan_san', dat_noi_bat: true, source: {label: 'bloggiamgia.vn (tổng hợp)'}};
  const r = ghepPayload({items: [cu, {...cu, id: 'b', code: 'CHINHCHU', dat_noi_bat: false, source: {label: 'shopee.vn'}}], routes: []}, []);
  assert.deepEqual(r.payload.items.map(i => [i.id, i.dat_noi_bat]), [['a', false], ['b', true]]);
});

test('TĐH 16/12: best_coupon.du_can_cu cùng luật căn cứ, không bỏ mã, không rớt món', async () => {
  const {ganCanCu} = await import('../lib/ma-pham-vi.mjs');
  const mon = (platform, bc) => ({id: platform + bc.voucher_id, platform, priceVnd: 100000, price_after_coupon: 90000, best_coupon: bc, coupons_applicable: [{...bc}]});
  const snap = {shelves: [{id: 'deals', items: [
    mon('shopee', {voucher_id: 'shopee:platform-7311250k', code: '7311250K', scope: 'platform_wide', source: {label: 'bloggiamgia.vn (tổng hợp)'}}),
    mon('shopee', {voucher_id: 's1', code: '12CHA291', scope: 'shop', source: {label: 'shopee.vn'}}),
    mon('lazada', {voucher_id: 'l1', scope: 'platform_wide', source: {label: 'iprice.vn'}}),
    mon('lazada', {voucher_id: 'l2', scope: 'platform_wide', source: {label: 'iprice.vn'}}),
    mon('tiki', {voucher_id: 'tiki:rule-1', code: 'BRITA12T', scope: 'shop', source: 'tiki-promotion-rules'}),
    mon('tiki', {voucher_id: 't2', code: 'X', scope: 'shop', source: {label: 'tiki.vn'}}),
    {id: 'khong-ma', platform: 'tiki', priceVnd: 1000}
  ]}]};
  const dem = ganCanCu(snap, [{id: 'l2', platform: 'lazada', so_nguon: 2}]);
  const it = snap.shelves[0].items;
  assert.equal(it.length, 7);
  assert.deepEqual(it.map(x => x.best_coupon?.du_can_cu), [false, true, false, true, true, true, undefined]);
  assert.ok(it.slice(0, 6).every(x => x.price_after_coupon === 90000 && x.coupons_applicable[0].du_can_cu === x.best_coupon.du_can_cu));
  assert.deepEqual(dem, {shopee: {true: 1, false: 1}, lazada: {true: 1, false: 1}, tiki: {true: 2, false: 0}});
});

test('TĐH 16/12: ma-kv-age xét từng khóa, ma:shopee mới không che 4 khóa cũ', async () => {
  const {xetTungKhoa, KHOA, NHIP} = await import('../scripts/ma-kv-age.mjs');
  const now = Date.parse('2026-12-16T06:00:00Z'), truoc = m => new Date(now - m * 60000).toISOString();
  const r = (m, nhip) => [{key: 'ma:shopee', updated_at: truoc(1)}, ...KHOA.map(k => ({key: k, updated_at: truoc(m)})), ...(nhip === undefined ? [] : [{key: NHIP, updated_at: truoc(nhip)}])];
  assert.equal(xetTungKhoa(r(90), now).skip, false);
  assert.equal(xetTungKhoa(r(90, 10), now).skip, true, 'vừa kiểm xong, nội dung không đổi');
  assert.equal(xetTungKhoa(r(90, 30), now).skip, false);
  assert.equal(xetTungKhoa(r(5), now).skip, true);
  const le = r(5); le.find(x => x.key === 'ma:tiki').updated_at = truoc(60);
  assert.deepEqual([xetTungKhoa(le, now).skip, xetTungKhoa(le, now).khoa_cu], [false, ['ma:tiki']]);
  assert.equal(xetTungKhoa([], now).skip, false, 'lỗi đọc thì vẫn chạy');
});

test('TĐH 16/12: publishMaKv không ghi khi nội dung không đổi, ghi lại sau 2 giờ', async () => {
  const {publishMaKv} = await import('../scripts/publish-ma-kv.mjs');
  const now = Date.parse('2026-12-16T06:00:00Z'), kho = new Map(); let ghi = [];
  const query = async (sql, p = []) => {
    if (/^INSERT INTO jayt_kv/.test(sql)) { ghi.push(p[0]); kho.set(p[0], p[1]); return {results: []}; }
    if (/FROM jayt_kv/.test(sql)) return {results: p.filter(k => kho.has(k)).map(k => ({key: k, payload: kho.get(k)}))};
    return {results: []};
  };
  const b = (gio, title = 'Voucher Lazada giảm 10%') => ({generatedAt: gio, snapshot: {shelves: [{id: 'vouchers-lazada', items: [{id: 'a', platform: 'lazada', title, status: 'AVAILABLE', expiresAt: '2026-12-31T00:00:00Z', source: {label: 'lazada.vn', checkedAt: gio}}]}]}});
  const chay = async (bd, t) => { ghi = []; return publishMaKv(bd, {query, now: t, only: ['lazada'], nhip: true}); };
  await chay(b('2026-12-16T05:59:00Z'), now);
  assert.deepEqual(ghi, ['ma:lazada', 'nhip:kv-ma-refresh']);
  const r = await chay(b('2026-12-16T06:29:00Z'), now + 30 * 60000);
  assert.deepEqual([ghi, r.status, r.khong_doi, r.dong_ghi_kv], [['nhip:kv-ma-refresh'], 'OK', {'ma:lazada': 1}, 1]);
  await chay(b('2026-12-16T06:59:00Z', 'Voucher Lazada giảm 12%'), now + 60 * 60000);
  assert.equal(ghi[0], 'ma:lazada');
  await chay(b('2026-12-16T09:00:00Z', 'Voucher Lazada giảm 12%'), now + 181 * 60000);
  assert.equal(ghi[0], 'ma:lazada', 'quá 2 giờ thì làm mới giờ kiểm');
});
