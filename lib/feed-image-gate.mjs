import {feedImagePolicy} from './image-picker.mjs';

// Inventory validation only. V2-233 is not present in this checkout; this gate
// never upgrades pending campaign rights, synthetic fixtures or redirect proof.
export function gateFeedImages(registry, input, {now = Date.now()} = {}) {
 const failures = [];
 if (registry?.schema !== 'jayt-image-registry-v1' || !Array.isArray(registry.images) || !Array.isArray(input?.products)) return {status: 'HELD', publication: 'HELD', failures: [{reason: 'IMAGE_REGISTRY_SCHEMA_INVALID'}]};
 const generated = registry.images.filter(image => image.permission === 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY');
 if (!generated.length) failures.push({reason: 'NO_FEED_IMAGE_RECORDS'});
 const ids = new Set();
 for (const image of generated) {
  const reasons = [], product = input.products.find(p => String(p.id) === image.productId && p.platform === image.platform && (p.block ?? null) === image.block);
  if (ids.has(image.id)) reasons.push('DUPLICATE_IMAGE_RECORD_ID');
  ids.add(image.id);
  if (!product || feedImagePolicy(product, {now}).status !== 'ELIGIBLE' ||
      !product.images.some(candidate => (typeof candidate === 'string' ? candidate : candidate?.url) === image.url)) reasons.push('IMAGE_NOT_IN_MATCHING_OFFICIAL_FEED');
  if (product && (image.productUrl !== product.product_url || image.affiliateUrl !== product.aff_link ||
      image.campaignId !== product.feed.campaignId || image.provider !== product.feed.provider ||
      image.sourceUrl !== product.feed.source_url || image.observedAt !== product.feed.observed_at)) reasons.push('IMAGE_PROVENANCE_MISMATCH');
  if (image.type !== 'feed' || image.attributionDisplay !== 'none' || image.aiGenerated !== false || !image.basis?.includes('QD-05')) reasons.push('IMAGE_RIGHTS_OR_ATTRIBUTION_INVALID');
  if (image.fixtureOnly !== (input.fixtureOnly === true) || image.rightsReview !== 'PENDING_CAMPAIGN_TERMS_REVIEW' ||
      image.affiliateVerification !== 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED' ||
      image.publication !== (image.fixtureOnly ? 'HELD_FIXTURE' : 'HELD_RIGHTS_AND_REDIRECT_REVIEW')) reasons.push('IMAGE_PUBLICATION_HOLD_REQUIRED');
  const quality = image.quality;
  if (!quality || typeof quality.duplicate !== 'boolean' || typeof quality.reviewRequired !== 'boolean' || !Array.isArray(quality.reasons) ||
      quality.url !== image.url || !['LOCAL_PIXELS', 'FEED_METADATA'].includes(quality.measurement)) reasons.push('IMAGE_QUALITY_INVALID');
  if (quality?.measurement === 'LOCAL_PIXELS' && (!/^[0-9a-f]{64}$/.test(quality.contentHash ?? '') ||
      quality.perceptualHash !== null && !/^[0-9a-f]{16}$/.test(quality.perceptualHash ?? ''))) reasons.push('IMAGE_HASH_INVALID');
  if (reasons.length) failures.push({id: image.id, reasons});
 }
 return {status: failures.length ? 'HELD' : 'PASS', publication: 'HELD', checked: generated.length, failures};
}
