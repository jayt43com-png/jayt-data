import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildVoucherShelf} from '../lib/vouchers/voucher-shelf-builder.mjs';
import {copyGate} from '../lib/copy-gate.mjs';

const now = Date.parse('2026-11-16T05:00:00Z');
globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
// Synthetic offline fixture kept here because this item permits exactly two files.
const voucher = (changes = {}) => ({
  voucher_id: 'fixture-1', code: 'FIXTURE', platform: 'shopee', scope: 'shop',
  shop_id: 'fixture-shop-1', shop_name: 'Gian hàng Đà Nẵng', source: 'fixture',
  observed_at: new Date(now - 3600000).toISOString(), checked_at: new Date(now - 60000).toISOString(),
  expires_at: new Date(now + 3600000).toISOString(), go_path: '/go/fixture-voucher',
  min_spend: 40000, new_user_only: false, category_ids: [],
  kind: 'AMOUNT', value: 10000, terms: 'Đơn từ 40.000đ, áp dụng cho mọi khách hàng.',
  ...changes
});
const build = records => buildVoucherShelf(records, {now});
const items = output => Object.values(output.segments).flat();

test('kệ shop: 80 mã có nguồn, không mã toàn sàn -> đủ ba phân khúc và vẫn hiện', () => {
  const records = Array.from({length: 80}, (_, i) => voucher({voucher_id: `fixture-${i}`, shop_id: `shop-${i}`,
    min_spend: [40000, 100000, 300000][i % 3], terms: `Đơn từ ${[40000, 100000, 300000][i % 3]}đ.`}));
  const before = structuredClone(records), output = build({records});
  assert.equal(output.platformVouchersCount, 0);
  assert.ok(output.totalDisplayable >= 20);
  assert.equal(output.shopVouchersCount, output.totalDisplayable);
  assert.equal(output.isShelfVisible, true);
  assert.equal(output.defaultTab, 'shop');
  assert.equal(output.defaultTabLabel, 'Mã Gian Hàng Chọn Lọc');
  assert.ok(Object.values(output.segments).every(segment => segment.length > 0));
  assert.ok(items(output).every(item => item.scopeLabel === `Mã của Shop: ${item.shop_name}` &&
    item.terms.startsWith('Chỉ áp cho shop này. ') && item.source === 'fixture'));
  assert.equal(copyGate(output.honestBannerMessage), true);
  assert.deepEqual(records, before);
});

test('kệ shop: tất cả mã lỗi hoặc không có mã -> giữ khối và lý do trung thực', () => {
  for (const input of [[], Array.from({length: 80}, () => voucher({source: null}))]) {
    const output = build(input);
    assert.equal(output.totalDisplayable, 0);
    assert.equal(output.platformVouchersCount, 0);
    assert.equal(output.shopVouchersCount, 0);
    assert.equal(output.isShelfVisible, true);
    assert.equal(output.defaultTab, 'shop');
    assert.equal(output.honestBannerMessage, 'Lần kiểm này có 0 mã đủ điều kiện hiển thị.');
  }
});

test('phạm vi: có mã toàn sàn -> đếm theo bản ghi hợp lệ và chọn tab toàn sàn', () => {
  const output = build([voucher(), voucher({voucher_id: 'platform', scope: 'platform_wide', shop_id: undefined, shop_name: undefined}),
    voucher({voucher_id: 'category', scope: 'category', category_ids: ['sách']}), voucher({voucher_id: 'bad', scope: null})]);
  assert.equal(output.platformVouchersCount, 1);
  assert.equal(output.shopVouchersCount, 1);
  assert.equal(output.totalDisplayable, 3);
  assert.equal(output.defaultTab, 'platform');
  assert.ok(items(output).some(item => item.scopeLabel === 'Mã ngành hàng'));
});

test('phạm vi: thiếu shop hoặc điều kiện bắt buộc -> loại, không đổi null thành mặc định', () => {
  for (const patch of [{scope: null}, {shop_id: null}, {shop_name: ''}, {shop_name: 'https://shopee.vn'},
    {terms: null}, {min_spend: null, minimum_spend: 40000}, {min_spend: -1}, {new_user_only: null},
    {category_ids: null}, {category_ids: 'sách, mỹ phẩm'}, {scope: 'category', category_ids: []}]) {
    assert.equal(build([voucher(patch)]).totalDisplayable, 0, JSON.stringify(patch));
  }
  assert.equal(build([voucher({min_spend: 0, new_user_only: true, category_ids: ['sách, tiếng Việt']})]).shopVouchersCount, 1);
});

test('điều kiện: alias cũ có nguồn khi terms vắng -> giữ nguyên điều kiện shop', () => {
  const description = 'Đơn từ 40.000đ, áp dụng cho mọi khách hàng.';
  const output = build([voucher({terms: undefined, description})]);
  assert.equal(output.shopVouchersCount, 1);
  assert.equal(items(output)[0].terms, `Chỉ áp cho shop này. ${description}`);
});

test('điều kiện: terms null dù alias có chữ -> loại mã chưa biết điều kiện', () => {
  const output = build([voucher({terms: null, description: 'Đơn từ 40.000đ.'})]);
  assert.equal(output.totalDisplayable, 0);
  assert.equal(output.shopVouchersCount, 0);
  assert.equal(output.isShelfVisible, true);
});

test('điều kiện: chuỗi rỗng hoặc toàn khoảng trắng -> không hồi sinh bằng alias', () => {
  for (const terms of ['', '   ']) {
    assert.equal(build([voucher({terms, description: 'Đơn từ 40.000đ.'})]).totalDisplayable, 0);
  }
  const output = build([voucher({terms: '  Đơn từ 40.000đ.  '})]);
  assert.equal(items(output)[0].terms, 'Chỉ áp cho shop này. Đơn từ 40.000đ.');
});

test('điều kiện: 80 mã xen kẽ terms null -> chỉ giữ mã đủ điều kiện, đủ ba phân khúc', () => {
  const records = Array.from({length: 80}, (_, i) => voucher({voucher_id: `terms-${i}`,
    min_spend: [40000, 100000, 300000][i % 3], terms: i % 2 ? null : 'Áp dụng cho mọi khách hàng.',
    description: 'Đơn từ 40.000đ.'}));
  const output = build(records);
  assert.equal(output.totalDisplayable, records.filter(row => row.terms !== null).length);
  assert.equal(output.shopVouchersCount, output.totalDisplayable);
  assert.equal(output.platformVouchersCount, 0);
  assert.equal(output.defaultTab, 'shop');
  assert.ok(Object.values(output.segments).every(segment => segment.length > 0));
  assert.ok(items(output).every(item => item.scopeLabel === `Mã của Shop: ${item.shop_name}`));
});

test('phân khúc: các ranh giới 0, 49.999, 50.000, 200.000, 200.001 -> mỗi mã đúng một kệ', () => {
  const amounts = [0, 49999, 50000, 200000, 200001];
  const output = build(amounts.map(min_spend => voucher({voucher_id: String(min_spend), min_spend})));
  const ids = key => output.segments[key].map(item => item.min_spend).sort((a, b) => a - b);
  assert.deepEqual(ids('under50k'), [0, 49999]);
  assert.deepEqual(ids('from50kTo200k'), [50000, 200000]);
  assert.deepEqual(ids('over200k'), [200001]);
  assert.equal(new Set(items(output).map(item => item.voucher_id)).size, output.totalDisplayable);
});

test('danh tính: trùng code khác id hoặc sàn -> giữ; trùng id -> lấy lần kiểm mới', () => {
  const output = build([voucher(), voucher({shop_name: 'Shop đã kiểm', checked_at: new Date(now).toISOString()}),
    voucher({voucher_id: 'another', shop_id: 'another-shop'}), voucher({platform: 'tiki'}),
    voucher({checked_at: new Date(now - 120000).toISOString()})]);
  assert.equal(output.shopVouchersCount, 3);
  assert.equal(items(output).find(item => item.platform === 'shopee' && item.voucher_id === 'fixture-1').shop_name, 'Shop đã kiểm');
});

test('danh tính: lần kiểm mới đã hết hạn hoặc hết lượt -> không hồi sinh bản cũ', () => {
  for (const patch of [{expires_at: new Date(now).toISOString()}, {remain_true: true, remain: 0}, {validation: 'HELD'}]) {
    assert.equal(build([voucher(), voucher({...patch, checked_at: new Date(now).toISOString()})]).totalDisplayable, 0);
  }
});

test('nguồn và giờ: thiếu nguồn, giờ, hết hạn, chưa bắt đầu hoặc cách ly -> loại', () => {
  for (const patch of [{source: null}, {observed_at: null}, {checked_at: null}, {expires_at: null},
    {observed_at: new Date(now + 1).toISOString()}, {checked_at: new Date(now + 1).toISOString()},
    {expires_at: new Date(now).toISOString()}, {not_before: new Date(now + 1).toISOString()},
    {stop_display_at: new Date(now).toISOString()}, {validation: 'HELD'}, {optimizerStatus: 'RECHECK_REQUIRED'}]) {
    assert.equal(build([voucher(patch)]).totalDisplayable, 0, JSON.stringify(patch));
  }
  assert.equal(build([voucher({checked_at: new Date(now - 86400000 + 1).toISOString()})]).totalDisplayable, 1);
  assert.equal(build([voucher({checked_at: new Date(now - 86400000).toISOString()})]).totalDisplayable, 0);
  assert.equal(build([voucher({expires_at: new Date(now + 1).toISOString(), not_before: new Date(now).toISOString()})]).totalDisplayable, 1);
});

test('đường mua: chỉ giữ đường /go từ curator, không phát URL sàn hay URL nguồn thô', () => {
  for (const go_path of ['https://shopee.vn', '//tiki.vn', '/go/x?url=https://tiki.vn', '/go/../x', '/go/x#raw', null]) {
    assert.equal(build([voucher({go_path})]).totalDisplayable, 0);
  }
  const output = items(build([voucher({source_url: 'https://shopee.vn', affiliate_url: 'https://tiki.vn'})]))[0];
  assert.equal(output.goPath, '/go/fixture-voucher');
  assert.equal(output.source_url, undefined);
  assert.equal(output.affiliate_url, undefined);
});

test('lợi ích: tiền giảm thực tại đơn tối thiểu -> xếp trên trần phần trăm chưa đạt', () => {
  const output = build([voucher({voucher_id: 'percent', kind: 'PERCENT', value: 10, max_discount: 1000000, min_spend: 100000}),
    voucher({voucher_id: 'cash', value: 20000, min_spend: 100000}),
    voucher({voucher_id: 'shipping', kind: 'FREESHIP', value: 50000, min_spend: 100000})]);
  assert.deepEqual(output.segments.from50kTo200k.map(item => [item.voucher_id, item.savingVnd]),
    [['cash', 20000], ['percent', 10000], ['shipping', 0]]);
  assert.equal(items(output).find(item => item.kind === 'PERCENT').savingBasisVnd, 100000);
});

test('lợi ích: phần trăm thiếu trần, số âm, quá 100 hoặc kiểu lạ -> loại', () => {
  for (const patch of [{kind: 'PERCENT', value: 10}, {kind: 'PERCENT', value: 101, max_discount: 20000},
    {kind: 'COINS'}, {value: 0}, {value: -1}, {value: NaN}, {value: '10,000'}, {max_discount: 0}]) {
    assert.equal(build([voucher(patch)]).totalDisplayable, 0, JSON.stringify(patch));
  }
  const percent = items(build([voucher({kind: 'PERCENT', value: 100, max_discount: 1000})]))[0];
  assert.equal(percent.savingVnd, 1000);
  const zero = items(build([voucher({kind: 'PERCENT', value: 10, max_discount: 1000, min_spend: 0})]))[0];
  assert.equal(zero.savingVnd, 0);
});

test('xếp hạng: hòa tiền -> đơn nhỏ, hạn lâu, Shopee rồi TikTok Shop, Lazada, Tiki', () => {
  const rows = ['tiki', 'lazada', 'tiktokshop', 'shopee'].map(platform => voucher({platform, min_spend: 100000}));
  const output = build([...rows, voucher({voucher_id: 'lower', min_spend: 50000}),
    voucher({voucher_id: 'later', min_spend: 100000, expires_at: new Date(now + 7200000).toISOString()})]);
  assert.deepEqual(output.segments.from50kTo200k.map(item => item.voucher_id === 'fixture-1' ? item.platform : item.voucher_id),
    ['lower', 'later', 'shopee', 'tiktokshop', 'lazada', 'tiki']);
});

test('lượt dùng: chỉ remain_true đúng kiểu boolean -> phát số còn dùng đã xác nhận', () => {
  for (const remain_true of [undefined, false, 'true', 1]) {
    const item = items(build([voucher({remain: 99, remain_true, remaining: 99})]))[0];
    assert.equal(Object.hasOwn(item, 'remain'), false);
    assert.equal(Object.hasOwn(item, 'remaining'), false);
  }
  assert.equal(items(build([voucher({remain: 7, remain_true: true})]))[0].remain, 7);
  assert.equal(build([voucher({remain: 0, remain_true: true})]).totalDisplayable, 0);
  assert.equal(build([voucher({remain: 0, remain_true: false})]).totalDisplayable, 1);
  for (const remain of [-1, 1.5, '7', null]) assert.equal(Object.hasOwn(items(build([voucher({remain, remain_true: true})]))[0], 'remain'), false);
});

test('curator cũ: classification và alias có bằng chứng -> chiếu đúng hợp đồng mới', () => {
  const legacy = voucher({voucher_id: undefined, id: 'legacy', min_spend: undefined, kind: undefined, value: undefined,
    new_user_only: undefined, category_ids: undefined, scope: 'toan_san',
    classification: {kind: 'PERCENT', discount_percentage: 20, max_value: 50000, minimum_spend: 100000,
      new_customer_only: false, all_categories: true}});
  const output = build([legacy]);
  assert.equal(output.platformVouchersCount, 1);
  assert.equal(items(output)[0].savingVnd, 20000);
  assert.equal(items(output)[0].voucher_id, 'legacy');
  const shipping = items(build([voucher({kind: undefined, value: undefined,
    classification: {kind: 'FREESHIP', discount_value: 0, max_value: 30000}})]))[0];
  assert.equal(shipping.kind, 'FREESHIP');
  assert.equal(shipping.value, 30000);
  assert.equal(shipping.savingVnd, 0);
});

test('biên tải: 5.000 mã và bản ghi lỗi xen kẽ -> giữ mọi mã hợp lệ, không làm đói phân khúc', () => {
  const records = Array.from({length: 5000}, (_, i) => voucher({voucher_id: `load-${i}`, min_spend: [10000, 50000, 200001][i % 3]}));
  const output = build([...records, null, {}, ...records.slice(0, 50)]);
  assert.equal(output.totalDisplayable, records.length);
  assert.ok(Object.values(output.segments).every(segment => segment.length > 0));
  assert.throws(() => buildVoucherShelf({records: null}, {now}), /VOUCHER_SHELF_INPUT_INVALID/);
  assert.throws(() => buildVoucherShelf([], {now: NaN}), /VOUCHER_SHELF_INPUT_INVALID/);
});

test('câu chữ: nhãn, điều kiện và thông báo đi qua copy-gate, không nhận lời quảng cáo giả', () => {
  const output = build([voucher()]);
  assert.ok(items(output).every(item => copyGate(item.scopeLabel) && copyGate(item.terms)));
  assert.equal(copyGate(output.defaultTabLabel), true);
  for (const patch of [{shop_name: 'Hoa hồng cho bạn'}, {terms: 'Chỉ còn 5 lượt'}, {terms: '<b>Giảm giá</b>'}]) {
    assert.equal(build([voucher(patch)]).totalDisplayable, 0);
  }
  const category = build([voucher({scope: 'category', category_ids: ['sách']})]);
  assert.equal(category.shopVouchersCount, 0);
  assert.match(category.honestBannerMessage, /ngành hàng/);
  assert.equal(copyGate(category.honestBannerMessage), true);
});
