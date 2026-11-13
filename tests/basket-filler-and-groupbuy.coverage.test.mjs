import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {sampleCoupon} from '../fixtures/final-price.sample.mjs';
import {calculateBasketOffers, currentBasketOffer} from '../lib/basket-filler-and-groupbuy.mjs';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const sample = await snapshotSample();
const seed = sample.catalog.records.find(row => row.platform === 'tiki');
function fixture(price = 79000, extra = 25000, minimum = 99000, value = 30000, classification = {}) {
 const make = (id, amount) => {
  const destination = new URL(seed.product_url ?? new URL(seed.aff_link).searchParams.get('url'));
  destination.searchParams.set('testonly', id);
  const affiliate = new URL(seed.aff_link); affiliate.searchParams.set('url', destination.href);
  return {...seed, id, name: 'Món mẫu chỉ kiểm thử', shop_id: 'TESTONLY-shop', category: 'Đồ gia dụng',
   observedPrice: amount, price_vnd: amount, salePrice: amount, priceVnd: amount,
   observed_at: new Date(now - 3600000).toISOString(), expires_at: new Date(now + 3600000).toISOString(),
   product_url: destination.href, aff_link: affiliate.href, fixtureOnly: true};
 };
 const item = make('TESTONLY-main', price), filler = make('TESTONLY-filler', extra);
 const links = [item, filler].map(row => {
  const final = row.product_url + '&af_siteid=7056405346456083290';
  return {platform: row.platform, destination_url: row.product_url, aff_link: row.aff_link,
   status: 'verified', goPath: '/go/snapshot-' + row.id, fixtureOnly: true,
   redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true,
    channel: row.platform, checked_at: row.observed_at, results: [{source_url: row.product_url,
     start_url: row.aff_link, final_url: final, status: 'PASS', http_status: 200,
     steps: [{url: row.aff_link, status: 302, location: final}, {url: final, status: 200, location: null}]}]}};
 });
 const coupon = sampleCoupon(item, {classification: {kind: 'AMOUNT', discount_value: value,
  minimum_spend: minimum, all_categories: true, new_customer_only: false, ...classification}});
 return {item, filler, coupon, options: {now, records: [item, filler], coupons: [coupon], links}};
}


test('quantity bounds', () => {
 for (const [stock, expected] of [[null, true], [2, true], [1, false], [0, false], [0.5, false], [Number.MAX_SAFE_INTEGER, true], [Number.MAX_SAFE_INTEGER + 1, false], ['2', false]]) {
  const {item, filler, options} = fixture();
  options.coupons[0].max_quantity = stock;
  assert.equal(calculateBasketOffers(item, options).basketFiller?.netOutOfPocket ?? null, expected ? 74000 : null, String(stock));
 }
});

test('essential category', () => {
 for (const [category, name, expected] of [['household essentials', 'Khan sach', 74000], [' HOUSEHOLD ESSENTIALS ', 'Khan sach', 74000], ['electronics', 'Khan sach', null], ['', 'Khan sach', null], ['household essentials', '', null]]) {
  const {item, filler, options} = fixture();
  options.records = [{...filler, category, name}];
  assert.equal(calculateBasketOffers(item, options).basketFiller?.netOutOfPocket ?? null, expected);
 }
});

test('empty and large input', () => {
 const {item, filler, options} = fixture();
 const empty = {basketFiller:null, groupBuyOffer:null};
 assert.deepEqual(calculateBasketOffers(item, {...options, coupons:[], records:[]}), empty);
 assert.equal(calculateBasketOffers(item, {...options, records:[]}).basketFiller, null);
 assert.equal(calculateBasketOffers(item, {...options, records:Array.from({length:1000}, (_, i) => ({...filler, id:'invalid-'+i, stock:0}))}).basketFiller, null);
 assert.equal(currentBasketOffer(null, options), null);
});

test('expiry and affiliate', () => {
 const {item, options} = fixture();
 const offer = calculateBasketOffers(item, options).groupBuyOffer;
 assert.equal(offer.netOutOfPocket, 128000);
 assert.ok(currentBasketOffer(offer, {...options, fixtureOnly:true}));
 assert.equal(currentBasketOffer(offer, {...options, fixtureOnly:true, now:Date.parse(offer.expiresAt)}), null);
 const links = structuredClone(options.links);
 links[0].aff_link = 'https://invalid.example/affiliate';
 assert.equal(calculateBasketOffers(item, {...options, links}).groupBuyOffer, null);
 assert.equal(currentBasketOffer(offer, {...options, fixtureOnly:true, links:[]}), null);
});

test('cached totals: valid, altered, zero and unsafe -> only valid survives', () => {
 const {item, options} = fixture();
 const offer = calculateBasketOffers(item, options).groupBuyOffer;
 const context = {...options, fixtureOnly: true};
 assert.equal(currentBasketOffer(offer, context).netOutOfPocket, 128000);
 for (const netOutOfPocket of [offer.netOutOfPocket + 1, 0, Number.MAX_SAFE_INTEGER + 1, '128000']) {
  assert.equal(currentBasketOffer({...offer, netOutOfPocket}, context), null);
 }
});

test('stock: unavailable or invalid -> no offers', () => {
 const {item, options} = fixture();
 const empty = {basketFiller: null, groupBuyOffer: null};
 for (const changes of [{stock: 0}, {stock: -1}, {stock: 0.5}, {in_stock: false}]) {
  assert.deepEqual(calculateBasketOffers({...item, ...changes}, options), empty);
 }
});

test('cached group shares: exact split survives; missing or altered shares fail', () => {
 const {item, options} = fixture(79001, 25000, 150000, 30001);
 const offer = calculateBasketOffers(item, options).groupBuyOffer;
 const context = {...options, fixtureOnly: true};
 assert.deepEqual(currentBasketOffer(offer, context).shares, [64000, 64001]);
 for (const shares of [undefined, [], [64001, 64000], [64000, 64002], [64000, 64001, 0]]) {
  assert.equal(currentBasketOffer({...offer, shares}, context), null);
 }
});

test('filler shop identity: same shop survives; missing, zero or different shop fails', () => {
 const {item, filler, options} = fixture();
 for (const [shop_id, expected] of [[item.shop_id, 74000], [undefined, null], ['0', null], ['another-shop', null]]) {
  assert.equal(calculateBasketOffers(item, {...options, records: [{...filler, shop_id}]}).basketFiller?.netOutOfPocket ?? null, expected);
 }
});

async function mutant(find, replacement) {
 const file = new URL('../lib/basket-filler-and-groupbuy.mjs', import.meta.url);
 let source = await readFile(file, 'utf8');
 assert.ok(source.includes(find), 'mutation target must exist');
 source = source.replace(find, replacement).replace(/from '(\.\/[^']+)'/g, (_, path) => "from '" + new URL(path, file).href + "'");
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('mutation quantity threshold', async () => {
 const changed = await mutant('value >= quantity', 'value >= quantity - 1');
 const {item, filler, options} = fixture();
 options.coupons[0].max_quantity = 1;
 const check = calculate => assert.equal(calculate(item, options).basketFiller, null);
 check(calculateBasketOffers);
 assert.throws(() => check(changed.calculateBasketOffers), assert.AssertionError);
});

test('mutation gap threshold', async () => {
 const changed = await mutant('gap >= 5000', 'gap >= 4999');
 const {item, options} = fixture(79000, 10000, 83999, 20000);
 const check = calculate => assert.equal(calculate(item, options).basketFiller, null);
 check(calculateBasketOffers);
 assert.throws(() => check(changed.calculateBasketOffers), assert.AssertionError);
});

test('source expiry: before boundary survives; at boundary and expired item fail', () => {
 const {item, options} = fixture();
 const offer = calculateBasketOffers(item, options).groupBuyOffer;
 const context = {...options, fixtureOnly: true};
 assert.ok(currentBasketOffer(offer, {...context, now: Date.parse(offer.expiresAt) - 1}));
 assert.equal(currentBasketOffer(offer, {...context, now: Date.parse(offer.expiresAt)}), null);
 assert.deepEqual(calculateBasketOffers({...item, expires_at: new Date(now).toISOString()}, options), {basketFiller: null, groupBuyOffer: null});
});

test('large invalid catalog: a valid filler after rejected records still survives', () => {
 const {item, filler, options} = fixture();
 const rejected = Array.from({length: 1000}, (_, i) => ({...filler, id: `bad-${i}`, stock: 0}));
 const result = calculateBasketOffers(item, {...options, records: [...rejected, filler]});
 assert.equal(result.basketFiller.filler.id, filler.id);
 assert.equal(result.basketFiller.netOutOfPocket, 74000);
 assert.equal(result.groupBuyOffer.netOutOfPocket, 128000);
});
