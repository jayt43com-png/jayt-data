import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile, mkdtemp, writeFile, unlink, rmdir} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {buildDailyPicks, eligibleDailyOffers, PICK_PLATFORMS, vietnamDay} from '../lib/daily-picks.mjs';
import {dailyPicksOutbox, reminderOutbox, outboxInsert, dailyPicksInsert, createChannelAdapter, recipientDayKey} from '../lib/notification-outbox.mjs';
import {runDailyPicks, morningOutbox} from '../scripts/daily-picks.mjs';
import {generateCopy} from '../scripts/copy-engine.mjs';
import {copyGate} from '../lib/copy-gate.mjs';

// Every offer, receipt, price and customer key below is synthetic test data.
// These fixtures are never a source of production picks or redirect evidence.
const NOW = Date.parse('2026-11-08T01:00:00Z'), HOUR = 3600000;
const iso = time => new Date(time).toISOString();
const anonymous = 'a'.repeat(64);
const originalFetch = globalThis.fetch;
globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
test.after(() => { globalThis.fetch = originalFetch; });

function offer(platform = 'shopee', kind = 'deal', now = NOW, suffix = '') {
 const config = permissions.channels[platform === 'lazada' ? 'lazaffiliate' : platform];
 const source = `https://${config.domain}/fixture-only${suffix}`;
 const aff = platform === 'lazada' ? 'https://s.lazada.vn/s.TestOnly' :
  `https://go.isclix.com/deep_link/${permissions.publisherId}/${config.campaignId}?url=${encodeURIComponent(source)}`;
 return {id: `${platform}-${kind}${suffix}`, platform, name: 'Mẫu kiểm thử', source_url: source, affiliate_url: aff,
  observed_at: iso(now - HOUR), source_updated_at: iso(now - 2 * HOUR), expires_at: iso(now + 12 * HOUR),
  ...(platform === 'lazada' ? {affiliateEvidence: {provider: 'LAZAFFILIATE', memberId: config.memberId, issuedLink: aff}} : {}),
  redirectEvidence: {affiliate_url: aff, final_url: source + '?test_tracking=synthetic-only', observed_at: iso(now - HOUR / 2),
   ...(platform === 'lazada' ? {member_id: config.memberId} : {publisher_id: permissions.publisherId}),
   tracking: {parameter: 'test_tracking', value: 'synthetic-only'}},
  ...(kind === 'deal' ? {price_vnd: 60000, evidence_label: 'Giá đáy đã kiểm', price_min_30d: 100000, variant_key: 'same-variant', seller_key: 'same-seller', listing_price_vnd: 100000,
   discountEvidence: {source_kind: 'API', listingPrice: 100000, observedPrice: 60000, source_url: source, observed_at: iso(now - HOUR)}} :
   {code: 'TEST_ONLY' + suffix, description: 'Mẫu: đơn từ 100.000đ, xem điều kiện nguồn.', minimum_spend: 100000, discount_value: 20000})};
}
const snapshot = now => ({deals: PICK_PLATFORMS.map(p => offer(p, 'deal', now)), coupons: PICK_PLATFORMS.map(p => offer(p, 'coupon', now))});
const sub = (item = offer(), patch = {}) => ({anonymous_key: anonymous, remind: true, event: 'price_drop',
 item_id: item.id, platform: item.platform, saved_price_vnd: 80000, saved_at: iso(NOW - 3 * HOUR),
 variant_key: 'same-variant', seller_key: 'same-seller', ...patch});

test('rotates five platforms across five mornings; ranks benefit and avoids repeated platform slots', () => {
 const heroes = new Set(), totals = Object.fromEntries(PICK_PLATFORMS.map(p => [p, 0]));
 for (let day = 0; day < 5; day++) {
  const now = NOW + day * 24 * HOUR, result = buildDailyPicks(snapshot(now), {now});
  assert.equal(result.page.coupons.length, 2);
  const chosen = [result.page.deal, ...result.page.coupons];
  assert.equal(new Set(chosen.map(row => row.platform)).size, 3);
  heroes.add(result.page.deal.platform);
  chosen.forEach(row => totals[row.platform]++);
  assert.equal(result.page.day, vietnamDay(now));
 }
 assert.equal(heroes.size, 5);
 assert.deepEqual(Object.values(totals), [3, 3, 3, 3, 3]);
 const a = offer('shopee', 'coupon', NOW, 'A'), b = offer('shopee', 'coupon', NOW, 'B');
 b.discount_value = 30000;
 const result = buildDailyPicks({coupons: [a, b]}, {now: NOW});
 assert.equal(result.page.coupons[0].code, b.code);
 assert.equal(result.page.coupons[0].savingVnd, 30000);
});

test('rejects stale/future/expired/held/unsupported offers without refreshing their clocks', () => {
 for (const patch of [
  {observed_at: iso(NOW - 48 * HOUR)}, {source_updated_at: iso(NOW - 49 * HOUR)},
  {observed_at: iso(NOW + 1)}, {expires_at: iso(NOW)}, {stop_display_at: iso(NOW)},
  {starts_at: iso(NOW + HOUR)}, {historical: true}, {status: 'HELD'}, {active: false},
  {platform: 'unapproved'}, {name: 'Thực phẩm chức năng'}, {observed_at: '2026-11-08 08:00:00'}
 ]) assert.equal(eligibleDailyOffers({deals: [{...offer(), ...patch}]}, {now: NOW}).deals.length, 0, JSON.stringify(patch));
 const row = offer(); row.expires_at = null;
 const page = buildDailyPicks({deals: [row]}, {now: NOW}).page;
 assert.equal(page.deal, null); // Daily picks require a real expiry; reminders retain the offer.
 assert.equal(eligibleDailyOffers({deals: [row]}, {now: NOW}).deals[0].validUntil, iso(NOW + 46 * HOUR));
 assert.equal(page.validUntil, '2026-11-08T17:00:00.000Z');
});

test('latest source start wins and invalid starts never become eligible', () => {
 for (const field of ['starts_at', 'startsAt', 'not_before', 'window']) {
  for (const start of [iso(NOW + HOUR), 'invalid']) {
   const row = {...offer(), starts_at: iso(NOW - HOUR)};
   if (field === 'window') row.conservative_time_window = {not_before: start};
   else row[field] = start;
   assert.equal(eligibleDailyOffers({deals: [row]}, {now: NOW}).deals.length, 0);
  }
 }
 const row = {...offer(), starts_at: iso(NOW - HOUR), conservative_time_window: {not_before: iso(NOW)}};
 assert.equal(eligibleDailyOffers({deals: [row]}, {now: NOW}).deals.length, 1);
});

test('all source expiry aliases bound picks and expiry reminders; display cutoff is separate', () => {
 for (const field of ['expires_at', 'expiresAt', 'end_at', 'end_time', 'provider_end_time']) {
  const row = {...offer('shopee', 'coupon'), expires_at: null, [field]: '2026-11-08T09:00:00+07:00'};
  const input = {coupons: [row]}, options = {channel: 'telegram', now: NOW};
  const subscription = sub(row, {event: 'expiring', kind: 'coupon'});
  const page = buildDailyPicks(input, options).page;
  assert.equal(page.coupons[0].expiresAt, iso(NOW + HOUR), field);
  assert.equal(page.coupons[0].validUntil, iso(NOW + HOUR), field);
  assert.equal(page.validUntil, iso(NOW + HOUR), field);
  const pending = reminderOutbox(input, [subscription], options);
  assert.equal(pending.length, 1, field);
  assert.equal(pending[0].status, 'pending');
  assert.equal(pending[0].expires_at, iso(NOW + HOUR));
  assert.equal(buildDailyPicks(input, {now: NOW + HOUR}).page.coupons.length, 0);
  assert.deepEqual(reminderOutbox(input, [subscription], {...options, now: NOW + HOUR}), []);
  row[field] = 'invalid';
  assert.equal(eligibleDailyOffers(input, options).coupons.length, 0);
 }
 const row = {...offer('shopee', 'coupon'), expires_at: iso(NOW + 12 * HOUR),
  end_time: iso(NOW + 2 * HOUR), stop_display_at: iso(NOW + HOUR)};
 let selected = eligibleDailyOffers({coupons: [row]}, {now: NOW}).coupons[0];
 assert.equal(selected.expiresAt, iso(NOW + 2 * HOUR));
 assert.equal(selected.validUntil, iso(NOW + HOUR));
 row.expires_at = null; row.end_time = '2026/11/09 09:00';
 delete row.stop_display_at;
 selected = eligibleDailyOffers({coupons: [row]}, {now: NOW}).coupons[0];
 assert.equal(selected.expiresAt, '2026-11-09T02:00:00.000Z');
 delete row.end_time; row.stop_display_at = iso(NOW + HOUR);
 const subscription = sub(row, {event: 'expiring', kind: 'coupon'});
 assert.deepEqual(reminderOutbox({coupons: [row]}, [subscription], {channel: 'zalo', now: NOW}), []);
});

test('price drop reminders accept the same array and items containers as picks', () => {
 const row = offer();
 for (const field of ['deals', 'liveDeals', 'catalog']) {
  for (const value of [[row], {items: [row]}]) {
   const input = field === 'catalog' ? {catalog: {items: value}} : {[field]: value};
   assert.equal(eligibleDailyOffers(input, {now: NOW}).deals.length, 1);
   const pending = reminderOutbox(input, [sub(row)], {channel: 'webpush', now: NOW});
   assert.equal(pending.length, 1);
   assert.equal(pending[0].status, 'pending');
  }
 }
});

test('requires JayT ownership, captured tracked final destination, and wrapped public source links', () => {
 for (const mutate of [
  r => { r.affiliate_url = r.source_url; },
  r => { r.affiliate_url = r.affiliate_url.replace(permissions.publisherId, '999'); },
  r => { delete r.redirectEvidence; },
  r => { r.redirectEvidence.final_url = r.source_url; },
  r => { r.redirectEvidence.final_url = 'https://example.org/fixture-only?test_tracking=synthetic-only'; },
  r => { r.redirectEvidence.publisher_id = '999'; },
  r => { r.redirectEvidence.observed_at = iso(NOW - 49 * HOUR); },
  r => { r.publicLinks = {source: r.source_url}; }
 ]) {
  const row = offer(); mutate(row);
  assert.equal(eligibleDailyOffers({deals: [row]}, {now: NOW}).deals.length, 0);
 }
 const variant = offer();
 variant.source_url += '?spid=111';
 variant.affiliate_url = variant.affiliate_url.slice(0, variant.affiliate_url.indexOf('?')) + '?url=' + encodeURIComponent(variant.source_url);
 variant.redirectEvidence.affiliate_url = variant.affiliate_url;
 variant.redirectEvidence.final_url += '&spid=222';
 assert.equal(eligibleDailyOffers({deals: [variant]}, {now: NOW}).deals.length, 0);
 const result = buildDailyPicks(snapshot(NOW), {now: NOW});
 for (const item of [result.page.deal, ...result.page.coupons]) assert.equal(item.href, item.sourceUrl);
 assert.doesNotMatch(JSON.stringify(result.page), /final_url|product_url|publisher_id/);
});

test('coupon benefits use one basket, caps and terms; never treat max discount or freeship as money saved', () => {
 const percent = {...offer('shopee', 'coupon'), discount_value: null, discount_percentage: 25, max_value: 15000};
 let rows = eligibleDailyOffers({coupons: [percent]}, {now: NOW}).coupons;
 assert.equal(rows[0].savingVnd, 15000);
 assert.match(rows[0].reason, /100\.000đ.*15\.000đ/);
 for (const patch of [{minimum_spend: 200000}, {minimum_spend: null}, {description: ''},
  {discount_percentage: 101}, {max_value: -1}, {kind: 'FREESHIP'}, {discount_percentage: null, discount_value: 0}]) {
  assert.equal(eligibleDailyOffers({coupons: [{...percent, ...patch}]}, {now: NOW}).coupons.length, 0);
 }
 const shop = {...offer('shopee', 'coupon'), shop_id: 'test-only'};
 assert.match(buildDailyPicks({coupons: [shop]}, {now: NOW}).markdown, /tại shop này/);
 assert.equal(eligibleDailyOffers({coupons: [{...shop, code: 'X'.repeat(101)}]}, {now: NOW}).coupons.length, 0);
 const fullTerms = 'Điều kiện nguồn. '.repeat(30) + 'Không áp cho shop khác.';
 assert.equal(buildDailyPicks({coupons: [{...shop, terms: fullTerms}]}, {now: NOW}).page.coupons[0].terms, fullTerms);
 const noProof = {...offer(), discountEvidence: null};
 assert.equal(buildDailyPicks({deals: [noProof]}, {now: NOW}).page.deal.savingVnd, 40000); // The daily reason uses the separate low-price evidence.
});

test('savings units vary and require approved fresh sources; tips require bound offer evidence', () => {
 const row = offer(), unit = {approved: true, label: 'ly cà phê mẫu', priceVnd: 10000,
  source_url: 'https://example.org/test-menu', source_label: 'Menu mẫu kiểm thử', observed_at: iso(NOW - HOUR), expires_at: iso(NOW + HOUR)};
 const input = {deals: [row], savingsUnits: [unit, {...unit, label: 'bữa trưa mẫu', priceVnd: 20000}],
  tips: [{approved: true, offer_id: row.id, platform: row.platform, text: 'Mẹo mẫu đã đối chiếu điều kiện.',
   source_url: row.source_url, observed_at: iso(NOW - HOUR), expires_at: iso(NOW + HOUR)}]};
 const page = buildDailyPicks(input, {now: NOW}).page;
 assert.match(page.deal.savingEquivalent, /[24] (ly cà phê|bữa trưa) mẫu/);
 assert.ok(page.deal.tip);
 input.tips[0].source_url = 'https://example.org/another-item';
 assert.equal(buildDailyPicks(input, {now: NOW}).page.deal.tip, null);
 input.tips[0].source_url = row.source_url;
 assert.equal(page.validUntil, iso(NOW + HOUR));
 input.savingsUnits.forEach(u => { u.observed_at = iso(NOW - 8 * 24 * HOUR); });
 input.tips[0].expires_at = iso(NOW);
 const stale = buildDailyPicks(input, {now: NOW}).page.deal;
 assert.equal(stale.savingEquivalent, null); assert.equal(stale.tip, null);
});

test('Danang pick needs independent real menu/hour evidence and is invalidated at closing', async () => {
 const data = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
 const now = Date.parse('2026-11-07T10:00:00Z');
 const result = buildDailyPicks({fixtureOnly: true, venues: data.venues}, {now});
 assert.ok(result.page.danang);
 assert.match(result.page.danang.reason, /người, đang mở cửa/);
 assert.equal(result.page.publication, 'HELD_FIXTURE');
 assert.deepEqual(dailyPicksOutbox(result, {channel: 'telegram', now}), []);
 const realEditorial = JSON.parse(await readFile(new URL('../state/editorial/dn-venues.json', import.meta.url), 'utf8'));
 const empty = buildDailyPicks({venues: realEditorial}, {now: NOW});
 assert.equal(empty.page.danang, null);
 assert.doesNotMatch(empty.markdown, /thiếu dữ liệu|chưa có|hoa hồng|không thể/iu);
});

test('reminders require opt-in and same variant/seller; no personal fields reach outbox', () => {
 const item = offer(), input = {deals: [item]};
 const rows = reminderOutbox(input, [sub(item, {email: 'discard@example.org', phone: 'discard'})], {channel: 'webpush', now: NOW});
 assert.equal(rows.length, 1); assert.equal(rows[0].status, 'pending');
 assert.doesNotMatch(JSON.stringify(rows), /discard|anonymous_key|saved_price|same-seller/);
 assert.notEqual(rows[0].recipient_day_key, anonymous);
 assert.notEqual(recipientDayKey(anonymous, '2026-11-08'), recipientDayKey(anonymous, '2026-11-09'));
 for (const patch of [{remind: false}, {anonymous_key: 'user@example.org'}, {saved_price_vnd: 60000},
  {variant_key: 'other'}, {seller_key: 'other'}, {saved_at: iso(NOW)}, {variant_key: null}]) {
  assert.equal(reminderOutbox(input, [sub(item, patch)], {channel: 'webpush', now: NOW}).length, 0);
 }
 for (const status of ['pending', 'sent', 'failed']) assert.equal(reminderOutbox(input, [sub(item)], {
  channel: 'zalo', now: NOW, existing: [{...rows[0], status}]}).length, 0);
 assert.equal(reminderOutbox({deals: [{...item, fixtureOnly: true}]}, [sub(item)], {channel: 'zalo', now: NOW}).length, 0);
});

test('expiry notifications use actual expiry, combine subscriptions and reset at Vietnamese midnight', () => {
 const row = offer('shopee', 'coupon');
 const subscription = sub(row, {event: 'expiring', kind: 'coupon'});
 const input = {deals: [offer()], coupons: [row]};
 const rows = reminderOutbox(input, [sub(), subscription, subscription], {channel: 'telegram', now: NOW});
 assert.equal(rows.length, 1); assert.match(rows[0].content.item.reason, /Mã bạn lưu hết hạn/);
 for (const patch of [{expires_at: iso(NOW + 25 * HOUR)}, {expires_at: null}, {expiry_known: false}, {expires_at: iso(NOW)}]) {
  assert.equal(reminderOutbox({coupons: [{...row, ...patch}]}, [subscription], {channel: 'telegram', now: NOW}).length, 0);
 }
 assert.equal(vietnamDay(Date.parse('2026-11-08T16:59:59Z')), '2026-11-08');
 assert.equal(vietnamDay(Date.parse('2026-11-08T17:00:00Z')), '2026-11-09');
 const tomorrow = NOW + 24 * HOUR;
 const next = offer('shopee', 'coupon', tomorrow);
 assert.equal(reminderOutbox({coupons: [next]}, [subscription], {channel: 'telegram', now: tomorrow, existing: rows}).length, 1);
});

test('migration is additive/idempotent; SQL plans deduplicate concurrent channels and preserve sent rows', async () => {
 const db = new DatabaseSync(':memory:');
 try {
  db.exec('CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES (\'keep\')');
  const sql = await readFile(new URL('../migrations/v2-241-daily-picks-outbox.sql', import.meta.url), 'utf8');
  db.exec(sql); db.exec(sql);
  const result = buildDailyPicks(snapshot(NOW), {now: NOW}), picks = dailyPicksInsert(result);
  db.prepare(picks.sql).run(...picks.params); db.prepare(picks.sql).run(...picks.params);
  assert.equal(db.prepare('SELECT count(*) n FROM daily_picks').get().n, 1);
  const row = reminderOutbox({deals: [offer()]}, [sub()], {channel: 'telegram', now: NOW})[0];
  const plan = outboxInsert(row);
  db.prepare(plan.sql).run(...plan.params);
  db.prepare("UPDATE notification_outbox SET status='sent',sent_at=? WHERE id=?").run(iso(NOW), row.id);
  db.prepare(plan.sql).run(...plan.params);
  const other = outboxInsert({...row, id: 'different-id', channel: 'zalo'});
  db.prepare(other.sql).run(...other.params);
  const stored = db.prepare('SELECT status, count(*) n FROM notification_outbox').get();
  assert.equal(stored.n, 1); assert.equal(stored.status, 'sent');
  assert.throws(() => db.exec("UPDATE notification_outbox SET status='invalid'"));
  assert.equal(db.prepare('SELECT value FROM sentinel').get().value, 'keep');
 } finally { db.close(); }
});

test('all adapters are inert stubs, leave pending untouched, and reject unknown channels', async () => {
 const result = buildDailyPicks(snapshot(NOW), {now: NOW});
 for (const channel of ['telegram', 'zalo', 'webpush']) {
  const row = dailyPicksOutbox(result, {channel, now: NOW})[0], adapter = createChannelAdapter(channel);
  assert.equal(adapter.enabled, false);
  assert.deepEqual(await adapter.send(row, {now: NOW}), {id: row.id, status: 'pending', sent: false, reason: 'CHANNEL_STUB'});
  assert.equal(row.status, 'pending');
  assert.equal((await adapter.send(row, {now: NOW + 48 * HOUR})).reason, 'EXPIRED');
 }
 assert.throws(() => createChannelAdapter('email'));
});

test('local CLI exports identical JSON/Markdown selections and pending only; no output without explicit paths', async () => {
 const directory = await mkdtemp(resolve('.tmp-daily-picks-'));
 const input = join(directory, 'input.json'), prefix = join(directory, 'picks');
 try {
  await writeFile(input, JSON.stringify({...snapshot(NOW), subscriptions: [sub()]}));
  const result = await runDailyPicks(input, prefix, {now: NOW, channel: 'telegram'});
  // Missing web copy holds only the newsletter; opted-in reminders still work.
  assert.equal(result.sent, 0); assert.equal(result.databaseWrites, 0); assert.equal(result.pending, 1);
  const page = JSON.parse(await readFile(prefix + '.json', 'utf8'));
  const markdown = await readFile(prefix + '.md', 'utf8');
  assert.ok(markdown.includes(page.deal.title));
  page.coupons.forEach(row => assert.ok(markdown.includes(row.href)));
  const outbox = JSON.parse(await readFile(prefix + '.outbox.json', 'utf8'));
  assert.equal(outbox[0].type, 'saved_reminder');
  assert.ok(outbox.every(row => row.status === 'pending'));
 } finally {
  for (const file of [input, prefix + '.json', prefix + '.md', prefix + '.outbox.json']) await unlink(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  await rmdir(directory);
 }
});

async function morningFixture() {
 const fact = JSON.parse(await readFile(new URL('./fixtures/v2-355/morning.json', import.meta.url), 'utf8'));
 const source = {label: fact.source, checkedAt: fact.observed_at, goPath: '/go/snapshot-fixture-coupon'};
 const item = {id: 'fixture-deal', title: 'Cốc cà phê, màu trắng', status: 'AVAILABLE', platform: 'shopee',
  priceVnd: fact.priceVnd, source: {...source, goPath: '/go/snapshot-fixture-deal'},
  expiresAt: fact.expiresAt, goPath: '/go/snapshot-fixture-deal'};
 const snapshot = {generatedAt: fact.generatedAt, fixtureOnly: false, shelves: [
  {id: 'deals', title: 'Món vừa túi tiền', items: [item]},
  {id: 'vouchers-shopee', title: 'Mã Shopee', items: [{id: 'shopee:fixture-coupon', code: 'TESTONLY',
   status: 'AVAILABLE', source, goPath: source.goPath, expiresAt: fact.expiresAt}]}
 ]};
 const coupon = {id: 'fixture-coupon', platform: 'shopee', code: 'TESTONLY', source: fact.source, observed_at: fact.observed_at,
  scope: 'toan_san', validation: 'PUBLISHED', not_before: fact.observed_at, expires_at: fact.expiresAt, stop_display_at: fact.expiresAt,
  classification: {kind: 'AMOUNT', minimum_spend: 0, new_customer_only: false, all_categories: true,
   discount_value: fact.discountVnd, max_value: null}};
 const input = {feeds: {coupons: {records: [coupon]}}};
 snapshot.copy = generateCopy(input, {snapshot, now: NOW});
 snapshot.copy.hero = snapshot.copy.blockLeads.deals;
 return {input, snapshot};
}

test('bản tin: copy web và số nguồn đầy đủ -> ba dòng qua copyGate, giá và mức bớt đúng', async () => {
 const {input, snapshot} = await morningFixture();
 const rows = morningOutbox(input, snapshot, {now: NOW, channel: 'telegram'});
 assert.equal(rows.length, 1);
 const lines = rows[0].content.markdown.split('\n');
 assert.equal(lines.length, 3);
 assert.ok(lines.every(copyGate));
 assert.equal(lines[0], snapshot.copy.hero.text);
 assert.equal(lines[1], snapshot.copy.tips[0].text);
 assert.match(lines[1], /(?:bớt|giảm)(?: nhiều nhất)? 20\.000đ/);
 assert.equal(snapshot.copy.tips[0].values.max, '20.000đ');
 assert.match(lines[2], /60\.000đ/);
 assert.equal(rows[0].content.page.deal.priceVnd, snapshot.shelves[0].items[0].priceVnd);
 assert.equal(rows[0].content.page.deal.href, 'https://jayt43.com/go/snapshot-fixture-deal');
 assert.equal(rows[0].content.page.deal.sourceUrl, rows[0].content.page.deal.href);
 assert.equal(rows[0].content.page.deal.observedAt, snapshot.shelves[0].items[0].source.checkedAt);
 assert.equal(rows[0].expires_at, iso(NOW + 2 * HOUR));
});

test('bản tin: thiếu copy bắt buộc -> không xếp bản tin rỗng', async () => {
 for (const change of [s => delete s.copy, s => delete s.copy.tips, s => s.copy.tips = [],
  s => { delete s.copy.hero; s.copy.blockLeads = {}; }, s => s.copy.generatedAt = 'invalid']) {
  const {input, snapshot} = await morningFixture(); change(snapshot);
  assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
 }
});

test('hero v2: chữ web dạng chuỗi -> ba dòng dùng nguyên hero và số từ snapshot', async () => {
 const {input, snapshot} = await morningFixture();
 snapshot.copy = generateCopy(input, {snapshot, now: NOW});
 const before = structuredClone(snapshot);
 const rows = morningOutbox(input, snapshot, {now: NOW});
 assert.equal(rows.length, 2);
 const lines = rows[0].content.markdown.split('\n');
 assert.equal(lines.length, 3);
 assert.equal(lines[0], snapshot.copy.hero);
 assert.equal(lines[1], snapshot.copy.tips[0].text);
 assert.ok(lines.every(copyGate));
 assert.equal(rows[0].content.page.deal.priceVnd, 60000);
 assert.deepEqual(snapshot, before);
});

test('hero v2: sửa số hoặc chèn lời hứa vào hero -> giữ bản tin', async () => {
 for (const text of ['Bớt 999.000đ sáng nay.', 'Đảm bảo rẻ nhất', '', 'Mỗi ngày chọn đáng tiền.\nMở sàn']) {
  const {input, snapshot} = await morningFixture();
  snapshot.copy = generateCopy(input, {snapshot, now: NOW});
  snapshot.copy.hero = text;
  assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
 }
});

test('hero v2: hết hạn đúng mốc hoặc sai buổi -> không xếp bản tin', async () => {
 const {input, snapshot} = await morningFixture();
 snapshot.copy = generateCopy(input, {snapshot, now: NOW});
 assert.equal(morningOutbox(input, snapshot, {now: NOW + 2 * HOUR - 1}).length, 2);
 for (const now of [NOW + 2 * HOUR, NOW + 3 * HOUR, NOW - 1])
  assert.deepEqual(morningOutbox(input, snapshot, {now}), []);
});

test('hero v2: nhiều món và toàn bộ món lỗi -> giữ giới hạn, không đổi snapshot đầu vào', async () => {
 const {input, snapshot} = await morningFixture();
 snapshot.shelves[0].items.push(...Array.from({length: 200}, (_, i) => ({...snapshot.shelves[0].items[0], id: 'v2-' + i})));
 snapshot.copy = generateCopy(input, {snapshot, now: NOW});
 const rows = morningOutbox(input, snapshot, {now: NOW});
 assert.equal(rows.length, 2);
 assert.equal(rows[0].content.markdown.split('\n').length, 3);
 assert.equal(rows[0].content.page.deal.id, 'fixture-deal');
 snapshot.shelves[0].items.forEach(item => item.priceVnd = 0);
 const before = structuredClone(snapshot);
 assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
 assert.deepEqual(snapshot, before);
});

test('bản tin: sai số, chữ cấm hoặc xuống dòng -> giữ lại toàn bộ', async () => {
 for (const change of [s => s.copy.tips[0].values.saving = '999.000đ',
  s => s.copy.tips[0].text = s.copy.tips[0].text.replace('20.000đ', '999.000đ'),
  s => s.copy.hero.text = 'Đảm bảo rẻ nhất', s => s.shelves[0].items[0].title = 'Cốc\ncà phê',
  s => s.shelves[0].items[0].title = 'Cốc\u2028cà phê', s => s.shelves[0].items[0].title = 'Cốc\u2029cà phê',
  s => s.shelves[0].items[0].priceVnd = 0, s => s.shelves[0].items[0].source.checkedAt = null,
  s => s.shelves[0].items[0].goPath = 'https://shopee.vn/unwrapped']) {
  const {input, snapshot} = await morningFixture(); change(snapshot);
  assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
 }
});

test('bản tin: biên sáng và hạn nguồn -> chỉ xếp khi còn hiệu lực', async () => {
 const {input, snapshot} = await morningFixture();
 for (const now of [Date.parse('2026-11-07T22:59:59Z'), NOW + 2 * HOUR, NOW + 3 * HOUR])
  assert.deepEqual(morningOutbox(input, snapshot, {now}), []);
 assert.equal(morningOutbox(input, snapshot, {now: NOW + 2 * HOUR - 1}).length, 2);
 snapshot.fixtureOnly = true;
 assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
 snapshot.fixtureOnly = false; input.fixtureOnly = true;
 assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
});

test('outbox: thiếu kênh -> chờ cả Zalo và Telegram, khóa chống trùng giữ nguyên', async () => {
 const {input, snapshot} = await morningFixture();
 const rows = morningOutbox(input, snapshot, {now: NOW});
 assert.deepEqual(rows.map(row => row.channel), ['telegram', 'zalo']);
 assert.ok(rows.every(row => row.status === 'pending'));
 assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), rows);
 for (const row of rows) assert.equal(outboxInsert(row).params[4], 'pending');
 assert.deepEqual(morningOutbox(input, snapshot, {now: NOW, channel: 'unknown'}), []);
});

test('bản tin: snapshot cũ dùng blockLeads và nhiều món -> đúng một món chốt', async () => {
 const {input, snapshot} = await morningFixture();
 delete snapshot.copy.hero;
 snapshot.shelves[0].items.push(...Array.from({length: 200}, (_, i) => ({...snapshot.shelves[0].items[0], id: 'extra-' + i})));
 const rows = morningOutbox(input, snapshot, {now: NOW});
 assert.equal(rows.length, 2);
 assert.equal(rows[0].content.markdown.split('\n').length, 3);
 assert.equal(rows[0].content.page.deal.id, 'fixture-deal');
 snapshot.shelves[0].items.forEach(item => item.status = 'HELD');
 assert.deepEqual(morningOutbox(input, snapshot, {now: NOW}), []);
});

test('tự động: Actions gọi cloud job -> bản tin lưu daily_picks và outbox, có cờ tắt', async () => {
 const cloud = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /cron: '0 1-23\/2 \* \* \*'/);
 assert.match(workflow, /node scripts\/cloud-feed-jobs.mjs --live/);
 assert.match(cloud, /env.JAYT_MORNING_BULLETIN !== 'off'/);
 assert.match(cloud, /morningOutbox\(input, publishedSnapshot, \{now, channel: env.JAYT_NOTIFICATION_CHANNEL\}\)/);
 assert.match(cloud, /await query\(daily.sql, daily.params\)/);
 assert.match(cloud, /await query\(plan.sql, plan.params\)/);
 const {input, snapshot} = await morningFixture();
 const result = await runDailyPicks(input, null, {now: NOW, snapshot});
 assert.deepEqual(result.outbox, morningOutbox(input, snapshot, {now: NOW}));
 assert.equal(result.pending, 2);
 delete snapshot.copy;
 assert.deepEqual((await runDailyPicks(input, null, {now: NOW, snapshot})).outbox, []);
});
