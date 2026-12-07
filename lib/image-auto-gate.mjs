import {feedImagePolicy} from './image-picker.mjs';
import {allowedImageUrl} from '../scripts/image-fetch-host.mjs';
import {redirectResultPass} from './truth-and-affiliate-guard.mjs';
import {REDIRECT_PROOF_TTL_MS} from './redirect-proof-age.mjs';

export const AUTO_OWNER = 'image-auto-harvester';
export const aiName = value => /chatgpt|dall[ _-]?e|midjourney|stable[ _-]?diffusion|ai[ _-]?generated|generated[ _-]?by[ _-]?ai|artificial intelligence|ảnh[ _-]?ai|(?:^|[\s/_-])ai(?=[\s/_.-]|$)/i.test(value ?? '');
export function safeHttps(value) {
 try {
  const u = new URL(value);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash &&
   !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(u.hostname) ? u : null;
 } catch { return null; }
}
export function ccLicense(value) {
 const u = safeHttps(value);
 if (u?.hostname !== 'creativecommons.org' || u.search) return null;
 const match = u.pathname.match(/^\/licenses\/(by|by-sa)\/(2\.0|2\.5|3\.0|4\.0)\/$/);
 if (match) return {name: `CC ${match[1].toUpperCase()} ${match[2]}`, url: u.href, attribution: true};
 if (u.pathname === '/publicdomain/zero/1.0/') return {name: 'CC0 1.0', url: u.href, attribution: false};
 return null;
}
export function campaignRights(item, {now = Date.now()} = {}) {
 const rights = item.rights, campaignId = item.product?.feed?.campaignId;
 if (rights?.status !== 'APPROVED' || !safeHttps(rights.evidenceUrl) ||
     typeof campaignId !== 'string' || !campaignId.trim() || rights.campaignId !== campaignId ||
     typeof rights.reviewedBy !== 'string' || !rights.reviewedBy.trim() ||
     !(Date.parse(rights.reviewedAt) <= now) || !(Date.parse(rights.expiresAt) > now)) return 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED';
 return null;
}
export function candidateRights(item, candidate, {now = Date.now(), fixtureOnly = false} = {}) {
 if (!candidate || !safeHttps(candidate.url) || aiName([candidate.url, candidate.sourceUrl, candidate.title, candidate.creator, candidate.description].join(' ')) || candidate.aiGenerated !== false ||
     !Number.isFinite(Date.parse(candidate.observedAt)) || Date.parse(candidate.observedAt) > now ||
     now - Date.parse(candidate.observedAt) > 30 * 86400000 || !safeHttps(candidate.sourceUrl)) return 'IMAGE_PROVENANCE_INVALID';
 if (!fixtureOnly && (candidate.fixtureOnly === true || item.fixtureOnly === true || item.rights?.fixtureOnly === true)) return 'IMAGE_FIXTURE_FORBIDDEN';
 if (['book', 'deal'].includes(item.kind) || candidate.provider === 'official-feed') {
  const product = item.product;
  if (candidate.provider !== 'official-feed' || feedImagePolicy(product, {now}).status !== 'ELIGIBLE' ||
      !product.images.some(image => (typeof image === 'string' ? image : image.url) === candidate.url) ||
      candidate.sourceUrl !== product.feed.source_url || !allowedImageUrl(candidate.url, product.platform)) return 'IMAGE_OFFICIAL_FEED_REQUIRED';
  // QD-05: automated acquisition never invents a campaign terms review.
  if (campaignRights(item, {now})) return 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED';
  const report = candidate.redirectReport ?? item.redirectReport;
  if (report?.schema !== 'jayt-redirect-evidence-v1' || report.channel !== product.platform ||
      report.mode !== (fixtureOnly ? 'FIXTURE' : 'HOST') || report.fixtureOnly !== fixtureOnly ||
      !(Date.parse(report.checked_at) <= now) || now - Date.parse(report.checked_at) > REDIRECT_PROOF_TTL_MS ||
      !report.results?.some(result => result.start_url === product.aff_link && result.source_url === product.product_url &&
       redirectResultPass(result, product.platform, undefined, {product_url: product.product_url, aff_link: product.aff_link}))) return 'IMAGE_AFFILIATE_PROOF_REQUIRED';
  return null;
 }
 const license = ccLicense(candidate.licenseUrl);
 if (!['commons', 'openverse'].includes(candidate.provider) || !license || !candidate.creator?.trim() ||
     !candidate.title?.trim() || candidate.subjectId !== item.id || candidate.mediaType !== 'photograph' ||
     !Array.isArray(candidate.allowedHosts) || !candidate.allowedHosts.includes(safeHttps(candidate.url).hostname)) return 'IMAGE_CC_RIGHTS_OR_SUBJECT_REQUIRED';
 if (candidate.provider === 'commons' && (safeHttps(candidate.url).hostname !== 'upload.wikimedia.org' ||
     safeHttps(candidate.sourceUrl).hostname !== 'commons.wikimedia.org')) return 'IMAGE_COMMONS_SOURCE_INVALID';
 if (candidate.provider === 'openverse' && !['commons.wikimedia.org', 'www.flickr.com', 'flickr.com', 'www.rawpixel.com', 'rawpixel.com']
     .includes(safeHttps(candidate.sourceUrl).hostname)) return 'IMAGE_CC_SOURCE_NOT_ALLOWED';
 return null;
}

export function gateAutoImages(registry, input, {now = Date.now()} = {}) {
 const failures = [], items = input?.items;
 if (registry?.schema !== 'jayt-image-registry-v1' || !Array.isArray(registry.images) ||
     input?.schema !== 'jayt-image-harvest-v1' || !Array.isArray(items) || !items.length || items.length > 2000 ||
     items.some(item => !item || !/^[a-zA-Z0-9_:.-]{1,180}$/.test(item.id) || !['restaurant', 'cafe', 'book', 'event', 'deal'].includes(item.kind)) ||
     new Set(items.map(item => item?.id)).size !== items.length) return {status: 'HELD', failures: [{reason: 'IMAGE_HARVEST_SCHEMA_INVALID'}]};
 for (const item of items) {
  const images = registry.images.filter(image => image.owner === AUTO_OWNER && image.itemId === item.id);
  const image = images[0];
  let reason = images.length !== 1 ? 'IMAGE_RECORD_MISSING_OR_DUPLICATE' : candidateRights(item, image.candidate, {now, fixtureOnly: input.fixtureOnly === true});
  if (!reason && (!image.id || image.kind !== item.kind || image.imageUrl !== image.candidate.url || image.url !== image.imageUrl || image.aiGenerated !== false ||
      image.fixtureOnly !== (input.fixtureOnly === true) || image.publication !== (input.fixtureOnly ? 'HELD_FIXTURE' : 'READY') ||
      image.quality?.httpStatus !== 200 || image.quality.width < 300 || image.quality.height < 300 ||
      !Number.isInteger(image.quality.width) || !Number.isInteger(image.quality.height) ||
      !/^[a-f0-9]{64}$/.test(image.quality.contentHash ?? '') || image.quality.measurement !== 'LOCAL_PIXELS' ||
      image.quality.topBandRatio >= .035 || image.quality.whiteRatio >= .98 ||
      !Number.isFinite(image.quality.topBandRatio) || !Number.isFinite(image.quality.whiteRatio) ||
      image.attributionDisplay !== (ccLicense(image.candidate.licenseUrl)?.attribution ? 'info-icon' : 'none'))) reason = 'IMAGE_QUALITY_OR_ATTRIBUTION_INVALID';
  if (reason) failures.push({id: item.id, reason});
 }
 return {status: failures.length ? 'HELD' : 'PASS', checked: items.length, publication: input.fixtureOnly ? 'HELD_FIXTURE' : 'READY', failures};
}

export function photoCredits(registry, input) {
 return {schema: 'jayt-photo-credits-v1', fixtureOnly: input.fixtureOnly === true,
  images: registry.images.filter(image => image.owner === AUTO_OWNER && ccLicense(image.candidate.licenseUrl)).map(image => ({
   id: image.id, itemId: image.itemId, imageUrl: image.imageUrl, title: image.candidate.title,
   creator: image.candidate.creator, sourceUrl: image.candidate.sourceUrl,
   creatorUrl: image.candidate.creatorUrl ?? null, credit: image.candidate.credit ?? null,
   license: ccLicense(image.candidate.licenseUrl), attributionDisplay: image.attributionDisplay, modifications: 'none'
  }))};
}
