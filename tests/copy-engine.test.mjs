import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {sampleWallet} from '../fixtures/final-price.sample.mjs';
import {buildSaleCalendar} from '../lib/sale-calendar.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy, copyVariant, situations, prepareCopyVariants, geminiRewrite} from '../scripts/copy-engine.mjs';
import {LEAD_BANK, TIP_BANK, renderCopy, COPY_BANK_STATS} from '../lib/copy-bank.mjs';
import {copyGate, honestyGate, validateCopy, copyDeadline} from '../lib/copy-gate.mjs';
import {validateSnapshot, currentSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const HOUR = 3600000, iso = value => new Date(value).toISOString();
async function fixture() {
 const input = await snapshotSample();
 for (const coupon of input.feeds.coupons.records) {
  delete coupon.product_url;
  Object.assign(coupon, {validation: 'PUBLISHED', scope: 'toan_san', not_before: iso(now - 2 * HOUR),
   stop_display_at: iso(now + HOUR), classification: {kind: 'AMOUNT', discount_value: 20000, discount_percentage: null,
    max_value: null, minimum_spend: 0, all_categories: true, new_customer_only: false}});
 }
 return input;
}
const build = input => buildSnapshot(input, {now, allowFixtures: true});

test('80 reviewed templates: every situation rotates through five distinct days', () => {
 assert.deepEqual(COPY_BANK_STATS, {leadSituations: 11, leadTemplates: 55, tipSituations: 5, tipTemplates: 25});
 for (const [group, bank] of Object.entries({...Object.fromEntries(Object.entries(LEAD_BANK).map(([k, v]) => ['lead:' + k, v])), ...TIP_BANK})) {
  assert.equal(bank.length, 5);
  const texts = Array.from({length: 5}, (_, i) => bank[copyVariant(now + i * 86400000, group)]);
  assert.equal(new Set(texts).size, 5, group);
 }
 const at = hour => Date.parse(`2026-11-09T${String(hour).padStart(2, '0')}:00:00+07:00`);
 for (const [hour, context] of [[0, 'lateNight'], [5, 'morning'], [11, 'noon'], [14, 'afternoon'], [18, 'evening'], [22, 'lateNight']]) {
  assert.equal(situations(at(hour))[0], context);
 }
 assert.equal(situations(now)[1], 'weekend');
 assert.equal(situations(at(12))[1], 'weekday');
 assert.notEqual(copyVariant(Date.parse('2026-11-09T16:59:00Z'), 'day'), copyVariant(Date.parse('2026-11-09T17:00:00Z'), 'day'));
});

test('snapshot produces sourced 100/300/500K tips with exact item savings and no bare URLs', async () => {
 const snapshot = build(await fixture()), tips = snapshot.copy.tips.filter(tip => tip.template === 'basket');
 assert.ok(tips.length >= 3);
 for (const amount of [100000, 300000, 500000]) {
  const tip = tips.find(tip => tip.id === 'basket:shopee:' + amount);
  assert.ok(tip);
  assert.equal(tip.values.remaining, new Intl.NumberFormat('vi-VN').format(amount - 20000) + 'đ');
  assert.match(tip.text, /chưa gồm phí vận chuyển/);
  assert.ok(tip.sources.every(source => source.goPath.startsWith('/go/snapshot-') && source.checkedAt && source.label));
 }
 assert.ok(snapshot.copy.tips.some(tip => tip.template === 'deal'));
 assert.ok(Object.keys(snapshot.copy.blockLeads).length);
 assert.doesNotMatch(JSON.stringify(snapshot.copy), /https?:\/\//);
 assert.equal(validateCopy(snapshot.copy, {snapshot, links: (await fixture()).links, now}), true);
});

test('missing, expired, future, prior-day or unverified data produces no public copy', async () => {
 assert.deepEqual(buildSnapshot({}, {now}).copy, {tips: [], blockLeads: {}, generatedAt: iso(now)});
 const input = await fixture();
 input.links = [];
 assert.deepEqual(build(input).copy, {tips: [], blockLeads: {}, generatedAt: iso(now)});
 for (const patch of [{classification: null}, {not_before: iso(now + HOUR)}, {expires_at: iso(now)},
  {classification: {kind: 'AMOUNT'}}, {payment_method: 'UNKNOWN'}, {scope: 'shop'}, {item_id: 'OTHER'}]) {
  const changed = await fixture();
  changed.feeds.coupons.records = changed.feeds.coupons.records.map(row => ({...row, ...patch}));
  assert.equal(build(changed).copy.tips.filter(tip => tip.template === 'basket').length, 0);
 }
 const snapshot = build(await fixture());
 const tomorrow = now + 24 * HOUR;
 const next = generateCopy(await fixture(), {snapshot: {...snapshot, generatedAt: iso(tomorrow)}, now: tomorrow});
 assert.equal(next.tips.length, 0);
 assert.deepEqual(next.blockLeads, {});
});

test('shipping has a known cap/minimum and is never deducted from item price', async () => {
 const input = await fixture();
 for (const coupon of input.feeds.coupons.records) coupon.classification = {...coupon.classification, kind: 'FREESHIP', max_value: 15000, minimum_spend: 100000};
 const snapshot = build(input), tips = snapshot.copy.tips.filter(tip => tip.template === 'freeship');
 assert.ok(tips.length);
 assert.ok(tips.every(tip => tip.values.cap === '15.000đ' && tip.values.minimum === '100.000đ'));
 assert.equal(snapshot.copy.tips.filter(tip => tip.template === 'basket').length, 0);
 for (const coupon of input.feeds.coupons.records) coupon.classification.max_value = null, coupon.classification.discount_value = null;
 assert.equal(build(input).copy.tips.filter(tip => tip.template === 'freeship').length, 0);
});

test('V2-255 stacks only a sourced coupon and explicitly compatible payment offer', async () => {
 const input = await fixture(), raw = input.catalog.records[0];
 raw.sourceWalletOffers = sampleWallet(raw, {observedAt: raw.observed_at, reviewUntil: iso(now + HOUR)},
  {starts_at: iso(now - HOUR), expires_at: iso(now + HOUR), paymentMethod: 'Ví thử nghiệm'});
 let stack = build(input).copy.tips.find(tip => tip.template === 'stack');
 assert.ok(stack);
 assert.equal(stack.values.saving, '30.000đ');
 assert.equal(stack.values.remaining, '70.000đ');
 for (let variant = 0; variant < TIP_BANK.stack.length; variant++) {
  input.copyVariants = {[stack.id]: variant};
  stack = build(input).copy.tips.find(tip => tip.template === 'stack');
  assert.equal(stack.values.title, raw.title ?? raw.name);
  assert.equal(stack.values.platform, 'Shopee');
  assert.ok(stack.text.includes(stack.values.title) && stack.text.includes('Shopee'));
  assert.equal(renderCopy('stack', variant, {...stack.values, title: ''}), null);
  assert.equal(renderCopy('stack', variant, {...stack.values, platform: ''}), null);
 }
 raw.sourceWalletOffers.offers[0].stackableWithCoupons = false;
 assert.equal(build(input).copy.tips.filter(tip => tip.template === 'stack').length, 0);
});

test('11.11, 12.12 and Tết require current verified campaign evidence and tracked source', async () => {
 for (const [event, context] of [['11.11', '11.11'], ['12.12', '12.12'], ['Tết', 'tet']]) {
  const input = await fixture(), seed = input.saleCalendar.records[0].evidence;
  input.saleCalendar = buildSaleCalendar({fixtureOnly: true,
   events: [{id: 'test-sale', platform: seed.platform, event, title: 'Lịch ' + event}],
   editorial: [{...seed, event, start: iso(now - HOUR), end: iso(now + HOUR)}]}, {now});
  const snapshot = build(input), sale = snapshot.copy.tips.find(tip => tip.template === 'sale');
  assert.ok(sale, event);
  assert.ok(Object.values(snapshot.copy.blockLeads).some(lead => lead.template === 'lead:' + context));
  input.saleCalendar.records[0].evidence.start = iso(now + HOUR);
  // The existing snapshot gate also rejects a forged verified calendar.
  assert.throws(() => build(input), /SALE_/);
 }
});

test('copy-gate excludes forbidden speech; honesty-gate rejects text, source and clock mutations', async () => {
 for (const value of ['Hoa hồng 5%', 'affiliate', 'HOA HONG', 'Chưa có nguồn', 'Thiếu dữ liệu', 'Không thể kiểm tra', 'Giá gốc 500K',
  'Chỉ còn 2 mã', 'Sắp hết', 'Đếm ngược', 'Rẻ nhất', 'Đảm bảo 100%', '<b>giảm</b>', 'https://shopee.vn', 'hoa\u200bhồng']) assert.equal(copyGate(value), false, value);
 const input = await fixture(), snapshot = build(input), entry = snapshot.copy.tips[0];
 assert.equal(honestyGate(entry, {snapshot, now}), true);
 for (const mutate of [tip => { tip.text += ' còn 1đ'; }, tip => { tip.sources[0].goPath = 'https://shopee.vn'; },
  tip => { tip.checkedAt = iso(now + HOUR); }, tip => { tip.expiresAt = iso(now + 4 * HOUR); },
  tip => { tip.sourceUrl = 'https://shopee.vn'; }, tip => { tip.sources[0].sourceUrl = 'https://shopee.vn'; },
  tip => { tip.sources = [null]; },
  tip => { tip.sources = []; }, tip => { tip.values.code = 'hoa hồng'; tip.text = renderCopy(tip.template, tip.variant, tip.values); }]) {
  const changed = structuredClone(entry); mutate(changed);
  assert.equal(honestyGate(changed, {snapshot, now}), false);
 }
 const poisoned = await fixture();
 for (const coupon of poisoned.feeds.coupons.records) coupon.code = 'hoa hồng';
 assert.equal(build(poisoned).copy.tips.filter(tip => tip.template === 'basket').length, 0);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('read-time strips expired copy and fixtures', async () => {
 const input = await fixture(), snapshot = build(input);
 let current = currentSnapshot({...snapshot, fixtureOnly: false}, {links: input.links, now: now + 3 * HOUR});
 assert.deepEqual(current.copy.tips, []);
 assert.deepEqual(current.copy.blockLeads, {});
 current = currentSnapshot(snapshot, {links: input.links, now});
 assert.deepEqual(current.copy.tips, []);
});

test('valid copy covers the two-hour feed interval and expires at source or context boundaries', async () => {
 const input = await fixture();
 for (const coupon of input.feeds.coupons.records) {
  coupon.expires_at = iso(now + 4 * HOUR);
  coupon.stop_display_at = coupon.expires_at;
 }
 const snapshot = build(input), later = now + 2 * HOUR + 17 * 60000;
 // Simulated host evidence stays in memory, as in the snapshot read-path fixtures.
 const links = input.links.map(link => ({...link, fixtureOnly: false,
  redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
 const current = currentSnapshot({...snapshot, fixtureOnly: false}, {links, now: later});
 assert.ok(current.copy.tips.some(tip => tip.template === 'basket'));
 assert.ok(Object.keys(current.copy.blockLeads).length);
 assert.ok(snapshot.copy.tips.every(tip => Date.parse(tip.expiresAt) <= now + 3 * HOUR));
 const tip = snapshot.copy.tips.find(tip => tip.template === 'basket');
 assert.equal(honestyGate({...tip, expiresAt: iso(now + 3 * HOUR + 1)}, {snapshot, now}), false);
 const at = local => Date.parse('2026-11-09T' + local + '+07:00');
 for (const [context, start, end] of [['morning', '10:17:00', '11:00:00'], ['noon', '13:17:00', '14:00:00'],
  ['afternoon', '17:17:00', '18:00:00'], ['evening', '21:17:00', '22:00:00'], ['lateNight', '04:17:00', '05:00:00'],
  ['lateNight', '23:17:00', '24:00:00'], ['weekday', '23:17:00', '24:00:00']]) {
  assert.equal(copyDeadline('lead:' + context, at(start)), at(end), context);
 }
 assert.equal(copyDeadline('basket', at('23:17:00')), at('24:00:00'));
});

test('delayed scans keep neutral leads across every clock boundary without reviving stale sources', async () => {
 for (const [start, context] of [['04:59:00', 'lateNight'], ['10:59:00', 'morning'], ['13:59:00', 'noon'],
  ['17:59:00', 'afternoon'], ['21:59:00', 'evening'], ['23:59:00', 'lateNight']]) {
  const generated = Date.parse('2026-11-07T' + start + '+07:00'), offset = generated - now;
  const input = JSON.parse(JSON.stringify(await fixture()), (_, value) => {
   if (typeof value !== 'string' || !/^2026-\d\d-\d\dT.*Z$/.test(value)) return value;
   const time = Date.parse(value);
   return iso(time + offset + (time === now + HOUR ? 3 * HOUR : 0));
  });
  const snapshot = buildSnapshot(input, {now: generated, allowFixtures: true});
  const links = input.links.map(link => ({...link, fixtureOnly: false,
   redirect_report: {...link.redirect_report, fixtureOnly: false, mode: 'HOST'}}));
  const live = {...snapshot, fixtureOnly: false}, original = snapshot.copy.blockLeads.deals;
  assert.equal(original.template, 'lead:' + context);
  const read = time => currentSnapshot(live, {links, now: time});
  const boundary = generated + 60000;
  assert.deepEqual(read(boundary - 1).copy.blockLeads.deals, original);
  for (const time of [boundary, boundary + 17 * 60000]) {
   const current = read(time), lead = current.copy.blockLeads.deals;
   assert.ok(lead, start);
   assert.equal(lead.template, 'lead:neutral');
   assert.deepEqual(lead.sources, original.sources);
   assert.equal(honestyGate(lead, {snapshot: current, links, now: time}), true);
   assert.equal(validateCopy(current.copy, {snapshot: current, links, now: time}), true);
  }
  assert.deepEqual(read(generated + 3 * HOUR).copy.blockLeads, {});
  assert.equal(currentSnapshot(live, {links: [], now: boundary}).copy.blockLeads.deals, undefined);
  const stale = structuredClone(live);
  stale.shelves.find(shelf => shelf.id === 'deals').items.forEach(item => { item.expiresAt = iso(boundary); });
  assert.equal(currentSnapshot(stale, {links, now: boundary}).copy.blockLeads.deals, undefined);
  const short = structuredClone(live), sourceEnd = boundary + 20 * 60000;
  short.shelves.find(shelf => shelf.id === 'deals').items.forEach(item => { item.expiresAt = iso(sourceEnd); });
  assert.equal(currentSnapshot(short, {links, now: boundary}).copy.blockLeads.deals.expiresAt, iso(sourceEnd));
  assert.equal(currentSnapshot(short, {links, now: sourceEnd}).copy.blockLeads.deals, undefined);
  const forged = structuredClone(live);
  forged.copy.blockLeads.deals.text += ' còn 1đ';
  assert.equal(currentSnapshot(forged, {links, now: boundary}).copy.blockLeads.deals, undefined);
 }
});

test('Gemini accepts new equivalent sentences, keeps factual slots and passes both publication gates', async () => {
 const input = await fixture(), snapshot = build(input), copy = snapshot.copy;
 const rewrite = async ({alternatives}) => alternatives[0].replaceAll('tại', 'ở').replaceAll('bớt', 'giảm');
 const prepared = await prepareCopyVariants(input, copy, {rewrite, apiKey: 'TEST_ONLY'});
 const result = build(prepared), tip = result.copy.tips.find(tip => tip.template === 'basket');
 assert.ok(!TIP_BANK.basket.some((_, variant) => renderCopy('basket', variant, tip.values) === tip.text));
 assert.equal(copyGate(tip.text), true);
 assert.equal(honestyGate(tip, {snapshot: result, links: input.links, now}), true);
 assert.equal(validateSnapshot(result, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(build(prepared).copy, result.copy, 'retained private input reproduces rewrites');
 for (const mutate of [text => text.replace('20.000đ', '90.000đ'), text => text.replace('TESTONLY', 'FAKECODE'),
  text => text.replace('Shopee', 'Lazada'), text => text.replace(', chưa gồm phí vận chuyển', ''),
  text => text + ' Miễn phí vận chuyển.', text => text + ' hết hạn 23:59', text => text + ' Hoa hồng cao']) {
  const changed = await prepareCopyVariants(input, copy, {apiKey: 'TEST_ONLY', rewrite: async ({alternatives}) => mutate(alternatives[0])});
  const rejected = build(changed).copy.tips.find(entry => entry.id === tip.id);
  const original = copy.tips.find(entry => entry.id === tip.id);
  assert.deepEqual(rejected, original);
 }
 const directory = await mkdtemp(join(process.cwd(), '.tmp-copy-engine-'));
 try {
  const published = await runBuildSnapshot({input, now, allowFixtures: true, rewrite, apiKey: 'TEST_ONLY',
   outputFile: join(directory, 'snapshot.json'), routesFile: join(directory, 'routes.json')});
  assert.deepEqual(published.copy, result.copy);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('Gemini transport is injected, authenticates via header and preserves gated variants', async () => {
 const input = await fixture(), copy = build(input).copy;
 let calls = 0;
 const rewrite = geminiRewrite(async (url, request) => {
  calls++;
  assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
  assert.equal(request.headers['x-goog-api-key'], 'TEST_ONLY');
  assert.equal(request.redirect, 'error');
  assert.ok(!url.includes('TEST_ONLY'));
  const prompt = JSON.parse(request.body).contents[0].parts[0].text;
  const alternatives = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
  return new Response(JSON.stringify({candidates: [{content: {parts: [{text: alternatives[0]}]}}]}));
 });
 assert.equal(await prepareCopyVariants(input, copy, {rewrite, apiKey: ''}), input);
 assert.equal(calls, 0);
 const prepared = await prepareCopyVariants(input, copy, {rewrite, apiKey: 'TEST_ONLY'});
 assert.ok(calls > 0);
 assert.ok(build(prepared).copy.tips.every(tip => tip.variant === 0));
 assert.equal(validateCopy(build(prepared).copy, {snapshot: build(prepared), links: input.links, now}), true);
 for (const transport of [async () => new Response('', {status: 429}),
  async () => new Response(JSON.stringify({candidates: [{content: {parts: [{text: 'Hoa hồng 100%'}]}}]})),
  async () => { throw Error('OFFLINE'); }]) {
  assert.deepEqual(await prepareCopyVariants(input, copy, {rewrite: geminiRewrite(transport), apiKey: 'TEST_ONLY'}), {...input, copyVariants: {}});
 }
});

test('optional Gemini adapter fails closed, preserves numbers, and needs a key', async () => {
 const input = await fixture(), copy = build(input).copy;
 let calls = 0;
 const rewrite = async ({alternatives}) => { calls++; return alternatives[0]; };
 assert.equal(await prepareCopyVariants(input, copy, {rewrite, apiKey: ''}), input);
 assert.equal(calls, 0);
 const prepared = await prepareCopyVariants(input, copy, {rewrite, apiKey: 'TEST_ONLY'});
 assert.ok(calls > 0);
 assert.ok(build(prepared).copy.tips.every(tip => tip.variant === 0));
 for (const rewrite of [async () => 'Hoa hồng cao', async () => 'Chỉ 1đ, hết hạn tối nay', async () => { throw Error('OFFLINE'); }]) {
  const changed = await prepareCopyVariants(input, copy, {rewrite, apiKey: 'TEST_ONLY'});
  assert.deepEqual(build(changed).copy, copy);
 }
});

test('feed workflow regenerates copy inside atomic snapshot and tests it before publication', async () => {
 const workflow = await readFile('.github/workflows/feed-jobs.yml', 'utf8');
 assert.match(workflow, /node --test tests\/copy-engine.test.mjs/);
 for (const file of ['scripts/feed-jobs.mjs', 'scripts/cloud-feed-jobs.mjs']) assert.match(await readFile(file, 'utf8'), /await runBuildSnapshot/);
 const directory = await mkdtemp(join(process.cwd(), '.tmp-copy-engine-'));
 try {
  const input = await fixture();
  const outputFile = join(directory, 'snapshot.json'), routesFile = join(directory, 'routes.json');
  await runBuildSnapshot({input, now, allowFixtures: true, outputFile, routesFile});
  const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
  const links = JSON.parse(await readFile(routesFile, 'utf8'));
  assert.equal(validateSnapshot(snapshot, schema, {now, links, allowFixtures: true}).status, 'PASS');
  assert.deepEqual(snapshot.copy, build(input).copy);
 } finally { await rm(directory, {recursive: true, force: true}); }
});

test('V2-319 copy bank data: reason-lines, hours-labels, and shelf empty/error states meet copy-gate and contract', async () => {
 const reasonLinesPath = join(process.cwd(), 'data/copy/reason-lines.json');
 const hoursLabelsPath = join(process.cwd(), 'data/copy/hours-labels.json');
 const emptyErrorPath = join(process.cwd(), 'data/copy/empty-error.json');

 const reasonData = JSON.parse(await readFile(reasonLinesPath, 'utf8'));
 const hoursData = JSON.parse(await readFile(hoursLabelsPath, 'utf8'));
 const emptyData = JSON.parse(await readFile(emptyErrorPath, 'utf8'));

 // (1) reason-lines: >= 30 mẫu, qua copy-gate, tiếng Việt có dấu, mỗi chỗ trống có trường khai báo, không từ cấm
 const templates = reasonData.templates ?? reasonData;
 assert.ok(Array.isArray(templates), 'reason-lines phải chứa mảng templates');
 assert.ok(templates.length >= 30, `Cần >= 30 mẫu reason-lines, hiện có ${templates.length}`);

 const forbiddenHardcoded = /\b(?:Shopee|Lazada|Tiki|TikTok(?:\s*Shop)?|CellphoneS)\b/i;

 for (const item of templates) {
  assert.ok(item.template && typeof item.template === 'string', 'Mỗi mục phải có template string');
  assert.ok(copyGate(item.template), `Template "${item.template}" phải qua copyGate`);
  assert.match(item.template, /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i, 'Phải có tiếng Việt có dấu');

  // Extract placeholders
  const placeholders = [...item.template.matchAll(/\{([^}]+)\}/g)].map(m => m[1]);
  assert.ok(Array.isArray(item.requiredFields) || Array.isArray(item.fields), 'Phải khai báo requiredFields/fields');
  const declared = item.requiredFields ?? item.fields;
  for (const p of placeholders) {
   assert.ok(declared.includes(p), `Chỗ trống {${p}} phải được khai báo trong fields của template "${item.template}"`);
  }

  // Check no hardcoded platforms outside placeholders
  const stripped = item.template.replace(/\{[^}]+\}/g, '');
  assert.ok(!forbiddenHardcoded.test(stripped), `Không được viết cứng tên sàn ngoài chỗ trống: "${item.template}"`);
 }

 // (2) hours-labels: >= 8 nhãn giờ, 3 khung giờ trong ngày, tiếng Việt có dấu, qua copyGate
 const labels = hoursData.labels ?? hoursData.rules ?? [];
 assert.ok(Array.isArray(labels), 'hours-labels phải chứa mảng labels');
 assert.ok(labels.length >= 8, `Cần >= 8 nhãn giờ, hiện có ${labels.length}`);

 for (const entry of labels) {
  const text = typeof entry === 'string' ? entry : entry.label ?? entry.template;
  assert.ok(text && typeof text === 'string', 'Nhãn giờ phải là chuỗi hợp lệ');
  assert.ok(copyGate(text), `Nhãn giờ "${text}" phải qua copyGate`);
  assert.match(text, /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i, 'Nhãn giờ phải có tiếng Việt có dấu');
  if (entry.example) {
   assert.ok(copyGate(entry.example), `Ví dụ nhãn giờ "${entry.example}" phải qua copyGate`);
  }
 }

 const periods = hoursData.timePeriods ?? hoursData.periods ?? [];
 const periodCount = Array.isArray(periods) ? periods.length : Object.keys(periods).length;
 assert.ok(periodCount >= 3, `Cần >= 3 khung giờ trong ngày, hiện có ${periodCount}`);

 // (3) empty-error: >= 14 câu cho từng kệ trong SHELVES, không từ kỹ thuật, không hoa hồng, không emoji, không tạo gấp giả
 const shelfKeys = Object.keys(SHELVES);
 assert.equal(shelfKeys.length, 14, 'Cần đủ 14 kệ trong SHELVES');

 const shelvesData = emptyData.shelves ?? emptyData;
 let stateCount = 0;
 for (const shelfId of shelfKeys) {
  const shelf = shelvesData[shelfId];
  assert.ok(shelf, `Thiếu cấu hình cho kệ "${shelfId}"`);
  assert.ok(shelf.empty && typeof shelf.empty === 'string', `Kệ "${shelfId}" thiếu câu empty`);
  assert.ok(shelf.error && typeof shelf.error === 'string', `Kệ "${shelfId}" thiếu câu error`);
  assert.ok(shelf.skeleton && typeof shelf.skeleton === 'string', `Kệ "${shelfId}" thiếu câu skeleton`);

  assert.ok(copyGate(shelf.empty), `Câu empty của kệ ${shelfId} phải qua copyGate: "${shelf.empty}"`);
  assert.ok(copyGate(shelf.error), `Câu error của kệ ${shelfId} phải qua copyGate: "${shelf.error}"`);
  assert.ok(copyGate(shelf.skeleton), `Câu skeleton của kệ ${shelfId} phải qua copyGate: "${shelf.skeleton}"`);

  for (const text of [shelf.empty, shelf.error, shelf.skeleton]) {
   stateCount++;
   assert.match(text, /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i, 'Phải có tiếng Việt có dấu');
   assert.ok(!forbiddenHardcoded.test(text), `Không viết cứng tên sàn cụ thể trong câu kệ ${shelfId}: "${text}"`);
   assert.ok(!/[^\x00-\x7F\p{L}\p{N}\p{P}\p{Z}]/u.test(text), `Không chứa emoji: "${text}"`);
  }
 }
 assert.ok(stateCount >= 14, `Cần >= 14 câu trạng thái, hiện có ${stateCount}`);
});
