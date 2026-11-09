import {campaignImageTermsReason} from './campaign-image-terms.mjs';
import {feedImagePolicy, duplicateImages} from './image-picker.mjs';

// Inventory validation only. V2-233 is not present in this checkout; this gate
// never upgrades pending campaign rights, synthetic fixtures or redirect proof.
export function gateFeedImages(registry, input, {now = Date.now(), terms} = {}) {
 const failures = [];
 if (registry?.schema !== 'jayt-image-registry-v1' || !Array.isArray(registry.images) || registry.images.some(image => !image || typeof image !== 'object') ||
     input?.schema !== 'jayt-product-images-v1' || !Array.isArray(input.products) || input.products.length > 200 ||
     input.products.some(product => !product || typeof product !== 'object' || !Array.isArray(product.images) || product.images.length > 20)) return {status: 'HELD', publication: 'HELD', failures: [{reason: 'IMAGE_REGISTRY_SCHEMA_INVALID'}]};
 const generated = registry.images.filter(image => image.permission === 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY');
 if (!generated.length) failures.push({reason: 'NO_FEED_IMAGE_RECORDS'});
 const slot = (platform, id, block) => JSON.stringify([platform, String(id), block ?? null]);
 const slots = new Map(), ids = new Set();
 for (const image of generated) {
  const key = slot(image.platform, image.productId, image.block);
  slots.set(key, (slots.get(key) ?? 0) + 1);
 }
 // A partial inventory must not PASS just because its remaining rows are valid.
 for (const product of input.products) if (feedImagePolicy(product, {now}).status === 'ELIGIBLE') {
  const count = slots.get(slot(product.platform, product.id, product.block)) ?? 0;
  if (count !== 1) failures.push({productId: String(product.id), block: product.block ?? null,
   reason: count ? 'MULTIPLE_IMAGES_FOR_PLACEMENT' : 'FEED_IMAGE_RECORD_MISSING'});
 }
 for (const image of generated) {
  const reasons = [];
  if (terms !== undefined) { const reason = campaignImageTermsReason(terms, image, {now, fixtureOnly: input.fixtureOnly === true}); if (reason) reasons.push(reason); }
  const product = input.products.find(p => String(p.id) === image.productId && p.platform === image.platform && (p.block ?? null) === image.block);
  if (ids.has(image.id)) reasons.push('DUPLICATE_IMAGE_RECORD_ID');
  ids.add(image.id);
  if (!product || feedImagePolicy(product, {now}).status !== 'ELIGIBLE' ||
      !product.images.some(candidate => (typeof candidate === 'string' ? candidate : candidate?.url) === image.url)) reasons.push('IMAGE_NOT_IN_MATCHING_OFFICIAL_FEED');
  if (product && (image.productUrl !== product.product_url || image.affiliateUrl !== product.aff_link ||
      image.campaignId !== product.feed.campaignId || image.provider !== product.feed.provider ||
      image.sourceUrl !== product.feed.source_url || image.observedAt !== product.feed.observed_at)) reasons.push('IMAGE_PROVENANCE_MISMATCH');
  if (image.type !== 'feed' || image.attributionDisplay !== 'none' || image.aiGenerated !== false || typeof image.basis !== 'string' || !image.basis.includes('QD-05')) reasons.push('IMAGE_RIGHTS_OR_ATTRIBUTION_INVALID');
  if (image.fixtureOnly !== (input.fixtureOnly === true) || image.rightsReview !== 'PENDING_CAMPAIGN_TERMS_REVIEW' ||
      image.affiliateVerification !== 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED' ||
      image.publication !== (image.fixtureOnly ? 'HELD_FIXTURE' : 'HELD_RIGHTS_AND_REDIRECT_REVIEW')) reasons.push('IMAGE_PUBLICATION_HOLD_REQUIRED');
  const quality = image.quality;
  if (!quality || typeof quality.duplicate !== 'boolean' || typeof quality.reviewRequired !== 'boolean' || !Array.isArray(quality.reasons) ||
      quality.url !== image.url || quality.eligible !== true || !Number.isFinite(quality.score) ||
      !['LOCAL_PIXELS', 'FEED_METADATA'].includes(quality.measurement)) reasons.push('IMAGE_QUALITY_INVALID');
  if (quality?.measurement === 'LOCAL_PIXELS' && (!/^[0-9a-f]{64}$/.test(quality.contentHash ?? '') ||
      quality.perceptualHash !== null && !/^[0-9a-f]{16}$/.test(quality.perceptualHash ?? ''))) reasons.push('IMAGE_HASH_INVALID');
  if (quality && typeof quality.duplicate === 'boolean') {
   const duplicate = generated.some(other => other !== image && other.quality && duplicateImages(quality, other.quality));
   if (quality.duplicate !== duplicate) reasons.push('IMAGE_DUPLICATE_FLAG_MISMATCH');
  }
  if (reasons.length) failures.push({id: image.id, reasons});
 }
 return {status: failures.length ? 'HELD' : 'PASS', publication: 'HELD', checked: generated.length, failures};
}
