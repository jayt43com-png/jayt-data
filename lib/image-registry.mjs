import {scoreImage} from './image-quality.mjs';
import {aiName, ccLicense, safeHttps} from './image-auto-gate.mjs';
import {allowedImageUrl} from '../scripts/image-fetch-host.mjs';
import {sourceTime} from './data-window.mjs';

const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones', 'concung', 'klookvn'];
const ccHosts = new Set(['upload.wikimedia.org', 'live.staticflickr.com']);
const permissions = new Set(['WRITTEN_PERMISSION', 'WRITTEN_PERMISSION_23_10', 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const registryLicense = value => {
 const label = typeof value === 'string' && value.match(/^CC (BY|BY-SA) (2\.0|2\.5|3\.0|4\.0)$/);
 const license = ccLicense(label ? `https://creativecommons.org/licenses/${label[1].toLowerCase()}/${label[2]}/` : value);
 return license?.attribution ? license : null;
};
const aiText = value => aiName(value) || /\b(?:AI[\s_-]*(?:generated|art)|synthetic[\s_-]*image)\b|(?:tạo|tạo ra|sinh)\s+bởi\s+AI|trí tuệ nhân tạo/iu.test(value);

// Validation of recorded evidence only; this does not grant publication rights
// or replace the feed campaign, exact subject and affiliate redirect gates.
export function validateRegistryEntry(entry, {now = Date.now()} = {}) {
 const reasons = [];
 if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return {valid: false, reasons: ['IMAGE_ENTRY_INVALID']};
 if (entry.aiGenerated !== false) reasons.push('IMAGE_AI_FORBIDDEN');
 const metadata = [entry.url, entry.sourceUrl, entry.name, entry.title, entry.description, entry.creator].filter(value => typeof value === 'string').join(' ');
 let decoded = metadata;
 try { decoded = decodeURIComponent(metadata); } catch { /* Keep the original text for inspection. */ }
 if (aiText(metadata.normalize('NFC')) || aiText(decoded.normalize('NFC'))) reasons.push('IMAGE_AI_METADATA');
 const observed = typeof entry.observedAt === 'string' && entry.observedAt.includes('T') ? sourceTime(entry.observedAt) : NaN;
 if (!Number.isFinite(now) || !Number.isFinite(observed) || observed > now || now - observed > 30 * 86400000) reasons.push('IMAGE_OBSERVATION_INVALID');
 if (!safeHttps(entry.sourceUrl)) reasons.push('IMAGE_SOURCE_REQUIRED');
 const license = registryLicense(entry.license);
 if (!license && !permissions.has(entry.license)) reasons.push('IMAGE_LICENSE_INVALID');
 if (license && !nonempty(entry.creator)) reasons.push('IMAGE_CREATOR_REQUIRED');
 const url = safeHttps(entry.url);
 if (!url || !(platforms.some(platform => allowedImageUrl(entry.url, platform)) || license && ccHosts.has(url.hostname))) reasons.push('IMAGE_HOST_NOT_ALLOWED');
 const quality = scoreImage(entry.quality, {kind: entry.kind ?? 'product'});
 reasons.push(...quality.reasons);
 return {valid: reasons.length === 0, reasons};
}

// Plain data, never HTML or outbound anchors. Consumers must escape text and
// resolve marketplace source URLs through JayT's affiliate route when rendering.
export function creditsFor(entries, options = {}) {
 if (!Array.isArray(entries) || entries.length > 2000) return [];
 const credits = [], seen = new Set();
 for (const entry of entries) {
  if (!validateRegistryEntry(entry, options).valid) continue;
  const license = registryLicense(entry.license);
  if (!license) continue;
  const credit = {url: entry.url, sourceUrl: entry.sourceUrl, creator: entry.creator.trim(), license: license.name,
   licenseUrl: license.url, title: entry.title ?? entry.name ?? '', attributionDisplay: 'info-icon'};
  const key = JSON.stringify([credit.url, credit.sourceUrl, credit.creator, credit.licenseUrl]);
  if (!seen.has(key)) { seen.add(key); credits.push(credit); }
 }
 return credits;
}
