import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {collectMarketplaceCoupons} from './marketplace-coupon-job.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';
import {sourceTime} from '../lib/data-window.mjs';

const requirements = {
 'coupon-lazada': {owner: 'Tổng Điều Hành', inputFiles: ['state/inbox/lazaffiliate-coupons.csv'],
  requiredFields: ['id', 'code', 'title', 'source_url', 'member_id', 'aff_link', 'observed_at', 'start_time', 'end_time'],
  instruction: 'Nạp coupon thật còn hạn, điều kiện và link LazAffiliate đã cấp cho member JayT; CSV là hợp đồng GIẢ ĐỊNH, cần đối chiếu bản xuất portal. Lazada AccessTrade vẫn chờ duyệt.'},
 'coupon-tiktokshop': {owner: 'Tổng Điều Hành', inputFiles: ['state/inbox/coupons-accesstrade.json'],
  requiredFields: ['endpoint', 'observed_at', 'data[].merchant', 'data[].campaign_id', 'data[].status', 'data[].link', 'data[].aff_link', 'data[].coupons[].coupon_code', 'data[].start_time', 'data[].end_time'],
  instruction: 'Snapshot Coupon API is_next_day_coupon=false có mã, lợi ích và hạn thật của TikTok Shop; product feed V2-222 không thay thế coupon.'},
 'coupon-freeship': {owner: 'Tổng Điều Hành', inputFiles: ['state/inbox/coupons-accesstrade.json', 'state/inbox/lazaffiliate-coupons.csv'],
  requiredFields: ['coupon_code hoặc code', 'điều kiện miễn phí vận chuyển', 'observed_at', 'start_time', 'end_time', 'link affiliate JayT'],
  instruction: 'Cần ít nhất một mã freeship có nguồn và hạn thật từ một trong hai inbox; không suy mã từ sản phẩm.'},
 'dn-menu-prices': {owner: 'Flash và Tổng Điều Hành', inputFiles: ['state/editorial/dn-venues.json'],
  requiredFields: ['venues[].id', 'venues[].dishes[].id', 'price_per_person.min', 'price_per_person.max', 'price_per_person.currency=VND', 'price_per_person.unit=person', 'price_per_person.source_url', 'price_per_person.observed_at', 'price_per_person.expires_at'],
  instruction: 'Nhập từ menu công khai cho Mì Quảng và các món đang hiển thị, kèm danh sách id món/quán; không chia giá món nhóm thành giá/người khi chưa rõ khẩu phần.'},
 'dn-opening-hours': {owner: 'Flash và Tổng Điều Hành', inputFiles: ['state/editorial/dn-venues.json'],
  requiredFields: ['venues[].id', 'hours.intervals[].days', 'hours.intervals[].open', 'hours.intervals[].close', 'hours.intervals[].closes_next_day', 'hours.source_url', 'hours.observed_at', 'hours.expires_at'],
  instruction: 'Nhập lịch tuần theo giờ Việt Nam và nguồn công khai còn hạn; đánh dấu rõ ca qua đêm, không suy giờ đóng từ tài liệu ý tưởng.'}
};

export function collectD5Data(input = {}, {now = Date.now()} = {}) {
 const coupons = ['coupon-lazada', 'coupon-tiktokshop', 'coupon-freeship'].map(job => collectMarketplaceCoupons(input, {job, now}));
 const venues = projectDanangVenues(input.venues ?? {venues: []}, {now});
 const sources = coupons.map(result => ({job: result.job, status: result.status, label: result.label, candidates: result.records.length,
  rejected: result.held.length, publication: result.publication, reason: result.reason}));
 sources.push({job: 'dn-menu-prices', status: venues.prices ? 'READY_OFFLINE' : 'MISSING', label: venues.prices ? 'Có dữ liệu nguồn' : 'chưa có', candidates: venues.prices},
  {job: 'dn-opening-hours', status: venues.hours ? 'READY_OFFLINE' : 'MISSING', label: venues.hours ? 'Có dữ liệu nguồn' : 'chưa có', candidates: venues.hours});
 const missingPrices = venues.venues.flatMap(venue => venue.dishes.filter(dish => dish.priceState === 'MISSING').map(dish => ({venue_id: venue.id, dish_id: dish.id, reason: dish.priceReason})));
 const missingHours = venues.venues.filter(venue => venue.hoursState === 'MISSING').map(venue => ({venue_id: venue.id, reason: venue.hoursReason}));
 for (const [job, fields] of [['dn-menu-prices', missingPrices], ['dn-opening-hours', missingHours]]) {
  const source = sources.find(source => source.job === job);
  if (fields.length && source.candidates) { source.status = 'PARTIAL'; source.label = 'Còn thiếu dữ liệu nguồn'; }
 }
 const needsData = sources.filter(source => source.status !== 'READY_OFFLINE').map(source => ({job: source.job, status: 'NEEDS_DATA',
  ...requirements[source.job], missingRecords: source.job === 'dn-menu-prices' ? missingPrices : source.job === 'dn-opening-hours' ? missingHours : [],
  reason: source.reason ?? 'SOURCE_FIELDS_MISSING_OR_EXPIRED'}));
 const fixtureOnly = input.fixtureOnly === true || coupons.some(result => result.fixtureOnly) || venues.fixtureOnly;
 const couponCount = coupons.reduce((sum, result) => sum + result.records.length, 0);
 return {schema: 'jayt-d5-data-v1', item: 'V2-248', prepared_at: new Date(now).toISOString(), mode: 'DRY_RUN', writes: 0,
  fixtureOnly, publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', coupons, venues,
  opc: {result: 'DONE', scope: 'OFFLINE_DATA_CONTRACT', status: needsData.length ? 'NEEDS_DATA' : 'READY_OFFLINE', sources, needsData,
   assumptions: ['GIẢ ĐỊNH: CSV coupon LazAffiliate là bảng trao đổi chuẩn hóa, chưa xác minh schema xuất portal.',
    'GIẢ ĐỊNH: fixture tự dựng chỉ chứng minh mã xử lý; không chứng minh có coupon, giá hay giờ quán thật.'],
   honestyGate: couponCount ? coupons.every(result => !result.records.length || result.honestyGate.status === 'PASS') ? 'PASS' : 'FAIL' : 'NO_DATA',
   affiliateGate: couponCount ? coupons.every(result => !result.records.length || result.affiliateGate.status === 'PASS') ? 'PASS' : 'FAIL' : 'NO_DATA',
   affiliateScope: 'STRUCTURE_ONLY',
   redirectVerification: 'NOT_CHECKED_OFFLINE'}};
}
async function optional(file, json = true) {
 try { const value = await readFile(file, 'utf8'); return json ? JSON.parse(value.replace(/^\uFEFF/, '')) : value; }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
export async function runD5DataJob({inputFile, statusFile, now = Date.now()} = {}) {
 const input = inputFile ? JSON.parse(await readFile(inputFile, 'utf8')) : {
  accessTrade: await optional(new URL('../state/inbox/coupons-accesstrade.json', import.meta.url)),
  lazAffiliateCsv: await optional(new URL('../state/inbox/lazaffiliate-coupons.csv', import.meta.url), false),
  venues: await optional(new URL('../state/editorial/dn-venues.json', import.meta.url))
 };
 const result = collectD5Data(input, {now});
 if (statusFile) await writeFile(statusFile, JSON.stringify({schema: result.schema, item: result.item, prepared_at: result.prepared_at,
  mode: result.mode, writes: 0, fixtureOnly: result.fixtureOnly, publication: result.publication, ...result.opc}, null, 1) + '\n');
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--input': 'inputFile', '--status-file': 'statusFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('D5_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  process.stdout.write(JSON.stringify(await runD5DataJob(options)) + '\n');
 } catch { process.stderr.write('D5_DATA_JOB_FAILED\n'); process.exitCode = 1; }
}
