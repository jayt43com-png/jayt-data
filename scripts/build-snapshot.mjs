import {withCampaign, normalizeSnapshotBody} from '../lib/aff-campaign.mjs';
import {lamSachDeals} from '../lib/lam-sach-deal.mjs';
import {assertSnapshotWrite, giuSanHut} from '../lib/snapshot-write-gate.mjs';
import {legalAndBrandSafetyGate, gateSafetyInput, safetyAudit, writeSafetyAudit} from '../lib/legal-and-brand-safety-gate.mjs';
import {collectLocalImgPaths, probeLiveLocalImages, stripUndeployedEventImages, fillD1FromBundle} from '../lib/d1-fill-from-bundle.mjs';
import {tagCouponChannels} from '../lib/coupon-channel.mjs';
import {applyUsedConditionHygiene, sanitizeProductTitle} from '../lib/deal-title-hygiene.mjs';
import {snapshotRatingFields} from '../lib/product-ratings.mjs';
import {withPlatformRating} from '../lib/platform-ratings.mjs';
import {snapshotUsedGoPaths} from '../lib/snapshot-used-gopaths.mjs';
import {catalogHygiene, catalogRejection, travelOfferKey} from '../lib/catalog-hygiene-and-diversity.mjs';
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {statSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {selectDeals, selectorInput} from './deal-selector.mjs';
import {docNhuCau, dungNhuCau} from '../lib/nhu-cau-mon.mjs';
import nhuCauMon from '../config/nhu-cau-mon.json' with {type: 'json'};
import {guardRecord, guardVenueFact} from '../lib/truth-and-affiliate-guard.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';
import {chonQuanOsm, tenKe} from '../lib/dn-ke-hop-tui.mjs';
import {refreshDanangFeed} from './danang-live-job.mjs';
import {collectDanangCards} from '../lib/danang-card-inventory.mjs';
import {platformKey} from '../lib/fair-ranking.mjs';
import {rankDeals, applyPriceFit} from '../lib/rank-deals.mjs';
import {listingTradedProof} from '../lib/listing-traded-proof.mjs';
import {observationMatchesRow} from '../lib/observation-sources.mjs';
import {compactPayloadBody, packPayload} from '../lib/payload-compact.mjs';
import {historySaving, historyListingFields, guardHistorySaving} from '../lib/history-saving.mjs';
import {khopReasonSnapshot} from '../lib/khop-reason.mjs';
import {menuShelfRows} from '../lib/danang-menu.mjs';
import {movieShowtimesBlock, cinemaShowtimeCards} from '../lib/movie-showtimes-block.mjs';
import {dnUuDaiChuoiKhoi} from '../lib/dn-uu-dai-chuoi.mjs';
import {liveScheduleBlock} from '../lib/shopee-live-schedule.mjs';
import {danangLandmarksBlock, venueImages, brandMatcher, eventPhotoMatcher, danangLedgerReasons, danangPhotoReason, danangMenuPhotoReason, danangPhotoCoverage, hasAiPhotoMarker, isAiPhotoMarker, DANANG_PHOTO_REASONS} from '../lib/danang-photo-block.mjs';
import {isAllowedEventImageUrl} from '../lib/venue-events.mjs';
const normEventUrl = value => typeof value === 'string' ? value.trim().replace(/^https:\/\/www\./i, 'https://').replace(/\/+$/, '').toLowerCase() : null;
function isAllowedEventSourceUrl(value) {
 if (typeof value !== 'string') return false;
 const raw = value.trim();
 if (!/^https:\/\/[^/?#:@\\]+(?:\/|$)/i.test(raw)) return false;
 try {
  const u = new URL(raw);
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && host === 'danangfantasticity.com';
 } catch { return false; }
}
function isTrustedEventLedgerRecord(record) {
 return Boolean(record && isAllowedEventSourceUrl(record.source_url) && (record.source_image_url == null || isAllowedEventImageUrl(record.source_image_url)));
}
export function trustedEventPhotoLedger(ledger) {
 if (!ledger || typeof ledger !== 'object') return ledger;
 return {...ledger, events: (Array.isArray(ledger.events) ? ledger.events : []).filter(isTrustedEventLedgerRecord)};
}
export function createDanangEventPhotoMatcher(ledger) {
 return eventPhotoMatcher(trustedEventPhotoLedger(ledger));
}
function hasUntrustedEventLedgerRecord(event, ledger) {
 const id = typeof event?.id === 'string' && event.id.trim() ? event.id.trim() : null;
 const src = normEventUrl(event?.source_url);
 return (Array.isArray(ledger?.events) ? ledger.events : []).some(rec =>
  rec && !isTrustedEventLedgerRecord(rec) &&
  ((id && rec.event_id === id) || (src && normEventUrl(rec.source_url) === src))
 );
}
export function applyDanangEventPhoto(item, {raw = null, eventPhoto = null, usedSrc = null, landmarkLedger = null, deriveMediaFn = null, kind = 'poster'} = {}) {
 if (!item || typeof item !== 'object') return null;
 const eventRef = raw && typeof raw === 'object' ? {...raw, id: raw.id ?? item.id, source_url: raw.source_url ?? item.source_url} : {id: item.id, source_url: item.source_url};
 const matched = raw?.aiGenerated === true ? null : (
  (typeof eventPhoto === 'function' ? eventPhoto(eventRef) : null) ??
  (raw && raw.id !== item.id && typeof eventPhoto === 'function' ? eventPhoto({id: item.id, source_url: raw.source_url ?? item.source_url}) : null)
 );
 const fallbackMedia = () => typeof deriveMediaFn === 'function' ? deriveMediaFn({...item, kind, image: null}) : {src: null, srcset: '', width: null, height: null, fallback: {active: true, excludeFromImageRow: true}};
 if (matched && typeof matched.src === 'string' && matched.src.startsWith('/img/') && ![matched.src, matched.source_url].some(isAiPhotoMarker) && !usedSrc?.has(matched.src)) {
  item.image = null;
  delete item.photo_credit;
  const baseMedia = fallbackMedia();
  usedSrc?.add(matched.src);
  item.image = matched.src;
  item.photo_credit = {source_url: matched.source_url, page_url: matched.source_url};
  item.media = {...baseMedia, src: matched.src, srcset: '', width: matched.width, height: matched.height, fallback: {...(baseMedia?.fallback ?? {}), active: false, excludeFromImageRow: false}};
  delete item.photo_reason;
  return null;
 }
 const existingSrc = item.media?.src;
 if (
  raw?.aiGenerated !== true &&
  typeof existingSrc === 'string' &&
  existingSrc.startsWith('/') &&
  !existingSrc.startsWith('//') &&
  !existingSrc.includes('\\') &&
  item.media?.fallback?.active === false &&
  ![item.image, existingSrc, item.photo_credit?.source_url, item.photo_credit?.page_url].some(isAiPhotoMarker)
 ) {
  if (!item.image) item.image = existingSrc;
  delete item.photo_reason;
  return null;
 }
 const aiBlocked = raw?.aiGenerated === true || [item.image, existingSrc, item.photo_credit?.source_url, item.photo_credit?.page_url, matched?.src, matched?.source_url].some(isAiPhotoMarker);
 item.image = null;
 delete item.photo_credit;
 item.media = fallbackMedia();
 if (aiBlocked) {
  item.photo_reason = DANANG_PHOTO_REASONS.AI_REJECTED;
  return item.photo_reason;
 }
 if (matched && usedSrc?.has(matched.src)) {
  item.photo_reason = DANANG_PHOTO_REASONS.EVENT_DUPLICATE;
  return item.photo_reason;
 }
 const reason = danangPhotoReason({shelfId: 'danang-events', raw: eventRef, landmarkLedger});
 item.photo_reason = reason === DANANG_PHOTO_REASONS.EVENT_NOT_PROVIDED && hasUntrustedEventLedgerRecord(eventRef, landmarkLedger) ? DANANG_PHOTO_REASONS.EVENT_UNVERIFIED : reason;
 return item.photo_reason;
}
import menuFood from '../data/danang/quan_an_60.json' with {type: 'json'};
import menuCafeResearch from '../data/danang/cafe_28.json' with {type: 'json'};
import menuCafeArgon from '../data/danang/cafe_40_argon.json' with {type: 'json'};
import foodyQuan from '../data/danang/foody_quan.json' with {type: 'json'}; // 10/12 M5: <= 30 quan chon loc (scripts/danang-foody-job.mjs)
import {declaredSale, declaredPercentSale} from '../lib/declared-sale.mjs';
import {selectAffordableDeals} from '../lib/deal-price-band.mjs';
import {enrichDealImages} from '../lib/deal-image-enrich.mjs';
import {collectMultiCoupons, COUPON_JOBS} from './coupon-multi-job.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {discoveryReason} from '../src/discovery.js';
import {inventoryRecords, buildBooksCorner, soLuotBan} from '../lib/books-inventory.mjs';
import {hotScore} from '../lib/books-hot.mjs';
import {validateSaleHonesty, refreshSaleCalendar, rollingJourney, nextSaleWindow} from '../lib/sale-calendar.mjs';
import {vietnamDay} from '../lib/daily-picks.mjs';
import {evidenceValid} from '../lib/recurring-events.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {SHELVES, safeImage, validateSnapshot, snapshotRegistry, expiringIds, saleSlotValid, SNAPSHOT_MAX_AGE_MS, SNAPSHOT_MIN_REMAINING_MS} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {SNAPSHOT_TABLE, SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';
import {fitSnapshotBudget, assertSnapshotSize} from '../lib/snapshot-size-budget.mjs';
import {deriveFields, generateCopy, prepareCopyVariants} from './copy-engine.mjs';
import {currentPlatformLeads} from '../lib/platform-lead-by-category.mjs';
import {currentBestHours} from '../lib/best-hours.mjs';
import {selectAffiliateRoutes, attachFallbackRoutes} from '../lib/affiliate-routes.mjs';
import {decide, DECISION_LABELS} from '../lib/decide.mjs';
import {readFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {guardPriceClaims} from '../lib/price-claim-guard.mjs';
import {honestStrikeFlags} from '../lib/honest-strike.mjs';
import {AUTO_OWNER, gateAutoImages} from '../lib/image-auto-gate.mjs';
import {dropExpiredHarvest, gateHarvestImages, refreshImageLinks} from './image-auto-harvester.mjs';
import {validateRegistryEntry} from '../lib/image-registry.mjs';
import {runBuildCredits} from './build-credits.mjs';
import {optimizeCoupons, publicBasketTable, couponScopeKey, BASKET_EMPTY_REASON_CLEAN} from '../lib/coupon-basket-optimizer.mjs';
import {writeOptimizedCoupons} from './coupon-basket-optimizer.mjs';
import {calculateBasketOffers} from '../lib/basket-filler-and-groupbuy.mjs';
import {generateAssistant} from '../lib/assistant-and-combo-generator.mjs';
import {danangContext, contextPriority} from '../lib/danang-context-trigger.mjs';
import {resolverCouponAction} from '../lib/link-resolver.mjs';
import {runPartnerOffersJob} from './partner-offers-job.mjs';
import {filterPartnerOffers, partnerOfferIdentity} from '../lib/partner-offer-filter.mjs';
import {GOLDEN_FILE, readShield, shieldInput, antiDropMerge, captureGolden, shieldStatus, peakWindow} from '../lib/peak-sale-shield.mjs';
import {prepareSwipeItems, packageSwipeDecks} from '../lib/swipe-deck-packager.mjs';
import {attachDealCoupons} from '../lib/deal-coupon-matcher.mjs';
import {filterDealCardVouchers} from '../lib/deal-card-voucher-gate.mjs';
import {buildListingOffers} from '../lib/listing-offers.mjs';
import {evidenceFor} from '../lib/evidence-engine.mjs';
import {snapshotRegressionGate, tableOf, HARD_PAYLOAD_BYTES} from '../lib/snapshot-regression-gate.mjs';
import {validSnapshotRoute, compactSnapshotRoute} from '../lib/d1-fill-from-bundle.mjs';
import {evidenceText} from '../lib/evidence-labels.mjs';
import {categoryTags, themeCombos, eventDates, attachVoucherItems} from '../lib/theme-combos.mjs';
import {buildProductDetails} from '../lib/product-details.mjs';
import {communityForSnapshot} from '../lib/community.mjs';
import communityThreshold from '../config/community-threshold.json' with {type: 'json'};
import {selectUnder50k, under50Ids, writeUnder50Report} from '../lib/under50k.mjs';
import {cinemaFields, orderCinemaFilms} from '../lib/cinema-films.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';
import {buildWeekTimeline} from '../lib/week-timeline.mjs';
import {shortenTitle, titleShortenerGate} from '../lib/title-shortener.mjs';
import {shortenEventTitle} from '../lib/event-title.mjs';
import {venueOpenLabel} from '../lib/venue-open-label.mjs';
import {venueFields, formatOpeningHours, OPENING_HOURS_PATTERN} from '../lib/danang-venue-fields.mjs';
import danangPhraseFixes from '../data/copy/danang-phrase-fixes.json' with {type: 'json'};
import {cleanDanangShelves} from '../lib/danang-phrase-clean.mjs';
import {attachReadWhen} from '../lib/book-read-when.mjs';
import {friendlySaving} from '../lib/friendly-saving.mjs';
import {ratingLine} from '../lib/rating-line.mjs';
import {priceRangeLabel} from '../lib/price-range-label.mjs';
import {bookAuthorLine} from '../lib/book-author-line.mjs';
import {voucherBasketHint} from '../lib/voucher-basket-hint.mjs';
import {couponExpiryLabel} from '../lib/coupon-expiry-label.mjs';
import {eventDateLabel} from '../lib/event-date-label.mjs';
import {filterSmallCoupons} from '../lib/coupon-min-value.mjs';
import {interleavePlatforms} from '../lib/platform-interleave.mjs';
import {promoteHero} from '../lib/hero-pick.mjs';
import {voucherHub, stripZeroMinimum} from '../lib/vouchers/voucher-hub.mjs';
import {stackAdvisor} from '../lib/stack-advisor.mjs';
import {listPriceEvidence, observedPrice, priceObservationsFor} from '../lib/list-price-evidence.mjs';
import {canonicalIdentity} from '../lib/canonical-matcher.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {attachSnapshotBookReviews} from '../lib/book-jayt-review.mjs';
import {calculateCategoryPriceBands, attachCategoryPriceBands} from '../lib/category-price-band.mjs';
import {importExternalVouchers} from '../lib/vouchers/external-voucher-importer.mjs';
import {voucherPrecheck, voucherHonestyGate} from '../lib/voucher-precheck.mjs';
import {fableCoupons} from '../lib/fable-inputs.mjs';
import {checkSnapshotContract} from '../lib/snapshot-contract-check.mjs';
import {normalizePlatform} from '../lib/platform-normalize.mjs';
import {auditSnapshotCopy} from '../lib/snapshot-copy-audit.mjs';
import {attachCommunityHot} from '../lib/community-deals.mjs';
import {loadLazadaD1Offers, mergeLazadaD1IntoInput} from '../lib/lazada-d1-offers.mjs';
import {mergeAtDeepIntoInput} from '../lib/at-deep-deals-catalog.mjs';

const HOUR = 3600000;
const FREE_SHIP_LABEL = 'Miễn phí ship';
const text = value => typeof value === 'string' && value.trim() && !/[<>]|https?:\/\/|javascript:|data:/i.test(value) ? value.trim() : null;
const HELD_STATUS_PATTERN = /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/;
const IGNORED_HELD_STATUSES = new Set(['HELD_REDIRECT_NOT_CHECKED', 'HELD_FIXTURE']);
const ISOLATABLE_SOURCES = Object.freeze({
 catalog: 'preview-commerce-catalog.json',
 feeds: 'state/feed-jobs.status.json',
 entertainment: 'state/entertainment/inventory.json',
 venues: 'state/editorial/dn-venues.json',
 books: 'state/books.status.json',
 saleCalendar: 'state/sale-calendar.verification.json',
 quickPicks: 'state/quick-picks.json',
 couponInput: 'state/inbox/coupon-multi.json',
 externalVouchers: 'state/inbox/external-vouchers.json',
 couponSnapshot: 'state/inbox/coupons-accesstrade.json',
 danang: 'state/out/danang-live-feed.json',
 danangCoffeeCandidates: 'docs-argon/danang_40_quan_ca_phe.json',
 danangEventCandidates: 'docs-argon/danang_su_kien_tuan.json',
 movieShowtimes: 'state/out/movie-showtimes.json',
 venuePromosDn: 'state/out/venue-promos.json',
 cinemaShowtimes: 'state/out/cinema-showtimes.json',
 danangLandmarks: 'state/cloud/images/danang-landmark-ledger.json',
 danangOsm: 'state/out/danang-osm-venues.json',
 listings: 'state/out/shopee-listings.json',
 tiktokWatch: 'state/out/tiktok-watch.json',
 tikiCoupons: 'state/out/tiki-coupons.json',
 walletOffers: 'state/out/wallet-offers.json',
 communityDeals: 'state/out/community-deals.json',
 atDeepDeals: 'state/out/at-deep-deals.json',
 danangWeather: 'state/cloud/danang-weather.json',
 lazadaOffers: 'state/out/lazada-offers-d1.json'
});
const SECONDARY_SOURCE_FILES = Object.freeze([
 'movieShowtimes', 'cinemaShowtimes', 'tikiCoupons', 'walletOffers', 'communityDeals', 'atDeepDeals', 'listings',
 'danang', 'danangOsm', 'entertainment', 'books', 'saleCalendar', 'venues', 'lazadaOffers'
]);
export function isHeldSource(source) {
 if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
 return [source.status, source.source_status, source.publication, source.truthGuard?.status,
  source.honestyGate?.status, source.status?.publication, source.status?.truthGuard?.status]
  .some(status => typeof status === 'string' && !IGNORED_HELD_STATUSES.has(status) && HELD_STATUS_PATTERN.test(status));
}
const warningText = (value, fallback) => {
 const cleaned = typeof value === 'string' ? value.replace(/https?:\/\/\S+/gi, '').replace(/[<>]/g, '').trim() : '';
 return text(cleaned) ?? fallback;
};
const warningObservedAt = (source, now, fallbackIso) => {
 for (const candidate of [source?.observed_at, source?.observedAt, source?.checked_at, source?.checkedAt, source?.prepared_at, source?.updated_at, source?.updatedAt, source?.verified_at, fallbackIso]) {
  const ts = sourceTime(candidate);
  if (Number.isFinite(ts) && ts <= now) return new Date(ts).toISOString();
 }
 return new Date(now).toISOString();
};
const warningStatus = value => {
 const raw = String(value ?? '').toUpperCase();
 if (/^(?:MISSING|NO_DATA|NEEDS_DATA|SOURCE_.*(?:MISSING|NOT_STAGED))/.test(raw)) return 'MISSING';
 if (/^(?:ERROR|FAIL)/.test(raw)) return 'ERROR';
 return 'HELD';
};
const warningReason = (source, fallback = 'SOURCE_HELD') => {
 const heldReasons = Array.isArray(source?.held)
  ? [...new Set(source.held.map(entry => typeof entry === 'string' ? entry : entry?.reason).filter(Boolean))].join(',')
  : null;
 return warningText(
  source?.reason ?? source?.error_code ?? source?.error ?? (heldReasons || null) ??
  [source?.status, source?.source_status, source?.publication, source?.truthGuard?.status, source?.honestyGate?.status]
   .find(status => typeof status === 'string' && !IGNORED_HELD_STATUSES.has(status) && HELD_STATUS_PATTERN.test(status)),
  fallback
 );
};
const sourceIdForKey = (key, source) => warningText(
 source?.source_id ?? source?.job ?? (key === 'cinemaShowtimes' ? 'cinema-showtimes' : key),
 key === 'cinemaShowtimes' ? 'cinema-showtimes' : key
);
export function isolateHeldSources(input = {}, {now = Date.now()} = {}) {
 const isolated = {...input};
 delete isolated.sourceWarnings;
 const warnings = new Map();
 const push = ({source_id, status, reason, source, observed_at}) => {
  const entry = {
   source_id: warningText(source_id, 'unknown-source'),
   status: ['HELD', 'MISSING', 'ERROR'].includes(status) ? status : warningStatus(status),
   reason: warningText(reason, 'SOURCE_HELD'),
   source: warningText(source, 'input'),
   observed_at: Number.isFinite(sourceTime(observed_at)) && sourceTime(observed_at) <= now
    ? new Date(sourceTime(observed_at)).toISOString() : new Date(now).toISOString()
  };
  const key = `${entry.source_id}|${entry.status}|${entry.source}`;
  if (!warnings.has(key)) warnings.set(key, entry);
 };
 for (const entry of Array.isArray(input?.sourceWarnings) ? input.sourceWarnings : []) {
  if (!entry || typeof entry !== 'object') continue;
  push(entry);
 }
 let feedsJobHeldCount = 0;
 for (const [jobsObj, prefix, parent] of [
  [input?.jobs, 'input.jobs', input],
  [input?.feeds?.jobs, 'state/feed-jobs.status.json#jobs', input?.feeds],
  [input?.cloudStatus?.jobs, 'state/cloud/status.json#jobs', input?.cloudStatus]
 ]) {
  if (!jobsObj || typeof jobsObj !== 'object' || Array.isArray(jobsObj)) continue;
  const parentObserved = warningObservedAt(parent, now);
  for (const [jobId, job] of Object.entries(jobsObj)) {
   if (!isHeldSource(job)) continue;
   if (jobsObj === input?.feeds?.jobs) feedsJobHeldCount++;
   push({
    source_id: jobId,
    status: warningStatus(job.status ?? job.source_status ?? job.publication),
    reason: warningReason(job),
    source: warningText(job.source, `${prefix}.${jobId}`),
    observed_at: warningObservedAt(job, now, parentObserved)
   });
  }
 }
 if (isolated.catalog && typeof isolated.catalog === 'object' && !Array.isArray(isolated.catalog) && Array.isArray(isolated.catalog.batches)) {
  const kept = [];
  let dropped = false;
  for (const [index, batch] of isolated.catalog.batches.entries()) {
   const bad = !batch || typeof batch !== 'object' || isHeldSource(batch) || !Array.isArray(batch.records);
   if (bad) {
    dropped = true;
    const id = warningText(batch?.source_id ?? batch?.job ?? batch?.id ?? batch?.platform, `catalog-batch-${index}`);
    push({
     source_id: id,
     status: warningStatus(batch?.status ?? batch?.source_status ?? batch?.publication ?? 'HELD'),
     reason: warningReason(batch, Array.isArray(batch?.records) ? 'SOURCE_HELD' : 'SOURCE_RECORDS_MISSING'),
     source: warningText(batch?.source, `preview-commerce-catalog.json#batches.${id}`),
     observed_at: warningObservedAt(batch, now)
    });
   } else kept.push(batch);
  }
  if (dropped) isolated.catalog = {...isolated.catalog, batches: kept};
 }
 if (isolated.feeds && typeof isolated.feeds === 'object' && !Array.isArray(isolated.feeds)) {
  const feedsObserved = warningObservedAt(isolated.feeds, now);
  for (const sub of ['coupons', 'venueSources']) {
   if (isHeldSource(isolated.feeds[sub])) {
    const subVal = isolated.feeds[sub];
    push({
     source_id: sourceIdForKey(`feeds.${sub}`, subVal),
     status: warningStatus(subVal.status ?? subVal.source_status ?? subVal.publication),
     reason: warningReason(subVal),
     source: warningText(subVal.source, `state/feed-jobs.status.json#${sub}`),
     observed_at: warningObservedAt(subVal, now, feedsObserved)
    });
    isolated.feeds = {...isolated.feeds, [sub]: undefined};
   }
  }
 }
 for (const [key, defaultFile] of Object.entries(ISOLATABLE_SOURCES)) {
  const value = isolated[key];
  if (!isHeldSource(value)) continue;
  if (key === 'feeds') {
   if (!feedsJobHeldCount) {
    push({
     source_id: sourceIdForKey(key, value),
     status: warningStatus(value.status ?? value.source_status ?? value.publication),
     reason: warningReason(value),
     source: warningText(value.source, defaultFile),
     observed_at: warningObservedAt(value, now)
    });
   }
   const keptFeeds = {};
   if (value.coupons && !isHeldSource(value.coupons)) keptFeeds.coupons = value.coupons;
   if (value.venueSources && !isHeldSource(value.venueSources)) keptFeeds.venueSources = value.venueSources;
   if (Array.isArray(value.records) && value.records.length) keptFeeds.records = value.records;
   if (Array.isArray(value.partnerRecords) && value.partnerRecords.length) keptFeeds.partnerRecords = value.partnerRecords;
   isolated.feeds = Object.keys(keptFeeds).length ? keptFeeds : undefined;
   continue;
  }
  push({
   source_id: sourceIdForKey(key, value),
   status: warningStatus(value.status ?? value.source_status ?? value.publication),
   reason: warningReason(value),
   source: warningText(value.source, defaultFile),
   observed_at: warningObservedAt(value, now)
  });
  isolated[key] = undefined;
 }
 const sourceWarnings = [...warnings.values()].sort((a, b) =>
  a.source_id.localeCompare(b.source_id) || a.status.localeCompare(b.status) || a.source.localeCompare(b.source));
 return {input: isolated, sourceWarnings};
}
const marked = value => value?.fixtureOnly === true || value?.publication === 'HELD_FIXTURE';
const containsFixture = value => value && typeof value === 'object' && (marked(value) || Object.values(value).some(containsFixture));
const rows = value => Array.isArray(value) ? value : value?.records ?? [];
const sourceClassified = row => { if (row?.classification) return row; const whole = value => Number.isSafeInteger(value) && value >= 0 ? value : null, percent = whole(row?.discount_percentage), money = whole(row?.discount_value);
 return {...row, classification: {minimum_spend: whole(row?.minimum_spend), kind: percent > 0 ? 'PERCENT' : money > 0 ? 'AMOUNT' : null, discount_value: money, discount_percentage: percent, max_value: whole(row?.max_value) || null, new_customer_only: null, all_categories: null}}; };
const normalizeVoucherRow = row => {
 if (!row || typeof row !== 'object') return null;
 const platform = normalizePlatform(row.platform ?? row.merchant ?? row.partner);
 if (!platform) return null;
 const merchant = row.merchant !== undefined ? normalizePlatform(row.merchant) : undefined;
 return {...row, platform, ...(merchant ? {merchant} : {})};
};
function normalizeCatalogPlatforms(catalog) {
 if (!catalog) return catalog;
 const normRow = row => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const platform = normalizePlatform(row.platform ?? row.merchant ?? row.partner);
  if (!platform) return null;
  const merchant = row.merchant !== undefined ? normalizePlatform(row.merchant) : undefined;
  return {...row, platform, ...(merchant ? {merchant} : {})};
 };
 const normList = list => Array.isArray(list) ? list.map(normRow).filter(Boolean) : list;
 if (Array.isArray(catalog)) return normList(catalog);
 if (typeof catalog !== 'object') return catalog;
 const out = {...catalog};
 if (Array.isArray(out.records)) out.records = normList(out.records);
 if (Array.isArray(out.items)) out.items = normList(out.items);
 if (out.catalog && Array.isArray(out.catalog.items)) out.catalog = {...out.catalog, items: normList(out.catalog.items)};
 if (Array.isArray(out.batches)) out.batches = out.batches.map(batch => batch && typeof batch === 'object' && Array.isArray(batch.records) ? {...batch, records: normList(batch.records)} : batch);
 if (Array.isArray(out.priceObservations)) out.priceObservations = out.priceObservations.map(obs => {
  if (!obs || typeof obs !== 'object') return obs;
  const platform = normalizePlatform(obs.platform ?? obs.merchant ?? obs.partner);
  return platform ? {...obs, platform} : obs;
 });
 if (Array.isArray(out.coupons)) out.coupons = normList(out.coupons);
 else if (out.coupons && Array.isArray(out.coupons.records)) out.coupons = {...out.coupons, records: normList(out.coupons.records)};
 return out;
}
export const couponRecords = (input, now, {precheck = true} = {}) => {
 const external = importExternalVouchers(input.externalVouchers, {now, links: input.links ?? []});
 const additional = input.tikiCoupons || input.walletOffers ? fableCoupons(input, {now, allowFixtures: Boolean(containsFixture(input))}).records : [];
 const feedCoupons = rows(input.feeds?.coupons).map(normalizeVoucherRow).filter(Boolean);
 const direct = [...feedCoupons, ...external.records.map(normalizeVoucherRow).filter(Boolean), ...additional.map(normalizeVoucherRow).filter(Boolean).filter(row => !feedCoupons.some(old => old.platform === row.platform && old.id === row.id))];
 const captured = (input.couponInput || input.couponSnapshot ? collectMultiCoupons(input.couponInput ?? {snapshots: [input.couponSnapshot]}, {jobs: COUPON_JOBS, now}).records : []).map(normalizeVoucherRow).filter(Boolean);
 const records = [...direct, ...captured.filter(row => !direct.some(item => item.platform === row.platform && item.id === row.id && item.code === row.code))];
 // 17/11: the feed rows carry the source's plain fields, not a `classification`: derive it from those fields only (unknown stays null) so the precheck can judge them; before this every code was held and the voucher shelves went empty.
 return precheck ? voucherPrecheck(records.map(sourceClassified)).records : records;
};
const optimizeInput = (input, now) => optimizeCoupons({records: couponRecords(input, now), events: input.couponVotes?.events ?? [],
 recheckQueue: input.couponRechecks?.recheckQueue ?? [], fixtureOnly: Boolean(containsFixture(input))}, {now});
const time = value => Number.isFinite(sourceTime(value)) ? sourceTime(value) : NaN;
const destination = row => {
 const direct = row.product_url ?? row.destination_url ?? row.booking_url ?? row.source_url ?? row.sourceUrl;
 if (direct) return direct;
 try { return new URL(affiliate(row)).searchParams.get('url'); } catch { return null; }
};
const affiliate = row => row.aff_link ?? row.affiliate_url ?? row.affiliateUrl;

// Only source observations may establish evidence; input evidence labels and
// precomputed minima are deliberately ignored. Raw URLs stay on the server.
// 21/11 two deal tiers: A = a saving proven by the item's own price history; B = the platform's own declared sale (its list vs sale price, 10-50%, see lib/declared-sale.mjs).
const dealTier = (history, declared) => ({...(declared ?? {}), ...(history ? {deal_tier: 'A'} : declared ? {deal_tier: 'B'} : {})});
function snapshotPriceEvidence(row, item, input, {now, links, allowFixtures, priceClaimDiagnostics, flagsOut}) {
 const none = {evidence_level: 'none'}, price = observedPrice(row), captured = time(row.observed_at ?? row.observedAt);
 if (price !== item.priceVnd || captured !== time(item.source.checkedAt) ||
  !(captured <= now && now - captured <= 72 * HOUR)) return none;
 const url = destination(row), options = {now, priceObservations: input.priceObservations};
 const listing = listPriceEvidence(row, options);
 const points = priceObservationsFor(row, options).filter(point => point.platform === platformKey(row) &&
  observationMatchesRow(point, row, url) && time(point.observed_at) >= now - 30 * 24 * HOUR && time(point.observed_at) <= captured);
 // Keep the latest real capture per local calendar day; never fill missing days.
 const daily = new Map();
 for (const point of points) if (!point.conflicted && time(point.observed_at) > now - 30 * 24 * HOUR &&
  (point.seller_key ?? null) === (row.seller_key ?? null)) {
  daily.set(Math.floor((time(point.observed_at) + 7 * HOUR) / (24 * HOUR)), point);
 }
 const series = [...daily.values()].slice(-30);
 // 11/12 TĐH luật 20d: cờ gạch giá trung thực, tính từ chính chuỗi lịch sử này (giá gạch thô của nguồn, chưa qua chứng minh).
 if (flagsOut) Object.assign(flagsOut, honestStrikeFlags({series, priceVnd: price, strikeVnd: listing.strikePrice ?? item.listPriceVnd ?? item.originalPriceVnd}));
 const sparkline = item.goPath && series.length >= 7 ? series.map(point => ({price_vnd: point.price_vnd,
  observed_at: point.observed_at, source: point.source_kind, goPath: item.goPath})) : null;
 // Chairman 21/11: with JAYT_LISTING_PROOF=on (set by qa/snapshot-local.ps1) the listing price only counts when this item really sold near it in the last 30 days (a flat sale price far below it is a sticker price).
 const strike = listing.strikePrice && (process.env.JAYT_LISTING_PROOF !== 'on' || listingTradedProof({priceVnd: price, listPriceVnd: listing.strikePrice, points, now}).proven) ? listing.strikePrice : null;
 const claim = {...row, ...(points.length ? {price_min_30d: Math.min(...points.map(point => point.price_vnd))} : {})};
 const guarded = guardPriceClaims([claim], new Map([[claim.id, series]]));
 if (priceClaimDiagnostics) {
  priceClaimDiagnostics.kept += guarded.kept;
  priceClaimDiagnostics.stripped += guarded.stripped;
  if (guarded.stripped) priceClaimDiagnostics.reasons.push({id: item.id, price_claim_status: claim.price_claim_status,
   days_observed: claim.days_observed, eligible_from: claim.eligible_from});
 }
 const minimum = series.length >= 7 ? claim.price_min_30d ?? null : null;
 const key = canonicalIdentity(row).key, platforms = new Map();
 if (key) for (const other of input.records) {
  const amount = observedPrice(other), observed = time(other.observed_at ?? other.observedAt);
  if (!amount || canonicalIdentity(other).key !== key || other.historical || other.stock === 0 || other.in_stock === false ||
   marked(other) && !allowFixtures || !(observed <= now && now - observed <= 72 * HOUR) ||
   [other.source_updated_at, other.sourceUpdatedAt, other.priceSource?.observed_at, other.priceSource?.source_updated_at]
    .some(updated => updated != null && !(time(updated) <= observed && now - time(updated) <= 72 * HOUR)) ||
   [other.expires_at, other.expiresAt].some(expiry => expiry != null && !(time(expiry) > now))) continue;
  const action = entertainmentAction(destination(other), {links, now, fixtureOnly: allowFixtures});
  const link = links.find(link => link.goPath === action.href);
  if (!link || affiliate(other) !== link.aff_link || guardRecord(other, {now}).status !== 'AVAILABLE') continue;
  const platform = platformKey(other), previous = platforms.get(platform);
  if (!previous || amount < previous.price_vnd) platforms.set(platform, {platform, price_vnd: amount,
   source: {label: new URL(destination(other)).hostname, checkedAt: new Date(observed).toISOString(), goPath: action.href}});
 }
 const comparisons = [...platforms.values()].sort((a, b) => a.platform.localeCompare(b.platform));
 const week = points.filter(point => time(point.observed_at) >= captured - 8 * 24 * HOUR &&
  time(point.observed_at) <= captured - 7 * 24 * HOUR).at(-1);
 const level = strike ? 'original' : minimum !== null ? 'min30' :
  comparisons.length >= 2 && platforms.has(platformKey(row)) ? 'cross_platform' : week?.price_vnd > price ? 'drop_week' : 'none';
 // V2-11110 / V2-11448: a Shopee/Lazada row with the platform's own declared percent (no list price in that feed) is a tier B deal with an honest platform-declared label; it claims no price evidence.
 if (level === 'none') {
  const pctRaw = row.declaredSalePct ?? row.sale_pct_declared;
  const declared = pctRaw !== undefined ? declaredPercentSale({priceVnd: price, pct: pctRaw, platform: platformKey(row)}) : null;
  // 14/12 M1 (TĐH P0): giá và giờ đã khớp nguồn nhưng chưa đủ lịch sử để chứng minh giảm -> giữ món, bỏ mọi câu so giá (không loại khỏi kệ).
  if (!declared) return {...none, giu_khong_so_gia: true, ...(claim.price_claim_status ? {price_claim_status: claim.price_claim_status, days_observed: claim.days_observed} : {})};
  const declaredLabel = renderCopy('evidence:declared', 0, {pct: String(declared.sale_pct_declared)});
  if (!copyGate(declaredLabel)) throw Error('SNAPSHOT_EVIDENCE_COPY_INVALID');
  return {...none, evidence_label: declaredLabel, ...dealTier(null, declared), ...(series.length ? {price_history_days: series.length} : {})};
 }
 const cash = amount => new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
 const values = level === 'original' ? {price: cash(price), original: cash(strike)} :
  level === 'min30' ? {minimum: cash(minimum)} : level === 'cross_platform' ?
   {prices: comparisons.map(point => point.platform + ': ' + cash(point.price_vnd)).join('; ')} : {saving: cash(week.price_vnd - price)};
 const label = renderCopy('evidence:' + level, 0, values);
 if (!copyGate(label)) throw Error('SNAPSHOT_EVIDENCE_COPY_INVALID');
 // E1-E7 (Chairman approved 17/11): same-source history of this item decides the tier; only a proving tier gets reduction wording.
 const evPoints = priceObservationsFor(row, options).filter(point => point.platform === platformKey(row) && time(point.observed_at) <= captured).sort((a, b) => time(a.observed_at) - time(b.observed_at));
 const latest = evPoints.at(-1), tierItem = {item_id: latest?.item_id ?? row.id, platform: latest?.platform ?? platformKey(row), variant_key: latest?.variant_key, seller_key: latest?.seller_key,
  source: latest?.source ?? url, source_url: latest?.source_url ?? url, source_kind: latest?.source_kind, price_vnd: price, observed_at: new Date(captured).toISOString(),
  expires_at: item.expiresAt, discountEvidence: row.discountEvidence, price_original: strike};
 let tier = null;
 try { tier = evidenceFor(tierItem, evPoints, {now}); } catch { tier = null; }
 const tierText = evidenceText(tier);
 const result = {evidence_level: level, evidence_label: label,
  ...(tierText ? {evidence_tier: tier.tier, evidence_text: tierText, price_history_days: tier.price_history_days} : {}),
  ...(sparkline ? {sparkline} : {}),
  ...(strike ? {price_original: strike} : tierText ? historySaving(tier, price) ?? {} : {}),
  ...dealTier(tierText ? historySaving(tier, price) : null, listing.strikePrice ? declaredSale({priceVnd: price, listingVnd: listing.strikePrice, platform: platformKey(row)}) : null),
  ...(minimum !== null ? {price_min_30d: minimum} : {}),
  ...(comparisons.length >= 2 ? {price_by_platform: comparisons} : {})};
 return {...result, ...historyListingFields({...item, ...result}, series)};
}

// 14/11: D1 refuses a payload over ~8.9 MB (HTTP 400, code 7500; 8,974,124 B on 14/11). redirect_report.results[].destination_url (the resolved landing URL with ~1.5 KB of
// tracking parameters) is read only by the Tiki/CellphoneS short-chain checks, which use host, path, the source's own non-utm query, and af_siteid / uls_trackid / utm_source / utm_medium.
// The persisted copy keeps exactly those parameters, so redirectResultPass answers identically (property-tested over the registry).
const KEEP_QUERY = new Set(['af_siteid', 'uls_trackid', 'utm_source', 'utm_medium']);
export function slimDestination(value, sourceUrl) {
  let url, source;
  try { url = new URL(value); source = new URL(sourceUrl); } catch { return value; }
  const keep = new Set([...KEEP_QUERY, ...source.searchParams.keys()]), params = new URLSearchParams();
  for (const [key, val] of url.searchParams) if (keep.has(key)) params.append(key, val);
  url.search = params.toString(); url.hash = '';
  return url.href;
}
export function slimLink(link) {
  const report = link?.redirect_report;
  if (!report || !Array.isArray(report.results)) return link;
  return {...link, redirect_report: {...report, results: report.results.map(result => result?.destination_url ? {...result, destination_url: slimDestination(result.destination_url, result.source_url)} : result)}};
}
// 15/11: the resolver table keeps only the /go links the published snapshot references (plus the two previous generations, so a page cached
// by a visitor a few hours ago still resolves). 1,335 verified links (4.7 MB, redirect chains included) were shipped for 123 referenced ones.
// 08/12 P0 (Chỉ thị 19 đường mua): keep liveDealsMulti /go/snapshot-* paths too (capped by maxExtra & maxExtraBytes so payload stays under 8.5 MB).
export const LIVE_DEALS_ROUTES_MAX = 1200; // 10/12 M1: 200/sàn x 5 sàn + dư (08/12: 800 cho 150/sàn)
export const LIVE_DEALS_ROUTES_MAX_AGE_MS = 12 * 3600000;
export const LIVE_DEALS_RESOLVER_EXTRA_BYTES = 500 * 1024;
export function pruneResolverLinks(links, snapshotText, state = {}, {extraPaths = [], maxExtra = LIVE_DEALS_ROUTES_MAX, maxExtraBytes = LIVE_DEALS_RESOLVER_EXTRA_BYTES} = {}) {
  const referenced = new Set(String(snapshotText).match(/\/go\/[A-Za-z0-9_-]+/g) ?? []);
  // 29/11 V2-11410: the previous generation was 290 links (~1 MB) next to 99 current ones; with 195 deals the published payload hit 6.1 MB and the gate (cap 5.5 MiB, growth <= 5%) held every snapshot. Keep at most 120 of them.
  const baseKeep = new Set([...referenced, ...(state.current ?? []), ...(state.previous ?? []).slice(0, 120)]);
  const extraSet = new Set();
  for (const raw of Array.isArray(extraPaths) ? extraPaths : []) {
    if (typeof raw !== 'string' || !/^\/go\/[A-Za-z0-9_-]+$/.test(raw) || baseKeep.has(raw) || extraSet.has(raw)) continue;
    extraSet.add(raw);
    if (extraSet.size >= maxExtra) break;
  }
  const kept = [];
  let extraBytes = 0, extraKept = 0, extraDroppedBudget = 0;
  for (const link of links) {
    if (baseKeep.has(link.goPath)) { kept.push(link); continue; }
    if (!extraSet.has(link.goPath)) continue;
    const size = Buffer.byteLength(JSON.stringify(link)) + 1;
    if (Number.isFinite(maxExtraBytes) && extraBytes + size > maxExtraBytes) { extraDroppedBudget++; continue; }
    extraBytes += size; extraKept++; kept.push(link);
  }
  return {links: kept, state: {current: [...referenced].sort(), previous: [...(state.current ?? [])].sort()}, referenced: referenced.size, extraKept, extraDroppedBudget};
}
// 08/12 P0 (Chỉ thị 19 đường mua): Worker resolves /go/snapshot-<24hex> strictly from D1 parsed.routes.
// Merge verified compact liveDealsMulti routes (~366B each) into D1 routes after snapshot-gate, strictly deduped and under HARD_PAYLOAD_BYTES (8.5 MB).
export function mergeLiveDealRoutes(routes, extraRoutes = [], {maxRoutes = LIVE_DEALS_ROUTES_MAX, maxBytes = HARD_PAYLOAD_BYTES - 64 * 1024, baseBytes = 0} = {}) {
  const out = Array.isArray(routes) ? [...routes] : [];
  const have = new Set(out.map(r => r?.goPath).filter(Boolean));
  let added = 0, skippedBudget = 0, skippedInvalid = 0, bytes = baseBytes;
  for (const raw of Array.isArray(extraRoutes) ? extraRoutes : []) {
    if (added >= maxRoutes) break;
    if (!validSnapshotRoute(raw)) { skippedInvalid++; continue; }
    if (have.has(raw.goPath)) continue;
    const compact = compactSnapshotRoute(raw);
    const size = Buffer.byteLength(JSON.stringify(compact)) + 1;
    if (Number.isFinite(maxBytes) && bytes + size > maxBytes) { skippedBudget++; continue; }
    out.push(compact); have.add(compact.goPath); bytes += size; added++;
  }
  return {routes: out, added, skippedBudget, skippedInvalid};
}
// 17/11: 189 books pushed the payload to 7.5 MB (cap 5.5): the books shelf shows the first 48 (books-feed order); every book keeps its own /go route only when shown.
const BOOKS_SHELF_CAP = 48;
// 12/12 M3 (TĐH): combo Kim Đồng thêm vào kệ Sách, không chiếm chỗ 48 cuốn Tiki; trần riêng cho cỡ gói.
const KIM_DONG_SHELF_CAP = 24;
const laKimDong = item => String(item?.platform ?? item?.merchant ?? '').toLowerCase() === 'kimdong' || String(item?.id ?? '').startsWith('kimdong:');
export function ganSoNoiKhac(items, pairs) {
 const byTiki = new Map(), byKd = new Map();
 for (const p of pairs) { if (p?.tiki_id && Number.isSafeInteger(p.gia_kimdong) && Number.isSafeInteger(p.gia_tiki)) { byTiki.set(String(p.tiki_id), p); byKd.set('kimdong:kd-' + String(p.kd_id).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 70), p); } }
 return items.map(item => {
  const kd = byKd.get(String(item.id)), tk = !kd && String(item.id).startsWith('tiki:') ? byTiki.get(String(item.id).match(/(\d+)$/)?.[1]) : null;
  if (kd) return {...item, so_noi_khac: {noi: 'Tiki', gia_vnd: kd.gia_tiki, khop: 'cung-cuon', observed_at: kd.observed_at}};
  if (tk) return {...item, so_noi_khac: {noi: 'NXB Kim Đồng', gia_vnd: tk.gia_kimdong, khop: 'cung-cuon', observed_at: tk.observed_at}};
  return item;
 });
}
// 15/12 M1 (TĐH S53): sách Tiki nằm trong kệ deal lấy lượt bán từ kho sách, chỉ khi trùng cả mã người bán (spid, mã trong id kệ deal) và tên.
export function ganLuotBanSach(shelves, books) {
 const ten = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi');
 const theoMa = new Map((books ?? []).filter(row => row?.popularity?.sold > 0 && row.spid).map(row => [String(row.spid), row])); let gan = 0;
 for (const shelf of shelves ?? []) if (['deals', 'quick-picks'].includes(shelf?.id)) for (const item of shelf.items ?? []) {
  const row = theoMa.get(/^tiki:tiki\.vn:(?:\d+_)?(\d+)$/.exec(String(item?.id ?? ''))?.[1]);
  if (!row || item.popularity || ten(row.title) !== ten(item.title)) continue;
  item.popularity = {sold: row.popularity.sold, rating: row.popularity.rating ?? null}; gan++;
 }
 return gan;
}
export const capBooksShelf = items => { let tiki = 0, kd = 0; return items.filter(item => laKimDong(item) ? kd++ < KIM_DONG_SHELF_CAP : tiki++ < BOOKS_SHELF_CAP); };
export const PAYLOAD_WARN_BYTES = 4.5 * 1024 * 1024, PAYLOAD_MAX_BYTES = 5.5 * 1024 * 1024;
// 09/12 TĐH: 23:10 ngày 08/12 dòng 8,6 MB (bind 9,23 MB) bị D1 từ chối (400/7500), deal mới không tới khách. Từ 7 MB trở lên nén phần chỉ vòng dữ liệu đọc lại (không mất dữ liệu, unpackPayload dựng lại).
export const D1_PACK_BYTES = 7 * 1024 * 1024;
export function d1PayloadText(body, limit = D1_PACK_BYTES) {
 const text = JSON.stringify(body);
 return Buffer.byteLength(text) > limit ? JSON.stringify(packPayload(body)) : text;
}
export function payloadSizes(payload) {
  const size = value => Buffer.byteLength(JSON.stringify(value ?? null));
  const parts = {snapshot: size(payload.snapshot), routes: size(payload.routes), resolver: size(payload.resolver), input: size(payload.input)};
  const total = parts.snapshot + parts.routes + parts.resolver + parts.input;
  return {total, parts, level: total > PAYLOAD_MAX_BYTES ? 'OVER_LIMIT' : total > PAYLOAD_WARN_BYTES ? 'WARN' : 'OK'};
}
export function buildResolverBundle(input, optimized, {now, fixtureOnly = false} = {}) {
 const registry = snapshotRegistry(input.links ?? []);
 const coupons = optimized.coupons.filter(row => resolverCouponAction(row, {links: registry, now, fixtureOnly}));
 // Keep verified product bindings too, independently of editorial shelf selection.
 const links = registry.filter(link =>
  entertainmentAction(link.destination_url, {links: registry, now, fixtureOnly}).href === link.goPath);
 const catalog = input.catalog ? selectorInput(normalizeCatalogPlatforms(input.catalog)).records : [];
 // A published feed can supply an exact issued URL, never a template for other products.
 const issued = [...catalog, ...coupons].filter(row => !marked(row) || fixtureOnly).filter(row =>
  guardRecord(row, {now}).status === 'AVAILABLE' && time(row.observed_at) <= now &&
  now - time(row.observed_at) < 72 * HOUR && time(row.expires_at) > now).map(row => ({
   url: destination(row), aff_link: affiliate(row), affiliateEvidence: row.affiliateEvidence,
   verified: true, source: row.source_url ?? destination(row), fixtureOnly: marked(row)}));
 return {fixtureOnly, catalog, coupons, links,
  templates: input.deeplinks?.templates ?? input.resolverConfig?.templates ?? input.templates ?? {},
  issuedLinks: [...(input.deeplinks?.issuedLinks ?? input.resolverConfig?.issuedLinks ?? input.issuedLinks ?? []), ...issued]};
}

export const VOUCHER_SHELF_MAX = 60;
// 15/11: the shelf is shown best benefit first (the value the code takes off, then the lower basket threshold, then the later expiry); a shelf under the cap used to keep arrival order.
export function voucherMinimumSpend(row = {}) {
  if (Number(row.minimum_spend) > 0) return Number(row.minimum_spend);
  const named = String(row.description ?? row.title ?? '').match(/(?:đơn(?: hàng)?(?: tối thiểu)?|tối thiểu)\s*(?:từ\s*)?₫?\s*([\d.,]+)\s*(?:k\b|K\b|₫|đ|vnđ|vnd)?/iu);
  if (!named) return undefined;
  const amount = Number(named[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.')) * (/k$/i.test(named[0].trim()) ? 1000 : 1);
  // 17/11: a feed minimum of 0 is NOT trusted: the same AccessTrade feed shows min_spend 0 for freeship codes whose own text says 'from 45K', so '0' means unknown, never 'no minimum'.
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}
export function orderVouchersByBenefit(shelf, rowsByKey, now = Date.now()) {
  const meta = item => rowsByKey.get(item.id) ?? {};
  // Codes that take off less than 10.000d are not worth a card (V2-10414); a percentage with no known cap is kept, never guessed.
  const small = new Set(filterSmallCoupons(shelf.items.map(item => { const row = meta(item); const percent = row.discount_percentage != null && !(Number(row.discount_value) > 0); return {id: item.id, ...(Number(row.discount_value) > 0 ? {discount_value: Number(row.discount_value)} : {}), ...(percent ? {kind: 'PERCENT', discount_percentage: row.discount_percentage, ...(Number(row.max_value) > 0 ? {max_value: Number(row.max_value)} : {})} : {})}; }), {minVnd: 10000}).dropped.map(entry => entry.id));
  shelf.items = shelf.items.filter(item => !small.has(item.id));
  const value = row => Math.max(0, Number(row?.max_value ?? row?.discount_value ?? 0) || 0);
  // 17/11 Chairman: a platform-wide code (whole marketplace) leads, then Tiki Trading, then shop codes (one shop); the benefit decides only inside one scope.
  const scopeRank = item => { const row = meta(item); return ['toan_san', 'platform_wide'].includes(row.scope) ? 0 : /tiki trading/i.test(String(row.shop_name ?? row.seller_name ?? '')) ? 1 : 2; };
  const knownMin = item => Number.isFinite(voucherMinimumSpend(meta(item))) ? 0 : 1;
  shelf.items = [...shelf.items].sort((a, b) => scopeRank(a) - scopeRank(b) || knownMin(a) - knownMin(b) || value(meta(b)) - value(meta(a)) || (Number(meta(a).minimum_spend) || 0) - (Number(meta(b).minimum_spend) || 0)
    || (Date.parse(b.expiresAt) || 0) - (Date.parse(a.expiresAt) || 0) || String(a.id).localeCompare(String(b.id))).map((item, index) => {
    const row = meta(item), expiry = couponExpiryLabel(item.expires_at ?? row.end_time ?? row.expires_at, now).label;
    // The basket threshold is the feed field or, when that is empty, the amount the code's own text names; with neither, no basket sentence (never 'no minimum' by default).
    const minimum = voucherMinimumSpend(row);
    const hint = Number.isFinite(minimum) ? voucherBasketHint({...row, minimum_spend: minimum}).label : 'Xem điều kiện tại shop';
    const cleanTerms = stripZeroMinimum(item.terms);
    return {...item, rank: index + 1, ...(typeof item.terms === 'string' ? {terms: cleanTerms} : {}), ...(hint ? {basket_hint: hint} : {}), ...(expiry ? {expiry_label: expiry} : {})};
  });
  return shelf;
}
const voucherValue = row => Math.max(0, Number(row?.max_value ?? row?.discount_value ?? 0) || 0);
export function basketCouponKeys(table) {
  const keys = new Set();
  const walk = value => { if (!value || typeof value !== 'object') return;
    if (value.coupon && typeof value.coupon === 'object' && value.coupon.id != null) keys.add(String(value.coupon.platform ?? value.coupon.merchant ?? value.coupon.partner) + ':' + value.coupon.id);
    for (const child of Object.values(value)) walk(child); };
  walk(table); return keys;
}
// Shop-scoped coupons whose shop_id equals the shop of a catalog product (shop id from the record or from /product/<shop>/<item>).
export function shopCouponKeys(coupons, products) {
  const shops = new Set();
  for (const row of products ?? []) {
    const id = row?.shop_id ?? String(row?.product_url ?? row?.url ?? '').match(/\/product\/(\d+)\//)?.[1];
    if (id != null && String(id) && String(id) !== '0') shops.add(String(id) + '|' + String(row.platform ?? row.merchant ?? ''));
  }
  const keys = new Set();
  for (const c of coupons ?? []) if (c?.shop_id != null && shops.has(String(c.shop_id) + '|' + String(c.platform ?? c.merchant ?? ''))) keys.add(String(c.platform ?? c.merchant ?? c.partner) + ':' + c.id);
  return keys;
}
export function capVoucherShelf(shelf, rowsByKey, keepKeys = new Set(), max = VOUCHER_SHELF_MAX, shopKeys = new Set()) {
  if (shelf.items.length <= max) { shelf.items.forEach((item, index) => { item.rank = index + 1; }); return shelf; }
  const meta = item => rowsByKey.get(item.id) ?? {};
  const order = (a, b) => voucherValue(meta(b)) - voucherValue(meta(a)) || (Number(meta(a).minimum_spend) || 0) - (Number(meta(b).minimum_spend) || 0)
    || (Date.parse(b.expiresAt) || 0) - (Date.parse(a.expiresAt) || 0) || String(a.id).localeCompare(String(b.id));
  const kept = shelf.items.filter(item => keepKeys.has(item.id)).sort(order).slice(0, max);
  const keptIds = new Set(kept.map(item => item.id));
  // Second priority (14/11): coupons of shops whose products are in the catalog, so deal<->voucher matching can see them; never ahead of basket-best coupons.
  for (const item of shelf.items.filter(item => shopKeys.has(item.id) && !keptIds.has(item.id)).sort(order)) { if (kept.length >= max) break; kept.push(item); keptIds.add(item.id); }
  for (const item of [...shelf.items].filter(item => !keptIds.has(item.id)).sort(order)) { if (kept.length >= max) break; kept.push(item); }
  shelf.items = kept.sort(order).map((item, index) => ({...item, rank: index + 1}));
  return shelf;
}export function buildSnapshot(input = {}, {now = Date.now(), allowFixtures = false, communityMinimum = communityThreshold.copies_24h, under50Diagnostics, evidenceDiagnostics, dealCoupons = true, enforceCopyAudit = false} = {}) {
 if (!Number.isFinite(now)) throw Error('SNAPSHOT_CLOCK_INVALID');
 const fixtureOnly = Boolean(containsFixture(input));
 if (fixtureOnly && !allowFixtures) throw Error('SNAPSHOT_FIXTURE_FORBIDDEN');
 const isolated = isolateHeldSources(input, {now});
 input = isolated.input;
 const sourceWarnings = isolated.sourceWarnings;
 const shieldState = input.peakShield;
 const affiliateChannels = input.affiliateChannels ?? (Array.isArray(input.links) && input.links.some(entry => Array.isArray(entry?.affiliateRoutes))
  ? selectAffiliateRoutes(input.links, {now, fixtureOnly: allowFixtures}).channels : undefined);
 input = gateSafetyInput(input, {now, brandPriceReferences: input.brandPriceReferences ?? []}).input;
 if (input.saleCalendar && Array.isArray(input.saleCalendar.records) && input.saleCalendar.studio) {
  try {
   if (Array.isArray(input.saleCalendar.records) && Array.isArray(input.saleCalendar.studio?.events)) {
    input = {...input, saleCalendar: refreshSaleCalendar(input.saleCalendar, {now})};
   }
  } catch (error) {
   if (error.message !== 'SALE_HONESTY_INPUT_INVALID') throw error;
  }
 }
 const requireDealPictures = process.env.JAYT_REQUIRE_DEAL_IMAGES === '1' && input.imageHarvest?.items?.some(item => item.kind === 'deal');
 if (input.imageHarvest && input.imageRegistry) {
  const linked = refreshImageLinks(input.imageRegistry, input.imageHarvest, input.links, now);
  if (linked.refreshed) {
   input = {...input,imageRegistry:linked.registry,imageHarvest:linked.input};
   console.error('IMAGE_EXACT_LINK_RECHECKED ' + linked.refreshed);
  }
  const fresh = dropExpiredHarvest(input.imageRegistry, input.imageHarvest, {now});
  if (fresh.expired) { input = {...input, imageRegistry: fresh.registry, imageHarvest: fresh.input}; console.error(`IMAGE_PROOF_EXPIRED_DROPPED ${fresh.expired}`); }
 }
 const gatedItems = new Set((input.imageHarvest?.items ?? []).filter(Boolean).map(item => item.kind + ':' + item.id));
 const harvested = input.imageHarvest && gateHarvestImages(input.imageRegistry, input.imageHarvest, {now}).status === 'PASS'
  ? input.imageRegistry.images.filter(image => image?.owner === AUTO_OWNER &&
     (!['book', 'deal'].includes(image.kind) && image.candidate?.provider !== 'official-feed' || gatedItems.has(image.kind + ':' + image.itemId))) : [];
 const danangLiveContext = danangContext({now, weather: input.danangWeather, allowFixtures});
 const links = snapshotRegistry(input.links ?? []), shelves = Object.entries(SHELVES).map(([id, title]) => ({id, title, status: 'EMPTY',
  emptyReason: id === 'my-cabinet' ? 'Chưa lưu mục nào; chỉ giữ trên thiết bị của bạn.' : 'Kệ này tạm trống, xem gợi ý ở kệ khác.', items: []}));
 const shelf = id => shelves.find(s => s.id === id);
 let dealImageDrops = null; // 15/11: deal cards held back for lack of a proven picture (published as snapshot.imageDrops)
 const productSources = new Map(), copySources = new Map();
 const mediaImages = new Map();
 const add = (id, row, {reason, trusted = false, price = null, checkedAt, expiresAt, cinemaFields: filmFields = {}} = {}) => {
  const marketplaceShelf = id === 'deals' || id.startsWith('vouchers-');
  if (marketplaceShelf) {
   const canonicalPlatform = normalizePlatform(row?.platform ?? row?.merchant ?? row?.partner);
   if (!canonicalPlatform) return;
   if (id.startsWith('vouchers-') && id !== 'vouchers-' + canonicalPlatform) return;
   const canonicalMerchant = row.merchant !== undefined ? normalizePlatform(row.merchant) : undefined;
   if (row.platform !== canonicalPlatform || (canonicalMerchant && row.merchant !== canonicalMerchant)) {
    row = {...row, platform: canonicalPlatform, ...(canonicalMerchant ? {merchant: canonicalMerchant} : {})};
   }
  }
  const productShelf = ['deals', 'books', 'quick-picks'].includes(id);
  if (productShelf) productSources.set(String(row.platform ?? row.merchant ?? row.partner ?? id) + ':' + row.id, row);
  if (productShelf && catalogRejection(row)) return;
  if (marked(row) && !allowFixtures || row.historical || row.stock === 0 || row.in_stock === false ||
   row.status && !['AVAILABLE', 'PUBLISHED', 'READY_OFFLINE', 'verified'].includes(row.status)) return;
  if (productShelf) row = withPlatformRating(row, input.platformRatings, now);
  const observed = time(checkedAt ?? row.observed_at ?? row.observedAt ?? row.verified_at);
  const refreshBy = Math.min(observed + 72 * HOUR, row.refresh_by == null ? Infinity : time(row.refresh_by));
  const realExpiry = time(row.expires_at);
  const displayExpiry = expiresAt ?? row.expires_at ?? row.expiresAt ?? row.stop_display_at ?? row.conservative_time_window?.stop_display_at;
  const expiry = Math.min(refreshBy, displayExpiry == null ? Infinity : time(displayExpiry),
   row.ends_at || row.end_at ? time(row.ends_at ?? row.end_at) : Infinity);
  const title = text(row.title ?? row.name ?? row.movie), why = text(reason ?? row.selection_reason ?? row.reason ?? row.terms);
  const sourceUrl = destination(row);
  let sourceLabel;
  try { const u = new URL(sourceUrl); if (u.protocol !== 'https:' || u.username || u.password) return; sourceLabel = u.hostname; } catch { return; }
  // 07/12 TĐH: lần kiểm gần đủ 72 giờ (còn dưới 90 phút) thì không đưa lên, kẻo hết hạn trước lúc cổng chạy lại khi lên web.
  if (!title || !why || row.id == null || !(observed <= now && expiry > now) || !(observed + 72 * HOUR > now + SNAPSHOT_MIN_REMAINING_MS) || !trusted) return;
  const action = entertainmentAction(sourceUrl, {links, now, fixtureOnly: fixtureOnly && allowFixtures});
  // Bind the registry to the exact affiliate URL captured with the record.
  const entry = links.find(link => link.goPath === action.href);
  const goPath = action.href && (!affiliate(row) || affiliate(row) === entry.aff_link) ? action.href : null;
  const kinds = {'deals': ['deal'], 'books': ['book'], 'quick-picks': [row.kind], 'danang-places': ['restaurant', 'cafe'], 'danang-coffee': ['cafe'], 'danang-events': ['event']};
  const photo = harvested.find(image => image.itemId === String(row.id) && kinds[id]?.includes(image.kind) &&
   (!productShelf || platformKey(input.imageHarvest.items.find(item => item.id === image.itemId && item.kind === image.kind)?.product ?? {}) === platformKey(row)));
  const rejected = input.imageRegistry?.rejections?.some(record => record.itemId === String(row.id) &&
   platformKey(record) === platformKey(row) && kinds[id]?.includes(record.kind) && record.media?.rejected?.length);
  const image = rejected ? null : photo?.imageUrl ?? row.image_url ?? row.imageUrl ?? row.image;
  // Existing poster/harvester paths already prove rights for this exact image.
  // All other images require a registry match satisfying the flat V2-360 contract.
  const registered = Array.isArray(input.imageRegistry?.images) ? input.imageRegistry.images.find(entry =>
    filmFields.posterSource?.registryId ? entry?.id === filmFields.posterSource.registryId : entry?.url === image) : null;
  const registryValid = photo?.imageUrl === image || filmFields.poster === image || validateRegistryEntry(registered, {now}).valid;
  const target = shelf(id), itemId = String(row.platform ?? row.merchant ?? row.partner ?? id) + ':' + row.id;
  if (target.items.some(item => item.id === itemId)) return;
  if (!rejected && registryValid) mediaImages.set(itemId, photo ? {...photo, ...(photo.candidate?.provider === 'official-feed' ? {feedUrl: photo.imageUrl} : {})} :
   filmFields.poster === image ? {...registered, feedUrl: image} : registered);
  copySources.set(id + ':' + itemId, row);
  target.items.push({id: itemId, rank: target.items.length + 1, title, platform: text(row.platform ?? row.merchant ?? row.partner) ?? 'local',
   image: registryValid && safeImage(image) ? image : null,
   ...(row.visual && typeof row.visual === 'object' && !Array.isArray(row.visual) && Object.keys(row.visual).length
    ? {visual: structuredClone(row.visual)} : {}),
   source: {label: sourceLabel, checkedAt: new Date(observed).toISOString(), goPath},
   expiresAt: new Date(expiry).toISOString(), refresh_by: new Date(refreshBy).toISOString(),
   ...(Number.isFinite(realExpiry) ? {expires_at: new Date(realExpiry).toISOString()} : {}),
   reason: why, status: goPath ? 'AVAILABLE' : 'NEEDS_AFFILIATE',
   statusReason: goPath ? 'AFFILIATE_CAPTURE_VERIFIED' : 'Chưa có link affiliate được xác minh', goPath,
   priceVnd: Number.isSafeInteger(price) && price > 0 ? price : null, terms: text(row.terms ?? row.description), code: text(row.code ?? row.coupon_code),
   ...(productShelf ? snapshotRatingFields(row, goPath, {now}) : {}),
   ...snapshotRatingFields(row, goPath, {now}),
   ...contextPriority({...row, priceVnd: price}, danangLiveContext, input),
   ...(row.decision ? {decision: row.decision} : {}),
   ...(row.priceIntegrityBadge ? {priceIntegrityBadge: row.priceIntegrityBadge} : {}),
   ...venueFields(row.osmVenue, now),
   ...(text(row.venueId ?? row.venue_id) ? {venueId: text(row.venueId ?? row.venue_id)} : {}),
   ...(typeof row.address === 'string' && row.address.trim() && row.address.length <= 140 ? {address: row.address.trim()} : {}),
   ...(id === 'books' && bookAuthorLine(row.book) ? {author_line: bookAuthorLine(row.book)} : {}),
   ...(id === 'books' && row.popularity?.sold > 0 ? {popularity: {sold: row.popularity.sold, rating: row.popularity.rating ?? null}} : {}),
   // 03/12 Chủ tịch: kệ sách phải hiện tiền bớt thật; giá gốc Tiki của chính dòng đó (books-feed-job đã lọc bớt >= 20%).
   ...(id === 'books' && Number.isSafeInteger(price) && price > 0 && Number.isSafeInteger(row.listing_price_vnd) && row.listing_price_vnd > price ? {price_original: row.listing_price_vnd, evidence_level: 'original'} : {}),
   ...(id === 'danang-events' && eventDateLabel(row.start_date ?? row.starts_at, row.end_date ?? row.ends_at, now).label ? {event_date_label: eventDateLabel(row.start_date ?? row.starts_at, row.end_date ?? row.ends_at, now).label} : {}),
   // 13/12 TĐH (luật 20f): nút Nguồn trên MỌI thẻ sự kiện mở đúng bài gốc; chỉ nhận một bài của cổng du lịch, khớp mẫu trong lược đồ gói
   ...(id === 'danang-events' && /^https:\/\/(?:www\.)?danangfantasticity\.com\/[a-z0-9%-]+\/?$/.test(String(row.source_url ?? '')) ? {source_url: row.source_url} : {}),
   ...(typeof row.place_type === 'string' && row.place_type.trim() && row.place_type.length <= 40 ? {place_type: row.place_type.trim()} : {}),
   ...(typeof row.open_label === 'string' && row.open_label.trim() && row.open_label.length <= 60 ? {open_label: row.open_label.trim()} : {}),
   ...(typeof row.opening_hours === 'string' && row.opening_hours.trim().length <= 60 && OPENING_HOURS_PATTERN.test(row.opening_hours.trim()) ? {opening_hours: row.opening_hours.trim()} : {}),
   ...(row.openingHours ? {openingHours: row.openingHours, isOpenNow: row.isOpenNow, closesAtLabel: row.closesAtLabel} : {}),
   ...(row.nextShowtimes ? {nextShowtimes: row.nextShowtimes} : {}),
   ...filmFields});
 };
 const catalogRaw = normalizeCatalogPlatforms(input.catalog);
 const catalog = catalogRaw && Array.isArray(input.priceObservations) && input.priceObservations.length
  ? (Array.isArray(catalogRaw) ? {records: catalogRaw, priceObservations: input.priceObservations}
   : {...catalogRaw, priceObservations: [...(catalogRaw.priceObservations ?? []), ...input.priceObservations]})
  : catalogRaw;
 if (input.catalog) input = {...input, catalog};
 const under50Input = catalog ? selectorInput(catalog) : {records: [], priceObservations: []};
 const under50Candidates = selectUnder50k([...under50Input.records, ...rows(input.books), ...rows(input.feeds), ...(input.feeds?.partnerRecords ?? [])],
  {...under50Input, now, allowFixtures});
 if (catalog) {
  const dealOptions = {now, allowFixtures, weather: input.danangWeather, savedItemIds: input.savedItemIds, traffic: input.traffic, brandPriceReferences: input.brandPriceReferences ?? []};
  let selected = selectDeals(catalog, dealOptions);
  // Keep reserve deals when a small selection has more eligible supply, so variant dedupe in rankDeals does not leave fewer than 12 cards.
  if (selected.ranking.length < 24 && selected.metrics.eligibleCount > selected.ranking.length) {
   selected = selectDeals(catalog, {...dealOptions, topN: 24});
  }
  const normalized = selectorInput(catalog), original = normalized.records;
  // Keep rejected latest observations too: fallback must not revive them.
  for (const row of [...original].sort((a, b) => time(a.observed_at ?? a.observedAt) - time(b.observed_at ?? b.observedAt))) {
   productSources.set(platformKey(row) + ':' + row.id, row);
  }
  // Reserve budget choices before the global ranking hides lower-scoring valid deals.
  // Use observed prices, never a conditional coupon price; retain all existing gates.
  const requireImages = requireDealPictures;
  const tierCatalog = requireImages ? restrictToImageProven(catalog, input.imageHarvest) : catalog;
  // 08/12 Chủ tịch: >=100 deal giảm sâu mỗi sàn (LUAT_CUNG 15) -> tầng không trần giá giữ tới DEAL_TOP_N_PER_PLATFORM (mặc định 120) món/sàn.
  const deepTopN = Math.min(500, Math.max(60, Number(process.env.DEAL_TOP_N_PER_PLATFORM) || 120));
  const budgetDeals = [[50000, 12], [100000, 20], ...(requireImages ? [[500000, 60], [undefined, deepTopN]] : [])].flatMap(([maxPriceVnd, topN]) =>
   selectDeals(tierCatalog, {now, allowFixtures, maxPriceVnd, topN, weather: input.danangWeather,
    savedItemIds: input.savedItemIds, traffic: input.traffic, brandPriceReferences: input.brandPriceReferences ?? []}).ranking);
  // 12/12 M1 (TĐH): suất riêng cho món đúng nhu cầu (config/nhu-cau-mon.json): cộng thêm sau các tầng giá, không lấy chỗ món khác (luật 22).
  const nguonNhuCau = selectorInput(tierCatalog);
  const nhuCauDeals = docNhuCau(nhuCauMon).flatMap(n => {
   let records = nguonNhuCau.records.filter(row => platformKey(row) === n.platform && dungNhuCau(row, n));
   const chon = [];
   // Một nhu cầu toàn món cùng loại, mà selectDeals chỉ cho 2 món cùng loại mỗi bảng ngắn: chọn nhiều lượt tới đủ suất, cổng kiểm giữ nguyên.
   while (records.length && chon.length < n.suat) {
    const luot = selectDeals({...nguonNhuCau, records}, {now, allowFixtures, topN: n.suat - chon.length, weather: input.danangWeather,
     savedItemIds: input.savedItemIds, traffic: input.traffic, brandPriceReferences: input.brandPriceReferences ?? []}).ranking;
    if (!luot.length) break;
    chon.push(...luot);
    const da = new Set(luot.map(deal => String(deal.id)));
    records = records.filter(row => !da.has(String(row.id)));
   }
   return chon;
  });
  const deals = new Map([...selected.ranking, ...budgetDeals, ...nhuCauDeals].map(deal => [deal.platform + ':' + deal.id, deal]));
  for (const deal of deals.values()) {
   const raw = original.find(row => String(row.id) === String(deal.id) && platformKey(row) === deal.platform &&
    time(row.observed_at ?? row.observedAt) === time(deal.observedAt));
   // The badge is shown only when the snapshot's own audit (the one the gate re-checks) reproduces the selector's badge; otherwise it is dropped, never forced.
   const decision = raw ? decide(raw, {now, priceObservations: normalized.priceObservations, coupons: normalized.coupons, saleCalendar: input.saleCalendar}) : null;
   const badge = decision?.priceIntegrity?.priceIntegrityBadge === deal.priceIntegrityBadge ? deal.priceIntegrityBadge : undefined;
   if (raw) add('deals', {...raw, finalPrice: deal.finalPrice, platform: deal.platform, priceIntegrityBadge: badge, decision}, {trusted: true, reason: deal.reason, price: deal.salePrice,
    checkedAt: deal.observedAt, expiresAt: deal.expiresAt ?? new Date(time(deal.observedAt) + 72 * HOUR).toISOString()});
  }
 } else shelf('deals').emptyReason = 'Thiếu catalog chuẩn hóa; chưa đo được deal đủ điều kiện';
 const feeds = {...input.feeds};
 feeds.coupons = {records: couponRecords(input, now)};
 const optimized = optimizeInput(input, now);
 feeds.coupons = {records: optimized.coupons.filter(row => row.optimizerStatus !== 'RECHECK_REQUIRED')};
 for (const row of rows(feeds.coupons)) {
  const platform = normalizePlatform(row.platform ?? row.merchant ?? row.partner);
  if (!platform) continue;
  const terms = text(row.terms ?? row.description);
  const voucher = row.scope === 'shop' && terms ? {...row, platform, terms: 'Chỉ áp cho shop này. ' + terms} : {...row, platform};
  if (shelf('vouchers-' + platform)) add('vouchers-' + platform, voucher, {trusted: Boolean(text(row.code) && terms &&
   (!row.not_before || time(row.not_before) <= now)) && guardRecord(voucher, {now,
    goRoutes: Object.fromEntries(links.map(link => [link.goPath, link.aff_link]))}).status === 'AVAILABLE', reason: row.title ?? row.terms});
 }
 for (const hub of importExternalVouchers(input.externalVouchers, {now, links: input.links ?? []}).hubs) {
  const platform = normalizePlatform(hub.platform ?? hub.merchant ?? hub.partner);
  if (platform && shelf('vouchers-' + platform)) add('vouchers-' + platform, {...hub, platform},
   {trusted: true, reason: hub.description, expiresAt: hub.stop_display_at});
 }
 // 12/11: with the whole Shopee feed published a voucher shelf held 4995 items: site-snapshot 12.7 MB + routes 28.9 MB, and the single D1 write failed (D1 accepts a 6 MB request, rejects 12.7 MB).
 // A shopper sees a handful of vouchers, so each voucher shelf keeps VOUCHER_SHELF_MAX items. Every gate above (truth, affiliate, expiry, trusted) already ran in add(); only the surplus of valid items is dropped.
 // Kept first: any coupon the basket optimizer names as best/backup/payment promo, then the highest face value (max_value / discount_value), lower minimum spend, later expiry, id.
 const keepKeys = basketCouponKeys(optimized.bestCouponByBasket);
 // 14/11: a coupon of a shop whose products are in the catalog must stay on the shelf, otherwise deal<->voucher matching (best_coupon, applies_to) can never see it.
 const shopKeys = shopCouponKeys(rows(feeds.coupons), rows(input.catalog ?? {records: []}));
 const voucherRows = new Map(rows(feeds.coupons).map(row => [String(row.platform ?? row.merchant ?? row.partner) + ':' + row.id, row]));
 for (const voucherShelf of shelves.filter(s => s.id.startsWith('vouchers-'))) orderVouchersByBenefit(capVoucherShelf(voucherShelf, voucherRows, keepKeys, VOUCHER_SHELF_MAX, shopKeys), voucherRows, now); const books = input.books?.candidates ? inventoryRecords(input.books, {now, curated: input.bookCurated, blurbs: input.bookBlurbs}) : rows(input.books);
 for (const row of [...rows(feeds), ...(feeds.partnerRecords ?? []), ...books.map(row => ({...row, bucket: 'books'}))]) {
  // New partner offers pass locality, validity and redirect gates below.
  // Existing book inventory keeps its own trusted discovery path.
  if (partnerOfferIdentity(row) && row.bucket !== 'books') continue;
  const id = row.bucket === 'books' ? 'books' : row.bucket === 'cinema_dn' ? 'danang-cinemas' : row.bucket === 'events_dn' ? 'danang-events' : row.partner || row.bucket === 'coffee_offers' ? 'danang-coffee' : null;
  if (id) add(id, row, {trusted: row.partner ? guardRecord(row, {now}).status === 'AVAILABLE' : !discoveryReason(row, now),
   reason: row.editorial?.blurb ?? row.terms ?? row.title, price: row.price_vnd});
 }
 // Reuse accepted marketplace inputs and their redirect registry; no UI-side feed.
 const partnerOffers = filterPartnerOffers([...(catalog ? selectorInput(catalog).records : []),
  ...rows(feeds), ...(feeds.partnerRecords ?? []), ...rows(feeds.coupons), ...books], {links, now, fixtureOnly: fixtureOnly && allowFixtures});
 for (const row of partnerOffers.records) add(row.shelf, row, {trusted: true, reason: row.terms ?? row.description,
  price: row.price_vnd ?? row.salePrice, expiresAt: row.expires_at ?? row.expiresAt ?? row.conservative_time_window?.stop_display_at});
 const entertainment = input.entertainment ?? {};
 for (const [key, kind, id] of [['danangCoffeeCandidates', 'cafe', 'danang-coffee'], ['danangEventCandidates', 'event', 'danang-events']]) {
  for (const row of collectDanangCards(input[key], {kind, now, fixtureOnly: fixtureOnly && allowFixtures}).records)
   add(id, row, {trusted: true, price: row.price_vnd});
 }
 if (input.danang?.schema === 'jayt-danang-live-feed-v1' && input.danang.honestyGate === 'PASS') {
  const live = refreshDanangFeed(input.danang, {now});
  for (const place of live.places) {
   const hours = place.facts.find(row => row.type === 'venue_hours');
   const attributes = place.facts.filter(row => row.value === true && time(row.expires_at) >= time(danangLiveContext.expiresAt));
   const contextFields = place.isOpenNow ? {kind: place.kind,
    indoor: attributes.some(row => row.field === 'indoor'), airConditioned: attributes.some(row => row.field === 'air_conditioning')} : {};
   const hoursRange = hours ? formatOpeningHours(hours.value, now) : null;
   if (hours) add(place.kind === 'cafe' ? 'danang-coffee' : 'danang-places',
    {...hours, ...contextFields, venueId: place.id, id: `${place.id}:hours`, name: input.danang.places.find(row => row.id === place.id)?.name ?? place.id,
     openingHours: {schedule: hours.value, checkedAt: hours.observed_at, expiresAt: hours.expires_at},
     ...(hoursRange ? {opening_hours: hoursRange} : {}),
     isOpenNow: place.isOpenNow, closesAtLabel: place.closesAtLabel},
    {trusted: true, reason: 'Giờ mở cửa đã kiểm nguồn'});
   for (const fact of place.facts.filter(row => row.type === 'venue_price')) add(place.kind === 'cafe' ? 'danang-coffee' : 'danang-places',
    {...fact, ...contextFields, venueId: place.id, id: `${place.id}:${fact.field}`, name: input.danang.places.find(row => row.id === place.id)?.name ?? place.id,
     ...(hours ? {openingHours: {schedule: hours.value, checkedAt: hours.observed_at, expiresAt: hours.expires_at},
      ...(hoursRange ? {opening_hours: hoursRange} : {}),
      isOpenNow: place.isOpenNow, closesAtLabel: place.closesAtLabel} : {})},
    {trusted: true, price: fact.value, reason: `Giá đã kiểm: ${fact.value} đồng`});
  }
  for (const film of live.entertainment.films) {
   const fields = cinemaFields(film, {now, imageRegistry: input.imageRegistry, ledger: live.ledger, fixtureOnly});
   add('danang-cinemas', {...film, image: fields.poster, image_url: null, imageUrl: null, id: `${film.cinema_id}:${film.movie}:${film.show_date}`},
    {trusted: true, cinemaFields: fields, price: fields.ticket_price, reason: 'Suất chiếu hôm nay đã kiểm nguồn'});
  }
 }
 for (const row of [...(entertainment.films ?? []), ...(entertainment.cinemaBlock?.cheapDays ?? []), ...(entertainment.cinemaBlock?.hotMovies ?? []), ...(entertainment.cinemaBlock?.shortcuts ?? [])]) {
  const fields = row.movie ? cinemaFields(row, {now, imageRegistry: input.imageRegistry, ledger: entertainment.ledger, fixtureOnly}) : {};
  add('danang-cinemas', {...row, ...(row.movie ? {image: fields.poster, image_url: null, imageUrl: null} : {}), id: row.id ?? `${row.cinema_id}:${row.movie}:${row.show_date}`},
   {trusted: evidenceValid(row, now, row.movie ? 24 * HOUR : 72 * HOUR, fixtureOnly), cinemaFields: fields, price: fields.ticket_price,
    reason: row.selection_reason ?? row.conditions ?? row.title ?? 'Suất chiếu đã kiểm nguồn'});
 }
 for (const row of entertainment.events ?? []) add('danang-events', row, {trusted: evidenceValid(row, now, 72 * HOUR, fixtureOnly), reason: row.selection_reason ?? row.title});
 const eventPhoto = createDanangEventPhotoMatcher(input.danangLandmarks), usedEventPhotoSrc = new Set();
 for (const row of feeds.venueSources?.records ?? []) add('danang-places', row, {
  trusted: guardVenueFact(row, {now}).status === 'PUBLISHED', reason: `Giá đã kiểm: ${row.price} đồng/${row.unit}`});
 if (input.venues?.venues) {
  const rawVenueHours = new Map(input.venues.venues.map(v => [v.id, v.hours?.intervals]));
  for (const venue of projectDanangVenues(input.venues, {now}).venues) {
   for (const dish of venue.dishes) if (dish.price_per_person) {
    const fact = dish.price_per_person;
    add('danang-places', {...fact, id: venue.id + ':' + dish.id, name: venue.name + ' · ' + dish.name},
     {trusted: true, reason: `Giá mỗi người từ ${fact.min} đến ${fact.max} đồng`});
   }
   // A valid hours fact remains visible even when the independent menu is missing.
   if (venue.hours) add('danang-places', {...venue.hours, id: venue.id + ':hours', name: venue.name,
    opening_hours: formatOpeningHours(rawVenueHours.get(venue.id), now) ?? undefined},
    {trusted: true, reason: 'Đã có lịch mở cửa kiểm nguồn; xem điều kiện tại quán'});
  }
 }
 // 15/11: OpenStreetMap places with parseable opening hours (scripts/danang-osm-job.mjs). Open-now first, 24 per shelf; no price is invented.
 if (input.danangOsm?.venues?.length) {
  const projected = projectDanangVenues(input.danangOsm, {now}).venues.filter(venue => venue.hours);
  const category = new Map(input.danangOsm.venues.map(venue => [venue.id, venue.category])), addressOf = new Map(input.danangOsm.venues.map(venue => [venue.id, venue.address])), typeOf = new Map(input.danangOsm.venues.map(venue => [venue.id, venue.type_label])), hoursOf = new Map(input.danangOsm.venues.map(venue => [venue.id, venue.hours]));
  const osmById = new Map(input.danangOsm.venues.map(venue => [venue.id, venue]));
  // 13/12 TĐH P0: chuỗi có giá chính hãng (Highlands) giữ chỗ mỗi kệ dù vòng chạy giờ nào (lib/dn-ke-hop-tui.mjs chonQuanOsm)
  const chon = chonQuanOsm(projected, venue => category.get(venue.id) === 'cafe' ? 'danang-coffee' : 'danang-places', 24,
  new Set([...((input.foodyQuan ?? foodyQuan)?.items ?? []), ...menuFood.filter(row => row?.price_checked_at)].map(row => tenKe(row.name_vi || row.name)).filter(Boolean)));
  for (const [target, venue] of [...chon['danang-coffee'].map(v => ['danang-coffee', v]), ...chon['danang-places'].map(v => ['danang-places', v])]) {
   add(target, {...venue.hours, osmVenue: osmById.get(venue.id), id: venue.id + ':hours', name: venue.name, isOpenNow: Boolean(venue.hours.closesAt), venueId: venue.id, address: addressOf.get(venue.id), place_type: typeOf.get(venue.id), open_label: venueOpenLabel(hoursOf.get(venue.id), now).label ?? undefined},
    {trusted: true, reason: 'Giờ mở cửa theo OpenStreetMap (cộng đồng), nên hỏi lại quán trước khi đi · © OpenStreetMap contributors'});
  }
 }
 // 15/11 + 22/11 (V2-11061): Metiz + Lotte Da Nang official showtimes (<= 24h, upcoming today) join danang-cinemas; OSM cinemas without a showtime source keep showtimes=null.
 {
  const showtimeCards = cinemaShowtimeCards(input.movieShowtimes, now);
  const normCinema = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const osmCinemas = input.danangOsm?.cinemas ?? [];
  const matchedOsm = new Set();
  for (const card of showtimeCards) {
   const brand = card.cinema_id.split('-')[0], cardKey = normCinema(card.name);
   const osm = osmCinemas.find(c => {
    const key = normCinema(c?.name);
    return key && (key === cardKey || (brand.length >= 4 && key.includes(brand)));
   });
   if (osm) matchedOsm.add(osm.id);
   add('danang-cinemas', {id: card.cinema_id, name: card.name, source_url: card.source_url, observed_at: card.observed_at, expires_at: card.expires_at,
    address: osm?.address ?? undefined, place_type: osm?.type_label ?? 'Rạp chiếu phim'},
    {trusted: true, checkedAt: card.observed_at, expiresAt: card.expires_at,
     cinemaFields: {showtimes: card.showtimes, observed_at: card.observed_at, booking_url: card.booking_url},
     reason: card.showtimes ? 'Lịch chiếu hôm nay từ trang chính thức của rạp.' : 'Rạp chiếu phim tại Đà Nẵng; hiện chưa còn suất chiếu sắp tới hôm nay.'});
  }
  for (const cinema of osmCinemas) {
   if (matchedOsm.has(cinema.id)) continue;
   add('danang-cinemas', {id: cinema.id + ':cinema', name: cinema.name, source_url: cinema.source_url, observed_at: cinema.observed_at, expires_at: cinema.expires_at, address: cinema.address ?? undefined, place_type: cinema.type_label ?? 'Rạp chiếu phim'},
    {trusted: true, cinemaFields: {showtimes: null, ...(typeof cinema.observed_at === 'string' && Number.isFinite(time(cinema.observed_at)) ? {observed_at: cinema.observed_at} : {})},
     reason: 'Rạp chiếu phim ở Đà Nẵng theo OpenStreetMap (cộng đồng); xem lịch chiếu và giá vé trên trang của rạp · © OpenStreetMap contributors'});
  }
 }
 // Other feeds use an explicit verified editorial envelope. Missing proof is held.
 for (const [key, id] of [['venues', 'danang-places'], ['quickPicks', 'quick-picks']]) {
  for (const row of rows(input[key])) add(id, row, {trusted: evidenceValid(row, now, 72 * HOUR, fixtureOnly),
   reason: row.selection_reason ?? row.reason, price: id === 'quick-picks' ? observedPrice(row) : null});
 }
 if (input.saleCalendar && Array.isArray(input.saleCalendar.records) && input.saleCalendar.studio) {
  const sale = input.saleCalendar;
  validateSaleHonesty({...sale, records: sale.records.filter(row => row.status !== 'verified' || time(row.end) > now),
   studio: {...sale.studio, events: sale.studio.events.filter(row => time(row.end) > now)}}, {now});
  // A day-precision 11.11 campaign is shown only while it is running (start <= now < end): the shelf then says it is on, never a time of day.
  for (const row of input.saleCalendar.records) if (row.status === 'verified' && (row.datePrecision !== 'day' || time(row.start) <= now) && /11[./]11/.test(row.event + ' ' + row.title)) {
   add('countdown11', {...row, source_url: row.evidence.source_url, verified_at: row.verified_at}, {trusted: true,
    checkedAt: row.verified_at, expiresAt: row.end, // V2-343: no raw ISO times in customer text; the event window stays in startsAt/expiresAt.
  reason: 'Lịch đã kiểm, đang diễn ra.'});
  }
 }
 for (const candidate of under50Candidates) add('deals', candidate.record, {trusted: true, reason: candidate.reason, price: candidate.price,
  expiresAt: candidate.record.expires_at ?? candidate.record.expiresAt ?? new Date(time(candidate.record.observed_at) + 72 * HOUR).toISOString()});
 antiDropMerge(shelves, input, {now, allowFixtures});
 // Restored vouchers need their original conditions too; current source rows
 // remain authoritative, including a current row held by the precheck.
 let retainedCoupons = [];
 if (input.peakShield?.active) {
  const currentKeys = new Set(couponRecords(input, now, {precheck: false}).filter(Boolean).map(row => row.platform + ':' + row.id));
  retainedCoupons = couponRecords(input.peakShield.golden.input, now).filter(row => !currentKeys.has(row.platform + ':' + row.id));
  const eligible = new Set([...rows(feeds.coupons), ...retainedCoupons].map(row => row.platform + ':' + row.id));
  for (const target of shelves.filter(s => s.id.startsWith('vouchers-'))) target.items = target.items
   .filter(item => !item.code || eligible.has(item.id)).map((item, index) => ({...item, rank: index + 1}));
 }
 shelf('danang-cinemas').items = orderCinemaFilms(shelf('danang-cinemas').items).map((item, index) => ({...item, rank: index + 1}));
 cleanDanangShelves(shelves, danangPhraseFixes);
 if (shieldState) shieldState.active = Boolean(input.peakShield?.active);
 // Recheck after anti-drop restoration; retain source-only fields privately.
 for (const id of ['deals', 'books', 'quick-picks']) {
  const target = shelf(id);
  // 17/11: the head-of-shelf cap of 2 per sub-type is a deal-shelf rule; on the books shelf every item is the sub-type 'sach', so it cut 211 verified books to 11. Books keep duplicate and stock/rating hygiene only.
  target.items = catalogHygiene(target.items, {source: item => ({...item, ...productSources.get(item.id)}), diversity: id !== 'books'}).records
   .map((item, index) => ({...item, rank: index + 1}));
 }
 // One item appears on one shelf: quick picks drop what the deals shelf already shows (13/11 audit; the hero is chosen by the UI).
 {
  const dealIds = new Set(shelf('deals').items.map(item => item.id)), quick = shelf('quick-picks');
  quick.items = quick.items.filter(item => !dealIds.has(item.id)).map((item, index) => ({...item, rank: index + 1}));
 }
 // Quick picks reuse validated items, preserving the source order and identifiers.
 // Apply after shield restoration too: retained items cannot bypass evidence.
 const evidenceInput = input.catalog ? selectorInput(input.catalog) : {records: [], priceObservations: []};
 const retainedInput = input.peakShield?.golden?.input?.catalog ? selectorInput(normalizeCatalogPlatforms(input.peakShield.golden.input.catalog)) :
  {records: [], priceObservations: []};
 const excluded = {deals: 0, 'quick-picks': 0};
 const priceClaimDiagnostics = {kept: 0, stripped: 0, reasons: []};
 for (const id of ['deals', 'quick-picks']) {
  const target = shelf(id);
  target.items = target.items.filter(item => {
   const current = productSources.get(item.id);
   const row = current ?? retainedInput.records.find(row => platformKey(row) + ':' + row.id === item.id);
   // 17/11: every product card buys through a verified /go link; a deal or book whose link verification did not pass (transient network failure) is left out, never shown without a buy path.
   if (['deals', 'books'].includes(id) && !item.goPath) { excluded[id] = (excluded[id] ?? 0) + 1; return false; }
   const flags = {gia_dung_yen_ngay: null, gach_co_trong_lich_su: null};
   const evidence = row && snapshotPriceEvidence(row, item, current ? evidenceInput : retainedInput, {now, links, allowFixtures, priceClaimDiagnostics, flagsOut: flags});
   // V2-11140: a tier B deal carrying only the platform's declared percent has evidence level none (no price proof is claimed) and is kept on purpose; every other none stays out.
   if (evidence?.giu_khong_so_gia && id === 'deals') { boCauSoGia(item, evidence); excluded.giuKhongSoGia = (excluded.giuKhongSoGia ?? 0) + 1; return true; }
   if (!evidence || evidence.evidence_level === 'none' && !(evidence.deal_tier === 'B' && Number.isInteger(evidence.sale_pct_declared))) { excluded[id]++; return false; }
   for (const field of ['evidence_level', 'evidence_label', 'evidence_tier', 'evidence_text', 'price_history_days', 'price_original', 'price_min_30d', 'price_by_platform', 'sparkline', 'deal_tier', 'sale_pct_declared', 'sale_source', 'list_over_history', 'history_peak_vnd', 'history_drop_vnd']) delete item[field];
   Object.assign(item, evidence, flags);
   return true;
  }).filter((item, index, all) => id !== 'books' || capBooksShelf(all).includes(item)).map((item, index) => ({...item, rank: index + 1}));
  if (!target.items.length) { target.status = 'EMPTY'; target.emptyReason ??= 'Kệ này tạm trống, xem gợi ý ở kệ khác.'; }
 }
 if (evidenceDiagnostics) Object.assign(evidenceDiagnostics, {excluded, priceClaims: priceClaimDiagnostics});
 // 15/11: dedupeAcrossShelves (V2-10378) is not wired: it replaced items with their newest copy and emptied a voucher shelf (under50k test). The quick-picks block above keeps one item on one shelf.
 // 13/11: no fallback copy of the top deals: one item_id lives on one shelf (an empty quick-picks shelf is honest).
 // Derive every published item, including shield restorations and quick picks.
 // Only registry images that passed the existing rights/quality gate reach media.
 for (const s of shelves) for (const item of s.items) {
  // 06/12 B1 (TĐH 05/12 03:05 & 03:20): đổi cụm cấm nghĩa bông hoa -> từ đồng nghĩa trước cổng NG-01; gắn tình trạng hàng cũ CellphoneS & bỏ giá gạch máy mới.
  if (typeof item.title === 'string') item.title = sanitizeProductTitle(item.title);
  if (typeof item.name === 'string') item.name = sanitizeProductTitle(item.name);
  if (s.id === 'deals' || s.id === 'quick-picks') applyUsedConditionHygiene(item);
  // Q10-08: saving shown on the card = real list price minus current price; absent without sourced list-price evidence.
  delete item.saving_vnd;
  if (item.priceKind !== 'LISTING' && productSources.get(item.id)?.priceKind !== 'LISTING' && Number.isSafeInteger(item.price_original) && Number.isSafeInteger(item.priceVnd) && item.price_original > item.priceVnd) item.saving_vnd = item.price_original - item.priceVnd;
  delete item.rating_line; delete item.price_range_label;
  { const line = ratingLine({rating_avg: item.rating_avg, review_count: item.review_count, sold: item.sold}); if (line) item.rating_line = line.label; }
  { const src = productSources.get(item.id); if (src?.priceKind === 'VARIANT_RANGE') { const range = priceRangeLabel(src); if (range.kind === 'range') item.price_range_label = range.label; } }
  delete item.saving_label;
  if (item.priceKind !== 'LISTING' && productSources.get(item.id)?.priceKind !== 'LISTING') { const friendly = friendlySaving({priceVnd: item.priceVnd, listPriceVnd: item.price_original}); if (friendly) item.saving_label = friendly.label; }
  guardHistorySaving(item);
  delete item.expiresInHours;
  const remaining = time(item.expires_at) - now;
  if (remaining > 0 && remaining <= 24 * HOUR) item.expiresInHours = Math.ceil(remaining / HOUR);
  const short = s.id === 'danang-events' ? shortenEventTitle(item.title) ?? shortenTitle(item.title) : shortenTitle(item.title);
  if (short !== undefined) item.title_short = short;
  else delete item.title_short;
  const kind = ['danang-places', 'danang-coffee'].includes(s.id) ? 'venue' :
   ['books', 'danang-cinemas', 'danang-events'].includes(s.id) ? 'poster' : 'product';
  item.media = deriveMedia({...item, kind, image: mediaImages.get(item.id)});
  if (kind === 'venue' && (input.danangOsm?.photoLedger || input.danangPhotos)) {
   const venue = copySources.get(s.id + ':' + item.id);
   const photo = (input.danangPhotos ?? input.danangOsm?.photoLedger).records?.find(row => row.venue_id === (item.venueId ?? venue?.venue_id ?? venue?.id) || venue?.id?.startsWith(row.venue_id + ':'));
   item.image = photo ? '/img/danang/' + photo.file.split('/').pop() : null;
   if (photo) { item.photo_credit = {source_url: photo.source_url, page_url: photo.page_url}; item.media = {...item.media, src: item.image, srcset: '', width: 480, height: 320, fallback: {...item.media.fallback, active: false, excludeFromImageRow: false}}; }
   else item.media = deriveMedia({...item, kind, image: null});
  }
  if (kind === 'venue' && !item.image && input.danangLandmarks) {
   const brand = brandMatcher(input.danangLandmarks);
   const matched = brand(item.title) ?? (item.name_vi ? brand(item.name_vi) : null);
   if (matched) {
    item.image = matched.src;
    item.photo_credit = {source_url: matched.source_url, page_url: matched.source_url};
    item.media = {...item.media, src: matched.src, srcset: '', width: matched.width, height: matched.height, fallback: {...item.media.fallback, active: false, excludeFromImageRow: false}};
   }
  }
  const eventPhotoReason = s.id === 'danang-events' ? applyDanangEventPhoto(item, {raw: copySources.get('danang-events:' + item.id), eventPhoto, usedSrc: usedEventPhotoSrc, landmarkLedger: input.danangLandmarks, deriveMediaFn: deriveMedia, kind}) : null;
  if (['danang-places', 'danang-coffee', 'danang-events', 'danang-cinemas'].includes(s.id)) {
   // V2-11475 (review 1/2): an image whose URL carries an AI marker is removed before it is shown and its rejection reason is kept.
   if ([item.image, item.media?.src, item.photo_credit?.source_url, item.photo_credit?.page_url].some(isAiPhotoMarker)) {
    item.image = null;
    delete item.photo_credit;
    item.media = deriveMedia({...item, kind, image: null});
    item.photo_reason = DANANG_PHOTO_REASONS.AI_REJECTED;
   } else if (item.image && item.media?.src) delete item.photo_reason;
   else {
    const raw = copySources.get(s.id + ':' + item.id);
    const ledgerReasons = input.danangPhotos?.reasons ?? input.danangOsm?.photoLedger?.reasons;
    const venueId = item.venueId ?? raw?.venue_id ?? raw?.id;
    item.photo_reason = eventPhotoReason ?? danangPhotoReason({shelfId: s.id, venueId, ledgerReasons, raw, landmarkLedger: input.danangLandmarks});
   }
  }
 }
 // 14/11: a deep-discount card without a proven picture is not published (empty image/media.src broke the card layout).
 if (requireDealPictures) {
  const dealShelf = shelf('deals'), before = dealShelf.items.length;
  const proven = dealShelf.items.filter(item => item.image && item.media?.src), dropped = dealShelf.items.filter(item => !(item.image && item.media?.src));
  dealShelf.items = proven;
  // Why a card was held back: the feed row carries no usable picture (NO_VALID_IMAGE / AMBIGUOUS_FEED_IMAGE) or it has one that has not passed the harvester gates.
  const feedRows = [...productSources.entries()].map(([key, row]) => ({item_id: key, platform: platformKey(row), image: row.image ?? row.image_url ?? row.imageUrl}));
  const imageReasons = {};
  for (const {reason} of enrichDealImages(dropped.map(item => ({item_id: item.id, platform: item.platform})), feedRows).excluded) imageReasons[reason] = (imageReasons[reason] ?? 0) + 1;
  const unproven = dropped.length - Object.values(imageReasons).reduce((sum, count) => sum + count, 0);
  if (unproven > 0) imageReasons.FEED_IMAGE_NOT_PROVEN = unproven;
  if (evidenceDiagnostics) evidenceDiagnostics.imageExcluded = imageReasons;
  if (!proven.length) dealShelf.emptyReason = 'Chưa có deal có ảnh đã qua kiểm tra';
  dealImageDrops = {deals: before - dealShelf.items.length, kept: dealShelf.items.length, reasons: imageReasons};
  if (dealImageDrops.deals) console.error(`DEALS_WITHOUT_IMAGE_DROPPED ${dealImageDrops.deals}`);
 }
 for (const id of ['deals', 'quick-picks']) {
  const target = shelf(id);
  const ranked = rankDeals(target.items, {now, source: item => {
   const raw = {...item, ...productSources.get(item.id)};
   const travelKey = travelOfferKey(raw, {unmatched: item.id});
   return travelKey ? {...raw, edition: JSON.stringify([raw.edition ?? null, travelKey])} : raw;
  }});
  target.items = (id === 'deals' ? applyPriceFit(ranked) : ranked).map((item, index) => {
   const {variants_count, ...rest} = item;
   return {...rest, rank: index + 1};
  });
 }
 const dealShelf = shelf('deals');
 const affordable = selectAffordableDeals(dealShelf.items, {perPlatformMin: {shopee: 1, tiktokshop: 1, lazada: 1, tiki: 1}, source: item => productSources.get(item.id) ?? item});
 // 15/11: the diverse <=500k picks lead the shelf; every other proven deal stays behind them (V2-10377 first replaced the whole shelf: 57 -> 7 cards).
 {
  const lead = new Set(affordable.selected.map(item => item.id));
  // 8 leading cards: no more than two in a row and at most 3 per marketplace (V2-10415 / V2-11448); the order inside each marketplace is unchanged.
  const mixed = interleavePlatforms([...affordable.selected, ...dealShelf.items.filter(item => !lead.has(item.id))], {window: 8, maxRun: 2, maxPerPlatform: 3}).items;
  // The first card is also the hero: biggest real saving x popularity (lib/hero-pick.mjs), the rest re-mixed behind it.
  const heroed = promoteHero(mixed).items;
  const balanced = [heroed[0], ...interleavePlatforms(heroed.slice(1), {window: 7, maxRun: 2, maxPerPlatform: 3}).items].filter(Boolean);
  // Keep <=3 per platform in Top 8 even if promoteHero moved a card of an already-capped platform to rank 1.
  if (balanced.length > 8) {
   const top8 = balanced.slice(0, 8), tail = balanced.slice(8);
   const topCounts = new Map();
   for (const item of top8) topCounts.set(item.platform, (topCounts.get(item.platform) ?? 0) + 1);
   for (let i = 7; i >= 1; i--) {
    const p = top8[i].platform;
    if ((topCounts.get(p) ?? 0) <= 3) continue;
    const swapIdx = tail.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3 && cand.platform !== top8[i - 1]?.platform);
    const fallbackIdx = swapIdx !== -1 ? swapIdx : tail.findIndex(cand => (topCounts.get(cand.platform) ?? 0) < 3);
    if (fallbackIdx !== -1) {
     const [replacement] = tail.splice(fallbackIdx, 1, top8[i]);
     top8[i] = replacement;
     topCounts.set(p, topCounts.get(p) - 1);
     topCounts.set(replacement.platform, (topCounts.get(replacement.platform) ?? 0) + 1);
    }
   }
   balanced.splice(0, balanced.length, ...top8, ...tail);
  }
  // When >=2 platforms are present on the shelf, cap any single platform at 60% of the shelf (keeping highest-ranked items).
  const distinctPlatforms = new Set(balanced.map(item => item.platform)).size;
  let capped = balanced;
  if (distinctPlatforms >= 2) {
   const counts = new Map();
   for (const item of balanced) counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
   const total = balanced.length;
   const over = [...counts.entries()].find(([, count]) => count * 10 > total * 6);
   if (over) {
    const [platform, count] = over;
    const others = total - count;
    const maxAllowed = Math.floor((others * 3) / 2);
    let kept = 0;
    capped = balanced.filter(item => item.platform !== platform || (++kept <= maxAllowed));
   }
  }
  dealShelf.items = capped.map((item, index) => ({...item, rank: index + 1}));
 }
 if (input.communityDeals) {
  dealShelf.items = attachCommunityHot(dealShelf.items, input.communityDeals, {now});
 }
 const candidates = [
  ...(catalog ? selectorInput(catalog).records : []),
  ...productSources.values()
 ];
 const categoryBands = calculateCategoryPriceBands(candidates, {now, allowFixtures});
 attachCategoryPriceBands(shelves, categoryBands, {productSources, now});
 for (const s of shelves) if (s.items.length) { s.status = 'READY'; s.emptyReason = null; }
 if (under50Diagnostics) under50Diagnostics.candidateIds = under50Ids(under50Candidates, shelves, 0);
 const nextSale = nextSaleWindow(now, {events: (input.saleCalendar?.records ?? [])
  .filter(row => row.status === 'verified' && !row.fixtureOnly)
  .map(row => ({platform: row.platform, event: row.event, date: vietnamDay(row.datePrecision === 'day' ? Math.max(time(row.start), now) : time(row.start)),
   ...(row.datePrecision === 'day' ? {} : {starts_at: row.start, ends_at: row.end}),
   source: row.evidence.source_url, source_type: row.evidence.source_type, observed_at: row.verified_at}))});
 const snapshot = {schema: 'site-snapshot-v1', generatedAt: new Date(now).toISOString(), fixtureOnly, resolverEnabled: true, shelves, danangLiveContext,
  ...(sourceWarnings.length ? {sourceWarnings} : {}),
  studio: {slots: (input.saleCalendar?.records ?? []).filter(row => row.status === 'verified' && row.datePrecision !== 'day' &&
   row.evidence?.datePrecision !== 'day' && [row.evidence?.start, row.evidence?.end].every(value => typeof value === 'string' && value.includes('T')))
   .map(row => ({start: row.start, end: row.end, platform: row.platform, label: row.title,
    source_url: row.evidence.source_url, verified_at: row.verified_at})).filter(slot => saleSlotValid(slot, now))},
  ...(nextSale ? {nextSaleWindow: nextSale} : {}),
  ...(affiliateChannels !== undefined ? {affiliateChannels} : {}),
  under50k: under50Ids(under50Candidates, shelves),
  expiring: expiringIds(shelves, {now}),
  rolling14DayJourney: input.saleCalendar?.studio.rolling14DayJourney ?? rollingJourney([], {now}),
  week_timeline: buildWeekTimeline(input, {now, allowFixtures})};
 if (dealImageDrops) snapshot.imageDrops = dealImageDrops;
 // 16/11: honest voucher hub (V2-10509): shop codes by basket segment; platform-wide count is whatever the feed really carries (0 on 16/11).
 {
  const hubItems = shelves.filter(s => s.id.startsWith('vouchers-')).flatMap(s => s.items), hubRows = new Map(rows(feeds.coupons).map(row => [String(row.platform ?? row.merchant ?? row.partner) + ':' + row.id, row]));
  if (hubItems.length) snapshot.voucherHub = voucherHub(hubItems, hubRows, {now, minimumOf: voucherMinimumSpend});
  const advisorCodes = Object.values(snapshot.voucherHub?.segments ?? {}).flat()
   .filter(code => code.min_known !== false && ['shop', 'platform_wide'].includes(code.scope) && code.kind !== 'FREESHIP' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(code.goPath))
   .map(code => ({...code, value: code.kind === 'AMOUNT' ? Math.min(code.value, code.max_discount ?? code.value) : code.value, new_user_only: hubRows.get(code.platform + ':' + code.voucher_id)?.new_customer_only, max_discount_vnd: code.max_discount}));
  snapshot.stackAdvisor = stackAdvisor(advisorCodes, {now}).map(result =>
   [...new Set(advisorCodes.map(code => code.platform))].flatMap(platform => stackAdvisor(advisorCodes.filter(code => code.platform === platform), {now, baskets: [result.basket]}))
    .reduce((best, candidate) => (candidate.saving_vnd ?? 0) > (best.saving_vnd ?? 0) ? candidate : best, result));
 }
 if (input.platformLeadWeek) snapshot.platform_lead_by_category = currentPlatformLeads(input.platformLeadWeek.entries, {now});
 if (input.bestHours) Object.assign(snapshot, currentBestHours(input.bestHours, {now}));
 const community = communityForSnapshot(snapshot, input.communityCounts, communityMinimum, {now});
 if (community) snapshot.community = community;
 for (const id of ['danang-places', 'danang-coffee', 'danang-cinemas']) {
  shelf(id).items.sort((a, b) => b.contextScore - a.contextScore);
  shelf(id).items.forEach((item, index) => { item.rank = index + 1; });
 }
 snapshot.assistantCombos = generateAssistant({...input, links, coupons: rows(feeds.coupons),
  products: input.catalog ? selectorInput(input.catalog).records.filter(row => shelf('deals').items.some(item => item.id === platformKey(row) + ':' + row.id)) : []}, {now, fixtureOnly});
 const recheckIds = new Set(optimized.recheckQueue.map(c => JSON.stringify([c.platform, c.id, c.code])));
 const recheckScopes = new Set(optimized.recheckQueue.map(couponScopeKey).filter(Boolean));
 const basketCouponAllowed = c => !recheckIds.has(JSON.stringify([c.platform, c.id, c.code])) && !recheckScopes.has(couponScopeKey(c));
 const basketCatalog = input.catalog ? selectorInput(input.catalog) : {records: [], coupons: []};
 snapshot.basketFiller = {}; snapshot.groupBuyOffer = {};
 for (const record of basketCatalog.records) {
  const offers = calculateBasketOffers({...record, suggestedCoupons: (record.suggestedCoupons ?? []).filter(basketCouponAllowed)}, {now, records: basketCatalog.records,
   coupons: voucherPrecheck([...basketCatalog.coupons, ...rows(feeds.coupons)]).records.filter(basketCouponAllowed), links,
   goRoutes: basketCatalog.goRoutes});
  const id = platformKey(record) + ':' + record.id;
  snapshot.basketFiller[id] = offers.basketFiller; snapshot.groupBuyOffer[id] = offers.groupBuyOffer;
 }
 snapshot.bestCouponByBasket = publicBasketTable(optimized, shelves, {emptyReason: BASKET_EMPTY_REASON_CLEAN});
 for (const row of optimized.coupons) {
  const item = shelf('vouchers-' + row.platform)?.items.find(item => item.id === row.platform + ':' + row.id);
  if (item) item.freeshipHighlight = row.freeshipHighlight;
 }
 // V2-11371 / V2-11611: flat decision_label (4 DECISION_LABELS tiers) and free_ship_label ('Miễn phí ship'), both verified by copyGate.
 {
  const decisionCoupons = [...(evidenceInput.coupons ?? []), ...rows(feeds.coupons)];
  const decisionObservations = [...(evidenceInput.priceObservations ?? []), ...(retainedInput.priceObservations ?? []), ...(Array.isArray(input.priceObservations) ? input.priceObservations : [])];
  for (const target of shelves) for (const item of target.items) {
   delete item.decision_label;
   delete item.free_ship_label;
   if (target.id === 'deals' || target.id === 'quick-picks') {
    const src = productSources.get(item.id) ?? copySources.get(target.id + ':' + item.id) ?? retainedInput.records.find(r => platformKey(r) + ':' + r.id === item.id);
    if (src) {
     const computed = decide(src, {now, priceObservations: decisionObservations, coupons: decisionCoupons, saleCalendar: input.saleCalendar});
     item.decision = computed;
     if (item.priceIntegrityBadge && computed?.priceIntegrity?.priceIntegrityBadge !== item.priceIntegrityBadge) delete item.priceIntegrityBadge;
    }
   }
   if (typeof item.decision?.label === 'string' && DECISION_LABELS.includes(item.decision.label) && copyGate(item.decision.label)) {
    item.decision_label = item.decision.label;
   }
   const raw = copySources.get(target.id + ':' + item.id) ?? productSources.get(item.id);
   const freeship = target.id.startsWith('vouchers-')
    ? item.freeshipHighlight === true || raw?.is_freeship === true || raw?.freeshipHighlight === true
    : item.freeship === true || item.freeshipHighlight === true;
   if (freeship && copyGate(FREE_SHIP_LABEL)) item.free_ship_label = FREE_SHIP_LABEL;
  }
 }
 snapshot.productDetails = buildProductDetails(snapshot, {records: [...productSources.values()],
  priceObservations: catalog ? selectorInput(catalog).priceObservations : [], links, coupons: rows(feeds.coupons), now});
 // 21/11: sourced eating/coffee places in their own block: a static, re-readable source has its own window (<= 35 days), not the 72 h item window of a price.
 const menuPhotos = venueImages(input.danangLandmarks), brandPhoto = brandMatcher(input.danangLandmarks);
 snapshot.danangMenu = menuShelfRows({food: menuFood, cafeResearch: menuCafeResearch, cafeArgon: menuCafeArgon}, input.danangOsm?.venues ?? [], now)
  .map(({target, row, options}) => {
   const photo = menuPhotos.get(row.id) ?? brandPhoto(row.name);
   return {...row, shelf: target, observed_at: options.checkedAt, expires_at: options.expiresAt,
    ...(photo ? {image: photo} : {photo_reason: danangMenuPhotoReason(row, input.danangLandmarks)})};
  })
  // 10/12 TĐH: lọc đúng như cổng DANANG_MENU_WINDOW (kể cả cửa sổ <= 35 ngày) để một quán hết hạn không chặn cả gói.
  .filter(row => time(row.observed_at) <= now && time(row.expires_at) > now && time(row.expires_at) - time(row.observed_at) <= 35 * 86400000);
 // 10/12 M5: quan chon loc qua cong chat luong (Foody, doc lai thu 2/5) di cung moi snapshot, khong phu thuoc buoc gan lai; qua 8 ngay chua doc lai thi bo
 { const fq = input.foodyQuan ?? foodyQuan; if (fq && Array.isArray(fq.items) && fq.items.length >= 12 && fq.items.length <= 30 && now - Date.parse(fq.luc) < 8 * 86400000 && Date.parse(fq.luc) <= now) { const con = fq.items.filter(row => Date.parse(row.expires_at) > now); if (con.length) snapshot.dnQuan = {luc: fq.luc, nguon: fq.nguon, items: con}; } }
 // 10/12 M5: uu dai chuoi con han co chi nhanh Da Nang + duong JayT (Highlands qua Zalo) di thang vao snapshot, khong cho quan trung ten chuoi
 { const ud = dnUuDaiChuoiKhoi(input.venuePromosDn, now); if (ud) snapshot.dnUuDaiChuoi = ud; }
 { const landmarks = danangLandmarksBlock(input.danangLandmarks); if (landmarks.length) snapshot.danangLandmarks = landmarks; }
 // 21/11 DN-03: official showtimes (Metiz), read within 24 h; absent when stale or missing.
 { const showtimes = movieShowtimesBlock(input.movieShowtimes, now); if (showtimes) snapshot.movieShowtimes = showtimes; }
 // 09/12 Chủ tịch "sân chơi live săn sale": lịch phiên Shopee Live thật (scripts/shopee-live-schedule-job.mjs), link JayT; chỉ dữ liệu, giao diện đã khóa.
 { const live = liveScheduleBlock(input.shopeeLive, now); if (live) snapshot.liveSchedule = live; }
  // V2-11091: the books corner fixes the final shelf order, so it runs BEFORE the copy: the books lead names the top book and the honesty gate rejects a lead whose source is no longer the shelf's top item.
  {
   const target = snapshot.shelves.find(s => s.id === 'books'), byId = new Map(target.items.map(item => [item.id, item]));
   const corner = buildBooksCorner(books.filter(row => byId.has(String(row.platform ?? row.merchant ?? 'books') + ':' + row.id)), {now, action: row => {
    const path = entertainmentAction(row.source_url, {links, now, fixtureOnly: fixtureOnly && allowFixtures}).href;
    return links.find(link => link.goPath === path)?.aff_link === row.affiliate_url ? path : null;
   }});
   snapshot.books = corner.filter(book => byId.get(book.id)?.goPath === book.goPath);
   const selected = new Set(snapshot.books.map(book => book.id));
   // 03/12 Chủ tịch: sách bán chạy giảm sâu cho giới trẻ đứng đầu kệ (lib/books-hot.mjs); sách không có số bán Tiki giữ thứ tự góc nhu cầu phía sau.
   // 15/12 M1 (TĐH S53): thứ tự là lượt bán Tiki (soLuotBan), không còn nhân với % bớt; mọi cuốn vẫn bớt từ 20%.
   const hot = new Map(books.map(row => [String(row.platform ?? row.merchant ?? 'books') + ':' + row.id, row]));
   target.items = [...snapshot.books.map(book => byId.get(book.id)), ...target.items.filter(item => !selected.has(item.id))]
    .map((item, index) => ({item, index, row: hot.get(item.id)})).sort((a, b) => soLuotBan(a.row, b.row, now) || a.index - b.index).map(x => x.item)
    .filter((item, index, all) => capBooksShelf(all).includes(item)).map((item, index) => ({...item, rank: index + 1}));
   // 12/12 M3 (GS-01): so 2 nơi chỉ cặp khớp chắc (scripts/sach-nguon.mjs), không ghi 'rẻ nhất'; giao diện để go-live-3.
   if (Array.isArray(input.sachSoNoiKhac)) target.items = ganSoNoiKhac(target.items, input.sachSoNoiKhac);
   // V2-11062: the shelf order is final here; each book that really matches one of the 5 needs carries its "Doc khi ban ..." line.
   attachReadWhen(target.items, snapshot.books);
   ganLuotBanSach(snapshot.shelves, books);
   // 08/12 TĐH: review JayT của sách (data/review-jayt/sach.json) vào snapshot D1 trang thật đọc; trước chỉ gắn ở gói tĩnh nên khách thấy 0/48.
   if (input.bookJaytReviews) target.items = attachSnapshotBookReviews(target.items, input.bookJaytReviews, copyGate);
  }
 snapshot.copyFields = deriveFields(snapshot, {sources: copySources, catalog: catalog ? selectorInput(catalog) : {}});
 snapshot.copy = generateCopy(input, {snapshot, coupons: rows(feeds.coupons), now});
 prepareSwipeItems(snapshot, {sources: productSources, coupons: rows(feeds.coupons), now});
 attachDealCoupons(snapshot, {coupons: dealCoupons ? rows(feeds.coupons) : [], sources: productSources, now});
 filterDealCardVouchers(snapshot, {coupons: [...rows(feeds.coupons), ...retainedCoupons]});
 snapshot.swipeDecks = packageSwipeDecks(snapshot, {links, now});
 for (const shelf of snapshot.shelves) for (const item of shelf.items) {
  delete item.category_tags; delete item.start_date; delete item.end_date;
  if (shelf.id === 'danang-events') {
   Object.assign(item, eventDates(copySources.get('danang-events:' + item.id)));
   const when = eventDateLabel(item.start_date, item.end_date, new Date(now)); if (when.label) item.event_date_label = when.label;
  }
  if (['deals', 'books', 'quick-picks'].includes(shelf.id)) { const tags = categoryTags(item); if (tags.length) item.category_tags = tags; }
 }
 attachVoucherItems(snapshot.shelves);
 // Shopee LISTING prices: separate block, estimated coupon price, registry-bound links only (never in shelves, ranking or saving).
 {
  const voucherItems = snapshot.shelves.filter(s => s.id === 'vouchers-shopee').flatMap(s => s.items);
  const listed = buildListingOffers([...(input.listings?.listings ?? input.listings ?? []), ...(input.tiktokWatch?.records ?? [])], {action: url => entertainmentAction(url, {links, now, fixtureOnly: allowFixtures}).href, voucherItems, coupons: dealCoupons ? rows(feeds.coupons) : [], now});
  if (listed.offers.length) snapshot.listingOffers = listed.offers;
 }
 { const combos = themeCombos(snapshot.shelves); if (combos.length) snapshot.themeCombos = combos; }
 const voucherGate = voucherHonestyGate(snapshot, {coupons: [...rows(feeds.coupons), ...retainedCoupons], sources: productSources, now});
 if (voucherGate.status !== 'PASS') throw Error('SNAPSHOT_VOUCHER_HONESTY_FAILED:' + voucherGate.errors.join(','));
 const gate = validateSnapshot(snapshot, schema, {now, links, allowFixtures, communityMinimum, maxAgeMs: SNAPSHOT_MAX_AGE_MS});
 if (!titleShortenerGate(snapshot)) throw Error('SNAPSHOT_TITLE_SHORT_GATE_FAILED');
 // Gate codes are a fixed vocabulary; print them so a scheduled/local run is diagnosable (diagnose() keeps only the first code).
 if (gate.status !== 'PASS') { console.error('SNAPSHOT_GATE_ERRORS ' + gate.errors.filter(code => /^[A-Z][A-Z0-9_]{3,59}$/.test(String(code))).slice(0, 40).join(',')); throw Error('SNAPSHOT_GATE_FAILED:' + gate.errors.join(',')); }
 const copyAudit = auditSnapshotCopy(snapshot);
 if (copyAudit.status !== 'PASS') {
  const samplePaths = copyAudit.violations.slice(0, 10).map(row => row.path).join(',');
  console.error('SNAPSHOT_COPY_AUDIT_VIOLATIONS ' + samplePaths);
  if (enforceCopyAudit) throw Error('SNAPSHOT_COPY_AUDIT_FAILED:' + samplePaths);
 }
 return snapshot;
}

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
function filterDanangPhotos(ledger, root) {
 if (!ledger) return undefined;
 const reasons = danangLedgerReasons(ledger);
 return {...ledger, reasons, records: (Array.isArray(ledger.records) ? ledger.records : []).filter(row => row?.status === 'ACTIVE' && (row.aiGenerated === undefined || row.aiGenerated === false) && !hasAiPhotoMarker(row) && typeof row.venue_id === 'string' && row.venue_id && /^state\/cloud\/images\/danang\/[A-Za-z0-9_-]+\.webp$/.test(row.file) && [row.source_url, row.page_url].every(url => typeof url === 'string' && url.startsWith('https://') && safeImage(url)) && statSync(resolve(root, row.file), {throwIfNoEntry: false})?.isFile())};
}
async function loadDanangPhotos(root) {
 const ledger = await optional(resolve(root, process.env.JAYT_DANANG_PHOTO_LEDGER || 'state/cloud/images/danang-photo-ledger.json')).catch(() => undefined);
 return filterDanangPhotos(ledger, root) ?? {records: []};
}
export async function snapshotInputs({root = '.', feeds, now = Date.now(), tolerateSourceErrors = false} = {}) {
 const paths = {catalog: 'preview-commerce-catalog.json', feeds: 'state/feed-jobs.status.json', entertainment: 'state/entertainment/inventory.json',
  venues: 'state/editorial/dn-venues.json', books: 'state/books.status.json', saleCalendar: 'state/sale-calendar.verification.json',
  bookCurated: 'state/editorial/books-curated.json', bookBlurbs: 'state/editorial/books-blurbs.json',
  quickPicks: 'state/quick-picks.json', links: 'state/snapshot-links.json'};
 paths.couponInput = 'state/inbox/coupon-multi.json';
 paths.externalVouchers = 'state/inbox/external-vouchers.json';
 paths.couponVotes = 'state/inbox/coupon-votes.json';
 paths.couponRechecks = 'state/out/coupons-optimized.json';
 paths.resolverConfig = 'state/inbox/link-resolver.json';
 paths.danang = 'state/out/danang-live-feed.json';
 paths.danangCoffeeCandidates = 'docs-argon/danang_40_quan_ca_phe.json';
 paths.danangEventCandidates = 'docs-argon/danang_su_kien_tuan.json';
 paths.movieShowtimes = 'state/out/movie-showtimes.json';
 paths.shopeeLive = 'state/out/shopee-live-schedule.json'; // 09/12: lịch Shopee Live (scripts/shopee-live-schedule-job.mjs)
 paths.cinemaShowtimes = 'state/out/cinema-showtimes.json';
 paths.danangLandmarks = 'state/cloud/images/danang-landmark-ledger.json';
 paths.venueEvents = 'state/out/venue-events.json';
  paths.danangOsm = 'state/out/danang-osm-venues.json';
 paths.listings = 'state/out/shopee-listings.json';
 paths.tiktokWatch = 'state/out/tiktok-watch.json';
 paths.tikiCoupons = 'state/out/tiki-coupons.json';
 paths.walletOffers = 'state/out/wallet-offers.json';
 paths.communityDeals = 'state/out/community-deals.json';
 paths.lazadaOffers = 'state/out/lazada-offers-d1.json'; // 08/12: deal Lazada vào D1 hàng giờ (lib/lazada-d1-offers.mjs)
 paths.atDeepDeals = 'state/out/at-deep-deals.json'; // 08/12: deal giảm >=30% từ quét toàn trang AccessTrade (scripts/at-deep-deals-job.mjs)
 paths.assistantLocations = 'state/inbox/assistant-locations.json';
 paths.danangWeather = 'state/cloud/danang-weather.json';
 paths.bookJaytReviews = 'data/review-jayt/sach.json'; // 08/12 TĐH: review JayT của sách vào snapshot D1
 paths.imageHarvest = process.env.JAYT_IMAGE_LEDGER || 'state/inbox/image-auto-harvester.json'; // 15/11: live deal pictures live under state/cloud/images (set by snapshot-local.ps1); tests keep the checked-in files
 paths.imageRegistry = process.env.JAYT_IMAGE_REGISTRY || 'IMAGE_REGISTRY.json';
 paths.danangPhotos = process.env.JAYT_DANANG_PHOTO_LEDGER || 'state/cloud/images/danang-photo-ledger.json';
 paths.deeplinks = 'state/inbox/deeplink-backfill.json';
 paths.couponSnapshot = 'state/inbox/coupons-accesstrade.json';
 const observedNow = new Date(now).toISOString();
 const sourceWarnings = [];
 const pairs = await Promise.all(Object.entries(paths).map(async ([key, file]) => {
  try { return [key, await optional(resolve(root, file))]; }
  catch (error) {
   if (!tolerateSourceErrors && key !== 'danangWeather') throw error;
   sourceWarnings.push({source_id: key === 'cinemaShowtimes' ? 'cinema-showtimes' : key, status: 'ERROR', reason: 'SOURCE_READ_OR_PARSE_ERROR', source: file, observed_at: observedNow});
   return [key, undefined];
  }
 }));
 const input = Object.fromEntries(pairs);
 input.danangPhotos = filterDanangPhotos(input.danangPhotos, root);
 if (input.danangOsm) input.danangOsm.photoLedger = input.danangPhotos;
 // Older collectors used state/shopee-listings.json; only use it when the new file is absent.
 if (!input.listings) {
  try { input.listings = await optional(resolve(root, 'state/shopee-listings.json')); }
  catch (error) { if (!tolerateSourceErrors) throw error; }
 }
 // 12/12 M4 (TĐH CT-02): sao + số đánh giá CellphoneS từ JSON-LD trang món (scripts/cellphones-rating-job.mjs chạy trước trong vòng mây).
 try { input.platformRatings = await optional(resolve(root, 'state/out/cellphones-ratings.json')); } catch { input.platformRatings = undefined; }
 for (const key of SECONDARY_SOURCE_FILES) {
  if (input[key] !== undefined || sourceWarnings.some(w => w.source === paths[key])) continue;
  sourceWarnings.push({source_id: key === 'cinemaShowtimes' ? 'cinema-showtimes' : key, status: 'MISSING', reason: 'SOURCE_FILE_MISSING', source: paths[key], observed_at: observedNow});
 }
 let cloudStatus;
 try { cloudStatus = await optional(resolve(root, 'state/cloud/status.json')); }
 catch (error) {
  if (!tolerateSourceErrors) throw error;
  sourceWarnings.push({source_id: 'cloud-status', status: 'ERROR', reason: 'SOURCE_READ_OR_PARSE_ERROR', source: 'state/cloud/status.json', observed_at: observedNow});
 }
 if (cloudStatus?.jobs && typeof cloudStatus.jobs === 'object' && !Array.isArray(cloudStatus.jobs)) {
  const parentObserved = warningObservedAt(cloudStatus, now);
  for (const [jobId, job] of Object.entries(cloudStatus.jobs)) {
   if (!isHeldSource(job)) continue;
   sourceWarnings.push({
    source_id: jobId,
    status: warningStatus(job.status ?? job.source_status ?? job.publication),
    reason: warningReason(job),
    source: warningText(job.source, `state/cloud/status.json#jobs.${jobId}`),
    observed_at: warningObservedAt(job, now, parentObserved)
   });
  }
 }
 // Isolate HELD catalog or HELD catalog batches before selectorInput reads records.
 if (isHeldSource(input.catalog)) {
  const cat = input.catalog;
  sourceWarnings.push({source_id: sourceIdForKey('catalog', cat), status: warningStatus(cat.status ?? cat.source_status ?? cat.publication), reason: warningReason(cat), source: warningText(cat.source, paths.catalog), observed_at: warningObservedAt(cat, now)});
  input.catalog = undefined;
 } else if (input.catalog && typeof input.catalog === 'object' && !Array.isArray(input.catalog) && Array.isArray(input.catalog.batches)) {
  const kept = [];
  let dropped = false;
  for (const [index, batch] of input.catalog.batches.entries()) {
   if (!batch || typeof batch !== 'object' || isHeldSource(batch) || !Array.isArray(batch.records)) {
    dropped = true;
    const id = warningText(batch?.source_id ?? batch?.job ?? batch?.id ?? batch?.platform, `catalog-batch-${index}`);
    sourceWarnings.push({source_id: id, status: warningStatus(batch?.status ?? batch?.source_status ?? batch?.publication ?? 'HELD'), reason: warningReason(batch, Array.isArray(batch?.records) ? 'SOURCE_HELD' : 'SOURCE_RECORDS_MISSING'), source: warningText(batch?.source, `${paths.catalog}#batches.${id}`), observed_at: warningObservedAt(batch, now)});
   } else kept.push(batch);
  }
  if (dropped) input.catalog = {...input.catalog, batches: kept};
 }
 if (sourceWarnings.length) input.sourceWarnings = sourceWarnings;
 input.fableInputStatus = ['tikiCoupons', 'walletOffers', 'listings'].map(key => ({key, reason: input[key] ? 'INPUT_LOADED' : 'INPUT_MISSING'}));
 // 14/11: dated events extracted from the tourism portal posts (scripts/venue-events-job.mjs) join the evidence-checked event rows.
 if (Array.isArray(input.venueEvents?.events) && input.venueEvents.events.length) input.entertainment = {...input.entertainment, events: [...(input.entertainment?.events ?? []), ...input.venueEvents.events]};
 delete input.venueEvents;
 let partners;
 try { partners = await optional(resolve(root, 'state/cloud/partners/accepted.json')); }
 catch (error) { if (!tolerateSourceErrors) throw error; }
 if (partners?.schema === 'jayt-partner-accepted-v1' && partners.fixtureOnly === false) {
  const sources = Object.values(partners.sources ?? {}).filter(source => source?.fixtureOnly === false && source.publication !== 'HELD_CAMPAIGN_REVOKED' && Array.isArray(source.records) && Array.isArray(source.links));
  const catalog = input.catalog ? selectorInput(input.catalog) : {records: []};
  const records = [...catalog.records];
  for (const row of sources.flatMap(source => source.records)) {
   const index = records.findIndex(old => platformKey(old) === platformKey(row) && String(old.id) === String(row.id));
   if (index < 0) records.push(row);
   else if (time(row.observed_at ?? row.observedAt) > time(records[index].observed_at ?? records[index].observedAt)) records[index] = row;
  }
  if (records.length) input.catalog = {...catalog, records};
  for (const link of sources.flatMap(source => source.links)) if (!(input.links ?? []).some(old => old.goPath === link.goPath)) (input.links ??= []).push(link);
 }
 // 12/12 M3 (TĐH, mục F YN-05/GS-01): combo Kim Đồng (scripts/sach-nguon.mjs trong cùng vòng, link đã kiểm redirect) đi đường đối tác kimdong -> kệ Sách.
 // Thêm vào, không thay sách Tiki; cặp so 2 nơi khớp chắc đi kèm để gắn so_noi_khac.
 let kimDong;
 try { kimDong = await optional(resolve(root, 'state/out/sach-kim-dong.json')); }
 catch (error) { if (!tolerateSourceErrors) throw error; }
 if (kimDong?.schema === 'jayt-sach-kim-dong-v1' && kimDong.fixtureOnly === false && Array.isArray(kimDong.records) && Array.isArray(kimDong.links)) {
  const catalog = input.catalog ? selectorInput(input.catalog) : {records: []};
  const have = new Set(catalog.records.map(row => platformKey(row) + ':' + row.id));
  const records = [...catalog.records, ...kimDong.records.filter(row => row?.fixtureOnly === false && !have.has(platformKey(row) + ':' + row.id))];
  if (records.length) input.catalog = {...catalog, records};
  for (const link of kimDong.links) if (!(input.links ?? []).some(old => old.goPath === link.goPath)) (input.links ??= []).push(link);
  if (Array.isArray(kimDong.so_noi_khac)) input.sachSoNoiKhac = kimDong.so_noi_khac;
 }
 let lazadaBundle;
 try {
  lazadaBundle = await loadLazadaD1Offers({
   root,
   now,
   source: input.lazadaOffers,
   mergedFile: paths?.lazadaOffers ?? ISOLATABLE_SOURCES.lazadaOffers,
   readInbox: true
  });
 } catch (error) {
  if (!tolerateSourceErrors) throw error;
  console.error(`LAZADA_D1_LOAD_WARN ${error?.message ?? error}`);
 }
 if (lazadaBundle) mergeLazadaD1IntoInput(input, lazadaBundle, {now, normalizeCatalog: selectorInput});
 delete input.lazadaOffers;
 // 08/12: deal giảm >=30% từ quét toàn trang AccessTrade vào catalog để selectDeals xếp lên kệ deal.
 if (input.atDeepDeals) {
  try {
   const merged = mergeAtDeepIntoInput(input, input.atDeepDeals, {now, normalizeCatalog: selectorInput});
   if (merged.added) console.error(`AT_DEEP_DEALS_MERGED ${merged.added}`);
  } catch (error) {
   if (!tolerateSourceErrors) throw error;
   console.error(`AT_DEEP_DEALS_MERGE_WARN ${error?.message ?? error}`);
  }
 }
 delete input.atDeepDeals;
 if (input.couponRechecks) input.couponRechecks = {recheckQueue: input.couponRechecks.fixtureOnly ? [] : input.couponRechecks.recheckQueue};
 if (input.danang?.links) input.links = [...(input.links ?? []), ...input.danang.links.filter(link => !(input.links ?? []).some(old => old.destination_url === link.destination_url))];
 if (feeds) input.feeds = feeds;
 const partnerOffers = await runPartnerOffersJob({records: [...(input.catalog ? selectorInput(input.catalog).records : []),
  ...rows(input.feeds), ...(input.feeds?.partnerRecords ?? [])], links: input.links ?? [], now});
 if (partnerOffers.records.length || partnerOffers.held.length) {
  const retained = (input.feeds?.partnerRecords ?? []).filter(row => !partnerOfferIdentity(row));
  input.feeds = {...input.feeds, partnerRecords: [...retained, ...partnerOffers.records]};
 }
 if (input.catalog) {
  const catalog = selectorInput(input.catalog);
  const history = await readFeedPriceHistory({directory: resolve(root, 'state/price-history'), now, minimumDays: 0, records: catalog.records});
  input.catalog = {...catalog, priceObservations: [...catalog.priceObservations, ...history]};
 }
 return input;
}
// Atomic local staging write of the merged feed input (never a publication).
// V2-10828: with JAYT_REQUIRE_DEAL_IMAGES=1 a deal without a proven picture is dropped AFTER selection, so unpictured rows used to take the topN slots
// (Tiki seller banners fail the TOP_BAND quality gate). The extra deal tiers now rank only records that already have a proven DEAL picture; no gate is relaxed.
export function restrictToImageProven(catalog, harvest) {
 const ids = new Set((harvest?.items ?? []).filter(item => item?.kind === 'deal').map(item => String(item.id)));
 if (!ids.size || !Array.isArray(catalog?.records)) return catalog;
 return {...catalog, records: catalog.records.filter(row => ids.has(String(row.id)) || ids.has(String(row.product_id)))};
}
export async function writeRetainedInput(file, input) { await mkdir(dirname(file), {recursive: true}); await writeFile(file + '.tmp', JSON.stringify(input, null, 1) + '\n'); await rename(file + '.tmp', file); }
/* 10/12 M2: two writers (cloud loop, home backup loop) replace site_snapshot_current; only the cloud loop
 * runs publish-d1-enrich, which adds the Lazada/TikTok/Tiki/CellphoneS vouchers. A home write at 04:10 left
 * D1 with Shopee only and the home page showed 30/53/232 codes between loads. Carry the previous D1 row's
 * vouchers that are still valid (expiry in the future, row <= 24 h old) together with their /go routes. */
export function carryLiveVouchers(body, previous, {now = Date.now(), maxBytes, maxAgeMs = 24 * 3600000} = {}) {
 const prevSnap = previous?.snapshot;
 const gen = Date.parse(prevSnap?.generatedAt ?? '');
 if (!body?.snapshot || !Array.isArray(prevSnap?.shelves) || !Array.isArray(previous?.routes) || !Number.isFinite(gen) || now - gen > maxAgeMs) return null;
 const shelves = prevSnap.shelves.filter(sh => /^vouchers-/.test(sh?.id ?? ''));
 if (!shelves.length) return null;
 if (!Array.isArray(body.routes)) body.routes = [];
 const fill = fillD1FromBundle(body, {snapshot: {shelves}, routes: previous.routes}, {now, maxBytes, minTips: 0});
 return Object.keys(fill.vouchers).length ? {vouchers: fill.vouchers, routes: fill.routes, held: fill.held, from: prevSnap.generatedAt} : null;
}

export async function runBuildSnapshot({input, inputFile, outputFile = 'src/site-snapshot.json', routesFile = 'src/snapshot-routes.json', now = Date.now(), allowFixtures = false, root = '.', publish, d1PayloadOutputFile, htmlFile, retainInput = false, rewrite, apiKey, optimizedOutputFile, failedPlatforms, light, inputOutputFile, retainedPlatforms = [], probeLocalImages = null, carryVouchersFrom = null} = {}) {
 input ??= inputFile ? await optional(inputFile) : await snapshotInputs({root, now});
 if (!input) throw Error('SNAPSHOT_INPUT_MISSING');
  input = {...input, danangPhotos: await loadDanangPhotos(root)};
 // V2-442: verified direct-marketplace fallbacks (state/affiliate-route-sources.json or input.affiliateRouteSources) become affiliateRoutes on the registry.
 input = attachFallbackRoutes(input, input.affiliateRouteSources ?? await optional(resolve(root, 'state/affiliate-route-sources.json')), {fixtureOnly: allowFixtures});
 if (!failedPlatforms) {
  const status = await readShield(resolve(root, 'state/cloud/status.json'));
  failedPlatforms = status?.checked_at && now - Date.parse(status.checked_at) >= 0 && now - Date.parse(status.checked_at) < 2 * HOUR ? status.failedPlatforms ?? [] : [];
 }
 input = shieldInput(input, await readShield(resolve(root, GOLDEN_FILE)), {now, failedPlatforms, allowFixtures});
 if (input.danangOsm) {
  // Retained venues must use the current ledger, never a retained photo approval.
  const ledger = await optional(resolve(root, process.env.JAYT_DANANG_PHOTO_LEDGER || 'state/cloud/images/danang-photo-ledger.json')).catch(() => undefined);
  const photos = filterDanangPhotos(ledger, root) ?? {records: []};
  input = {...input, danangPhotos: photos, danangOsm: {...input.danangOsm, photoLedger: photos}};
 }
 const safety = gateSafetyInput(input, {now, brandPriceReferences: input.brandPriceReferences ?? []});
 await writeSafetyAudit(safety.audit, resolve(root, 'state/out/brand-safety-audit.json'));
 input = safety.input;
 const optimized = optimizeInput(input, now);
 if (optimized.recheckQueue.length || input.couponRechecks) input.couponRechecks = {recheckQueue: optimized.recheckQueue};
 const under50Diagnostics = {}, evidenceDiagnostics = {};
 let snapshot = buildSnapshot(input, {now, allowFixtures, under50Diagnostics, evidenceDiagnostics});
 console.log('SNAPSHOT_EVIDENCE_GATE', JSON.stringify(evidenceDiagnostics));
 await writeUnder50Report(snapshot, {root, ...under50Diagnostics});
 if (rewrite) {
  input = await prepareCopyVariants(input, snapshot.copy, {rewrite, apiKey});
  const rewritten = gateSafetyInput(input, {now, audit: safety.audit, brandPriceReferences: input.brandPriceReferences ?? []});
  input = rewritten.input;
  await writeSafetyAudit(safety.audit, resolve(root, 'state/out/brand-safety-audit.json'));
  snapshot = buildSnapshot(input, {now, allowFixtures});
 }
 const contract = checkSnapshotContract(snapshot);
 console.log('SNAPSHOT_CONTRACT_CHECK', JSON.stringify(contract));
 // Keep raw provenance and issued affiliate URLs in the server bundle only.
 // 04/12 TĐH: cùng một hàm với snapshot-gate (lib/snapshot-used-gopaths.mjs) - lệch nhau là SNAPSHOT_REGISTRY_MISMATCH
 const used = snapshotUsedGoPaths(snapshot);
 const links = snapshotRegistry(input.links ?? []).filter(link => used.has(link.goPath));
 if (publish && (allowFixtures || snapshot.fixtureOnly)) throw Error('SNAPSHOT_FIXTURE_FORBIDDEN');
 for (const [file, data] of [[routesFile, links], [outputFile, snapshot]]) {
  await mkdir(dirname(file), {recursive: true});
  await writeFile(file + '.tmp', JSON.stringify(data, null, 1) + '\n');
  await rename(file + '.tmp', file);
 }
 console.log('SNAPSHOT_DANANG_PHOTO_COVERAGE', JSON.stringify({snapshotFile: outputFile,
  generatedAt: snapshot.generatedAt, fixtureOnly: snapshot.fixtureOnly, ...danangPhotoCoverage(snapshot)}));
 if (publish) {
  // Validate the actual artifacts, source reconciliation and interface BEFORE D1.
  const {runSnapshotGate} = await import('./snapshot-gate.mjs');
  await runSnapshotGate({snapshotFile: outputFile, routesFile, input, htmlFile, now});
 }
 await writeOptimizedCoupons(optimized, optimizedOutputFile ?? (outputFile === 'src/site-snapshot.json' ? resolve(root, 'state/out/coupons-optimized.json') : resolve(dirname(outputFile), 'coupons-optimized.json')));
 const assistantFile = outputFile === 'src/site-snapshot.json' || publish ? resolve(root, 'state/out/assistant-combos.json') : resolve(dirname(outputFile), 'assistant-combos.json');
 await mkdir(dirname(assistantFile), {recursive: true});
 await writeFile(assistantFile + '.tmp', JSON.stringify(snapshot.assistantCombos, null, 1) + '\n');
 await rename(assistantFile + '.tmp', assistantFile);
 // Server-side credit data; source URLs are never inserted as public anchors.
 const creditsFile = resolve(dirname(outputFile), 'image-credits.json');
 const credits = await runBuildCredits({root, registry: input.imageRegistry ?? {schema: 'jayt-image-registry-v1', images: []}, now, fixtureOnly: snapshot.fixtureOnly});
 await writeFile(creditsFile + '.tmp', JSON.stringify(credits, null, 1) + '\n');
 await rename(creditsFile + '.tmp', creditsFile);
 if (publish || d1PayloadOutputFile) {
  // A single row prevents readers from mixing a new snapshot with old routes.
  if (publish) await publish(SNAPSHOT_TABLE);
  // A voucher link with 5 KB of redirect evidence each, for all ~5,000 feed vouchers, made the row 71 MB (D1 HTTP 500). Shelves show at most
  // VOUCHER_SHELF_MAX per merchant; retain off-shelf coupons reachable through the resolver too.
  const couponDestinations = new Set(couponRecords(input, now).map(destination).filter(Boolean));
  const resolverPaths = new Set(optimized.coupons.map(row => resolverCouponAction(row,
   {links: snapshotRegistry(input.links ?? []), now, fixtureOnly: snapshot.fixtureOnly})).filter(Boolean));
  // D1 takes one value of < ~9 MB and each voucher link carries ~6 KB of redirect evidence: keep the first OFF_SHELF_RESOLVER_MAX resolver-reachable off-shelf vouchers (best first), drop the rest.
  const OFF_SHELF_RESOLVER_MAX = 300, offShelf = new Set([...resolverPaths].slice(0, OFF_SHELF_RESOLVER_MAX));
  const voucherShape = /[?&](?:voucherCode|promotionId|couponCode)=/;
  const publishInput = {...input, links: (input.links ?? []).filter(link => used.has(link.goPath) || offShelf.has(link.goPath) || !(couponDestinations.has(link.destination_url) || voucherShape.test(String(link.destination_url ?? ''))))};
  if (Array.isArray(input.feeds?.coupons?.records)) {
   const reachable = new Set(publishInput.links.map(link => link.destination_url));
   publishInput.feeds = {...input.feeds, coupons: {...input.feeds.coupons, records: input.feeds.coupons.records.filter(row => reachable.has(destination(row)))}};
  }
  const resolver = buildResolverBundle(publishInput, optimized, {now, fixtureOnly: snapshot.fixtureOnly});
  const liveRoutesDoc = input.liveDealsRoutes ?? await optional(resolve(root, 'state/cloud/live-deals-routes.json'));
  const liveRoutesFresh = liveRoutesDoc && Array.isArray(liveRoutesDoc.routes) && (!liveRoutesDoc.generatedAt || (now - Date.parse(liveRoutesDoc.generatedAt) >= 0 && now - Date.parse(liveRoutesDoc.generatedAt) <= LIVE_DEALS_ROUTES_MAX_AGE_MS));
  const liveDealRoutes = liveRoutesFresh ? liveRoutesDoc.routes : [];
  const liveDealPaths = liveDealRoutes.map(r => r?.goPath).filter(Boolean);
  let pendingKeep = null;
  if (!snapshot.fixtureOnly && !allowFixtures) {
   const keepFile = resolve(root, 'state/cloud/resolver-keep.json');
   const pruned = pruneResolverLinks(resolver.links, JSON.stringify(snapshot), await optional(keepFile) ?? {}, {extraPaths: liveDealPaths});
   if (pruned.referenced > 0) {
    console.error(`RESOLVER_LINKS_PRUNED ${resolver.links.length} -> ${pruned.links.length} (referenced ${pruned.referenced}, liveDealsExtra ${pruned.extraKept})`);
    resolver.links = pruned.links;
    // 08/12 TĐH: the keep generations advance only after the row is really written to D1 (below). Held builds (gate FAIL) used to rotate them,
    // so 2 held runs dropped every /go link of the snapshot still live and the pinned deal grid answered 404.
    pendingKeep = {file: keepFile, state: pruned.state};
   }
  }
  // D1 accepts one bound value of < ~9 MB (8 MB ok, 10 MB HTTP 400 code 7500). The retained input drops what the row already carries (links = resolver.links; readers re-attach it)
  // and the 30-day observations that every run rebuilds from the price history, so the row stays under 8 MB.
  // 14/11: the catalog records already travel once in resolver.catalog (same rows, 1.4-1.7 MB); the retained input keeps only the catalog metadata and re-attaches them on read.
  // 17/11 V2-10598: the image registry (1.29 MB) and harvest ledger (0.25 MB) are rebuilt every run from state/cloud/images (JAYT_IMAGE_REGISTRY / JAYT_IMAGE_LEDGER), so the retained input does not carry them: row 6.77 MB -> 5.23 MB.
  // 08/12 TĐH: review sách (data/review-jayt/sach.json, ~133 KB) nằm trong repo và mỗi vòng cloud-feed-jobs đọc lại, nên dòng D1 không chở; jaytReview đã nằm sẵn trên thẻ sách của snapshot.
  const slimInput = {...publishInput, imageRegistry: undefined, imageHarvest: undefined, imagesFromFiles: true, bookJaytReviews: undefined, shopeeLive: undefined, links: undefined, linksFromResolver: true, ...(publishInput.catalog ? {catalog: {...publishInput.catalog, priceObservations: [], records: undefined, batches: undefined, recordsFromResolver: true}} : {})};
  // 08/12 V4: bản đẩy D1 không được trỏ tới ảnh /img/*.webp sự kiện chưa deploy studio (src/site-snapshot.json vẫn giữ nguyên cho bản xem thử có sẵn tệp img/).
  let d1Snapshot = snapshot;
  const evPaths = collectLocalImgPaths(snapshot, {shelfIds: ['danang-events']});
  const shouldProbeEventImgs = evPaths.length > 0 && (typeof probeLocalImages === 'function' || (!snapshot.fixtureOnly && !allowFixtures && process.env.JAYT_SKIP_PROD_IMG_PROBE !== '1'));
  if (shouldProbeEventImgs) {
   const probed = typeof probeLocalImages === 'function'
    ? await probeLocalImages(evPaths)
    : await probeLiveLocalImages(evPaths, {baseUrl: process.env.JAYT_PROD_BASE_URL || 'https://jayt43.com'});
   const liveSet = probed instanceof Set ? probed : (probed?.live instanceof Set ? probed.live : new Set(Array.isArray(probed) ? probed : []));
   d1Snapshot = {
    ...snapshot,
    shelves: snapshot.shelves.map(sh => sh?.id === 'danang-events'
     ? {...sh, items: (sh.items || []).map(it => (it && typeof it === 'object' ? {...it, media: it.media ? {...it.media} : it.media} : it))}
     : sh),
   };
   const evClean = stripUndeployedEventImages(d1Snapshot, liveSet, {shelfIds: ['danang-events']});
   if (evClean.stripped > 0) console.error(`EVENT_IMG_D1_SANITIZED stripped=${evClean.stripped} kept=${evClean.kept} removed=${evClean.removedPaths.join(',')}`);
  }
  // 12/12 M1: số tiền trong reason luôn lấy từ saving_vnd cuối cùng (M7: 3049_35603 ghi 195.000đ, bớt thật 35.000đ).
  { const sua = khopReasonSnapshot(d1Snapshot); if (sua) console.error('KHOP_REASON sua=' + sua); }
  const body = compactPayloadBody({snapshot: d1Snapshot, routes: links.map(slimLink), resolver, ...(retainInput ? {input: slimInput} : {})}, {slimLink});
  // 10/12 M3-A: moi deep link JayT phai neu chien dich (1.197/4.105 link thieu luc 09:2x).
  const affCampaignFixed = normalizeSnapshotBody(body);
  for (const r of liveDealRoutes) if (r && typeof r.aff_link === 'string') r.aff_link = withCampaign(r.aff_link);
  if (affCampaignFixed) console.error('M3-A: them chien dich cho ' + affCampaignFixed + ' link snapshot');
  if (liveDealRoutes.length) {
   const baseBytes = Buffer.byteLength(JSON.stringify(body));
   const merged = mergeLiveDealRoutes(body.routes, liveDealRoutes, {maxBytes: HARD_PAYLOAD_BYTES - 64 * 1024, baseBytes});
   if (merged.added > 0 || merged.skippedBudget > 0) {
    body.routes = merged.routes;
    console.error(`LIVE_DEALS_ROUTES_MERGED added=${merged.added} skippedBudget=${merged.skippedBudget} totalRoutes=${body.routes.length}`);
   }
  }
  const carried = carryLiveVouchers(body, carryVouchersFrom, {now, maxBytes: HARD_PAYLOAD_BYTES - 64 * 1024});
  if (carried) console.error('SNAPSHOT_VOUCHERS_CARRIED ' + JSON.stringify(carried));
  console.error('COUPON_CHANNELS ' + JSON.stringify(tagCouponChannels(body)));
  // 14/12 M1 (TDH, C4 HOC_TGDD): lam sach ten, loai theo chu co dau, gop mon trung cung san truoc khi ghi.
  console.error('LAM_SACH_DEAL ' + JSON.stringify(lamSachKe(body)));
  // 11/12 M1 P0: goi > 3 MB lam Worker loi 1102; cat theo bac tren ban sao, khong dong vao snapshot ghi tep.
  const fitBody = structuredClone(body);
  // 11/12: luon nen phan chi vong du lieu doc lai (input, bang chung chuyen huong) vao packed, khong mat du lieu; truoc chi nen khi > 7 MB nen goi 4,84 MB bi chan.
  const fit = fitSnapshotBudget(fitBody, {toText: b => d1PayloadText(b, 0)});
  console.error('SNAPSHOT_SIZE_FIT ' + JSON.stringify(fit));
  let payload = d1PayloadText(fitBody, 0);
  const sizes = payloadSizes(fitBody);
  console.error('SNAPSHOT_PAYLOAD_SIZE ' + sizes.level + ' total=' + Buffer.byteLength(payload) + ' ' + JSON.stringify(sizes.parts));
  // 17/11 regression gate: compare with the last PUBLISHED snapshot; FAIL = nothing is written to D1, the previous live row stays.
  const liveFile = resolve(root, 'state/out/snapshot-live.json'), liveBytes = Buffer.byteLength(payload);
  // Armed by qa/snapshot-local.ps1 (JAYT_REGRESSION_GATE=on); unit tests publish tiny fixtures and run with the gate off.
  const gateOn = process.env.JAYT_REGRESSION_GATE === 'on';
  const gateResult = snapshotRegressionGate(snapshot, gateOn ? await optional(liveFile) : null, {payloadBytes: liveBytes});
  if (gateOn) console.error('SNAPSHOT_REGRESSION_GATE ' + gateResult.status + ' ' + tableOf(gateResult));
  // 20/11: the regression gate blocks PUBLISHING only. The freshly merged feed input is still kept as a local staging file, otherwise deal-image-job keeps reading rows from the last successful build (STALE_FEED) and the gate can never recover.
  if (gateOn && gateResult.status === 'FAIL') { if (inputOutputFile) await writeRetainedInput(inputOutputFile, input); throw Error('SNAPSHOT_REGRESSION_HELD:' + gateResult.failures.join(',')); }
  if (d1PayloadOutputFile) {
   await mkdir(dirname(d1PayloadOutputFile), {recursive: true});
   await writeFile(d1PayloadOutputFile + '.tmp', payload);
   await rename(d1PayloadOutputFile + '.tmp', d1PayloadOutputFile);
  }
  if (publish) {
   assertSnapshotSize(payload); // qua tran thi KHONG ghi, goi cu giu nguyen
   // 11/12 TDH P0: cong chung (deal theo san, ke Da Nang, quan co gia khong it hon dong dang chay)
   { let cur = null; try { cur = ((await publish('SELECT payload FROM site_snapshot_current WHERE id = 1', []))?.results || [])[0]?.payload; } catch {}
    const curObj = typeof cur === 'string' ? JSON.parse(cur) : null, nextObj = JSON.parse(payload);
    // 14/12 M1: sàn hụt giữ món đã đăng của riêng sàn đó (còn hạn 24 giờ), sàn khác vẫn ghi mới.
    const giu = curObj ? giuSanHut(nextObj, curObj) : {};
    if (Object.keys(giu).length) { console.error('GIU_SAN_HUT ' + JSON.stringify(giu)); payload = JSON.stringify(nextObj); assertSnapshotSize(payload); }
    const heHan = Object.fromEntries(Object.entries(giu).map(([p, x]) => [p, x.heHan]));
    assertSnapshotWrite({next: nextObj, nextText: payload, current: curObj, currentText: typeof cur === 'string' ? cur : null, heHan}, 'build-snapshot'); }
   try { await publish(SNAPSHOT_WRITE, [snapshot.generatedAt, payload]);
    if (pendingKeep) { await mkdir(dirname(pendingKeep.file), {recursive: true}); await writeFile(pendingKeep.file, JSON.stringify(pendingKeep.state) + '\n'); }
    if (gateOn) { await mkdir(dirname(liveFile), {recursive: true}); await writeFile(liveFile, JSON.stringify({generatedAt: snapshot.generatedAt, counts: gateResult.counts, payload_bytes: liveBytes}) + '\n'); } }
   catch (error) { console.error('SNAPSHOT_D1_WRITE_FAILED payload_bytes=' + Buffer.byteLength(payload) + ' ' + JSON.stringify(error?.diagnostics ?? {}));
    const size = value => Buffer.byteLength(JSON.stringify(value ?? null));
    const part = (name, value) => name + '=' + size(value) + (value && typeof value === 'object' && !Array.isArray(value) ? '{' + Object.entries(value).map(([key, inner]) => key + ':' + size(inner)).filter(row => Number(row.split(':')[1]) > 100000).join(',') + '}' : '');
    console.error('SNAPSHOT_PAYLOAD_PARTS ' + [part('snapshot', snapshot), part('routes', links), part('resolver', resolver), part('input', input)].join(' ') + ' | catalog ' + part('catalog', input?.catalog).slice(0, 600));
    throw error; }
  }
 }
 await captureGolden(input, snapshot, {root, now, allowFixtures, failedPlatforms});
 if (!allowFixtures || root !== '.') await shieldStatus(input, {root, now, light, retainedPlatforms: peakWindow(input.saleCalendar, {now, allowFixtures}) ? retainedPlatforms.filter(key => failedPlatforms.includes(key) && snapshot.shelves.some(shelf =>
  (shelf.id === 'deals' || shelf.id === 'vouchers-' + key) && shelf.items.some(row => row.platform === key))) : []});
 if (inputOutputFile) await writeRetainedInput(inputOutputFile, input);
 return snapshot;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--input': 'inputFile', '--output': 'outputFile', '--routes': 'routesFile', '--now': 'now', '--root': 'root'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
   const key = keys[args[i]], value = args[++i];
   if (!key || !value || value.startsWith('--') || Object.hasOwn(options, key)) throw Error('SNAPSHOT_ARGUMENT_INVALID');
   options[key] = key === 'now' ? time(value) : value;
  }
  const result = await runBuildSnapshot(options);
  console.log('site-snapshot-v1:', result.shelves.length, 'kệ;', result.shelves.reduce((n, s) => n + s.items.length, 0), 'mục' + (result.sourceWarnings?.length ? `; ${result.sourceWarnings.length} cảnh báo nguồn` : ''));
 } catch (error) { const code = error?.message?.startsWith('SNAPSHOT_') ? error.message : 'SNAPSHOT_BUILD_FAILED'; console.error('LEO_THANG ' + code); process.exitCode = 1; }
}

export function lamSachKe(body) {
 const tong = {ten: 0, loai: 0, ngan: 0, trung: 0};
 const ke = Array.isArray(body?.shelves) ? body.shelves : Object.values(body?.shelves ?? {});
 for (const k of ke) {
  if (!k || !Array.isArray(k.items)) continue;
  const r = lamSachDeals(k.items);
  k.items = r.items;
  for (const x of Object.keys(tong)) tong[x] += r.dem[x];
 }
 if (Array.isArray(body?.liveDealsMulti)) { const r = lamSachDeals(body.liveDealsMulti); body.liveDealsMulti = r.items; tong.liveTrung = r.dem.trung; }
 return tong;
}

// 14/12 M1 (TĐH P0, luật 20d): món thiếu lịch sử giá ở lại kệ deals nhưng không mang bất kỳ câu so giá, % giảm hay giá gạch nào.
export function boCauSoGia(item, evidence = {}) {
 for (const k of ['price_original', 'price_min_30d', 'price_by_platform', 'sparkline', 'saving_vnd', 'listed_price_original', 'listed_discount_evidence', 'history_peak_vnd', 'list_over_history',
  'discountRate', 'discount_rate', 'listPriceVnd', 'originalPriceVnd', 'sale_pct_declared', 'sale_source', 'evidence_label', 'evidence_tier', 'evidence_text', 'discount_label', 'price_note', 'discountEvidence', 'deal_bucket', 'gach_co_trong_lich_su']) delete item[k];
 delete item.deal_tier; delete item.unverifiedDiscount; delete item.price_claim_status; delete item.days_observed;
 item.evidence_level = 'none'; // schema goi: chi truong co san, khong them truong moi
 return item;
}
