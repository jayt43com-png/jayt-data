import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord, redirectResultPass} from './truth-and-affiliate-guard.mjs';
import {sourceTime} from './data-window.mjs';
import {DAY, httpsSource} from './recurring-events.mjs';

// Reuse the existing owner/campaign/final-tracking gate. /go is not proof by itself.
// Registry and redirect captures are local operator inputs; this module never follows links.
export function entertainmentAction(destination, {links = [], now = Date.now(), fixtureOnly = false, config = permissions} = {}) {
 const missing = reason => ({href: null, affiliate_status: reason, needs_affiliate: true});
 if (!httpsSource(destination, fixtureOnly)) return missing('DESTINATION_MISSING_OR_INVALID');
 const entries = links.filter(entry => entry?.destination_url === destination);
 if (entries.length !== 1) return missing(entries.length ? 'AMBIGUOUS_GO_BINDING' : 'MISSING_AFFILIATE');
 const entry = entries[0], report = entry.redirect_report, at = sourceTime(report?.checked_at);
 if (!/^\/go\/[A-Za-z0-9_-]+$/.test(entry.goPath) || links.filter(link => link.goPath === entry.goPath).length !== 1 ||
     entry.status !== 'verified' || !fixtureOnly && (entry.fixtureOnly === true || report?.fixtureOnly !== false) ||
     !fixtureOnly && report?.mode !== 'HOST') return missing('UNVERIFIED_GO_BINDING');
 if (guardRecord({platform: entry.platform, product_url: destination, aff_link: entry.aff_link,
  affiliateEvidence: entry.affiliateEvidence}, {now, config}).status !== 'AVAILABLE') return missing('AFFILIATE_OWNERSHIP_OR_CAMPAIGN_INVALID');
 if (report?.schema !== 'jayt-redirect-evidence-v1' || report.channel !== entry.platform || !Number.isFinite(at) || at > now || now - at >= 7 * DAY ||
     !Array.isArray(report.results) || report.results.length !== 1 || report.results[0].source_url !== destination || report.results[0].start_url !== entry.aff_link ||
     !redirectResultPass(report.results[0], entry.platform, config, {product_url: destination, aff_link: entry.aff_link})) return missing('FINAL_TRACKING_NOT_WITNESSED');
 return {href: entry.goPath, affiliate_status: 'VERIFIED_CAPTURE', needs_affiliate: false};
}
