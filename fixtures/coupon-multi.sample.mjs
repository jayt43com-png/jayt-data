import permissions from '../config/campaign-permissions.json' with {type: 'json'};

// Entirely synthetic TESTONLY codes/links/dates. Never a real coupon inventory.
// Expand 40 labelled cases per platform (200 total), using the captured Shopee
// Coupon API row layout. CSV remains the existing normalized interchange.
export const sampleNow = Date.parse('2026-11-08T10:00:00Z');
export function couponMultiSample() {
 const snapshots = [], expected = [], csv = [];
 const observed_at = '2026-11-08T09:00:00Z', start_time = '2026/11/08 00:00', end_time = '2026/11/10 23:59';
 const general = 'Đơn từ 100K. Áp dụng mọi ngành. Dành cho mọi khách hàng.';
 const valid = [
  {name: 'Giảm 20K mẫu kiểm thử', discount_value: 20000, expectedKind: 'AMOUNT'},
  {name: 'Giảm 10% mẫu kiểm thử', discount_percentage: 10, max_value: 40000, expectedKind: 'PERCENT'},
  {name: 'Freeship mẫu kiểm thử', max_value: 25000, expectedKind: 'FREESHIP'},
  {name: 'Miễn phí vận chuyển mẫu kiểm thử', max_value: 30000, expectedKind: 'FREESHIP'},
  {name: 'Miễn phí giao hàng mẫu kiểm thử', max_value: 15000, expectedKind: 'FREESHIP'},
  {name: 'Hoàn 10% xu mẫu kiểm thử', coin_percentage: 10, coin_cap: 5000, expectedKind: 'COINS'},
  {name: 'Mã ngành sách mẫu kiểm thử', discount_value: 35000, categories: [{category_name_show: 'Sách'}], content: 'Đơn từ 100K. Chỉ áp dụng cho ngành Sách. Mọi khách hàng.', expectedKind: 'AMOUNT', expectedBooks: true},
  {name: 'Giảm 30K dành cho khách hàng mới mẫu kiểm thử', discount_value: 30000, new_customer_only: true, expectedKind: 'AMOUNT'},
  {name: 'Giảm 15K không có freeship mẫu kiểm thử', discount_value: 15000, expectedKind: 'AMOUNT'},
  {name: 'Giảm 5% mẫu kiểm thử', discount_percentage: 5, max_value: 100000, expectedKind: 'PERCENT'},
  {name: 'Mã giảm tiền mẫu kiểm thử', discount_value: 10000, shop_id: 123, expectedKind: 'AMOUNT'},
  {name: 'Giảm 40K mẫu kiểm thử', discount_value: 40000, minimum_spend: 300000, expectedKind: 'AMOUNT'}
 ];
 const invalid = [
  [{end_time: '2026/11/08 17:00'}, 'EXPIRED'], [{end_time: '2038/01/18 00:00'}, 'SUSPICIOUS_EXPIRY'],
  [{end_time: '2026/11/31 00:00'}, 'TIME_WINDOW_INVALID'], [{end_time: null}, 'TIME_WINDOW_INVALID'],
  [{discount_value: 200000}, 'DISCOUNT_EXCEEDS_MINIMUM'], [{aff_link: null}, 'MISSING_AFF_LINK'],
  [{discount_percentage: 101}, 'BENEFIT_INVALID'], [{discount_value: -1}, 'BENEFIT_INVALID'],
  [{discount_value: 1.5}, 'BENEFIT_INVALID'], [{minimum_spend: '100K'}, 'BENEFIT_INVALID'],
  [{start_time: '2026/11/11 00:00'}, 'TIME_WINDOW_INVALID'], [{status: 0}, 'PROVIDER_STATUS_NOT_ACTIVE'],
  [{start_time: '2026/11/09 00:00'}, 'NOT_STARTED'], [{observed_at: '2026-11-05T09:00:00Z'}, 'SOURCE_STALE_OR_FUTURE'],
  [{coupons: [{coupon_code: 'BAD CODE'}]}, 'CODE_INVALID'], [{discount_value: 20000, discount_percentage: 10}, 'BENEFIT_AMBIGUOUS']
 ];
 for (const platform of ['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones']) {
  const data = [];
  for (let i = 0; i < 40; i++) {
   const seed = i < 24 ? valid[i % 12] : valid[0], bad = i >= 24 ? invalid[i - 24] : null;
   const {expectedKind, expectedBooks, ...fields} = seed;
   const source = 'https://' + permissions.channels[platform].domain + '/fixture-only';
   const row = {id: `TESTONLY_${platform}_${i}`, merchant: platform, status: 1, campaign_id: permissions.channels[platform].campaignId,
    link: source, aff_link: `https://go.isclix.com/deep_link/${permissions.publisherId}/${permissions.channels[platform].campaignId}?url=${encodeURIComponent(source)}`,
    observed_at, start_time, end_time, content: general, minimum_spend: 100000, shop_id: 0,
    coupons: [{coupon_code: `TESTONLY_${platform}_${i}`}], ...fields, ...bad?.[0]};
   data.push(row);
   expected.push({platform, id: row.id, reason: bad?.[1] ?? null, kind: bad ? null : expectedKind, books: expectedBooks ?? null, freeship: !bad && expectedKind === 'FREESHIP'});
   if (platform === 'lazada' && !bad) csv.push({...row, code: row.coupons[0].coupon_code, title: row.name, description: row.content,
    source_url: source, member_id: permissions.channels.lazaffiliate.memberId,
    aff_link: row.aff_link ? 'https://s.lazada.vn/s.TESTONLY' : null, fixture_only: 'true'});
  }
  snapshots.push({fixtureOnly: true, merchant: platform, observed_at, success: true,
   endpoint: `https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false&merchant=${platform}`, data});
 }
 // Keep scalar columns only; category/boolean metadata uses explicit source text.
 const headers = ['id', 'code', 'title', 'description', 'source_url', 'member_id', 'aff_link', 'observed_at', 'start_time', 'end_time',
  'discount_value', 'discount_percentage', 'minimum_spend', 'max_value', 'coin_percentage', 'shop_id', 'fixture_only'];
 const escape = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
 const lazAffiliateCsv = [headers.join(','), ...csv.map(row => headers.map(key => escape(row[key])).join(','))].join('\n') + '\n';
 return {fixtureOnly: true, fixtureNote: 'Mẫu tự dựng V2-253; mã, hạn và link chỉ để kiểm thử, không công bố.', snapshots, lazAffiliateCsv, expected};
}
