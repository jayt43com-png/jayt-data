import {legalAndBrandSafetyGate, gateSafetyInput, safetyAudit, writeSafetyAudit} from '../lib/legal-and-brand-safety-gate.mjs';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {prepareOffer, platformKey} from '../lib/fair-ranking.mjs';
import {listPriceEvidence, observedPrice} from '../lib/list-price-evidence.mjs';
import {calculateFinalPrice} from '../lib/final-price.mjs';
import {declaredPercentSale} from '../lib/declared-sale.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {createHash} from 'node:crypto';
import {currentTraffic} from '../lib/traffic.mjs';
import {auditPriceIntegrity} from '../lib/price-integrity-auditor.mjs';
import {catalogHygiene, catalogRejection} from '../lib/catalog-hygiene-and-diversity.mjs';
import {readFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {danangContext, contextPriority} from '../lib/danang-context-trigger.mjs';

export const PLATFORMS = Object.freeze(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']);
const HOUR = 3600000, BASIS = 'SAME_LISTING_SAME_OBSERVATION';
const need = (ok, code) => { if (!ok) throw Error(code); };
const fixture = value => value?.fixtureOnly === true || value?.publication === 'HELD_FIXTURE';
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const identity = row => JSON.stringify([platformKey(row), String(row.id)]);
const median = values => {
 if (!values.length) return null;
 const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const basisPoints = (saving, listing) => Number(BigInt(saving) * 10000n / BigInt(listing));
const cash = amount => new Intl.NumberFormat('vi-VN').format(amount) + 'đ';

// Local normalized job outputs only. Raw provider feeds must use their existing importers.
// Never inherit a batch timestamp: it is not an observation of its individual listings.
export function selectorInput(input) {
 need(input && typeof input === 'object', 'DEAL_INPUT_INVALID');
 const root = Array.isArray(input) ? {records: input} : input;
 const mark = (rows, parent) => {
  need(Array.isArray(rows), 'DEAL_RECORDS_INVALID');
  return rows.map(row => {
   need(row && typeof row === 'object' && !Array.isArray(row), 'DEAL_RECORD_INVALID');
   return {...row, fixtureOnly: fixture(root) || fixture(parent) || fixture(row)};
  });
 };
 let records;
 if (root.batches !== undefined) {
  need(Array.isArray(root.batches), 'DEAL_BATCHES_INVALID');
  records = root.batches.flatMap(batch => mark(batch?.records, batch));
 } else records = mark(root.records ?? root.items ?? root.catalog?.items, root);
 const couponBatch = root.coupons;
 const coupons = couponBatch === undefined ? [] : mark(Array.isArray(couponBatch) ? couponBatch : couponBatch.records, couponBatch);
 need(root.priceObservations === undefined || Array.isArray(root.priceObservations), 'DEAL_OBSERVATIONS_INVALID');
 return {records, coupons, priceObservations: root.priceObservations ?? [], goRoutes: root.goRoutes ?? {},
  brandPriceReferences: root.brandPriceReferences ?? [],
  fixtureOnly: fixture(root) || (root.batches ?? []).some(fixture) || records.some(fixture)};
}

const compareDeals = (a, b) => b.score - a.score || b.discountBasisPoints - a.discountBasisPoints ||
 b.savingVnd - a.savingVnd || a.ageHours - b.ageHours || compareText(a.platform, b.platform) || compareText(String(a.id), String(b.id));

// One best remaining item per available platform per round. A missing platform is
// reported, never filled with an unproven product or a different platform's label.
function balance(deals, topN) {
 const buckets = PLATFORMS.map(platform => deals.filter(row => row.platform === platform));
 const limit = buckets.reduce((sum, bucket) => sum + Math.min(topN, bucket.length), 0);
 const selected = [];
 for (let round = 0; round < Math.max(...buckets.map(bucket => bucket.length)); round++) {
  selected.push(...buckets.map(bucket => bucket[round]).filter(Boolean).sort(compareDeals));
 }
 // Keep reserve candidates until the shared shelf cap has been applied.
 return catalogHygiene(selected).records.slice(0, limit).map((row, index) => ({...row, rank: index + 1,
  platformRank: buckets[PLATFORMS.indexOf(row.platform)].findIndex(item => item === row) + 1,
  placementReason: 'TOP_PER_PLATFORM_ROUND_ROBIN'}));
}

function statistics(deals, exclusions, topN, inputCount, missing = false) {
 const byPlatform = Object.fromEntries(PLATFORMS.map(platform => {
  const rows = deals.filter(row => row.platform === platform), deep = rows.filter(row => row.discountBasisPoints >= 3000).length;
  return [platform, {eligible: missing ? null : rows.length, deep30: missing ? null : deep,
   missingFor12Deep: missing ? null : Math.max(0, 12 - deep),
   missingForTopN: missing ? null : Math.max(0, topN - rows.length), medianAgeHours: median(rows.map(row => row.ageHours))}];
 }));
 return {inputCount, eligibleCount: missing ? null : deals.length, byPlatform,
  deep30Count: missing ? null : deals.filter(row => row.discountBasisPoints >= 3000).length,
  medianAgeHours: median(deals.map(row => row.ageHours)),
  missingPlatforms: PLATFORMS.filter(platform => !byPlatform[platform].eligible),
  missingFor12DeepPerPlatform: missing ? null : Object.values(byPlatform).reduce((sum, row) => sum + row.missingFor12Deep, 0),
  excludedByReason: missing ? null : Object.fromEntries([...new Set(exclusions.map(row => row.reason))].sort().map(reason =>
   [reason, exclusions.filter(row => row.reason === reason).length]))};
}

export function selectDeals(input, options = {}) {
 const now = options.now ?? Date.now(), topN = options.topN ?? 12;
 const measured = currentTraffic(options.traffic, now);
 need(options.maxPriceVnd === undefined || Number.isSafeInteger(options.maxPriceVnd) && options.maxPriceVnd > 0, 'DEAL_PRICE_CEILING_INVALID');
 need(Number.isFinite(now) && !Number.isNaN(new Date(now).getTime()), 'DEAL_CLOCK_INVALID');
 need(Number.isSafeInteger(topN) && topN > 0 && topN <= 500, 'DEAL_TOP_N_INVALID');
 const normalized = selectorInput(input), exclusions = [];
 const context = danangContext({now, weather: options.weather ?? input.danangWeather, allowFixtures: options.allowFixtures});
 let deals = [];
 const opts = {...options, ...normalized, now, brandPriceReferences: [...(options.brandPriceReferences ?? []), ...normalized.brandPriceReferences]};
 normalized.coupons = gateSafetyInput(normalized.coupons, opts).input;
 const exclude = (row, reason) => exclusions.push({id: row.id ?? null, platform: platformKey(row), reason,
  ...(['SUSPECTED_BAIT_VARIANT', 'SALE_PRICE_ABOVE_30_DAY_MEDIAN'].includes(reason) ? {label: 'Nên đợi'} : {})});
 // Select the newest observation BEFORE eligibility checks: no revival of a stale
 // discount when a newer observation has no discount, is held, or is sold out.
 const groups = new Map();
 for (const row of normalized.records) {
  const key = identity(row), group = groups.get(key) ?? [];
  group.push(row); groups.set(key, group);
 }
 for (const group of groups.values()) {
  group.sort((a, b) => (sourceTime(b.observed_at ?? b.observedAt) || 0) - (sourceTime(a.observed_at ?? a.observedAt) || 0));
  const row = group[0], captured = sourceTime(row.observed_at ?? row.observedAt);
  if (group.some(item => !Number.isFinite(sourceTime(item.observed_at ?? item.observedAt)))) {
   for (const item of group) exclude(item, 'INVALID_OBSERVATION');
   continue;
  }
  const latest = group.filter(item => sourceTime(item.observed_at ?? item.observedAt) === captured);
  // Contradictory captures cannot be resolved by the order of input batches.
  if (new Set(latest.map(item => JSON.stringify(item))).size > 1) {
   for (const item of group) exclude(item, 'CONFLICTING_OBSERVATION');
   continue;
  }
  for (const item of group.slice(1)) exclude(item, 'SUPERSEDED_OBSERVATION');
  if (fixture(row) && options.allowFixtures !== true) { exclude(row, 'FIXTURE_NOT_REAL'); continue; }
  if (!PLATFORMS.includes(platformKey(row))) { exclude(row, 'UNSUPPORTED_PLATFORM'); continue; }
  if (!(captured <= now && now - captured <= 72 * HOUR)) { exclude(row, 'STALE_OR_FUTURE_OBSERVATION'); continue; }
  const hygieneReason = catalogRejection(row);
  if (hygieneReason) { exclude(row, hygieneReason); continue; }
  const safety = legalAndBrandSafetyGate(row, opts);
  if (!safety.eligible) { exclude(row, safety.reason); continue; }
  const prepared = prepareOffer(safety.record, opts);
  if (!prepared.record) { exclude(row, prepared.reason); continue; }
  const record = prepared.record, proof = record.discountEvidence ?? record.listingPriceEvidence;
  // Filter before ranking/capping, after newest-observation and source/affiliate gates.
  if (options.maxPriceVnd !== undefined && !(observedPrice(record) < options.maxPriceVnd)) {
   exclude(row, 'OUTSIDE_PRICE_BAND'); continue;
  }
  if (proof && (proof.basis != null && proof.basis !== BASIS ||
      ['id', 'item_id', 'product_id', 'seller_key', 'variant_key', 'spid'].some(key =>
       proof[key] != null && String(proof[key]) !== String(record[key])))) {
   exclude(row, 'DIFFERENT_LISTING_OR_OBSERVATION'); continue;
  }
  const integrity = auditPriceIntegrity(record, opts);
  if (!integrity.eligible) { exclude(row, integrity.code); continue; }
  // V2-11140: a record carrying ONLY the platform's declared percent (Shopee AccessTrade feed, no list price) is a tier B deal: no list price and no saving in dong are invented, the score uses the declared percent.
  const declared = record.declaredSalePct !== undefined ? declaredPercentSale({priceVnd: observedPrice(record), pct: record.declaredSalePct, platform: prepared.platform}) : null;
  const evidence = declared ? {status: 'AVAILABLE', strikePrice: null, declaredPct: declared.sale_pct_declared} : listPriceEvidence(record, opts);
  if (evidence.status !== 'AVAILABLE') { exclude(row, evidence.reason); continue; }
  const salePrice = observedPrice(record), listingPrice = declared ? null : evidence.strikePrice;
  const final = calculateFinalPrice(record, {...opts, coupons: normalized.coupons});
  const savingVnd = declared ? 0 : listingPrice - salePrice, discountBasisPoints = declared ? declared.sale_pct_declared * 100 : basisPoints(savingVnd, listingPrice);
  const ageHours = (now - captured) / HOUR;
  const trafficKey = createHash('sha256').update(JSON.stringify([prepared.platform, String(record.id)])).digest('hex').slice(0, 32);
  const clicks = measured?.byItem?.[trafficKey]?.clicks ?? 0;
  const scoreParts = {discount: discountBasisPoints, saving: Math.min(1000, Math.floor(savingVnd / 1000)),
   coupon: Math.min(1000, Math.floor(basisPoints(final.couponDiscount, listingPrice ?? salePrice) / 2)),
   freshness: Math.floor((72 - ageHours) / 72 * 200),
   evidencePenalty: record.source_updated_at || record.sourceUpdatedAt || record.priceSource?.source_updated_at ? 0 : -25};
  if (measured) scoreParts.behavior = Math.min(100, Math.floor(Math.log2(clicks + 1) * 10));
  const priority = contextPriority({...record, finalPrice: final.finalPrice}, context, options);
  scoreParts.context = priority.contextScore;
  const hours = Math.floor(ageHours), ageLabel = hours ? `${hours} giờ trước` : 'chưa đầy 1 giờ trước';
  const reason = declared ? `Giảm ${declared.sale_pct_declared}% · kiểm ${ageLabel}` : `Giảm ${Math.floor(discountBasisPoints / 100)}% · tiết kiệm ${cash(savingVnd)} · kiểm ${ageLabel}`;
  // Project only validated outbound URLs. Private provenance stays out of Studio payloads.
  deals.push({id: record.id, name: record.name, subType: record.subType ?? record.sub_type, platform: prepared.platform, listingPrice, salePrice,
   discountBasisPoints, savingVnd, finalPrice: final.finalPrice, couponDiscount: final.couponDiscount,
   totalSavingVnd: declared ? 0 : listingPrice - final.finalPrice, ...(declared ? {declaredSalePct: declared.sale_pct_declared} : {}), priceScope: final.priceScope,
   couponConditions: final.applicableCoupons[0] ?? null, observedAt: new Date(captured).toISOString(),
   expiresAt: record.expires_at ?? record.expiresAt ?? null, ageHours, scoreParts, ...priority,
   score: Object.values(scoreParts).reduce((sum, value) => sum + value, 0), reason,
   couponReason: final.couponDiscount ? `Thêm mã giảm ${cash(final.couponDiscount)} · còn ${cash(final.finalPrice)}; xem điều kiện` : null,
   evidence: {...evidence, sourceUrl: record.aff_link, basis: BASIS},
   ...(integrity.priceIntegrityBadge ? {priceIntegrityBadge: integrity.priceIntegrityBadge} : {}),
   aff_link: record.aff_link, publicLinks: {source: record.aff_link}, fixtureOnly: fixture(record)});
 }
 const hygiene = catalogHygiene(deals, {compare: compareDeals, diversity: false});
 for (const entry of hygiene.exclusions) exclude(entry.record, entry.reason);
 deals = hygiene.records;
 const diverse = rows => catalogHygiene(rows).records;
 const ranking = diverse(balance(deals, topN)).map((row, index) => ({...row, rank: index + 1}));
 const deepDeals = deals.filter(row => row.discountBasisPoints >= 3000);
 const deepRanking = diverse(balance(deepDeals, topN)).map((row, index) => ({...row, rank: index + 1}));
 const perPlatform = Object.fromEntries(PLATFORMS.map(platform => [platform,
  diverse(deals.filter(row => row.platform === platform)).slice(0, topN).map((row, index) => ({...row, rank: index + 1}))]));
 const allExported = [...ranking, ...Object.values(perPlatform).flat(), ...deepRanking];
 const result = {schema: 'jayt-deal-ranking-v1', mode: 'DRY_RUN', generatedAt: new Date(now).toISOString(),
  contextExpiresAt: context.expiresAt,
  validUntil: allExported.length ? new Date(Math.min(sourceTime(context.expiresAt), ...allExported.map(row => Math.min(sourceTime(row.observedAt) + 72 * HOUR,
   row.expiresAt ? sourceTime(row.expiresAt) : Infinity, row.couponConditions ? sourceTime(row.couponConditions.expiresAt) : Infinity)))).toISOString() : null,
  status: deals.length ? 'RANKED_OFFLINE' : 'NO_ELIGIBLE_DEALS',
  publication: deals.some(row => row.fixtureOnly) || normalized.fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED',
  policy: {basis: BASIS, maxAgeHours: 72, topN, deepThresholdPercent: 30, targetDeepPerPlatform: 12,
   balance: 'EQUAL_PLATFORM_ROUNDS', score: 'discount basis points + min(saving VND / 1000, 1000) + min(coupon basis points / 2, 1000) + freshness 0..200 - 25 if source update absent + context priority 0..4200'},
  ranking, shelves: {dealToday: deepRanking, dealOfDay: deepRanking, byPlatform: perPlatform},
  metrics: {...statistics(deals, exclusions, topN, normalized.records.length), catalogHygiene: {
   duplicates: hygiene.counts.duplicates, outOfStock: exclusions.filter(row => row.reason === 'SOURCE_OUT_OF_STOCK').length,
   lowRating: exclusions.filter(row => row.reason === 'SOURCE_LOW_RATING').length}}, exclusions: exclusions.sort((a, b) =>
   compareText(JSON.stringify(a), JSON.stringify(b))),
  affiliateGate: {status: 'HELD', redirectVerification: 'NOT_CHECKED_OFFLINE'}};
 result.honestyGate = honestyGate(result, input, options);
 need(result.honestyGate.status === 'PASS', 'DEAL_HONESTY_GATE_FAILED');
 return result;
}

// Recompute source evidence and conditional coupon arithmetic for every exported row.
// Missing input is handled separately and never claims a measured gate.
export function honestyGate(result, input, options = {}) {
 const normalized = selectorInput(input), now = sourceTime(result.generatedAt), failures = [];
 const context = danangContext({now, weather: options.weather ?? input.danangWeather, allowFixtures: options.allowFixtures});
 normalized.coupons = gateSafetyInput(normalized.coupons, {...normalized, now}).input;
 const rows = [...result.ranking, ...result.shelves.dealToday, ...result.shelves.dealOfDay,
  ...Object.values(result.shelves.byPlatform).flat()];
 for (const shelf of [result.ranking, result.shelves.dealToday, result.shelves.dealOfDay, ...Object.values(result.shelves.byPlatform)]) {
  const clean = catalogHygiene(shelf).records;
  if (clean.length !== shelf.length || clean.some((row, index) => row !== shelf[index])) failures.push({reason: 'CATALOG_HYGIENE_FAILED'});
 }
 for (const row of rows) {
  const original = normalized.records.find(item => identity(item) === identity(row) &&
   sourceTime(item.observed_at ?? item.observedAt) === sourceTime(row.observedAt));
  const safety = original && legalAndBrandSafetyGate(original, {...options, ...normalized, now});
  const prepared = safety?.eligible && prepareOffer(safety.record, {...options, ...normalized, now});
  const record = prepared?.record, declaredRow = record && row.declaredSalePct !== undefined && record.declaredSalePct === row.declaredSalePct ? declaredPercentSale({priceVnd: observedPrice(record), pct: record.declaredSalePct, platform: prepared.platform}) : null;
  const evidence = record && (declaredRow ? {status: 'AVAILABLE', strikePrice: null} : listPriceEvidence(record, {...normalized, now}));
  const final = record && calculateFinalPrice(record, {...options, ...normalized, now});
  const integrity = record && auditPriceIntegrity(record, {...normalized, now});
  const priority = record && contextPriority({...record, finalPrice: final.finalPrice}, context, options);
  if (!record || catalogRejection(original) || evidence.status !== 'AVAILABLE' || evidence.strikePrice !== (declaredRow ? null : row.listingPrice) || (declaredRow ? row.listingPrice !== null || row.savingVnd !== 0 || row.discountBasisPoints !== declaredRow.sale_pct_declared * 100 : false) ||
      !integrity.eligible || integrity.priceIntegrityBadge !== row.priceIntegrityBadge ||
      observedPrice(record) !== row.salePrice || !declaredRow && (row.listingPrice - row.salePrice !== row.savingVnd ||
      basisPoints(row.savingVnd, row.listingPrice) !== row.discountBasisPoints) ||
      final.finalPrice !== row.finalPrice || final.couponDiscount !== row.couponDiscount ||
      row.totalSavingVnd !== (declaredRow ? 0 : row.listingPrice - row.finalPrice) || row.aff_link !== record.aff_link ||
      row.publicLinks.source !== row.aff_link || row.evidence.sourceUrl !== row.aff_link ||
      row.evidence.basis !== BASIS || row.ageHours !== (now - sourceTime(row.observedAt)) / HOUR ||
      row.contextTag !== priority?.contextTag || row.contextScore !== priority?.contextScore || row.scoreParts.context !== priority?.contextScore ||
      row.score !== Object.values(row.scoreParts).reduce((sum, value) => sum + value, 0) ||
      row.ageHours < 0 || row.ageHours > 72 ||
      JSON.stringify(row.couponConditions) !== JSON.stringify(final.applicableCoupons[0] ?? null) ||
      fixture(record) && options.allowFixtures !== true) failures.push({id: row.id, platform: row.platform});
 }
 return {status: failures.length ? 'FAIL' : 'PASS', checked: rows.length, eligible: result.metrics.eligibleCount,
  scope: 'OFFLINE_SAME_LISTING_PRICE_FRESHNESS_COUPON_AND_AFFILIATE_STRUCTURE', failures};
}

export function rankingReport(result) {
 const missing = result.status === 'NEEDS_DATA', number = value => value === null ? 'chưa đo' : value;
 const lines = ['# V2-267 · Bộ chọn deal sâu', '', `Trạng thái: ${result.status}. Kiểm lúc ${result.generatedAt}.`,
  `Đầu vào: ${number(result.metrics.inputCount)} món; hợp lệ: ${number(result.metrics.eligibleCount)}; trung vị độ cũ: ${number(result.metrics.medianAgeHours)} giờ.`,
  '', '| Sàn | Deal hợp lệ | Giảm ≥30% | Thiếu để đủ 12 | Trung vị độ cũ (giờ) |', '| --- | ---: | ---: | ---: | ---: |'];
 for (const platform of PLATFORMS) {
  const row = result.metrics.byPlatform[platform];
  lines.push(`| ${platform} | ${number(row.eligible)} | ${number(row.deep30)} | ${number(row.missingFor12Deep)} | ${number(row.medianAgeHours)} |`);
 }
 lines.push('', `${missing ? 'Sàn chưa đo' : 'Sàn chưa có deal đủ chuẩn'}: ${result.metrics.missingPlatforms.join(', ') || 'không'}.`,
  'Mỗi kệ Deal hôm nay và Deal của ngày dùng cùng kho deal giảm ≥30%; các cột thiếu áp dụng riêng cho từng sàn ở cả hai kệ, không cộng nhân đôi.',
  `Thiếu tổng để mỗi sàn có 12 deal sâu: ${number(result.metrics.missingFor12DeepPerPlatform)}.`,
  `Honesty gate: ${result.honestyGate.status}; ${number(result.honestyGate.checked)} lượt kiểm đầu ra.`,
  `Affiliate: ${result.affiliateGate.status}; chỉ kiểm cấu trúc cục bộ, chưa theo chuyển hướng tới sàn. Không xuất bản.`,
  'Studio phải dùng observedAt/expiresAt và tuổi tối đa 72 giờ để ẩn dữ liệu quá hạn, đồng thời kiểm lại điều kiện mã tại thời điểm hiển thị.');
 if (missing) lines.push('', 'Chưa có đầu vào catalog thật để đo: tệp vắng mặt hoặc chứa fixture. Các số chưa đo không phải số 0. Không dùng dữ liệu mẫu hoặc số liệu trong đề bài thay dữ liệu thật.');
 else lines.push('', `Loại theo lý do: ${JSON.stringify(result.metrics.excludedByReason)}.`,
  'Món không có bằng chứng giảm bị ẩn khỏi đầu ra Deal; catalog nguồn không bị sửa. Mỗi vòng lấy một món tốt nhất còn lại của từng sàn có dữ liệu; chỉ bù lượt bằng các sàn thực sự có deal hợp lệ.');
 if (result.contractFixture) lines.push('',
  'GIẢ ĐỊNH: dùng hợp đồng đầu ra job đã chuẩn hóa trong config/deal-selector-input.schema.json; không tự dựng catalog thật.',
  `Fixture tổng hợp: ${result.contractFixture.inputCount} món; honesty-gate ${result.contractFixture.honestyGate.status}; chỉ kiểm hợp đồng, không tính vào số deal thật.`,
  'Phạm vi mã đã hoàn tất; đo catalog thật còn NEEDS_DATA. Fixture không được xuất vào kệ hoặc dùng để chứng minh affiliate đã chuyển hướng.');
 lines.push('', 'Chạy lại khi có catalog: `node scripts/deal-selector.mjs --input preview-commerce-catalog.json --top-n 12`.',
  'Đầu vào nhận mảng sản phẩm hoặc records/items/catalog.items; nhiều job dùng batches[].records, coupons (mảng hoặc records), priceObservations và goRoutes. Chỉ nhận đầu ra chuẩn hóa từ job, không tự đọc feed thô hay kéo mạng.',
  'Điểm: phần trăm giảm thật (điểm cơ bản) + tiền tiết kiệm (tối đa 1.000 điểm) + mã hợp lệ (tối đa 1.000 điểm) + độ tươi (0–200 điểm); trừ 25 nếu thiếu giờ cập nhật nguồn phụ. Thiếu bằng chứng giảm chính bị loại hoàn toàn.');
 return lines.join('\n') + '\n';
}

export async function runDealSelector({inputFile = 'preview-commerce-catalog.json', outputFile = 'state/deal-ranking.json',
 reportFile = 'state/V2-267.report.md', statusFile = dirname(outputFile) + '/V2-267.status.json', now = Date.now(), topN = 12, historyDir} = {}) {
 need(new Set([inputFile, outputFile, reportFile, statusFile].map(file => resolve(file))).size === 4, 'DEAL_OUTPUT_PATH_COLLISION');
 need(Number.isFinite(now) && !Number.isNaN(new Date(now).getTime()), 'DEAL_CLOCK_INVALID');
 need(Number.isSafeInteger(topN) && topN > 0 && topN <= 500, 'DEAL_TOP_N_INVALID');
 let input;
 try { input = JSON.parse((await readFile(inputFile, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 let result;
 if (input !== undefined) {
  const normalized = selectorInput(input), history = await readFeedPriceHistory({directory: historyDir, now, minimumDays: 0, records: normalized.records});
  result = selectDeals({...normalized, priceObservations: [...normalized.priceObservations, ...history]}, {now, topN});
 }
 else {
  // Explicit synthetic clock and held fixtures: never substitute for real catalog metrics.
  const {dealSelectorSample, now: fixtureNow} = await import('../fixtures/deal-selector.sample.mjs');
  const sample = await dealSelectorSample();
  const checked = selectDeals(sample, {now: fixtureNow, topN, allowFixtures: true});
  need(checked.publication === 'HELD_FIXTURE' && PLATFORMS.every(platform =>
   checked.metrics.byPlatform[platform].deep30 === 15), 'DEAL_CONTRACT_FIXTURE_FAILED');
  result = {schema: 'jayt-deal-ranking-v1', mode: 'DRY_RUN', generatedAt: new Date(now).toISOString(),
   status: 'NEEDS_DATA', publication: 'HELD', inputFile, ranking: [], validUntil: null,
   shelves: {dealToday: [], dealOfDay: [], byPlatform: Object.fromEntries(PLATFORMS.map(key => [key, []]))},
   metrics: statistics([], [], topN, null, true), exclusions: [],
   honestyGate: {status: 'NOT_RUN_MISSING_INPUT', checked: null},
   affiliateGate: {status: 'HELD', redirectVerification: 'NOT_CHECKED_OFFLINE'},
   contractFixture: {fixtureOnly: true, publication: checked.publication, generatedAt: checked.generatedAt,
    inputCount: checked.metrics.inputCount, honestyGate: checked.honestyGate}};
 }
 const normalized = input === undefined ? null : selectorInput(input);
 const safety = gateSafetyInput(normalized ?? {}, {now, brandPriceReferences: normalized?.brandPriceReferences ?? []});
 await writeSafetyAudit(safety.audit);
 if (normalized?.fixtureOnly) {
  result = {...result, status: 'NEEDS_DATA', publication: 'HELD_FIXTURE',
   ranking: [], validUntil: null,
   shelves: {dealToday: [], dealOfDay: [], byPlatform: Object.fromEntries(PLATFORMS.map(key => [key, []]))},
   metrics: statistics([], [], topN, null, true), exclusions: [],
   honestyGate: {status: 'NOT_RUN_FIXTURE_INPUT', checked: null},
   contractFixture: {fixtureOnly: true, publication: 'HELD_FIXTURE', generatedAt: result.generatedAt,
    inputCount: normalized.records.length, honestyGate: result.honestyGate}};
 }
 const needsRealCatalog = result.status === 'NEEDS_DATA' || normalized?.fixtureOnly || normalized?.records.some(fixture);
 const status = {item: 'V2-267', status: 'DONE', scope: 'OFFLINE_SELECTOR_AND_CONTRACT', generatedAt: result.generatedAt,
  realCatalog: {status: needsRealCatalog ? 'NEEDS_DATA' : 'MEASURED_OFFLINE', inputFile,
   metrics: result.metrics, honestyGate: result.honestyGate},
  contract: 'config/deal-selector-input.schema.json', fixture: 'fixtures/deal-selector.sample.mjs',
  assumption: 'GIẢ ĐỊNH: các feed dùng đầu ra job đã chuẩn hóa; fixture chỉ kiểm hợp đồng, không thay catalog thật.',
  contractFixture: result.contractFixture ?? null, publication: result.publication,
  affiliateGate: result.affiliateGate};
 for (const file of [outputFile, reportFile, statusFile]) await mkdir(dirname(file), {recursive: true});
 await writeFile(outputFile, JSON.stringify(result, null, 2) + '\n');
 await writeFile(reportFile, rankingReport(result));
 await writeFile(statusFile, JSON.stringify(status, null, 2) + '\n');
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, flags = {'--input': 'inputFile', '--output': 'outputFile', '--report': 'reportFile', '--status': 'statusFile', '--now': 'now', '--top-n': 'topN'};
  for (let i = 0; i < args.length; i++) {
   const key = flags[args[i]], value = args[++i];
   need(key && !Object.hasOwn(options, key) && value && !value.startsWith('--'), 'DEAL_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : key === 'topN' ? Number(value) : value;
  }
  const result = await runDealSelector(options);
  process.stdout.write(JSON.stringify({status: 'DONE', realCatalog: result.status,
   honestyGate: result.honestyGate.status, fixtureHonestyGate: result.contractFixture?.honestyGate.status ?? null}) + '\n');
 } catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
}
