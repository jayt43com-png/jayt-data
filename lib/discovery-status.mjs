import {DISCOVERY_BUCKETS, inventoryHealth} from '../src/discovery.js';

const inputs = {
 books: {inputFiles: ['state/inbox/discovery.json', 'state/books.status.json', 'state/inbox/books-redirects.json', 'state/inbox/book-coupons.json'],
  required: ['tiki.csv hoặc tiki.csvFile (tiki.vn.csv nguyên bản)', 'tiki.observed_at (Last-Modified nguồn, dưới 24 giờ)',
   'tiki.products[spid]: status, observed_at, body Tiki API v2 có giá, tồn kho, ISBN và ảnh đúng sách',
   'tiki.affiliates[spid]: link JayT đã cấp', 'redirectWitnesses[id]: đích cuối có mã theo dõi JayT',
   'bookCoupons: observed_at, data[] Coupon API có category Sách, campaign_id, status, mã, điều kiện, link JayT và hạn'],
  instruction: 'Nạp ít nhất 35 sách giảm từ 20 phần trăm; không tính coupon thành đầu sách.'},
 coffee_offers: {inputFiles: ['state/inbox/partner-offers.json', 'state/partners/at-campaign-status.json', 'state/inbox/discovery-marketplace.json'],
  required: ['partnerOffers.campaigns và campaignStatus đã kiểm dưới 24 giờ', 'partnerOffers.responses: Coupon API Highlands và The Coffee House còn hạn, giờ và cửa hàng áp dụng',
   'marketplaceFeed.records: ly giữ nhiệt, cà phê gói/văn phòng hoặc e-voucher, giá và thời gian nguồn, link JayT', 'redirectWitnesses[id]'],
  instruction: 'Nạp ít nhất 5 ứng viên; job partner-offers-highlands và partner-offers-thecoffeehouse đã có trong runner, chỉ dry-run.'},
 cinema_dn: {inputFiles: ['state/editorial/discovery-manual.json', 'state/inbox/discovery.json'],
  required: ['manual.records: nguồn lịch chính thức CGV, Galaxy, Metiz, Lotte, Starlight', 'observed_at, expires_at tối đa 24 giờ, reviewed_by',
   'affiliate_url đã cấp, chiến dịch được duyệt và redirectWitnesses[id] có theo dõi ở đích'],
  instruction: 'Nhập 5 lối tắt sau khi kiểm trang lịch chính thức; cấu hình chiến dịch rạp chỉ sau khi có bằng chứng được duyệt. OFFICIAL_NO_AFFILIATE chỉ lưu nội bộ, không phát link thô.'},
 events_dn: {inputFiles: ['state/editorial/discovery-manual.json', 'state/inbox/discovery.json'],
  required: ['manual.records: id, title, source_url, observed_at, expires_at, location, start_at, end_at',
   'recurring=true: exceptions_checked_at từ thông báo ngoại lệ tuần này', 'affiliate_url đã cấp, chiến dịch được duyệt và redirectWitnesses[id]'],
  instruction: 'Nhập ít nhất 5 hoạt động có ngày cụ thể; hạn không sau end_at, tối đa 7 ngày; không tự gia hạn tuần sau.'}
};

// Operational state never counts test fixtures as live inventory. Missing data
// is a handoff for the operator, not a reason to mark the code work BLOCKED.
export function discoveryStatus(result, {now = Date.now()} = {}) {
 const needsData = Object.entries(DISCOVERY_BUCKETS).flatMap(([bucket, minimum]) => {
  const rows = result.records.filter(row => row.bucket === bucket);
  const fixtureOnly = result.fixtureOnly || rows.some(row => row.fixtureOnly);
  const missingRedirects = rows.filter(row => result.affiliateGate.held_actions.includes(row.id)).map(row => row.id);
  const verified = !fixtureOnly && result.publication === 'READY_TO_PUBLISH';
  if (rows.length >= minimum && verified) return [];
  return [{bucket_key: bucket, status: 'NEEDS_DATA', owner: 'Tổng Điều Hành; Flash nhập phim và sự kiện', minimum,
   reason: fixtureOnly ? 'FIXTURE_IS_NOT_LIVE_DATA' : rows.length < minimum ? 'INSUFFICIENT_CURRENT_SOURCE_RECORDS' : 'FINAL_TRACKING_NOT_WITNESSED',
   ...inputs[bucket], missingRedirects}];
 });
 return {schema: result.schema, item: result.item, result: 'DONE', scope: 'OFFLINE_DATA_CONTRACT_AND_VALIDATION',
  status: needsData.length ? 'NEEDS_DATA' : 'READY_OFFLINE', mode: result.mode, prepared_at: new Date(now).toISOString(),
  fixtureOnly: result.fixtureOnly, publication: result.publication, writes: 0,
  buckets: inventoryHealth(result.records, {now, fixtureOnly: result.fixtureOnly, publication: result.publication}),
  coffeeInventory: result.coffeeInventory, crossSell: result.crossSell, honestyGate: result.honestyGate, affiliateGate: result.affiliateGate,
  needsData, assumptions: ['GIẢ ĐỊNH: hợp đồng manual và inbox dùng cấu trúc adapter trong repo; Tổng Điều Hành đối chiếu bản nguồn trước khi nạp.',
   'GIẢ ĐỊNH: fixture tự dựng chỉ kiểm mã; không chứng minh giá, ưu đãi, lịch chiếu, sự kiện hoặc redirect thật.']};
}
