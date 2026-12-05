// 05/12: trang GoGi/Kichi/Manwah dựng bằng JavaScript, bộ dò HTML ra 0 ứng viên nên venue-promos HELD liên tục.
// Nguồn đúng là API công khai mà chính các trang đó gọi (external.ggg.systems), lọc theo danh bạ nhà hàng thật ở Đà Nẵng.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {goldenGateDaNangBranches, parseGoldenGatePosts, fetchGoldenGatePromos, checkGoldenGatePromos,
  GOLDEN_GATE_POSTS_URL, GOLDEN_GATE_DIRECTORY_URL} from '../lib/golden-gate-promos.mjs';

const now = Date.parse('2026-12-05T08:00:00Z');
const fx = JSON.parse(await readFile(new URL('./fixtures/golden-gate-api/da-nang-0512.json', import.meta.url), 'utf8'));
const branches = goldenGateDaNangBranches(fx.restaurants);
const parse = (posts = fx.posts, opts = {}) => parseGoldenGatePosts(posts, branches, {now, ...opts});
const post = n => fx.posts.find(p => p.number === n);
const json = (body, status = 200) => ({ok: status === 200, status, text: async () => typeof body === 'string' ? body : JSON.stringify(body)});
const directoryHtml = rows => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props: {pageProps: {restaurantData: rows}}})}</script></html>`;
const api = {result: [{type: 'Promotion', data: fx.posts}, {type: 'News', data: []}]};
// The fixture keeps provinceId flat; the live directory nests it as province.id.
const liveRows = fx.restaurants.map(({provinceId, ...r}) => ({...r, province: {id: provinceId}}));

test('danh bạ: chỉ nhà hàng đang mở ở tỉnh Đà Nẵng, theo mã thương hiệu', () => {
  assert.deepEqual(branches.get(7).map(b => b.code).sort((a, b) => a - b), [90, 219, 260, 984]);
  assert.deepEqual(branches.get(2).map(b => b.code).sort((a, b) => a - b), [175, 982]);
  // Street named "Đà Nẵng" in another province, or a closed branch, never counts.
  const odd = goldenGateDaNangBranches([{code: 1, name: 'GoGi Hải Phòng', address: '12 Đà Nẵng, Hải Phòng', brandId: 7, provinceId: 4, isActive: 1},
    {code: 2, name: 'GoGi đóng cửa', address: 'Thành phố Đà Nẵng', brandId: 7, provinceId: 2, isActive: 0},
    {code: 3, name: 'GoGi lồng tỉnh', address: 'Thành phố Đà Nẵng', brandId: 7, province: {id: 2}, isActive: 1}]);
  assert.deepEqual(odd.get(7).map(b => b.code), [3]);
});

test('API Đà Nẵng: 3 ưu đãi riêng của chuỗi, đúng quán áp dụng, đường dẫn chi tiết chính thức', () => {
  const items = parse();
  assert.deepEqual(items.map(i => i.source_url).sort(), [
    'https://gogi.com.vn/uu-dai-chi-tiet?id=PRO-24152',
    'https://gogi.com.vn/uu-dai-chi-tiet?id=PRO-24172',
    'https://kichi.com.vn/uu-dai-chi-tiet?id=PRO-24204',
  ]);
  const buffet = items.find(i => i.source_url.endsWith('PRO-24172'));
  assert.equal(buffet.chain_id, 'gogi');
  assert.equal(buffet.official_source, true);
  assert.equal(buffet.starts_at, '2026-11-05');
  assert.equal(buffet.expires_at, '2026-12-31');
  // This promo excludes AEON MALL: the Aeon branch must not be listed.
  assert.deepEqual(buffet.da_nang_branches.sort(), ['GoGi House Vincom Đà Nẵng', 'Gogi House Lotte Đà Nẵng', 'Gogi House Nguyễn Văn Linh, Đà Nẵng'].sort());
  const kichi = items.find(i => i.chain_id === 'kichi-kichi');
  assert.deepEqual(kichi.da_nang_branches, ['Kichi-Kichi Vincom Đà Nẵng']);
  assert.match(kichi.conditions, /30K/);
});

test('API Đà Nẵng: mã chung nhiều chuỗi, chuỗi JayT không theo dõi, không quán Đà Nẵng, chưa đăng, hết hạn -> loại', () => {
  const numbers = parse().map(i => i.source_url.split('=')[1]);
  for (const n of ['PRO-19920', 'PRO-21003', 'PRO-24171', 'PRO-24212']) assert.equal(numbers.includes(n), false, n);
  assert.deepEqual(parse([{...post('PRO-24204'), restaurants: [65, 474]}]), []);
  assert.deepEqual(parse([{...post('PRO-24204'), status: 'Draft'}]), []);
  assert.deepEqual(parse([{...post('PRO-24204'), number: 'PRO-24204&x=1'}]), []);
  assert.deepEqual(parse([post('PRO-24204')], {now: Date.parse('2026-12-11T17:00:00Z')}), []);
  assert.equal(parse([post('PRO-24204')], {now: Date.parse('2026-12-11T16:59:59Z')}).length, 1);
});

test('bộ dò API: đúng 2 lần tải, đủ 2 ưu đãi khác nhau -> đạt, báo theo từng chuỗi', async () => {
  const seen = [];
  const result = await fetchGoldenGatePromos({now, fetchImpl: async url => {
    seen.push(url);
    if (url === GOLDEN_GATE_POSTS_URL) return json(api);
    if (url === GOLDEN_GATE_DIRECTORY_URL) return json(directoryHtml(liveRows));
    return json('', 404);
  }});
  assert.deepEqual(seen.sort(), [GOLDEN_GATE_DIRECTORY_URL, GOLDEN_GATE_POSTS_URL].sort());
  assert.equal(result.failed, false);
  assert.equal(result.rawItems.length, 3);
  const report = Object.fromEntries(result.sourceReports.map(r => [r.source_id, r.candidates]));
  assert.equal(report['golden-gate-gogi'], 2);
  assert.equal(report['golden-gate-kichi-kichi'], 1);
  assert.equal(report['golden-gate-manwah'], 0);
});

test('bộ dò API: 403, thân rỗng, thiếu danh bạ, dưới 2 ưu đãi -> lỗi LEO_THANG', async () => {
  const cases = [
    async url => url === GOLDEN_GATE_POSTS_URL ? json('', 403) : json(directoryHtml(liveRows)),
    async url => url === GOLDEN_GATE_POSTS_URL ? json('') : json(directoryHtml(liveRows)),
    async url => url === GOLDEN_GATE_POSTS_URL ? json(api) : json('<html></html>'),
    async url => url === GOLDEN_GATE_POSTS_URL ? json({result: [{type: 'Promotion', data: [post('PRO-24204')]}]}) : json(directoryHtml(liveRows)),
    async () => { throw new Error('timeout'); },
  ];
  for (const fetchImpl of cases) {
    const result = await fetchGoldenGatePromos({now, fetchImpl});
    assert.equal(result.failed, true);
    assert.equal(result.escalation, 'LEO_THANG');
  }
});

test('bộ dò đầu ra: nhận đường dẫn chi tiết ?id=PRO-số, chặn mọi truy vấn khác', () => {
  const items = parse();
  assert.equal(checkGoldenGatePromos({items}, {now}).failed, false);
  for (const url of ['https://gogi.com.vn/uu-dai-chi-tiet?id=PRO-1&x=1', 'https://gogi.com.vn/uu-dai?id=PRO-24152', 'https://gogi.com.vn/uu-dai-chi-tiet?id=abc']) {
    assert.equal(checkGoldenGatePromos({items: items.map(i => ({...i, source_url: url}))}, {now}).failed, true, url);
  }
});
