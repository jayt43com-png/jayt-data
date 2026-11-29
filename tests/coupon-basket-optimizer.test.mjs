import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {optimizeCoupons, publicBasketTable, refreshBasketTable, BASKETS, PLATFORMS} from '../lib/coupon-basket-optimizer.mjs';
import {writeOptimizedCoupons, runCouponOptimizer} from '../scripts/coupon-basket-optimizer.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {optimizerSample, now, config} from '../fixtures/coupon-basket-optimizer.sample.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import {couponMultiSample} from '../fixtures/coupon-multi.sample.mjs';
globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const optimize = (input = optimizerSample(), options = {}) => optimizeCoupons(input, {now, config, ...options});

test('KC-03 ranking: one real dead report -> cheaper unreported code leads snapshot without deleting reported code', () => {
 const input = optimizerSample();
 input.events = [input.events[0]];
 const output = optimize(input), cell = output.bestCouponByBasket[100000].shopee;
 assert.equal(cell.coupon.id, 'TESTONLY_shopee_37');
 assert.equal(cell.discount_vnd, 47000);
 assert.equal(output.recheckQueue.length, 0);
 assert.ok(cell.ranking.some(entry => entry.coupon.id === 'TESTONLY_shopee_38'));
 const shelf = {id: 'vouchers-shopee', items: ['37', '38'].map(id => ({id: 'shopee:TESTONLY_shopee_' + id, code: 'TESTONLY_shopee_' + id, status: 'AVAILABLE'}))};
 assert.equal(publicBasketTable(output, [shelf])[100000].shopee.couponId, 'shopee:TESTONLY_shopee_37');
 assert.equal(publicBasketTable(output, [{...shelf, items: shelf.items.slice(1)}])[100000].shopee.couponId, 'shopee:TESTONLY_shopee_38');
});

test('KC-03 ranking: missing identity, wrong platform, success or invalid time -> no invented dead report', () => {
 const sample = optimizerSample(), event = sample.events[0];
 for (const invalid of [{...event, id: null}, {...event, coupon_id: null}, {...event, platform: 'tiki'},
  {...event, type: 'used_success'}, {...event, created_at: null}, {...event, created_at: new Date(now + 1).toISOString()},
  {...event, created_at: new Date(now - 7200001).toISOString()}]) {
  const cell = optimize({...sample, events: [invalid]}).bestCouponByBasket[100000].shopee;
  assert.equal(cell.coupon.id, 'TESTONLY_shopee_38');
  assert.equal(cell.discount_vnd, 48000);
 }
});

test('KC-03 ranking: inclusive two-hour boundary and source recheck -> only unresolved reports lower priority', () => {
 const input = optimizerSample(), event = input.events[0];
 for (const at of [now - 7200000, now]) {
  input.events = [{...event, created_at: new Date(at).toISOString()}];
  assert.equal(optimize(input).bestCouponByBasket[100000].shopee.coupon.id, 'TESTONLY_shopee_37');
 }
 const row = input.records.find(row => row.id === event.coupon_id);
 input.events = [{...event, created_at: new Date(now - 1).toISOString()}];
 row.recheck_status = 'VALID'; row.rechecked_at = new Date(now).toISOString();
 assert.equal(optimize(input).bestCouponByBasket[100000].shopee.coupon.id, row.id);
 row.rechecked_at = new Date(now - 1).toISOString();
 assert.equal(optimize(input).bestCouponByBasket[100000].shopee.coupon.id, 'TESTONLY_shopee_37');
 row.rechecked_at = new Date(now + 1).toISOString();
 assert.equal(optimize(input).bestCouponByBasket[100000].shopee.coupon.id, 'TESTONLY_shopee_37');
});

test('KC-03 ranking: duplicate reports and two reported choices -> deduplicate and preserve every eligible fallback', () => {
 const input = optimizerSample(), event = input.events[0];
 input.events = Array.from({length: 10001}, () => ({...event}));
 let output = optimize(input);
 assert.equal(output.recheckQueue.length, 0);
 assert.equal(output.bestCouponByBasket[100000].shopee.coupon.id, 'TESTONLY_shopee_37');
 input.records = input.records.filter(row => ['TESTONLY_shopee_38', 'TESTONLY_shopee_37'].includes(row.id));
 input.events = [event, {...event, id: 'second', coupon_id: 'TESTONLY_shopee_37'},
  {...event, id: 'third', coupon_id: 'TESTONLY_shopee_37'}];
 output = optimize(input);
 const cell = output.bestCouponByBasket[100000].shopee;
 assert.equal(cell.coupon.id, 'TESTONLY_shopee_38');
 assert.equal(cell.backupCoupons[0].coupon.id, 'TESTONLY_shopee_37');
 assert.equal(output.recheckQueue.length, 0);
 input.events = [];
 assert.equal(optimize(input).bestCouponByBasket[100000].shopee.coupon.id, 'TESTONLY_shopee_38');
});

test('200 codes / 30 votes: all 20 cells have ranked main and backups; all freeship flagged; all dead codes quarantined', () => {
 const input = optimizerSample(), output = optimize(input);
 const freeship = output.coupons.filter(row => row.classification.kind === 'FREESHIP');
 const otherCoupons = output.coupons.filter(row => row.classification.kind !== 'FREESHIP');
 assert.ok(freeship.length > 0 && otherCoupons.length > 0);
 assert.ok(freeship.every(row => row.freeshipHighlight === true));
 assert.ok(otherCoupons.every(row => row.freeshipHighlight !== true));
 assert.equal(output.recheckQueue.length, 5);
 assert.ok(output.recheckQueue.every(row => row.reportCount === 3 && row.id.endsWith('_38')));
 for (const amount of BASKETS) for (const platform of PLATFORMS) {
  const cell = output.bestCouponByBasket[amount][platform];
  assert.equal(cell.coupon.id, `TESTONLY_${platform}_37`);
  assert.equal(cell.discount_vnd, 47000);
  assert.ok(cell.backupCoupons.length > 0);
  assert.ok(cell.backupCoupons.every(entry => entry.coupon.platform === platform));
  assert.ok(cell.ranking.every(entry => !entry.coupon.id.endsWith('_38')));
  assert.equal(cell.paymentPromo.coupon.payment_method, 'VNPAY');
 }
 assert.deepEqual(optimize(input), output); // deterministic, no input mutation
 assert.ok(input.records.every(row => !Object.hasOwn(row, 'optimizerStatus')));
});

test('deduplicates events, requires same platform and inclusive two-hour window, ignores future/old and successes', () => {
 const input = optimizerSample(), event = input.events[0];
 input.events = [event, event, {...event, id: 'second'}, {...event, id: 'other-platform', platform: 'tiki'},
  {...event, id: 'too-old', created_at: new Date(now - 7200001).toISOString()}];
 assert.equal(optimize(input).recheckQueue.length, 0);
 input.events.push({...event, id: 'boundary', created_at: new Date(now - 7200000).toISOString()});
 assert.equal(optimize(input).recheckQueue.length, 1);
});

test('dead reports combine across source ids by platform, code and scope without double counting', () => {
 const input = optimizerSample(), main = input.records.find(row => row.id === 'TESTONLY_shopee_37');
 const aliases = [main, {...structuredClone(main), id: 'second-feed'}, {...structuredClone(main), id: 'third-feed'}];
 input.records.push(...aliases.slice(1));
 input.events = aliases.slice(0, 2).map((row, index) => ({id: 'split-' + index, coupon_id: row.id,
  platform: row.platform, type: 'report_dead', created_at: new Date(now - 60000).toISOString()}));
 input.events.push({...input.events[0]});
 assert.equal(optimize(input).recheckQueue.length, 0);
 input.events.push({...input.events[0], id: 'split-2', coupon_id: aliases[2].id});
 const output = optimize(input);
 assert.equal(output.recheckQueue.length, 3);
 assert.ok(output.recheckQueue.every(row => row.reportCount === 3 && row.code === main.code));
 assert.ok(output.coupons.filter(row => row.code === main.code).every(row => row.optimizerStatus === 'RECHECK_REQUIRED'));
 for (const amount of BASKETS) {
  const cell = output.bestCouponByBasket[amount].shopee;
  assert.ok(cell.ranking.every(entry => entry.coupon.code !== main.code));
  assert.ok(cell.coupon && cell.backupCoupons.length > 0);
 }
 const snapshot = buildSnapshot({fixtureOnly: true, feeds: {coupons: {records: input.records}},
  couponVotes: {events: input.events}}, {now, allowFixtures: true});
 assert.ok(snapshot.shelves.find(shelf => shelf.id === 'vouchers-shopee').items.every(item => item.code !== main.code));
});

test('dead reports never combine across platforms, platform-wide scope or different shops', () => {
 const input = optimizerSample(), main = input.records.find(row => row.id === 'TESTONLY_shopee_37');
 const rows = [main, {...structuredClone(main), id: 'shop-a', scope: 'shop', shop_id: 'a'},
  {...structuredClone(main), id: 'shop-b', scope: 'shop', shop_id: 'b'},
  {...structuredClone(main), id: 'other-platform', platform: 'tiki'}];
 input.records.push(...rows.slice(1));
 input.events = rows.map((row, index) => ({id: 'separate-' + index, coupon_id: row.id,
  platform: row.platform, type: 'report_dead', created_at: new Date(now - 60000).toISOString()}));
 assert.equal(optimize(input).recheckQueue.length, 0);
 const shopAlias = {...structuredClone(rows[1]), id: 'shop-a-alias'};
 input.records.push(shopAlias);
 input.events.push({...input.events[1], id: 'shop-a-2', coupon_id: shopAlias.id}, {...input.events[1], id: 'shop-a-3'});
 const output = optimize(input);
 assert.equal(output.recheckQueue.length, 2);
 assert.ok(output.recheckQueue.every(row => row.scope === 'shop' && row.shop_id === 'a' && row.reportCount === 3));
 for (const row of rows.filter(row => row.id !== 'shop-a'))
  assert.equal(output.coupons.find(coupon => coupon.id === row.id).optimizerStatus, 'CANDIDATE');
});

test('quarantine survives aged-out votes and clears only after explicit newer source recheck', () => {
 const input = optimizerSample(), previous = optimize(input);
 input.events = []; input.recheckQueue = previous.recheckQueue;
 assert.equal(optimize(input, {now: now + 7200001}).recheckQueue.length, 5);
 const row = input.records.find(row => row.id === previous.recheckQueue[0].id);
 row.recheck_status = 'VALID'; row.rechecked_at = new Date(now).toISOString();
 assert.equal(optimize(input).recheckQueue.length, 4);
});

test('quarantine follows a reissued code into the optimizer and snapshot without hiding another shop or platform', () => {
 const input = optimizerSample(), previous = optimize(input);
 input.events = []; input.recheckQueue = previous.recheckQueue;
 const row = input.records.find(row => row.id === 'TESTONLY_shopee_38');
 row.id = 'reissued-shopee-record';
 const shop = {...structuredClone(row), id: 'other-shop', scope: 'shop', shop_id: '123',
  recheck_status: 'VALID', rechecked_at: new Date(now).toISOString()};
 const otherPlatform = {...structuredClone(input.records.find(row => row.platform === 'tiki')), code: row.code};
 input.records.push(shop); input.records = input.records.filter(row => row.id !== otherPlatform.id).concat(otherPlatform);
 const output = optimize(input);
 assert.equal(output.coupons.find(coupon => coupon.id === row.id).optimizerStatus, 'RECHECK_REQUIRED');
 assert.equal(output.coupons.find(coupon => coupon.id === shop.id).optimizerStatus, 'CANDIDATE');
 assert.equal(output.coupons.find(coupon => coupon.id === otherPlatform.id).optimizerStatus, 'CANDIDATE');
 for (const amount of BASKETS) assert.ok(output.bestCouponByBasket[amount].shopee.ranking.every(entry => entry.coupon.code !== row.code));
 const snapshot = buildSnapshot({fixtureOnly: true, feeds: {coupons: {records: input.records}},
  couponRechecks: {recheckQueue: output.recheckQueue}}, {now, allowFixtures: true});
 const items = snapshot.shelves.find(shelf => shelf.id === 'vouchers-shopee').items;
 assert.ok(items.every(item => item.id !== 'shopee:' + row.id));
 assert.ok(items.some(item => item.id === 'shopee:' + shop.id));
 row.recheck_status = 'VALID'; row.rechecked_at = new Date(now + 1).toISOString();
 assert.equal(optimize(input).coupons.find(coupon => coupon.id === row.id).optimizerStatus, 'RECHECK_REQUIRED');
 row.rechecked_at = new Date(now).toISOString();
 assert.equal(optimize(input).coupons.find(coupon => coupon.id === row.id).optimizerStatus, 'CANDIDATE');
 assert.equal(optimize(input).recheckQueue.length, 4);
});

test('backups are distinct usable codes even when two feeds expose the same main under different ids', async () => {
 const input = optimizerSample(), main = input.records.find(row => row.id === 'TESTONLY_shopee_37');
 input.records.push({...structuredClone(main), id: 'another-feed-main'});
 const output = optimize(input);
 for (const amount of BASKETS) {
  const cell = output.bestCouponByBasket[amount].shopee;
  assert.equal(cell.coupon.code, main.code);
  assert.ok(cell.backupCoupons.length > 0);
  assert.ok(cell.backupCoupons.every(entry => entry.coupon.code !== main.code));
  assert.equal(new Set(cell.ranking.map(entry => entry.coupon.code)).size, cell.ranking.length);
 }
 const root = await mkdtemp(join(tmpdir(), 'jayt-distinct-backups-'));
 try { await writeOptimizedCoupons(output, join(root, 'coupons-optimized.json')); }
 finally { await rm(root, {recursive: true, force: true}); }
});

test('200-code fixture selects different best codes at all four basket minimums on every platform', () => {
 const input = optimizerSample(), minimums = new Map([[37, 1000000], [36, 500000], [34, 300000]]);
 for (const row of input.records) {
  const minimum = minimums.get(Number(row.id.split('_').at(-1)));
  if (minimum) row.classification.minimum_spend = minimum;
 }
 const output = optimize(input), expected = new Map([[100000, 33], [300000, 34], [500000, 36], [1000000, 37]]);
 for (const amount of BASKETS) for (const platform of PLATFORMS) {
  const cell = output.bestCouponByBasket[amount][platform];
  assert.equal(cell.coupon.id, `TESTONLY_${platform}_${expected.get(amount)}`);
  assert.ok(cell.backupCoupons.length > 0);
  assert.ok(cell.ranking.every(entry => entry.coupon.classification.minimum_spend <= amount));
 }
});

test('the same code cannot be stacked with itself through an alias payment record', () => {
 const input = optimizerSample(), main = input.records.find(row => row.id === 'TESTONLY_shopee_37');
 input.records = input.records.filter(row => row.platform !== 'shopee' || !row.payment_method);
 input.records.push({...structuredClone(main), id: 'payment-alias', payment_method: 'VNPAY',
  stackable_with_platform_coupon: true, stackability_source_url: main.source_url});
 for (const cell of Object.values(optimize(input).bestCouponByBasket)) assert.equal(cell.shopee.paymentPromo, null);
});

test('never invents shipping savings or stacks unproven payment discounts; evaluates payment minimum after main discount', () => {
 const input = optimizerSample();
 for (const row of input.records.filter(row => row.payment_method)) row.stackable_with_platform_coupon = false;
 const output = optimize(input);
 assert.ok(output.bestCouponByBasket[100000].shopee.ranking.every(entry => !entry.coupon.freeshipHighlight));
 assert.equal(output.bestCouponByBasket[100000].shopee.paymentPromo, null);
 for (const row of input.records.filter(row => row.payment_method)) { row.stackable_with_platform_coupon = true; row.classification.minimum_spend = 100000; }
 assert.equal(optimize(input).bestCouponByBasket[100000].shopee.paymentPromo, null);
 assert.ok(optimize(input).bestCouponByBasket[300000].shopee.paymentPromo);
});

test('full-basket discount never produces a payment calculation for a zero balance', () => {
 const input = optimizerSample();
 const row = input.records.find(row => row.id === 'TESTONLY_shopee_37');
 row.classification.discount_value = 100000;
 const cell = optimize(input).bestCouponByBasket[100000].shopee;
 assert.equal(cell.discount_vnd, 100000); assert.equal(cell.paymentPromo, null);
});

test('V2-253 preserves explicit payment restrictions and stacking evidence without inferring them', () => {
 const input = couponMultiSample(); delete input.lazAffiliateCsv;
 const row = input.snapshots[0].data[0];
 row.payment_method = 'VNPAY'; row.stackable_with_platform_coupon = true; row.stackability_source_url = row.link;
 let coupon = collectMultiCoupons(input, {now, config}).records.find(record => record.code === row.coupons[0].coupon_code);
 assert.equal(coupon.payment_method, 'VNPAY'); assert.equal(coupon.stackable_with_platform_coupon, true);
 assert.equal(coupon.stackability_source_url, coupon.source_url);
 row.payment_method = 'VISA';
 coupon = collectMultiCoupons(input, {now, config}).records.find(record => record.code === row.coupons[0].coupon_code);
 assert.equal(coupon.payment_method, 'VISA');
 const optimized = optimize({fixtureOnly: true, records: [coupon]});
 assert.equal(optimized.bestCouponByBasket[100000].shopee.coupon, null);
});

test('unknown conditions, expired/held coupons and missing affiliate cannot become main or backup', () => {
 const input = optimizerSample(); input.events = [];
 for (const row of input.records) {
  if (row.id.endsWith('_38')) row.classification.new_customer_only = null;
  if (row.id.endsWith('_37')) row.classification.all_categories = null;
  if (row.id.endsWith('_36')) row.affiliate_url = 'https://shopee.vn/unwrapped';
  if (row.id.endsWith('_34')) row.expires_at = new Date(now - 1).toISOString();
 }
 for (const cell of Object.values(optimize(input).bestCouponByBasket[100000])) {
  assert.ok(cell.ranking.every(entry => !/_(38|37|36|34)$/.test(entry.coupon.id)));
 }
});

test('missing sources produce every cell with explicit reason and no fabricated backup', () => {
 const output = optimize({});
 for (const amount of BASKETS) for (const cell of Object.values(output.bestCouponByBasket[amount])) {
  assert.equal(cell.coupon, null); assert.deepEqual(cell.backupCoupons, []); assert.ok(cell.reason); assert.ok(cell.backupReason);
 }
});

test('snapshot shelves hide dead codes and public metadata only references redirect-verified items', () => {
 const input = optimizerSample(), optimized = optimize(input);
 const snapshot = buildSnapshot({fixtureOnly: true, feeds: {coupons: {records: input.records}}, couponVotes: {events: input.events}}, {now, allowFixtures: true});
 assert.ok(snapshot.shelves.flatMap(shelf => shelf.items).every(row => !row.code?.endsWith('_38')));
 assert.ok(snapshot.shelves.flatMap(shelf => shelf.items).filter(row => row.code?.endsWith('_0')).every(row => row.freeshipHighlight));
 const empty = publicBasketTable(optimized, snapshot.shelves);
 assert.ok(Object.values(empty[100000]).every(cell => cell.couponId === null));
 const row = optimized.bestCouponByBasket[100000].shopee.backupCoupons[0].coupon;
 const shelf = {id: 'vouchers-shopee', items: [{id: 'shopee:' + row.id, code: row.code, status: 'AVAILABLE'}]};
 const table = publicBasketTable(optimized, [shelf]);
 assert.equal(table[100000].shopee.couponId, shelf.items[0].id);
 assert.ok(!JSON.stringify(table).includes('https://'));
});

test('atomic output and gate rollback preserve last accepted artifact on invalid input', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-optimizer-'));
 try {
  const outputFile = join(root, 'coupons-optimized.json'), eventsFile = join(root, 'votes.json');
  const output = optimize(); await writeOptimizedCoupons(output, outputFile);
  const accepted = await readFile(outputFile, 'utf8');
  await assert.rejects(writeOptimizedCoupons({...output, gate: 'FAIL'}, outputFile));
  const invalid = structuredClone(output); invalid.bestCouponByBasket[100000].shopee.backupCoupons = [];
  await assert.rejects(writeOptimizedCoupons(invalid, outputFile));
  assert.equal(await readFile(outputFile, 'utf8'), accepted);
  await writeFile(eventsFile, '{invalid');
  await assert.rejects(runCouponOptimizer({input: optimizerSample(), eventsFile, outputFile, now}));
  assert.equal(await readFile(outputFile, 'utf8'), accepted);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('publication gate rejects altered source records and invented main or payment savings without replacing output', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-optimizer-source-gate-'));
 try {
  const outputFile = join(root, 'coupons-optimized.json'), accepted = optimize();
  await writeOptimizedCoupons(accepted, outputFile);
  const previous = await readFile(outputFile, 'utf8');
  const mutations = [
   result => {
    const cell = result.bestCouponByBasket[100000].shopee;
    cell.coupon = {...cell.coupon, affiliate_url: 'https://shopee.vn/unwrapped'};
    cell.ranking[0].coupon = cell.coupon;
   },
   result => {
    const cell = result.bestCouponByBasket[100000].shopee;
    cell.ranking[0].discount_vnd++; cell.discount_vnd++;
   },
   result => {result.bestCouponByBasket[100000].shopee.paymentPromo.discount_vnd++;},
   result => {
    const cell = result.bestCouponByBasket[100000].shopee;
    cell.paymentPromo = {coupon: structuredClone(cell.coupon), discount_vnd: cell.discount_vnd};
   },
   result => {result.coupons.push(structuredClone(result.coupons[0]));},
   result => {
    const row = result.bestCouponByBasket[100000].shopee.coupon;
    result.recheckQueue.push({id: 'previous-feed-id', code: row.code, platform: row.platform, scope: row.scope,
     shop_id: row.shop_id, reason: 'COMMUNITY_REPORT_DEAD', reportCount: 3, last_report_at: new Date(now - 60000).toISOString()});
   },
   result => {
    const cell = result.bestCouponByBasket[100000].shopee, alias = {...cell.coupon, id: 'duplicate-code-backup'};
    result.coupons.push(alias);
    cell.ranking.splice(1, 0, {coupon: alias, discount_vnd: cell.discount_vnd});
    cell.backupCoupons = cell.ranking.slice(1, 4);
   },
   result => {result.generatedAt = new Date(now + 7 * 86400000).toISOString();}
  ];
  for (const mutate of mutations) {
   const invalid = structuredClone(accepted); mutate(invalid);
   await assert.rejects(writeOptimizedCoupons(invalid, outputFile));
   assert.equal(await readFile(outputFile, 'utf8'), previous);
  }
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('runtime removes expired main, promotes available backup and drops payment pairing', () => {
 const output = optimize(), rows = output.bestCouponByBasket[100000].shopee;
 const item = row => ({id: 'shopee:' + row.id, code: row.code, status: 'AVAILABLE'});
 const shelf = {id: 'vouchers-shopee', items: [rows.coupon, ...rows.backupCoupons.map(entry => entry.coupon)].map(item)};
 const table = publicBasketTable(output, [shelf]);
 const next = refreshBasketTable(table, [{...shelf, items: shelf.items.slice(1)}]);
 assert.equal(next[100000].shopee.couponId, shelf.items[1].id);
 assert.equal(next[100000].shopee.discount_vnd, rows.backupCoupons[0].discount_vnd);
 assert.equal(next[100000].shopee.paymentPromo, null);
 assert.equal(refreshBasketTable(table, [])[100000].shopee.couponId, null);
});

test('cloud merge retains quarantine across missing or empty local artifact and imports vote events', () => {
 const output = optimize(), previous = {couponRechecks: {recheckQueue: output.recheckQueue}};
 for (const base of [{}, {couponRechecks: {recheckQueue: []}}]) {
  const merged = mergeSnapshotFeeds(base, previous, {}, {}, {now});
  assert.deepEqual(merged.couponRechecks, previous.couponRechecks);
 }
 const input = optimizerSample(), merged = mergeSnapshotFeeds({couponVotes: {events: input.events}}, previous, {}, {}, {now});
 assert.deepEqual(merged.couponVotes.events, input.events);
 const legacy = structuredClone(previous);
 for (const row of legacy.couponRechecks.recheckQueue) { delete row.scope; delete row.shop_id; }
 const upgraded = mergeSnapshotFeeds(previous, legacy, {}, {}, {now});
 assert.deepEqual(upgraded.couponRechecks, previous.couponRechecks);
});

test('optimizer artifact must pass and be written before D1; write failure preserves the publication', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-optimizer-publish-'));
 let payload, writes = 0;
 const outputFile = join(root, 'snapshot.json'), routesFile = join(root, 'routes.json');
 const optimizedOutputFile = join(root, 'coupons-optimized.json');
 const publish = async (sql, params) => {
  const accepted = JSON.parse(await readFile(optimizedOutputFile, 'utf8'));
  assert.equal(accepted.gate, 'PASS');
  assert.equal(accepted.generatedAt, new Date(now).toISOString());
  writes++;
  if (params) payload = params[1];
 };
 const options = {input: {}, outputFile, routesFile, optimizedOutputFile, now, publish};
 try {
  await runBuildSnapshot(options);
  assert.equal(writes, 2);
  const previous = payload, accepted = await readFile(optimizedOutputFile, 'utf8');
  writes = 0;
  // A directory cannot replace an accepted optimizer file on Windows or Linux.
  await assert.rejects(runBuildSnapshot({...options, optimizedOutputFile: root, now: now + 1000}));
  assert.equal(writes, 0);
  assert.equal(payload, previous);
  assert.equal(await readFile(optimizedOutputFile, 'utf8'), accepted);
 } finally { await rm(root, {recursive: true, force: true}); }
});
