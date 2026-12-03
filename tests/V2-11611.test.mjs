import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {decide, DECISION_LABELS, validatePriceHonesty} from '../lib/decide.mjs';
import {buildSaleCalendar} from '../lib/sale-calendar.mjs';
import {validateSnapshot, schemaErrors} from '../lib/site-snapshot.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000, DAY = 24 * HOUR;
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11611/snapshot-yn04.json', import.meta.url), 'utf8'));
const NOW = Date.parse(fixture.now);

function makeLinks(records, now) {
 const checkedAt = new Date(now - HOUR).toISOString();
 return records.map((row, idx) => {
  const finalUrl = `${row.product_url}?af_siteid=7056405346456083290`;
  return {
   platform: row.platform,
   goPath: `/go/snapshot-TESTONLY-yn04-${idx + 1}`,
   destination_url: row.product_url,
   aff_link: row.aff_link,
   status: 'verified',
   fixtureOnly: true,
   redirect_report: {
    schema: 'jayt-redirect-evidence-v1',
    mode: 'FIXTURE',
    fixtureOnly: true,
    channel: row.platform,
    checked_at: checkedAt,
    results: [{
     source_url: row.product_url,
     start_url: row.aff_link,
     final_url: finalUrl,
     status: 'PASS',
     http_status: 200,
     steps: [
      {url: row.aff_link, status: 302, location: finalUrl},
      {url: finalUrl, status: 200, location: null}
     ]
    }]
   }
  };
 });
}

function makeSaleCalendar(events, now) {
 return buildSaleCalendar({
  fixtureOnly: true,
  events: events.map(({id, platform, event, title}) => ({id, platform, event, title})),
  editorial: events.map(({platform, event, start, end, source_url, verified_at}) => ({
   platform, event, start, end, source_url, verified_at, fixtureOnly: true
  }))
 }, {now});
}

function buildFixtureInput({withHistory = true, withSaleCalendar = true, topLevelObservations = false} = {}) {
 const records = structuredClone(fixture.records);
 const obs = withHistory ? structuredClone(fixture.priceObservations) : [];
 const input = {
  fixtureOnly: true,
  catalog: {
   fixtureOnly: true,
   records,
   ...(topLevelObservations ? {} : {priceObservations: obs})
  },
  ...(topLevelObservations ? {priceObservations: obs} : {}),
  links: makeLinks(records, NOW),
  ...(withSaleCalendar ? {saleCalendar: makeSaleCalendar(fixture.saleEvents, NOW)} : {})
 };
 return input;
}

test('V2-11611 YN-04 (ca dương): fixture snapshot nối lịch sử giá + lịch sale xuất >= 1 deal trang chủ có Nên đợi / Khoan mua, qua schema và giữ nguyên trường cũ', () => {
 const input = buildFixtureInput({withHistory: true, withSaleCalendar: true});
 const snapshot = buildSnapshot(input, {now: NOW, allowFixtures: true});

 const gate = validateSnapshot(snapshot, schema, {now: NOW, links: input.links, allowFixtures: true});
 assert.equal(gate.status, 'PASS', `validateSnapshot lỗi: ${gate.errors.join(',')}`);
 assert.deepEqual(schemaErrors(snapshot, schema), []);

 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 assert.ok(deals.length >= 4, 'mọi deal hợp lệ trong fixture đều lên kệ deals');

 const waitDeals = deals.filter(item => item.decision_label === 'Nên đợi' || /Khoan mua/iu.test(item.decision?.reason ?? ''));
 assert.ok(waitDeals.length >= 3, `kỳ vọng >= 3 deal Nên đợi/Khoan mua, thực tế ${waitDeals.length}`);

 // 1) Shopee Tier B (declaredSalePct 12% < 15%) + sale 12.12 trong 72h -> WAIT_FOR_SALE (Khoan mua)
 const shopeeTierB = deals.find(item => item.id === 'shopee:TESTONLY-yn04-shopee-tierb');
 assert.ok(shopeeTierB);
 assert.equal(shopeeTierB.deal_tier, 'B');
 assert.equal(shopeeTierB.sale_pct_declared, 12);
 assert.equal(shopeeTierB.decision.code, 'WAIT_FOR_SALE');
 assert.equal(shopeeTierB.decision.label, 'Nên đợi');
 assert.equal(shopeeTierB.decision_label, 'Nên đợi');
 assert.match(shopeeTierB.decision.reason, /Khoan mua hôm nay · Đợi 0h 12\.12/);
 assert.equal(copyGate(shopeeTierB.decision.reason), true);

 // 2) Lazada có price_original (giảm 12.5% < 15%) + sale 12.12 trong 72h -> WAIT_FOR_SALE (Khoan mua)
 const lazadaStrike = deals.find(item => item.id === 'lazada:TESTONLY-yn04-lazada-strike');
 assert.ok(lazadaStrike);
 assert.equal(lazadaStrike.price_original, 200000);
 assert.equal(lazadaStrike.decision.code, 'WAIT_FOR_SALE');
 assert.equal(lazadaStrike.decision_label, 'Nên đợi');
 assert.match(lazadaStrike.decision.reason, /Khoan mua hôm nay · Đợi 0h 12\.12/);

 // 3) Tiki có lịch sử giá 4 ngày (giá 170k > đáy 30d 150k, giảm 15% < 20%, không mã) -> ABOVE_OBSERVED_30_DAY_LOW (Nên đợi)
 const tikiHistory = deals.find(item => item.id === 'tiki:TESTONLY-yn04-tiki-history');
 assert.ok(tikiHistory);
 assert.equal(tikiHistory.price_original, 200000);
 assert.equal(tikiHistory.decision.code, 'ABOVE_OBSERVED_30_DAY_LOW');
 assert.equal(tikiHistory.decision.label, 'Nên đợi');
 assert.equal(tikiHistory.decision_label, 'Nên đợi');
 assert.equal(tikiHistory.decision.low30d, 150000);

 // 4) Đối chứng: CellphoneS đang ở đúng đáy 30 ngày -> Nên mua (không gán Nên đợi bừa)
 const cpsLow = deals.find(item => item.id === 'cellphones:TESTONLY-yn04-cps-low');
 assert.ok(cpsLow);
 assert.equal(cpsLow.decision.code, 'AT_OBSERVED_30_DAY_LOW');
 assert.equal(cpsLow.decision_label, 'Nên mua');
 assert.equal(cpsLow.price_original, 200000);
});

test('V2-11611 YN-04 (ca âm): thiếu lịch sử giá và thiếu lịch sale -> không bịa nhãn Nên đợi/Khoan mua', () => {
 const input = buildFixtureInput({withHistory: false, withSaleCalendar: false});
 const snapshot = buildSnapshot(input, {now: NOW, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now: NOW, links: input.links, allowFixtures: true}).status, 'PASS');

 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 assert.ok(deals.length >= 1);
 const waitDeals = deals.filter(item => item.decision_label === 'Nên đợi' || item.decision?.code === 'WAIT_FOR_SALE');
 assert.equal(waitDeals.length, 0);
 for (const item of deals) {
  assert.equal(item.decision.code, 'MORE_OBSERVATIONS_REQUIRED');
  assert.equal(item.decision_label, 'Chưa đủ căn cứ');
 }
});

test('V2-11611 decide Tier B (ca biên): declaredSalePct 14% trong 72h -> WAIT_FOR_SALE; 15% hoặc ngoài 72h hoặc thiếu nguồn -> không WAIT_FOR_SALE', () => {
 const saleCalendar = makeSaleCalendar(fixture.saleEvents, NOW);
 const base = structuredClone(fixture.records[0]);

 // Biên 14% -> WAIT_FOR_SALE
 const d14 = decide({...base, declaredSalePct: 14}, {now: NOW, saleCalendar});
 assert.equal(d14.code, 'WAIT_FOR_SALE');
 assert.equal(d14.label, 'Nên đợi');
 assert.match(d14.reason, /Khoan mua hôm nay/);
 assert.equal(validatePriceHonesty({
  price: base.observedPrice,
  strikePrice: null,
  listingPrice: null,
  declaredSalePct: 14,
  decision: d14
 }), true);

 // Biên 15% -> không WAIT_FOR_SALE
 const d15 = decide({...base, declaredSalePct: 15}, {now: NOW, saleCalendar});
 assert.notEqual(d15.code, 'WAIT_FOR_SALE');

 // Biên <10% (ngoài ngưỡng declaredPercentSale) -> không WAIT_FOR_SALE
 const d9 = decide({...base, declaredSalePct: 9}, {now: NOW, saleCalendar});
 assert.notEqual(d9.code, 'WAIT_FOR_SALE');

 // Biên quá hạn 72h+1ms trước sale -> không WAIT_FOR_SALE
 const saleStart = Date.parse(fixture.saleEvents[0].start);
 const tooEarly = saleStart - 72 * HOUR - 1;
 const earlyRecord = {...base, observed_at: new Date(tooEarly - HOUR).toISOString(), observedAt: new Date(tooEarly - HOUR).toISOString()};
 assert.notEqual(decide(earlyRecord, {now: tooEarly, saleCalendar: makeSaleCalendar(fixture.saleEvents, tooEarly)}).code, 'WAIT_FOR_SALE');

 // Biên fixtureOnly: false không nhận lịch sale fixtureOnly: true
 assert.notEqual(decide({...base, fixtureOnly: false}, {now: NOW, saleCalendar}).code, 'WAIT_FOR_SALE');

 // Test bắt được lỗi khi làm hỏng dữ liệu: validatePriceHonesty từ chối declaredSalePct >= 15 với WAIT_FOR_SALE
 assert.throws(() => validatePriceHonesty({
  price: base.observedPrice,
  strikePrice: null,
  listingPrice: null,
  declaredSalePct: 15,
  decision: d14
 }), /WAIT_FOR_SALE_EVIDENCE_INVALID/);
});

test('V2-11611 nối dây (ca biên): priceObservations ở gốc input vẫn nối tới kệ deals và quick-picks', () => {
 const input = buildFixtureInput({withHistory: true, withSaleCalendar: true, topLevelObservations: true});
 const snapshot = buildSnapshot(input, {now: NOW, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now: NOW, links: input.links, allowFixtures: true}).status, 'PASS');

 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 const tiki = deals.find(item => item.id === 'tiki:TESTONLY-yn04-tiki-history');
 assert.equal(tiki.decision.code, 'ABOVE_OBSERVED_30_DAY_LOW');
 assert.equal(tiki.decision_label, 'Nên đợi');

 // Cố ý làm sai decision_label ở đầu ra -> validateSnapshot bắt được lỗi
 const broken = structuredClone(snapshot);
 const brokenTiki = broken.shelves.find(s => s.id === 'deals').items.find(item => item.id === 'tiki:TESTONLY-yn04-tiki-history');
 brokenTiki.decision_label = DECISION_LABELS.find(l => l !== brokenTiki.decision.label);
 const brokenGate = validateSnapshot(broken, schema, {now: NOW, links: input.links, allowFixtures: true});
 assert.equal(brokenGate.status, 'FAIL');
 assert.ok(brokenGate.errors.includes('DECISION_LABEL_INVALID'));
});

test('V2-11611 snapshotInputs: truyền đồng hồ now vào readFeedPriceHistory khi đọc lịch sử giá từ đĩa', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-v2-11611-'));
 try {
  const histDir = join(dir, 'state', 'price-history');
  await mkdir(histDir, {recursive: true});
  const obsNow = Date.parse('2026-10-15T03:00:00.000Z');
  const record = {
   id: 'tiki:99001',
   name: 'Sạc dự phòng 10000mAh',
   platform: 'tiki',
   variant_key: 'v1',
   observed_at: new Date(obsNow - HOUR).toISOString(),
   observedPrice: 170000,
   listingPrice: 200000,
   product_url: 'https://tiki.vn/sac-du-phong-99001',
   aff_link: 'https://go.isclix.com/deep_link/TESTONLY/tiki?url=https%3A%2F%2Ftiki.vn%2Fsac-du-phong-99001',
   priceSource: {provider: 'ACCESSTRADE_DATAFEED', source_kind: 'ACCESSTRADE_DATAFEED', source_url: 'https://tiki.vn/sac-du-phong-99001', observed_at: new Date(obsNow - HOUR).toISOString()}
  };
  await writeFile(join(dir, 'preview-commerce-catalog.json'), JSON.stringify({records: [record]}));
  const points = [4, 3, 2, 1].map((d, idx) => ({
   item_id: 'tiki:99001',
   platform: 'tiki',
   variant_key: 'v1',
   price_vnd: idx === 0 ? 150000 : 165000,
   listing_price_vnd: 200000,
   observed_at: new Date(obsNow - d * DAY).toISOString(),
   source_kind: 'ACCESSTRADE_DATAFEED',
   source_url: 'https://tiki.vn/sac-du-phong-99001',
   source: 'https://tiki.vn/sac-du-phong-99001',
   fixtureOnly: false
  }));
  await writeFile(join(histDir, 'tiki.jsonl'), points.map(p => JSON.stringify(p)).join('\n') + '\n');

  const loaded = await snapshotInputs({root: dir, now: obsNow, tolerateSourceErrors: true});
  assert.equal(loaded.catalog.priceObservations.length, 4);
  const decision = decide(record, {now: obsNow, priceObservations: loaded.catalog.priceObservations});
  assert.equal(decision.code, 'ABOVE_OBSERVED_30_DAY_LOW');
  assert.equal(decision.label, 'Nên đợi');
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});

test('V2-11611 biên tải: lô nhiều deal lẫn bản ghi thiếu nguồn/hết hạn vẫn giữ nguyên tỷ lệ Nên đợi đúng ngưỡng', () => {
 const base = buildFixtureInput({withHistory: true, withSaleCalendar: true});
 const extraBad = Array.from({length: 10}, (_, i) => ({
  ...structuredClone(fixture.records[0]),
  id: `TESTONLY-yn04-expired-${i}`,
  expires_at: new Date(NOW - HOUR).toISOString(),
  product_url: `https://shopee.vn/fixture-only-expired-${i}`,
  source_url: `https://shopee.vn/fixture-only-expired-${i}`
 }));
 base.catalog.records.push(...extraBad);
 const snapshot = buildSnapshot(base, {now: NOW, allowFixtures: true});
 assert.equal(validateSnapshot(snapshot, schema, {now: NOW, links: base.links, allowFixtures: true}).status, 'PASS');
 const deals = snapshot.shelves.find(s => s.id === 'deals').items;
 assert.equal(deals.filter(item => item.id.includes('expired-')).length, 0);
 const waitCount = deals.filter(item => item.decision_label === 'Nên đợi').length;
 assert.ok(waitCount >= 3 && waitCount < deals.length, `số Nên đợi hợp lý: ${waitCount}/${deals.length}`);
});
