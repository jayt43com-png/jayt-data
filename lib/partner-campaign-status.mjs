import {readFile} from 'node:fs/promises';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {sourceTime} from './data-window.mjs';
import {guardRecord, redirectResultPass} from './truth-and-affiliate-guard.mjs';

export const CAMPAIGN_STATUS_SCHEMA = 'jayt-at-campaign-status-v1';
export const CAMPAIGN_STATUS_FILE = new URL('../state/partners/at-campaign-status.json', import.meta.url);
// Missing/corrupt operator input never falls back to an example or API approval.
export async function readCampaignStatus(file = CAMPAIGN_STATUS_FILE) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}

export function campaignStatusReason(file, campaign, domain, {now = Date.now(), fixtureOnly = false} = {}) {
 if (file?.schema !== CAMPAIGN_STATUS_SCHEMA || typeof file.fixtureOnly !== 'boolean' || !Array.isArray(file.campaigns)) return 'CAMPAIGN_STATUS_MISSING';
 if (file.fixtureOnly === true && !fixtureOnly) return 'CAMPAIGN_STATUS_FIXTURE';
 const matches = file.campaigns.filter(row => row?.campaign === campaign.id && row.merchant === campaign.merchant);
 if (matches.length !== 1) return 'CAMPAIGN_STATUS_MISSING_OR_DUPLICATE';
 const row = matches[0], checked = sourceTime(row.checked_at);
 if (row.status !== 'approved') return 'CAMPAIGN_STATUS_NOT_APPROVED';
 if (!(checked <= now && now - checked < 24 * 3600000)) return 'CAMPAIGN_STATUS_STALE';
 const config = {...permissions, channels: {partner: {domain, campaignId: campaign.id,
  campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'}}};
 if (row.domain !== domain || row.redirect?.start_url !== row.sample_link || row.redirect?.source_url !== row.source_url ||
  guardRecord({platform: 'partner', source_url: row.source_url, aff_link: row.sample_link}, {now, config}).status !== 'AVAILABLE' ||
  !redirectResultPass(row.redirect, 'partner', config)) return 'CAMPAIGN_SAMPLE_LINK_UNVERIFIED';
 return null;
}
