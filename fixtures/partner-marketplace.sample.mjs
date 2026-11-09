import {snapshotSample, now} from './site-snapshot.sample.mjs';
export {now};

// Synthetic normalized output from the five existing feed adapters, never live offers.
const titles = [
 'E-voucher GoGi House', 'E-voucher Kichi Kichi', 'E-voucher Manwah', 'E-voucher Poseidon',
 'E-voucher iSushi', 'E-voucher Sumo Yakiniku', 'E-voucher Highlands', 'E-voucher The Coffee House',
 'E-voucher Phê La', 'E-voucher Starbucks', 'E-voucher Every Half', 'E-voucher Golden Gate',
 'Combo bộ sách NXB Kim Đồng', 'Vé xe Vexere', 'Đặt phòng khách sạn Agoda Đà Nẵng'
];
export async function partnerMarketplaceSample() {
 const input = await snapshotSample();
 const seeds = [...new Map(input.catalog.records.map(row => [row.platform, row])).values()];
 const records = seeds.flatMap(seed => titles.map((title, index) => ({...seed,
  id: 'TESTONLY-partner-' + seed.platform + '-' + index, title, name: title,
  source_url: seed.product_url ?? new URL(seed.aff_link).searchParams.get('url'),
  observed_at: new Date(now - 3600000).toISOString(), expires_at: new Date(now + 3600000).toISOString(),
  terms: 'Điều kiện giả lập, không phải ưu đãi thật. Áp dụng tại Đà Nẵng; xem phạm vi và giờ sử dụng trên phiếu.',
  fixtureOnly: true})));
 return {fixtureOnly: true, notice: 'Fixture tổng hợp; cấm xuất bản, không chứng minh có feed ưu đãi thật.',
  records, links: input.links};
}
