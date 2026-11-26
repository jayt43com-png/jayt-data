import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {buildSaleCalendar, refreshSaleCalendar, validateSaleHonesty, rollingJourney, SALE_PLATFORMS} from '../lib/sale-calendar.mjs';
import {decide, validatePriceHonesty} from '../lib/decide.mjs';
import {listPriceEvidence} from '../lib/list-price-evidence.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import {snapshotSample, now as fixtureNow} from '../fixtures/site-snapshot.sample.mjs';
import {collectFinalPrices} from '../scripts/final-price-job.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

// Synthetic campaign and price fixtures only; no network or production publication.
const HOUR = 3600000, DAY = 24 * HOUR, iso = time => new Date(time).toISOString();
const time = value => Date.parse(value + '+07:00');
const START = time('2026-11-11T00:00:00'), CHECKED = time('2026-11-01T08:00:00');
const hosts = {shopee: 'shopee.vn', tiktokshop: 'tiktok.com', lazada: 'lazada.vn', tiki: 'tiki.vn'};
const clocks = ['2026-11-09T15:00:00', '2026-11-10T23:00:00', '2026-11-11T00:05:00', '2026-11-12T09:00:00', '2026-11-24T10:00:00'];
function calendar(now, patch = {}) {
 const events = SALE_PLATFORMS.flatMap(platform => ['11.11', '15.11', '25.11', '12.12'].map(event =>
  ({id: platform + '-' + event.replace('.', '-'), platform, event, title: event})));
 const editorial = events.map(row => {
  const [day, month] = row.event.split('.');
  const start = time('2026-' + month + '-' + day + 'T00:00:00');
  return {...row, start: iso(start), end: iso(start + DAY), source_url: 'https://' + hosts[row.platform] + '/fixture-only', verified_at: iso(CHECKED)};
 });
 return buildSaleCalendar({fixtureOnly: true, events, editorial, ...patch}, {now});
}
function pricing(now, price = 90000, platform = 'shopee') {
 const product_url = 'https://' + hosts[platform] + '/fixture-only';
 const record = {id: 'TESTONLY-sale', fixtureOnly: true, platform, variant_key: 'test', product_url,
  observedAt: iso(now), observedPrice: price, listingPrice: 100000,
  discountEvidence: {provider: 'ACCESSTRADE_DATAFEED', sourceUrl: product_url, observedAt: iso(now), observedPrice: price, listingPrice: 100000}};
 const priceObservations = [1, 2, 3].map(days => ({item_id: record.id, variant_key: 'test', platform,
  fixtureOnly: true, price_vnd: 95000, listing_price_vnd: 100000, source_kind: 'API', source_url: product_url, observed_at: iso(now - days * DAY)}));
 return {record, options: {now, priceObservations, saleCalendar: calendar(now)}};
}
for (const clock of clocks) test('rolling fourteen local dates at ' + clock, () => {
 const now = time(clock), sale = calendar(now), journey = sale.studio.rolling14DayJourney;
 assert.equal(journey.length, 14);
 const midnight = time(clock.slice(0, 10) + 'T00:00:00');
 assert.deepEqual(journey.map(row => row.date), Array.from({length: 14}, (_, i) => iso(midnight + i * DAY + 7 * HOUR).slice(0, 10)));
 assert.ok(journey.every(row => copyGate(row.theme) && copyGate(row.actionText)));
 assert.equal(validateSaleHonesty(sale, {now}), true);
 const rebuilt = refreshSaleCalendar(calendar(time(clocks[0])), {now});
 assert.deepEqual(rebuilt.studio.rolling14DayJourney, journey, 'retained evidence rolls without manual edits');
 for (const day of journey) if (day.occasion === 'PAYDAY') assert.ok(['15', '25'].includes(day.date.slice(8)));
 const snapshot = buildSnapshot({saleCalendar: sale}, {now, allowFixtures: true});
 assert.deepEqual(snapshot.rolling14DayJourney, journey);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 // V2-338 / V2-11021: studio.slots and danangMenu carry official source_url provenance; action fields remain /go-only.
 const {studio, danangMenu, ...actions} = snapshot;
 assert.ok((danangMenu ?? []).every(item => item.source_url.startsWith('https://')));
 assert.ok(studio.slots.every(slot => slot.source_url === 'https://' + hosts[slot.platform] + '/fixture-only'));
 assert.ok(!JSON.stringify(actions).includes('https://'), 'public calendar actions have no unwrapped source links');
 if (now < START) {
  assert.equal(journey[0].verifiedExpiresAt, iso(START));
  assert.equal(journey[0].countdownSeconds, Math.floor((START - now) / 1000));
 } else assert.ok(journey.every(row => row.verifiedExpiresAt !== iso(START)));
});

test('planning days never verify a campaign or invent code-release times', () => {
 const now = time(clocks[0]);
 const sale = calendar(now, {editorial: []});
 assert.ok(sale.studio.rolling14DayJourney.every(row => !row.verified && row.verifiedExpiresAt === null && row.countdownSeconds === null && !row.timeSlots.length));
 assert.equal(sale.studio.rolling14DayJourney.find(row => row.date === '2026-11-15').occasion, 'PAYDAY');
 const flagged = calendar(now, {events: [{id: 'false', platform: 'shopee', event: '11.11', title: '11.11', verified: false}]});
 assert.equal(flagged.studio.events.length, 0);
 const forged = structuredClone(sale);
 forged.studio.rolling14DayJourney[0].countdownSeconds = 10;
 assert.throws(() => validateSaleHonesty(forged, {now}), /JOURNEY/);
 const direct = rollingJourney([{status: 'verified', verified: false, verifiedAt: iso(CHECKED), start: iso(START), end: iso(START + DAY)}], {now});
 assert.ok(direct.every(row => row.countdownSeconds === null));
});

test('all four platforms wait only before their verified sale, under 15%, within 72h', () => {
 for (const platform of SALE_PLATFORMS) for (const offset of [72 * HOUR + 1, 72 * HOUR, HOUR, 1, 0, -5 * 60000]) {
  const now = START - offset, {record, options} = pricing(now, 90000, platform);
  const decision = decide(record, options), expected = offset > 0 && offset <= 72 * HOUR;
  assert.equal(decision.code === 'WAIT_FOR_SALE', expected, platform + ':' + offset);
  if (expected) {
   assert.equal(decision.label, 'Nên đợi'); assert.equal(decision.canClaimLowest, false);
   assert.match(decision.reason, /Khoan mua hôm nay · Đợi 0h 11.11/);
   assert.ok(copyGate(decision.reason)); assert.doesNotMatch(decision.reason, /rẻ hơn/);
   assert.equal(decision.waitForSale.verifiedExpiresAt, iso(START));
   const evidence = listPriceEvidence(record, options);
   assert.equal(validatePriceHonesty({price: record.observedPrice, decision, strikePrice: evidence.strikePrice, listingPrice: evidence.strikePrice, listPriceEvidence: evidence}), true);
  }
 }
 const now = time(clocks[0]);
 for (const price of [85000, 85001, 99000]) {
  const {record, options} = pricing(now, price);
  assert.equal(decide(record, options).code === 'WAIT_FOR_SALE', price > 85000);
 }
 const {record, options} = pricing(now);
 assert.equal(decide(record, {...options, priceObservations: []}).code, 'WAIT_FOR_SALE', 'verified current discount needs no lowest-price claim');
 for (const patch of [{saleCalendar: undefined}, {saleCalendar: calendar(now, {editorial: []})}])
  assert.notEqual(decide(record, {...options, ...patch}).code, 'WAIT_FOR_SALE');
 for (const patch of [{listingPrice: null}, {discountEvidence: null}, {fixtureOnly: false}, {historical: true}, {observedAt: iso(now - 73 * HOUR)}])
  assert.notEqual(decide({...record, ...patch}, options).code, 'WAIT_FOR_SALE');
 const other = calendar(now); other.records = other.records.filter(row => row.platform !== 'shopee');
 other.studio.events = other.studio.events.filter(row => row.platform !== 'shopee');
 assert.notEqual(decide(record, {...options, saleCalendar: other}).code, 'WAIT_FOR_SALE');
});

test('actions follow real start; month/year rollover and read-time expiry stay honest', () => {
 assert.equal(calendar(time(clocks[0])).studio.rolling14DayJourney[0].action, 'SAVE_CODES');
 assert.equal(calendar(time(clocks[1])).studio.rolling14DayJourney[0].action, 'ADD_TO_CART');
 assert.equal(calendar(time(clocks[2])).studio.rolling14DayJourney[0].action, 'CHECK_PRICE');
 const year = rollingJourney([], {now: time('2026-12-25T10:00:00')});
 assert.equal(year.at(-1).date, '2027-01-07');
 const snapshot = buildSnapshot({}, {now: time(clocks[0])});
 const current = currentSnapshot(snapshot, {now: time(clocks[3])});
 assert.equal(current.rolling14DayJourney[0].date, '2026-11-12');
 assert.equal(current.rolling14DayJourney.length, 14);
 assert.equal(current.rolling14DayJourney.at(-1).date, '2026-11-25');
 assert.equal(current.rolling14DayJourney.at(-1).occasion, 'PAYDAY');
 assert.equal(current.rolling14DayJourney.at(-1).countdownSeconds, null);
 assert.equal(validateSnapshot(current, schema, {now: time(clocks[3])}).status, 'PASS');
 const {record, options} = pricing(time(clocks[1]));
 const item = {decision: decide(record, options), source: {checkedAt: iso(time(clocks[1]))}, expiresAt: iso(START + DAY), goPath: null};
 const reading = currentSnapshot({fixtureOnly: false, shelves: [{items: [item]}]}, {now: START});
 assert.equal(reading.shelves[0].items[0].decision, null);
});

test('failed next build leaves the accepted publication untouched', async () => {
 const dir = await mkdtemp(join(process.cwd(), '.tmp-journey-'));
 try {
  const now = time(clocks[0]), outputFile = join(dir, 'snapshot.json'), routesFile = join(dir, 'routes.json');
  let writes = 0;
  await runBuildSnapshot({input: {}, now, outputFile, routesFile, publish: async () => { writes++; }});
  const accepted = await readFile(outputFile, 'utf8'), before = writes;
  const invalid = calendar(now); invalid.records[0].evidence.start = iso(START + HOUR);
  await assert.rejects(runBuildSnapshot({input: {saleCalendar: invalid}, now, outputFile, routesFile, publish: async () => { writes++; }}), /SALE_EVIDENCE_INVALID/);
  assert.equal(writes, before); assert.equal(await readFile(outputFile, 'utf8'), accepted);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('snapshot and catalog pass WAIT_FOR_SALE through the existing affiliate actions', async () => {
 const now = time(clocks[0]), delta = now - fixtureNow;
 const shift = value => typeof value === 'string' && /^2026-\d\d-\d\dT.*(?:Z|[+]07:00)$/.test(value) ? iso(Date.parse(value) + delta) :
  Array.isArray(value) ? value.map(shift) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shift(item)])) : value;
 const input = shift(await snapshotSample());
 input.saleCalendar = calendar(now);
 const record = input.catalog.records.find(row => row.platform === 'shopee');
 record.observedPrice = record.salePrice = 90000; record.listingPrice = 100000;
 record.discountEvidence = {...record.discountEvidence, observedPrice: 90000, listingPrice: 100000};
 input.catalog.records = [record];
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const deal = snapshot.shelves.find(shelf => shelf.id === 'deals').items[0];
 assert.ok(deal, 'existing deal remains visible');
 assert.equal(deal.decision.code, 'WAIT_FOR_SALE');
 assert.match(deal.goPath, /^\/go\/snapshot-/);
 assert.equal(deal.source.goPath, deal.goPath);
 const result = collectFinalPrices({records: [record], saleCalendar: input.saleCalendar}, {now});
 assert.equal(result.honestyGate.status, 'PASS');
 assert.equal(result.records[0].decision.code, 'WAIT_FOR_SALE');
 assert.ok(!JSON.stringify(snapshot).includes(record.product_url));
});
