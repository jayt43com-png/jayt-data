import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {buildDraft, escapeMarkdown, writeDraft} from '../scripts/telegram-draft.mjs';

const NOW = Date.parse('2026-11-02T18:00:00Z');
const iso = ms => new Date(ms).toISOString();
// Remove only URL targets, keeping Markdown syntax in the text budget.
const textLength = text => text.replace(/\]\(((?:\\.|[^)\\])*)\)/gu, ']()').length;
const withinLimits = text => {
 assert.ok(textLength(text) < 900, 'text excluding URLs must stay under 900');
 assert.ok(text.length < 4096, 'entire Markdown draft must stay under 4096');
};
// Synthetic offline commerce rows, never production deals or coupon claims.
const proof = id => ({platform:'Tiki', observedAt:iso(NOW - 3600000),
 sourceUrl:'https://tiki.vn/' + id,
 affiliateUrl:'https://go.isclix.com/deep_link/1?url=' + encodeURIComponent('https://tiki.vn/' + id)});
const product = (id, overrides = {}) => ({...proof(id), title:'Món ' + id, priceVnd:99000, ...overrides});
const code = (id, overrides = {}) => ({...proof(id), code:'MA' + id, discountValueVnd:10000,
 minSpendVnd:100000, expiresAt:iso(NOW + 3600000), ...overrides});
const snapshot = (items = [product(1), product(2), product(3)], coupons = [code(4), code(5)]) => ({
 schema:'jayt-studio-commerce-snapshot-v1', catalog:{items}, liveCoupons:coupons});

export async function testTelegramDraft() {
 const full = buildDraft(snapshot(), NOW);
 assert.equal((full.match(/\[Mở\]/g) || []).length, 5, full);
 withinLimits(full);
 assert.ok(full.includes('2026\\-11\\-03'), 'Vietnam calendar date');
 assert.ok(full.includes('hoa hồng từ liên kết tiếp thị'));
 assert.ok(full.includes('chờ duyệt') && full.includes('chưa gồm ship'));
 assert.ok(!full.includes('Chưa đủ'));
 for (const invalid of [undefined, null, 0, -1, '99000', NaN]) {
  assert.ok(!buildDraft(snapshot([product(1, {priceVnd:invalid})], []), NOW).includes('[Mở]'), 'missing/invalid price');
 }
 for (const overrides of [
  {observedAt:iso(NOW - 72 * 3600000 - 1)}, {observedAt:iso(NOW + 1)},
  {observedAt:'2026-11-02T17:00:00'}, {observedAt:'2026-02-30T17:00:00Z'},
  {sourceUpdatedAt:iso(NOW - 73 * 3600000)}, {sourceUpdatedAt:null},
  {expiresAt:iso(NOW)}, {expiresAt:'bad'}, {startsAt:iso(NOW + 1)},
  {affiliateUrl:'https://tiki.vn/1'}, {affiliateUrl:'http://go.isclix.com/deep_link/1'},
  {affiliateUrl:'https://user:pass@go.isclix.com/deep_link/1?url=https://tiki.vn/1'},
  {sourceUrl:'https://other.example/1'}, {active:false}
 ]) assert.ok(!buildDraft(snapshot([product(1, overrides)], []), NOW).includes('[Mở]'), JSON.stringify(overrides));
 assert.ok(buildDraft(snapshot([product(1, {observedAt:iso(NOW - 72 * 3600000)})], []), NOW).includes('[Mở]'), '72h boundary accepted');
 const expired = buildDraft(snapshot([], [code(4, {expiresAt:iso(NOW)})]), NOW);
 assert.ok(!expired.includes('MA4'));
 const unknown = buildDraft(snapshot([], [code(4, {expiresAt:undefined, expiryKnown:false})]), NOW);
 assert.ok(unknown.includes('MA4') && unknown.includes('hạn xem tại sàn'));
 assert.ok(!buildDraft(snapshot([], [code(4, {discountValueVnd:undefined})]), NOW).includes('[Mở]'));
 const empty = buildDraft(snapshot([], []), NOW);
 assert.ok(empty.includes('Chưa đủ 3 deal, 2 mã') && !empty.includes('[Mở]'));
 assert.equal((buildDraft(snapshot([product(1), product(1)], []), NOW).match(/\[Mở\]/g) || []).length, 1);
 const special = '*_[x](y)~`>#+-=|{}.!\\';
 const escaped = buildDraft(snapshot([product(1, {title:special})], []), NOW);
 assert.ok(escaped.includes(escapeMarkdown(special)));
 const cap = buildDraft(snapshot([], [code(4, {discountPercent:10})]), NOW);
 assert.ok(cap.includes('giảm 10%') && cap.includes('tối đa 10\\.000₫'));
 const shop = snapshot([], []);
 shop.shopeeShopCoupons = {items:[code(4)]};
 assert.ok(buildDraft(shop, NOW).includes('Chỉ áp cho shop này'));
 const long = snapshot(Array.from({length:50}, (_, i) => product(i, {title:'Tên rất dài '.repeat(100)})), [code(4), code(5)]);
 withinLimits(buildDraft(long, NOW));
 const crowded = buildDraft(snapshot(
  [1, 2, 3].map(id => product(id, {title:'*'.repeat(24), platform:'_'.repeat(24)})),
  [4, 5].map(id => code(id, {code:String(id) + '*'.repeat(39), platform:'_'.repeat(24), discountValueVnd:null, title:'*'.repeat(48)}))
 ), NOW);
 withinLimits(crowded);
 assert.ok(crowded.includes('Chưa đủ'), 'escaped provider text must obey its separate budget');
 const base = buildDraft(snapshot([product(1, proof('x'))], []), NOW);
 const atLimit = product(1, proof('x'.repeat(4095 - base.length + 1)));
 const bounded = buildDraft(snapshot([atLimit], []), NOW);
 assert.equal(bounded.length, 4095, 'accept full-post boundary without cutting URL');
 withinLimits(bounded);
 const oversized = product(1, proof('x'.repeat(4096 - base.length + 1)));
 const fallback = buildDraft(snapshot([oversized, product(2)], []), NOW);
 assert.ok(!fallback.includes(atLimit.affiliateUrl) && fallback.includes(product(2).affiliateUrl), 'skip oversized URL and retain next valid deal');
 withinLimits(fallback);
 const escapedUrl = buildDraft(snapshot([product(1, proof('x)y'))], []), NOW);
 assert.ok(escapedUrl.includes('x\\)y'), 'escape parentheses inside Markdown URL');
 withinLimits(escapedUrl);
 assert.throws(() => buildDraft({schema:'wrong', catalog:{items:[]}}, NOW), /schema/);
 assert.throws(() => buildDraft({liveDeals:[]}, NOW), /catalog/);
 const real = JSON.parse(await readFile(new URL('fixtures/commerce-sample.json', import.meta.url), 'utf8'));
 const realNow = Date.parse(real.asOf);
 const realDraft = buildDraft(real, realNow);
 withinLimits(realDraft);
 assert.ok(realDraft.length > 900 && realDraft.includes('490\\.000₫'), 'URL length is independent of text budget');
 assert.equal((realDraft.match(/\[Mở\]/g) || []).length, 5, 'real fixture must contain 3 deals and 2 coupons');
 for (const row of [...real.liveDeals, ...real.liveCoupons.slice(0, 2)]) assert.ok(realDraft.includes(row.affiliateUrl), 'preserve all five real affiliate URLs');
 assert.ok(realDraft.includes('Shopee Home Club') && realDraft.includes('hạn xem tại sàn'));
 assert.ok(!realDraft.includes('UGREEN'), 'historical catalog price must not become a current deal');
 assert.ok(!realDraft.includes('Chưa đủ'), 'real fixture has enough eligible rows within both budgets');
 for (const row of real.liveDeals) {
  const single = {...real, catalog:{items:[]}, liveDeals:[row], liveCoupons:[], shopeeShopCoupons:[]};
  assert.ok(buildDraft(single, realNow).includes(row.affiliateUrl), 'actual liveDeals price/link fields');
  single.liveDeals = [{...row, priceVnd:null}];
  assert.ok(!buildDraft(single, realNow).includes('[Mở]'), 'actual deal missing price');
 }
 for (const row of real.liveCoupons) {
  const single = {...real, catalog:{items:[]}, liveDeals:[], liveCoupons:[row], shopeeShopCoupons:[]};
  const text = buildDraft(single, realNow);
  assert.ok(text.includes(escapeMarkdown(row.code)) && text.includes(escapeMarkdown(row.title)));
  assert.ok(text.includes('hạn xem tại sàn') && text.includes(row.affiliateUrl));
  assert.ok(!text.includes('giảm '), 'source title does not invent a discount');
  single.liveCoupons = [{...row, expiresAt:iso(realNow)}];
  assert.ok(!buildDraft(single, realNow).includes('[Mở]'), 'explicit expiry still excludes unknown-expiry coupons');
  single.liveCoupons = [{...row, observedAt:iso(realNow - 73 * 3600000)}];
  assert.ok(!buildDraft(single, realNow).includes('[Mở]'), 'real coupons older than 72h');
 }
 for (const row of real.shopeeShopCoupons) {
  const text = buildDraft({...real, catalog:{items:[]}, liveDeals:[], liveCoupons:[], shopeeShopCoupons:[row]}, realNow);
  assert.ok(text.includes(escapeMarkdown(row.code)) && text.includes('Chỉ áp cho shop này'));
  assert.ok(text.includes('hạn xem tại sàn') && text.includes(row.affiliateUrl));
 }
 const directory = await mkdtemp(new URL('../.tmp-telegram-', import.meta.url));
 try {
  const input = directory + '/commerce.json';
  await writeFile(input, JSON.stringify(snapshot()));
  const outputDir = directory + '/drafts';
  const output = await writeDraft(input, {now:NOW, directory:outputDir});
  assert.ok(output.endsWith('2026-11-03.md'));
  assert.equal(await readFile(output, 'utf8'), full);
  await assert.rejects(writeDraft(input, {now:NOW, directory:outputDir}), /EEXIST/, 'preserve reviewed draft');
  assert.deepEqual(await readdir(outputDir), ['2026-11-03.md']);
  await writeFile(input, '{');
  await assert.rejects(writeDraft(input, {now:NOW, directory:outputDir}));
 } finally { await rm(directory, {recursive:true, force:true}); }
 const source = await readFile(new URL('../scripts/telegram-draft.mjs', import.meta.url), 'utf8');
 assert.ok(!/\bfetch\s*\(|process\.env|sendMessage|api\.telegram/.test(source), 'no sending, networking or environment credentials');
 console.log('PASS: Telegram draft offline, price/expiry/72h, few items, Markdown, affiliate, cap/shop scope, length and file output.');
}
