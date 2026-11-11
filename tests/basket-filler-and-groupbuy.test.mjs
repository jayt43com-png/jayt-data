import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {sampleCoupon} from '../fixtures/final-price.sample.mjs';
import {calculateBasketOffers, currentBasketOffer} from '../lib/basket-filler-and-groupbuy.mjs';
import {calculateFinalPrice} from '../lib/final-price.mjs';
import {packagePdp} from '../lib/pdp-packager.mjs';
import {collectFinalPrices} from '../scripts/final-price-job.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot, currentSnapshot} from '../lib/site-snapshot.mjs';
import {copyGate, honestyGate} from '../lib/copy-gate.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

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

// Independent VND oracles: gap bounds, exact thresholds, caps and integer rounding.
const cases = [
 [79000,25000,99000,30000,74000], [79000,20000,99000,30000,69000],
 [79000,19999,99000,30000,null], [79000,30000,99000,30000,null],
 [79000,30001,99000,30000,null], [79000,10000,84000,20000,69000],
 [79000,10000,83999,20000,null], [79000,100000,179000,110000,69000],
 [79000,100001,179001,120000,null], [79000,25000,79000,30000,null],
 [79000,25000,78000,30000,null], [79000,25000,99000,25001,78999],
 [79000,25000,99000,25000,null], [79000,25000,99000,24999,null],
 [79000,25000,99000,200000,null], [79000,25000,99000,0,null],
 [79000,25000,99000,-1,null], [79000,25000,99000,30000.5,null],
 [79000,25000,99000,30000,null,{max_value:20000}],
 [79000,25000,99000,30000,78000,{max_value:26000}],
 [79000,25000,99000,null,72800,{kind:'PERCENT',discount_percentage:30,max_value:50000}],
 [79000,25000,99000,null,78000,{kind:'PERCENT',discount_percentage:30,max_value:26000}],
 [79000,25001,99000,null,72801,{kind:'PERCENT',discount_percentage:30,max_value:50000}],
 [79000,25000,99000,null,null,{kind:'PERCENT',discount_percentage:30}],
 [79000,25000,99000,null,null,{kind:'PERCENT',discount_percentage:101,max_value:50000}],
 [79000,25000,99000,30000,null,{kind:'FREESHIP'}],
 [79000,25000,99000,30000,null,{kind:'COINS'}],
 [10000,5000,15000,6000,9000], [10000,5000,15000,5000,null],
 [10000,100000,110000,100001,9999]
];
assert.equal(cases.length, 30);
for (const [index, [price, extra, min, value, expected, classification]] of cases.entries()) test('basket math oracle ' + (index + 1), () => {
 const {item, options} = fixture(price, extra, min, value, classification);
 const before = structuredClone({item, options});
 const offer = calculateBasketOffers(item, options).basketFiller;
 assert.equal(offer?.netOutOfPocket ?? null, expected);
 if (offer) {
  assert.equal(offer.CHEAPER_THAN_BUYING_ONE, true);
  assert.equal(offer.subtotal - offer.couponDiscount, expected);
  assert.equal(offer.savingVsBuyingOne, price - expected);
  assert.ok(copyGate(offer.copy.text));
  assert.ok(honestyGate(offer.copy, {snapshot: offer.copyEvidence, now}));
  assert.match(offer.filler.goPath, /^\/go\//);
 }
 assert.deepEqual({item, options}, before);
});

test('group two exact split and higher tier, reviewed Zalo copy, no fictitious shipping', () => {
 const {item, coupon, options} = fixture(79001, 25000, 150000, 30001);
 const offer = calculateBasketOffers(item, options).groupBuyOffer;
 assert.equal(offer.kind, 'groupBuy2x'); assert.equal(offer.netOutOfPocket, 128001);
 assert.deepEqual(offer.shares, [64000,64001]);
 assert.equal(offer.shares.reduce((a,b) => a+b), offer.netOutOfPocket);
 assert.equal(offer.zaloText, offer.copy.text);
 assert.ok(copyGate(offer.zaloText, {goPaths: offer.copy.sources.map(source => source.goPath)}));
 assert.ok(offer.zaloText.includes(coupon.code));
 assert.ok(offer.zaloText.includes('https://jayt43.com' + offer.product.goPath));
 assert.ok(offer.zaloText.includes('https://jayt43.com' + offer.coupon.goPath));
 const share = new URL(offer.share.url);
 assert.equal(share.origin + share.pathname, 'https://zalo.me/share');
 assert.equal(share.searchParams.get('url'), 'https://jayt43.com' + offer.product.goPath);
 assert.equal(share.searchParams.get('text'), offer.zaloText);
 assert.match(offer.zaloText, /Đà Nẵng/); assert.match(offer.zaloText, /Chưa gồm phí vận chuyển/);
 assert.ok(honestyGate(offer.copy, {snapshot: offer.copyEvidence, now}));
 assert.match(offer.share.goPath, /^\/go\//);
 assert.ok(currentBasketOffer(offer, {...options, fixtureOnly:true}));
 options.coupons.push({...options.coupons[0], id:'lower', classification:{...options.coupons[0].classification, minimum_spend:0,discount_value:20000}});
 assert.equal(calculateBasketOffers(item, options).groupBuyOffer, null);
});

test('Zalo round-trips code punctuation and rejects changed links, code or share action', () => {
 const {item, coupon, options} = fixture();
 coupon.code = 'TESTONLY-ĐN&30+K';
 coupon.source_url = options.links[1].destination_url;
 coupon.affiliate_url = options.links[1].aff_link;
 const offer = calculateBasketOffers(item,options).groupBuyOffer;
 assert.notEqual(offer.product.goPath,offer.coupon.goPath);
 assert.ok(offer.zaloText.includes(coupon.code));
 assert.ok(offer.zaloText.includes('https://jayt43.com' + offer.coupon.goPath));
 assert.equal(new URL(offer.share.url).searchParams.get('text'),offer.zaloText);
 assert.equal(copyGate(offer.zaloText),false); // Link permission is scoped to evidenced group copy.
 for (const mutate of [row => { row.share.url = 'https://zalo.me/share?url=https://shopee.vn'; },
  row => { row.share.url += '&text=khac'; }, row => { delete row.share.url; },
  row => { row.coupon.code = 'OTHER'; }, row => { row.share.goPath = '/go/other'; },
  row => { row.zaloText += ' https://shopee.vn'; }, row => { row.copy.values.productUrl = 'https://jayt43.com/go/other'; },
  row => { row.copy.values.couponUrl += '?redirect=https://shopee.vn'; }]) {
  const changed = structuredClone(offer); mutate(changed);
  assert.equal(currentBasketOffer(changed,{...options,fixtureOnly:true}),null);
 }
 const changed = structuredClone(offer.copy);
 changed.text = changed.text.replace(offer.copy.values.productUrl,'https://jayt43.com/go/other');
 changed.values.productUrl = 'https://jayt43.com/go/other';
 assert.equal(honestyGate(changed,{snapshot:offer.copyEvidence,now}),false);
});

test('zero payable and unavailable quantities never become basket offers', () => {
 const free = fixture(79000, 25000, 99000, 200000);
 assert.deepEqual(calculateBasketOffers(free.item, free.options), {basketFiller:null, groupBuyOffer:null});
 for (const patch of [{stock:0.5}, {max_quantity:0}]) {
  const {item, filler, options} = fixture();
  assert.equal(calculateBasketOffers({...item,...patch},options).basketFiller,null);
  assert.equal(calculateBasketOffers(item,{...options,records:[{...filler,...patch}]}).basketFiller,null);
 }
 const {item, options} = fixture();
 options.coupons[0].max_quantity = 1;
 assert.equal(calculateBasketOffers(item,options).basketFiller,null);
 const offer = calculateBasketOffers(item,fixture().options).basketFiller;
 assert.equal(currentBasketOffer({...offer,netOutOfPocket:0,couponDiscount:offer.subtotal},options),null);
 assert.equal(currentBasketOffer({...offer,coupon:{...offer.coupon,scope:'shop'}},options),null);
});

test('shop-only terms are explicit in both gated suggestions', () => {
 const {item, options} = fixture();
 options.coupons[0] = {...options.coupons[0],scope:'shop',shop_id:item.shop_id};
 const offers = calculateBasketOffers(item,options);
 for (const offer of [offers.basketFiller,offers.groupBuyOffer]) {
  assert.ok(offer);
  assert.match(offer.copy.text,/Chỉ áp cho shop này/);
  assert.ok(copyGate(offer.copy.text, {goPaths: offer.copy.sources.map(source => source.goPath)}));
  assert.ok(honestyGate(offer.copy,{snapshot:offer.copyEvidence,now}));
 }
});

test('empty or sentinel shop identities cannot establish a shared shop', () => {
 for (const shop_id of ['', ' ', 0, '0', '000', null, undefined]) {
  const {item, filler, options} = fixture();
  item.shop_id = shop_id; filler.shop_id = shop_id;
  assert.equal(calculateBasketOffers(item, options).basketFiller, null, String(shop_id));
 }
 const {item, filler, options} = fixture();
 item.shop_id = 12345; filler.shop_id = '12345';
 assert.equal(calculateBasketOffers(item, options).basketFiller.netOutOfPocket, 74000);
});

test('cached offers must retain positive savings and an equal two-person split', () => {
 const {item, options} = fixture();
 const offers = calculateBasketOffers(item, options), currentOptions = {...options, fixtureOnly: true};
 for (const field of ['basketFiller', 'groupBuyOffer']) {
  const offer = offers[field];
  assert.ok(currentBasketOffer(offer, currentOptions));
  for (const baseline of [0, -1, 79000.5, 80000, '79000']) {
   assert.equal(currentBasketOffer({...offer, buyingOneAfterCoupon: baseline}, currentOptions), null);
  }
 }
 const group = offers.groupBuyOffer;
 for (const patch of [{buyingOne: 80000}, {buyingOneAfterCoupon: 60000}, {savingVsBuyingSeparately: 1}]) {
  assert.equal(currentBasketOffer({...group, ...patch}, currentOptions), null);
 }
 // Keep the displayed total and both copy amounts consistent: an unequal split
 // must still be rejected, rather than passing because only the sum is checked.
 const unequal = structuredClone(group);
 unequal.shares = [1, group.netOutOfPocket - 1];
 unequal.copy.values.first = '1đ';
 unequal.copy.values.second = new Intl.NumberFormat('vi-VN').format(unequal.shares[1]) + 'đ';
 unequal.copy.text = unequal.copy.text.replace(group.copy.values.first, unequal.copy.values.first)
  .replace(group.copy.values.second, unequal.copy.values.second);
 unequal.zaloText = unequal.share.text = unequal.copy.text;
 unequal.share.url = 'https://zalo.me/share?url=' + encodeURIComponent('https://jayt43.com' + unequal.product.goPath) +
  '&text=' + encodeURIComponent(unequal.copy.text);
 assert.ok(honestyGate(unequal.copy, {snapshot: unequal.copyEvidence, now}));
 assert.equal(currentBasketOffer(unequal, currentOptions), null);
 const snapshot = buildSnapshot({fixtureOnly: true, catalog: {records: options.records},
  feeds: {coupons: {records: options.coupons}}, links: options.links}, {now, allowFixtures: true});
 snapshot.groupBuyOffer['tiki:' + item.id] = unequal;
 assert.equal(validateSnapshot(snapshot, schema, {...currentOptions, allowFixtures: true}).status, 'FAIL');
});

test('equal-cost fillers have stable order independent of catalog input', () => {
 const {item,filler,options} = fixture();
 options.records.push({...filler,id:'aaa-filler'});
 assert.deepEqual(calculateBasketOffers(item,options),calculateBasketOffers(item,{...options,records:options.records.toReversed()}));
});

test('same shop/platform, essential category, source clocks, exact variants and final tracking required', () => {
 const patches = [{shop_id:'other'}, {shop_id:null}, {platform:'shopee'}, {category:'Điện thoại'},
  {observed_at:'2026-01-01T00:00:00Z'}, {observed_at:new Date(now+1).toISOString()},
  {expires_at:new Date(now).toISOString()}, {in_stock:false}, {priceKind:'VARIANT_RANGE'}, {fixtureOnly:false}];
 for (const patch of patches) {
  const {item, filler, options} = fixture(); options.records = [{...filler,...patch}];
  assert.equal(calculateBasketOffers(item, options).basketFiller, null, JSON.stringify(patch));
 }
 for (const patch of [{expires_at:new Date(now).toISOString()}, {scope:'shop',shop_id:'other'},
  {validation:'HELD'}, {item_id:'TESTONLY-main'}, {classification:{kind:'AMOUNT',discount_value:30000,minimum_spend:99000}},
  {classification:{kind:'AMOUNT',discount_value:30000,minimum_spend:99000,all_categories:true,new_customer_only:true}}]) {
  const {item,coupon,options} = fixture(); options.coupons = [{...coupon,...patch}];
  assert.equal(calculateBasketOffers(item,options).basketFiller,null);
 }
 const {item,options} = fixture();
 options.links[1].redirect_report.results[0].final_url = options.links[1].destination_url;
 assert.equal(calculateBasketOffers(item,options).basketFiller,null);
 assert.equal(calculateBasketOffers(item,{...options,links:[]}).groupBuyOffer,null);
});

test('at most two distinct fillers, stable ranking, no inferior baseline or quantity', () => {
 const {item, filler, options} = fixture();
 options.records.push({...filler}, {...filler,id:'other',observedPrice:26000}, {...filler,id:'third',observedPrice:27000});
 const result = calculateBasketOffers(item,options);
 assert.deepEqual(result.basketFiller.fillerCandidates.map(row=>row.filler.id), ['TESTONLY-filler','other']);
 assert.deepEqual(result, calculateBasketOffers(item,{...options,records:options.records.toReversed()}));
 assert.equal(calculateBasketOffers(item,{...options,singleFinalPrice:70000}).basketFiller,null);
 assert.equal(calculateBasketOffers({...item,max_quantity:1},options).groupBuyOffer,null);
});

test('final-price, PDP and final-price job expose both offers from local registry', () => {
 const {item,options} = fixture();
 assert.equal(calculateFinalPrice(item,options).basketFiller.netOutOfPocket,74000);
 const payload = JSON.parse(packagePdp(item,options).pdp_payload_json);
 assert.equal(payload.basketFiller.netOutOfPocket,74000);
 assert.equal(new URL(payload.groupBuyOffer.share.url).searchParams.get('text'),payload.groupBuyOffer.zaloText);
 const result = collectFinalPrices({records:options.records,coupons:options.coupons,links:options.links,fixtureOnly:true},{now});
 assert.equal(JSON.parse(result.records.find(row=>row.id===item.id).pdp_payload_json).basketFiller.netOutOfPocket,74000);
});

test('snapshot publishes gated offers; expiry and withdrawn affiliate evidence remove them', () => {
 const {item,options} = fixture();
 const input = {fixtureOnly:true,catalog:{records:options.records},feeds:{coupons:{records:options.coupons}},links:options.links};
 const snapshot = buildSnapshot(input,{now,allowFixtures:true}), id = 'tiki:'+item.id;
 assert.equal(snapshot.basketFiller[id].netOutOfPocket,74000); assert.ok(snapshot.groupBuyOffer[id]);
 assert.deepEqual(snapshot.groupBuyOffer[id],JSON.parse(packagePdp(item,options).pdp_payload_json).groupBuyOffer);
 assert.equal(validateSnapshot(snapshot,schema,{now,links:options.links,allowFixtures:true}).status,'PASS');
 assert.equal(currentBasketOffer(snapshot.basketFiller[id],{now:now+3600000,links:options.links,fixtureOnly:true}),null);
 assert.equal(currentBasketOffer(snapshot.basketFiller[id],{now,links:[],fixtureOnly:true}),null);
 assert.equal(currentSnapshot(snapshot,{now,links:options.links}).basketFiller[id],null);
 const tampered = structuredClone(snapshot); tampered.basketFiller[id].copy.text += ' Rẻ nhất!';
 assert.equal(validateSnapshot(tampered,schema,{now,links:options.links,allowFixtures:true}).status,'FAIL');
 const wrongMath = structuredClone(snapshot); wrongMath.basketFiller[id].netOutOfPocket--;
 assert.equal(validateSnapshot(wrongMath,schema,{now,links:options.links,allowFixtures:true}).status,'FAIL');
});

test('artifact keeps affiliate routes used only by basket evidence', async () => {
 const {item, options} = fixture(), dir = await mkdtemp(new URL('./.basket-test-', import.meta.url));
 try {
  const routesFile = join(dir,'routes.json');
  const snapshot = await runBuildSnapshot({input:{fixtureOnly:true,catalog:{records:options.records},
   feeds:{coupons:{records:options.coupons}},links:options.links}, now, allowFixtures:true,
    root:dir,outputFile:join(dir,'snapshot.json'),routesFile});
  const routes = JSON.parse(await readFile(routesFile,'utf8'));
  const offer = snapshot.basketFiller['tiki:'+item.id];
  assert.ok(offer.copy.sources.every(source=>routes.some(route=>route.goPath===source.goPath)));
  assert.equal(validateSnapshot(snapshot,schema,{now,links:routes,allowFixtures:true}).status,'PASS');
 } finally { await rm(dir,{recursive:true,force:true}); }
});


test('snapshot excludes quarantined basket and group coupons, including a replacement id for the same code', () => {
 const {item, options} = fixture();
 for (const id of [options.coupons[0].id, 'replacement-id']) {
  const coupon = {...options.coupons[0], id};
  const input = {fixtureOnly:true, catalog:{records:[{...item,suggestedCoupons:[coupon]},options.records[1]],coupons:[coupon]},
   feeds:{coupons:{records:options.coupons}},links:options.links,
   couponRechecks:{recheckQueue:[{...options.coupons[0],reason:'COMMUNITY_REPORT_DEAD',last_report_at:new Date(now-1000).toISOString()}]}};
  const snapshot = buildSnapshot(input,{now,allowFixtures:true});
  assert.equal(snapshot.basketFiller['tiki:'+item.id],null);
  assert.equal(snapshot.groupBuyOffer['tiki:'+item.id],null);
 }
});
