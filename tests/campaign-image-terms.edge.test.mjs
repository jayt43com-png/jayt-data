import test from 'node:test';
import assert from 'node:assert/strict';
import { applyImageTermsReviews, campaignImageTermsReason } from '../lib/campaign-image-terms.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

{

const now = Date.parse('2026-11-14T12:00:00Z');
const date = offset => new Date(now + offset).toISOString();
const source = 'https://api.accesstrade.vn/v1/campaigns';
const permission = 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY';
const image = { platform: 'shopee', campaignId: '4751584435713464237' };
const row = () => ({ ...image, terms: 'Official product feed', source_url: source, checked_at: date(-1), status: 'PENDING' });
const review = () => ({ ...image, terms: 'Official product feed', source_url: source, permission, reviewer: 'Reviewer', reviewed_at: date(0), valid_until: date(1) });
const terms = (...campaigns) => ({ schema: 'jayt-campaign-image-terms-v1', campaigns });
const verified = () => ({ ...row(), status: 'VERIFIED', permission, reviewed_at: date(0), valid_until: date(1) });
const reason = campaigns => campaignImageTermsReason(terms(...campaigns), image, { now });

 test('review: exact match -> verified fields without changing input', () => {
  const original = row();
  const result = applyImageTermsReviews(terms(original), { campaigns: [review()] }, { now });
  assert.deepEqual(result.campaigns[0], { ...original, permission, status: 'VERIFIED', reviewed_at: date(0), valid_until: date(1), reason: 'EXACT_SOURCE_TERMS_REVIEWED' });
  assert.equal(original.status, 'PENDING');
 });

test('review: fixture isolation and matching count -> unchanged', () => {
 const input = terms(row());
 assert.strictEqual(applyImageTermsReviews(input, { fixtureOnly: true, campaigns: [review()] }, { now }), input);
 for (const campaigns of [[], [review(), review()], [{ ...review(), campaignId: 'other' }]]) {
  assert.deepEqual(applyImageTermsReviews(input, { campaigns }, { now }).campaigns, input.campaigns);
 }
 const fixture = { ...input, fixtureOnly: true };
 assert.equal(applyImageTermsReviews(fixture, { fixtureOnly: true, campaigns: [review()] }, { now }).campaigns[0].status, 'VERIFIED');
});

test('review: invalid fields and time boundaries -> unchanged', () => {
 const input = terms(row());
 for (const patch of [
  { terms: 'different' }, { source_url: source + '/' }, { permission: 'OTHER' },
  { reviewer: '  ' }, { reviewer: undefined }, { reviewed_at: date(1) },
  { reviewed_at: 'invalid' }, { valid_until: date(0) }, { valid_until: 'invalid' }
 ]) assert.deepEqual(applyImageTermsReviews(input, { campaigns: [{ ...review(), ...patch }] }, { now }).campaigns, input.campaigns, JSON.stringify(patch));
 assert.deepEqual(applyImageTermsReviews(terms({ ...row(), terms: '' }), { campaigns: [{ ...review(), terms: '' }] }, { now }).campaigns[0], { ...row(), terms: '' });
});

test('reason: schema, fixture and match count -> specific rejection', () => {
 assert.equal(campaignImageTermsReason(null, image, { now }), 'CAMPAIGN_IMAGE_TERMS_MISSING');
 assert.equal(campaignImageTermsReason({ schema: 'wrong', campaigns: [] }, image, { now }), 'CAMPAIGN_IMAGE_TERMS_MISSING');
 assert.equal(campaignImageTermsReason({ schema: 'jayt-campaign-image-terms-v1', campaigns: {} }, image, { now }), 'CAMPAIGN_IMAGE_TERMS_MISSING');
 const fixture = { ...terms(verified()), fixtureOnly: true };
 assert.equal(campaignImageTermsReason(fixture, image, { now }), 'CAMPAIGN_IMAGE_TERMS_FIXTURE');
 assert.equal(campaignImageTermsReason(fixture, image, { now, fixtureOnly: true }), null);
 assert.equal(reason([]), 'CAMPAIGN_IMAGE_TERMS_MISSING_OR_DUPLICATE');
 assert.equal(reason([verified(), verified()]), 'CAMPAIGN_IMAGE_TERMS_MISSING_OR_DUPLICATE');
});

test('reason: permission and source requirements -> not verified', () => {
 for (const patch of [
  { status: 'PENDING' }, { permission: 'OTHER' }, { terms: '  ' }, { terms: undefined },
  { source_url: source + '/' }, { reviewed_at: '' }
 ]) assert.equal(reason([{ ...verified(), ...patch }]), 'CAMPAIGN_IMAGE_TERMS_NOT_VERIFIED', JSON.stringify(patch));
 const unknown = { ...image, platform: 'unknown' };
 assert.equal(campaignImageTermsReason(terms({ ...verified(), ...unknown }), unknown, { now }), 'CAMPAIGN_IMAGE_TERMS_NOT_VERIFIED');
 const wrongId = { ...image, campaignId: 'wrong' };
 assert.equal(campaignImageTermsReason(terms({ ...verified(), ...wrongId }), wrongId, { now }), 'CAMPAIGN_IMAGE_TERMS_NOT_VERIFIED');
});

test('reason: freshness boundaries -> valid or stale', () => {
 assert.equal(reason([verified()]), null);
 assert.equal(reason([{ ...verified(), checked_at: date(-86400000 + 1) }]), null);
 for (const patch of [
  { checked_at: date(-86400000) }, { checked_at: date(1) }, { checked_at: 'invalid' },
  { reviewed_at: date(1) }, { reviewed_at: 'invalid' }, { valid_until: date(0) }, { valid_until: 'invalid' }
 ]) assert.equal(reason([{ ...verified(), ...patch }]), 'CAMPAIGN_IMAGE_TERMS_STALE', JSON.stringify(patch));
});
}

{

const now = Date.parse('2026-11-01T12:00:00Z');
const iso = time => new Date(time).toISOString();
const source_url = 'https://api.accesstrade.vn/v1/campaigns';
const permission = 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY';
const image = {platform: 'shopee', campaignId: permissions.channels.shopee.campaignId};
const row = {...image, terms: 'fixture terms', source_url, checked_at: iso(now), status: 'VERIFIED',
 permission, reviewed_at: iso(now), valid_until: iso(now + 1)};
const terms = {schema: 'jayt-campaign-image-terms-v1', fixtureOnly: true, campaigns: [row]};
const review = {...image, terms: row.terms, source_url, permission, reviewer: 'Fixture reviewer',
 reviewed_at: iso(now), valid_until: iso(now + 1)};
const reason = value => campaignImageTermsReason(value, image, {now, fixtureOnly: true});

test('reason: valid matching review -> allowed', () => {
 assert.equal(reason(terms), null);
});
test('reason: missing schema or duplicate campaign -> rejected', () => {
 assert.equal(reason({...terms, schema: undefined}), 'CAMPAIGN_IMAGE_TERMS_MISSING');
 assert.equal(reason({...terms, campaigns: [row, row]}), 'CAMPAIGN_IMAGE_TERMS_MISSING_OR_DUPLICATE');
 assert.equal(reason({...terms, campaigns: []}), 'CAMPAIGN_IMAGE_TERMS_MISSING_OR_DUPLICATE');
});
test('reason: fixture and unverified permission -> rejected', () => {
 assert.equal(campaignImageTermsReason(terms, image, {now}), 'CAMPAIGN_IMAGE_TERMS_FIXTURE');
 for (const changes of [{permission: ''}, {source_url: ''}, {terms: ' '}, {campaignId: 'wrong'}]) {
  const candidate = {...row, ...changes};
  const subject = changes.campaignId ? {...image, campaignId: 'wrong'} : image;
  assert.equal(campaignImageTermsReason({...terms, campaigns: [candidate]}, subject, {now, fixtureOnly: true}), 'CAMPAIGN_IMAGE_TERMS_NOT_VERIFIED');
 }
});
test('reason: freshness and expiry boundaries -> correct decision', () => {
 for (const [changes, expected] of [
  [{checked_at: iso(now - 86400000 + 1)}, null],
  [{checked_at: iso(now - 86400000)}, 'CAMPAIGN_IMAGE_TERMS_STALE'],
  [{checked_at: iso(now + 1)}, 'CAMPAIGN_IMAGE_TERMS_STALE'],
  [{reviewed_at: iso(now + 1)}, 'CAMPAIGN_IMAGE_TERMS_STALE'],
  [{valid_until: iso(now)}, 'CAMPAIGN_IMAGE_TERMS_STALE'],
 ]) assert.equal(reason({...terms, campaigns: [{...row, ...changes}]}), expected);
});
test('reviews: exact matching review -> verified copy', () => {
 const original = {...row, status: 'PENDING'};
 const result = applyImageTermsReviews({...terms, campaigns: [original]}, {campaigns: [review]}, {now});
 assert.equal(result.campaigns[0].status, 'VERIFIED');
 assert.equal(result.campaigns[0].reason, 'EXACT_SOURCE_TERMS_REVIEWED');
 assert.equal(original.status, 'PENDING');
});
test('reviews: missing or changed required evidence -> original row', () => {
 const original = {...row, status: 'PENDING'};
 for (const changes of [{terms: 'changed'}, {source_url: ''}, {permission: ''}, {reviewer: ' '}, {reviewed_at: undefined}]) {
  const result = applyImageTermsReviews({...terms, campaigns: [original]}, {campaigns: [{...review, ...changes}]}, {now});
  assert.deepEqual(result.campaigns[0], original);
 }
 assert.deepEqual(applyImageTermsReviews({...terms, campaigns: [original]}, {}, {now}).campaigns[0], original);
});
test('reviews: duplicate and expiry boundary -> original row', () => {
 const original = {...row, status: 'PENDING'};
 for (const campaigns of [[review, review], [{...review, valid_until: iso(now)}], [{...review, reviewed_at: iso(now + 1)}]]) {
  assert.deepEqual(applyImageTermsReviews({...terms, campaigns: [original]}, {campaigns}, {now}).campaigns[0], original);
 }
});
test('reviews: fixture review cannot modify production terms -> same object', () => {
 const production = {...terms, fixtureOnly: false};
 assert.equal(applyImageTermsReviews(production, {fixtureOnly: true, campaigns: [review]}, {now}), production);
 assert.equal(applyImageTermsReviews(terms, {fixtureOnly: true, campaigns: [review]}, {now}).campaigns[0].status, 'VERIFIED');
});
}
