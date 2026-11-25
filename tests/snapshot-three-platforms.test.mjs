import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {copyGate} from '../lib/copy-gate.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const PUBLISHER_ID = '7056405346456083290';
const CAMPAIGNS = {
 tiki: '4348614231480407268',
 cellphones: '6259155740535091857',
 shopee: '4751584435713464237',
 lazada: '5087153089503673507',
 tiktokshop: '6648523843406889655'
};
const NOW = Date.parse('2026-11-25T06:00:00.000Z');
const OBSERVED_ISO = new Date(NOW - 2 * 3600000).toISOString();

function makeAffLink(platform, productUrl) {
 return `https://go.isclix.com/deep_link/${PUBLISHER_ID}/${CAMPAIGNS[platform]}?url=${encodeURIComponent(productUrl)}`;
}

function makeVerifiedRoute(platform, productUrl, affLink, extra = {}) {
 const finalUrl = platform === 'tiktokshop'
  ? `https://click.accesstrade.vn/adv.php?rk=${createHash('sha256').update(affLink).digest('hex').slice(0, 8)}`
  : `${productUrl}${productUrl.includes('?') ? '&' : '?'}af_siteid=${PUBLISHER_ID}`;
 return {
  platform,
  destination_url: productUrl,
  aff_link: affLink,
  status: 'verified',
  fixtureOnly: true,
  goPath: '/go/snapshot-' + createHash('sha256').update(affLink).digest('hex').slice(0, 24),
  redirect_report: {
   schema: 'jayt-redirect-evidence-v1',
   mode: 'FIXTURE',
   fixtureOnly: true,
   channel: platform,
   checked_at: OBSERVED_ISO,
   results: [{
    source_url: productUrl,
    start_url: affLink,
    final_url: finalUrl,
    ...(platform === 'tiktokshop' ? {destination_url: `${productUrl}&utm_source=accesstrade&aff_sid=AbCdEfGhIjKlMnOpQrSt12345`} : {}),
    status: 'PASS',
    http_status: 200,
    page_check: 'URL_REACHED',
    steps: platform === 'tiktokshop'
     ? [
       {url: affLink, status: 302, location: `https://go.isclix.com/deep_link/v2/1/${PUBLISHER_ID}?url=${encodeURIComponent(productUrl)}`},
       {url: `https://go.isclix.com/deep_link/v2/1/${PUBLISHER_ID}?url=${encodeURIComponent(productUrl)}`, status: 302, location: finalUrl},
       {url: finalUrl, status: 200, location: null}
      ]
     : [
       {url: affLink, status: 302, location: finalUrl},
       {url: finalUrl, status: 200, location: null}
      ]
   }]
  },
  ...extra
 };
}

const DISTINCT_NAMES = [
 'Bình giữ nhiệt thép không gỉ', 'Tai nghe bluetooth không dây', 'Chuột văn phòng yên tĩnh',
 'Bàn phím cơ nhỏ gọn', 'Sạc dự phòng dung lượng lớn', 'Cáp sạc nhanh bọc dù',
 'Đèn bàn học chống cận', 'Quạt tích điện để bàn', 'Ba lô chống nước công sở',
 'Hộp đựng thực phẩm thủy tinh', 'Máy xay sinh tố cầm tay', 'Bình đun siêu tốc inox',
 'Đồng hồ thông minh thể thao', 'Giá đỡ điện thoại hợp kim', 'Thảm tập yoga chống trượt',
 'Sách kỹ năng quản lý tài chính', 'Hộp cơm giữ nhiệt văn phòng', 'Ổ cắm điện nhiều cổng',
 'Máy lọc không khí mini', 'Gối cao su non công thái học', 'Ấm pha trà thủy tinh',
 'Chảo chống dính đáy từ', 'Kệ để màn hình gỗ thông', 'Túi đeo chéo vải canvas',
 'Sổ tay bìa da lịch lãm', 'Bút ký cao cấp ngòi mượt', 'Khay đựng tài liệu nhiều tầng',
 'Loa di động chống nước', 'Cân điện tử sức khỏe', 'Máy cạo râu lưỡi kép'
];
const distinctTitle = (platform, index) => `${DISTINCT_NAMES[(index - 1) % DISTINCT_NAMES.length]} mẫu ${platform} mã ${index}`;

function makeTierARecord(platform, index, {price = 40000, listing = 120000} = {}) {
 const domain = platform === 'tiki' ? 'tiki.vn' : 'cellphones.com.vn';
 const url = platform === 'tiki'
  ? `https://tiki.vn/san-pham-${index}-p${100000 + index}.html?spid=${200000 + index}`
  : `https://cellphones.com.vn/san-pham-${index}.html`;
 const aff = makeAffLink(platform, url);
 return {
  id: `${domain}:${index}`,
  domain,
  platform,
  merchant: platform,
  product_id: String(100000 + index),
  ...(platform === 'tiki' ? {spid: String(200000 + index)} : {}),
  name: distinctTitle(platform, index),
  price_vnd: price + index * 100,
  listing_price_vnd: listing,
  salePrice: price + index * 100,
  listingPrice: listing,
  observedPrice: price + index * 100,
  image: platform === 'tiki' ? `https://salt.tikicdn.com/ts/product/demo-${index}.jpg` : `https://cdn2.cellphones.com.vn/demo-${index}.jpg`,
  product_url: url,
  aff_link: aff,
  affiliate_url: aff,
  observed_at: OBSERVED_ISO,
  source_updated_at: OBSERVED_ISO,
  priceSource: {provider: 'TEST_API', source_url: url, observed_at: OBSERVED_ISO, source_updated_at: OBSERVED_ISO},
  discountEvidence: {basis: 'SAME_LISTING_SAME_OBSERVATION', sourceKind: 'TEST_API', sourceUrl: url, observedAt: OBSERVED_ISO, observedPrice: price + index * 100, listingPrice: listing},
  fixtureOnly: true
 };
}

function makeTierBRecord(platform, index, pct = 25) {
 const domain = platform === 'shopee' ? 'shopee.vn' : 'lazada.vn';
 const url = platform === 'shopee'
  ? `https://shopee.vn/product/12345/${900000 + index}`
  : `https://www.lazada.vn/products/pdp-i${800000 + index}-s100${index}.html`;
 const aff = makeAffLink(platform, url);
 return {
  id: `${platform}:${index}`,
  domain,
  platform,
  merchant: platform,
  product_id: String(800000 + index),
  name: distinctTitle(platform, index),
  price_vnd: 90000 + index * 2000,
  listing_price_vnd: null,
  declaredSalePct: pct,
  sale_pct_declared: pct,
  image: platform === 'shopee' ? `https://cf.shopee.vn/file/demo-${index}` : `https://filebroker-cdn.lazada.vn/kf/Sdemo${index}.jpg`,
  product_url: url,
  aff_link: aff,
  affiliate_url: aff,
  observed_at: OBSERVED_ISO,
  source_updated_at: OBSERVED_ISO,
  fixtureOnly: true
 };
}

function makeTikTokWatchRecord(index) {
 const id = String(1735314245388370000n + BigInt(index));
 const url = `https://shop.tiktok.com/view/product/${id}?region=VN&local=en`;
 const aff = makeAffLink('tiktokshop', url);
 return {
  id: `tiktokshop:${id}`,
  platform: 'tiktokshop',
  priceKind: 'LISTING',
  dealEligible: false,
  listing_tier: 'C',
  name: `Sản phẩm TikTok bậc C mẫu ${index}`,
  listingPrice: 55000 + index * 3000,
  units_sold: 40 + index * 5,
  product_url: url,
  aff_link: aff,
  image: `https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg/demo${index}.webp`,
  shop_name: `Shop TikTok ${index}`,
  checked_at: OBSERVED_ISO
 };
}

test('dương: 5 sàn vào snapshot -> Shopee>=10, Lazada>=5 nhãn Giảm X% theo sàn, TikTok>=8 có route, Top 8 đa sàn <=3/sàn, toàn kệ <=60%', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-snap-3p-'));
 try {
  const tikiRows = Array.from({length: 25}, (_, i) => makeTierARecord('tiki', i + 1, {price: 35000, listing: 180000}));
  const cellphonesRows = Array.from({length: 12}, (_, i) => makeTierARecord('cellphones', i + 1, {price: 150000, listing: 250000}));
  const shopeeRows = Array.from({length: 12}, (_, i) => makeTierBRecord('shopee', i + 1, 20 + (i % 4) * 5));
  const lazadaRows = Array.from({length: 6}, (_, i) => makeTierBRecord('lazada', i + 1, 15 + i * 5));
  const tiktokRows = Array.from({length: 10}, (_, i) => makeTikTokWatchRecord(i + 1));

  const catalogRecords = [...tikiRows, ...cellphonesRows, ...shopeeRows, ...lazadaRows];
  const links = [
   ...catalogRecords.map(r => makeVerifiedRoute(r.platform, r.product_url, r.aff_link)),
   ...tiktokRows.map(r => makeVerifiedRoute('tiktokshop', r.product_url, r.aff_link))
  ];
  const input = {
   fixtureOnly: true,
   catalog: {fixtureOnly: true, records: catalogRecords},
   tiktokWatch: {records: tiktokRows},
   links
  };

  const outputFile = join(dir, 'site-snapshot.json');
  const routesFile = join(dir, 'snapshot-routes.json');
  const snapshot = await runBuildSnapshot({input, root: dir, outputFile, routesFile, now: NOW, allowFixtures: true});
  const routes = JSON.parse(await readFile(routesFile, 'utf8'));

  assert.equal(validateSnapshot(snapshot, schema, {now: NOW, links, allowFixtures: true}).status, 'PASS');

  const dealItems = snapshot.shelves.find(s => s.id === 'deals').items;
  const shopeeDeals = dealItems.filter(i => i.platform === 'shopee');
  const lazadaDeals = dealItems.filter(i => i.platform === 'lazada');
  assert.ok(shopeeDeals.length >= 10, `Shopee deals cần >=10, thực tế ${shopeeDeals.length}`);
  assert.ok(lazadaDeals.length >= 5, `Lazada deals cần >=5, thực tế ${lazadaDeals.length}`);

  for (const item of [...shopeeDeals, ...lazadaDeals]) {
   assert.equal(item.deal_tier, 'B');
   assert.equal(item.evidence_label, `Giảm ${item.sale_pct_declared}% theo sàn`);
   assert.ok(copyGate(item.evidence_label));
   assert.equal(item.price_original, undefined);
   assert.equal(item.saving_vnd, undefined);
  }

  const top8 = dealItems.slice(0, 8);
  assert.equal(top8.length, 8);
  const top8Counts = new Map();
  for (const item of top8) top8Counts.set(item.platform, (top8Counts.get(item.platform) ?? 0) + 1);
  assert.ok(top8Counts.size >= 3, `8 thẻ đầu cần >=3 sàn, thực tế ${top8Counts.size}`);
  for (const [platform, count] of top8Counts.entries()) {
   assert.ok(count <= 3, `Top 8 sàn ${platform} có ${count} > 3 món`);
  }

  const wholeCounts = new Map();
  for (const item of dealItems) wholeCounts.set(item.platform, (wholeCounts.get(item.platform) ?? 0) + 1);
  for (const [platform, count] of wholeCounts.entries()) {
   assert.ok(count / dealItems.length <= 0.6, `Sàn ${platform} chiếm ${count}/${dealItems.length} > 60%`);
  }

  const tiktokOffers = (snapshot.listingOffers ?? []).filter(o => o.platform === 'tiktokshop');
  assert.ok(tiktokOffers.length >= 8, `listingOffers cần >=8 TikTok, thực tế ${tiktokOffers.length}`);
  const routeSet = new Set(routes.map(r => r.goPath));
  for (const offer of snapshot.listingOffers) {
   assert.ok(routeSet.has(offer.goPath), `Route thiếu goPath của listingOffers: ${offer.goPath}`);
  }
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});

test('âm: renderCopy evidence:declared từ chối thiếu pct, copyGate chặn từ cấm và hạng B sai % bị loại', () => {
 assert.equal(renderCopy('evidence:declared', 0, {}), null);
 assert.equal(renderCopy('evidence:declared', 0, {pct: '35'}), 'Giảm 35% theo sàn');
 assert.equal(copyGate('Giảm 35% theo sàn'), true);
 assert.equal(copyGate('Giảm 35% hoa hồng theo sàn'), false);

 const badPct = makeTierBRecord('lazada', 99, 65);
 const good = makeTierBRecord('lazada', 100, 25);
 const links = [badPct, good].map(r => makeVerifiedRoute(r.platform, r.product_url, r.aff_link));
 const snap = buildSnapshot({fixtureOnly: true, catalog: {fixtureOnly: true, records: [badPct, good]}, links}, {now: NOW, allowFixtures: true});
 const ids = snap.shelves.find(s => s.id === 'deals').items.map(i => i.id);
 assert.deepEqual(ids, ['lazada:lazada:100']);
});

test('biên: chỉ 1 sàn đơn lẻ giữ nguyên toàn bộ món không cắt ngưỡng 60%; toàn kệ đa sàn áp trần 60%', () => {
 const onlyTiki = Array.from({length: 10}, (_, i) => makeTierARecord('tiki', i + 1, {price: 120000, listing: 200000}));
 const singleSnap = buildSnapshot({
  fixtureOnly: true,
  catalog: {fixtureOnly: true, records: onlyTiki},
  links: onlyTiki.map(r => makeVerifiedRoute('tiki', r.product_url, r.aff_link))
 }, {now: NOW, allowFixtures: true});
 assert.equal(singleSnap.shelves.find(s => s.id === 'deals').items.length, 10);

 // Nhiều Tiki (<50k để vào affordable) + 5 món Shopee/Lazada -> Tiki bị giới hạn <= 60% toàn kệ và <= 3 trong Top 8
 const manyTiki = Array.from({length: 15}, (_, i) => makeTierARecord('tiki', i + 1, {price: 30000, listing: 180000}));
 const fewOthers = [
  makeTierBRecord('shopee', 1, 30), makeTierBRecord('shopee', 2, 35), makeTierBRecord('shopee', 3, 40),
  makeTierBRecord('lazada', 1, 25), makeTierBRecord('lazada', 2, 30)
 ];
 const mixedRows = [...manyTiki, ...fewOthers];
 const mixedSnap = buildSnapshot({
  fixtureOnly: true,
  catalog: {fixtureOnly: true, records: mixedRows},
  links: mixedRows.map(r => makeVerifiedRoute(r.platform, r.product_url, r.aff_link))
 }, {now: NOW, allowFixtures: true});
 const mixedDeals = mixedSnap.shelves.find(s => s.id === 'deals').items;
 const tikiCount = mixedDeals.filter(i => i.platform === 'tiki').length;
 assert.ok(tikiCount / mixedDeals.length <= 0.6, `Tiki phải <=60%, thực tế ${tikiCount}/${mixedDeals.length}`);
 const top8Tiki = mixedDeals.slice(0, 8).filter(i => i.platform === 'tiki').length;
 assert.ok(top8Tiki <= 3, `Top 8 Tiki phải <=3, thực tế ${top8Tiki}`);
});
