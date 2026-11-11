import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {decodeCsv} from '../lib/importers/inbox-csv.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {couponMultiSample, sampleNow} from '../fixtures/coupon-multi.sample.mjs';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const flag = 'ships_free_to_danang';
function noDanangFlag(snapshot) {
 for (const shelf of snapshot.shelves) for (const item of shelf.items) {
  assert.equal(Object.hasOwn(item, flag), false, item.id);
 }
}

test('V2-328: checked feed samples -> no shipping destination or warehouse fields', async () => {
 const files = ['partner-sync.sample.json', 'at-datafeed-shopee.sample.json',
  'at-datafeed-lazada.sample.json', 'tiktokshop-product-feeds.sample.json'];
 const geographicKey = /shipping.*(?:region|province|destination|area)|free_shipping_to|ships_free_to|warehouse|shop_address|seller_address/i;
 function inspect(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
   assert.equal(geographicKey.test(key), false, key);
   inspect(child);
  }
 }
 for (const file of files) inspect(JSON.parse(await readFile(new URL('../fixtures/' + file, import.meta.url), 'utf8')));
 for (const file of ['lazaffiliate-export.sample.csv', 'inbox/lazada-en.csv',
  'inbox/lazada-utf16le.csv', 'inbox/lazada-utf16be.csv']) {
  const {text} = decodeCsv(await readFile(new URL('../fixtures/' + file, import.meta.url)));
  const header = text.split('\n')[0];
  assert.equal(geographicKey.test(header), false, file);
 }
 inspect(JSON.parse((await readFile(new URL('../docs-argon/mau-Lazada.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, '')));
 inspect(couponMultiSample());
 // Also check adapter output, rather than treating fixture structure as live proof.
 const snapshot = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
 assert.ok(snapshot.shelves.some(shelf => shelf.items.length > 0));
 noDanangFlag(snapshot);
});

test('V2-328: local sources without destination evidence -> no Danang flag', async () => {
 const snapshot = buildSnapshot(await snapshotInputs());
 noDanangFlag(snapshot);
 const status = JSON.parse(await readFile(new URL('../state/coupon-multi.status.json', import.meta.url), 'utf8'));
 assert.ok(status.platforms.length > 0);
 assert.ok(status.platforms.every(row => row.status === 'MISSING_SOURCE'));
});

test('V2-328: valid general freeship coupons -> coupons retained without Danang flag', () => {
 const input = couponMultiSample();
 const result = collectMultiCoupons(input, {now: sampleNow});
 assert.ok(result.records.some(row => row.classification.freeship === true));
 const snapshot = buildSnapshot({couponInput: input}, {now: sampleNow, allowFixtures: true});
 assert.ok(snapshot.shelves.some(shelf => shelf.items.length > 0));
 noDanangFlag(snapshot);
});

test('V2-328: sourced general product freeship -> general flag preserved without geographic claim', async () => {
 const input = await snapshotSample();
 for (const row of input.catalog.records) {
  const productUrl = row.product_url ?? new URL(row.aff_link).searchParams.get('url');
  const fields = ratingFields({freeship: true}, row.platform, {
   sourceUrl: productUrl, productUrl, observedAt: row.observed_at, provider: 'FIXTURE'
  });
  Object.assign(row, fields, {fieldEvidence: {...row.fieldEvidence, ...fields.fieldEvidence}});
 }
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.ok(snapshot.shelves.flatMap(shelf => shelf.items).some(item => item.freeship === true));
 noDanangFlag(snapshot);
});

test('V2-328: shop names mention Đà Nẵng or input is empty -> no geographic inference', async () => {
 const input = await snapshotSample();
 for (const row of input.catalog.records) {
  row.shop_name = 'Shop Đà Nẵng, Hải Châu';
  row.shop = {name: 'Kho Đà Nẵng'};
 }
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.ok(snapshot.shelves.flatMap(shelf => shelf.items).length > 0);
 noDanangFlag(snapshot);
 noDanangFlag(buildSnapshot({}, {now}));
});

test('V2-328: injected unsupported geographic flag -> assertion and schema reject mutation', async () => {
 const snapshot = buildSnapshot(await snapshotSample(), {now, allowFixtures: true});
 const item = snapshot.shelves.flatMap(shelf => shelf.items)[0];
 assert.ok(item);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 item[flag] = true;
 assert.throws(() => noDanangFlag(snapshot), assert.AssertionError);
 assert.ok(schemaErrors(snapshot, schema).some(error => error.includes(flag)));
});
