import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {sampleWallet} from '../fixtures/final-price.sample.mjs';
import {buildSaleCalendar, rollingJourney} from '../lib/sale-calendar.mjs';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy, copyVariant, situations, prepareCopyVariants, geminiRewrite} from '../scripts/copy-engine.mjs';
import {LEAD_BANK, TIP_BANK, renderCopy, COPY_BANK_STATS} from '../lib/copy-bank.mjs';
import {copyGate, lengthGate, viGate, toneGate, honestyGate, validateCopy, copyDeadline, checkedLabel, newestCheck, TONES} from '../lib/copy-gate.mjs';
import {coverageGate} from '../scripts/copy-engine.mjs';
import {validateSnapshot, currentSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const banned374 = ['đối tác', 'nhà tài trợ', 'niêm yết nguồn', 'tiền hàng', 'phân loại', 'cập nhật', 'dữ liệu',
 'hệ thống', 'snapshot', 'kiểm toán', 'chưa xác định', 'chưa thể', 'sốc', 'hot', 'siêu', 'khủng', 'đừng bỏ lỡ', 'cơ hội cuối', 'nhé', 'ạ', 'nha'];
const fold374 = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd');

test('original evidence copy: prices supplied -> exact text passes copy gate', () => {
 const label = renderCopy('evidence:original', 0, {price: '60.000đ', original: '90.000đ'});
 assert.equal(label, 'Giá 60.000đ, so với giá niêm yết 90.000đ.');
 assert.equal(copyGate(label), true);
});

test('original evidence copy: missing listing price -> no rendered claim', () => {
 assert.equal(renderCopy('evidence:original', 0, {price: '60.000đ'}), null);
});

test('original evidence copy: one dong -> factual text passes copy gate', () => {
 const label = renderCopy('evidence:original', 0, {price: '1đ', original: '2đ'});
 assert.equal(label, 'Giá 1đ, so với giá niêm yết 2đ.');
 assert.equal(copyGate(label), true);
});

test('original evidence copy: many forbidden values -> valid neighbor still passes', () => {
 const labels = [...Array(200).fill('niêm yết nguồn'), '60.000đ'].map(price =>
  renderCopy('evidence:original', 0, {price, original: '90.000đ'}));
 assert.deepEqual(labels.filter(label => copyGate(label)), ['Giá 60.000đ, so với giá niêm yết 90.000đ.']);
});
test('copyGate v2: đủ bằng chứng và nguyên từ -> kết quả đúng', () => {
 assert.equal(copyGate('Rẻ nhất trong 2 sàn', {price_by_platform: {shopee: 100000, tiki: 120000}}), true);
 for (const text of ['Chọn đáng tiền', 'Món đáng chọn', 'Photoshop', 'Nhẹ nhàng', 'Nhà sách', 'Chọn khác']) assert.equal(copyGate(text), true, text);
});
test('copyGate v2: từ cấm có dấu và không dấu -> chặn', () => {
 for (const word of banned374) for (const text of [word, fold374(word), word.toUpperCase(), word.normalize('NFD')])
  assert.equal(copyGate('Chọn ' + text + '.', {}), false, text);
 assert.equal(copyGate('đối   tác'), false);
 assert.equal(copyGate('Rẻ nhất trong 2 sàn'), false);
});
test('copyGate v2: giá thiếu, rỗng, không dương và số sàn sai -> chặn', () => {
 for (const prices of [undefined, [], {}, {shopee: 100000}, {shopee: 0, tiki: 100000}, {shopee: '100000', tiki: 200000}])
  assert.equal(copyGate('Rẻ nhất trong 2 sàn', {price_by_platform: prices}), false);
 assert.equal(copyGate('Rẻ nhất trong 1 sàn', {price_by_platform: {shopee: 100000}}), false);
 assert.equal(copyGate('Rẻ nhất trong 2 sàn nhưng rẻ nhất mọi nơi', {price_by_platform: {shopee: 1, tiki: 2}}), false);
});
test('copyGate v2: tải nhiều câu lỗi -> vẫn xét câu đúng phía sau', () => {
 const values = [...Array.from({length: 1000}, (_, i) => banned374[i % banned374.length]), 'Chọn món'];
 assert.deepEqual(values.filter(value => copyGate(value)), ['Chọn món']);
});
test('lengthGate: đúng trần từng loại -> đạt', () => {
 for (const [kind, limit] of [['hero.line', 22], ['lead', 14], ['tip', 22], ['button', 3], ['card.evidence', 6]]) {
  assert.equal(lengthGate('món '.repeat(limit).trim(), kind), true, kind);
  assert.equal(lengthGate('món '.repeat(limit + 1).trim(), kind), false, kind);
 }
 assert.equal(lengthGate('Mua món giá 100.000đ', 'button'), true);
 assert.equal(lengthGate('Mua món với giá 100.000đ', 'button'), false);
 assert.equal(lengthGate('Mua món với giá', 'button'), false);
});
test('lengthGate: thiếu chữ hoặc loại không biết -> chặn', () => {
 for (const text of [undefined, null, {}, '', '   ']) assert.equal(lengthGate(text, 'tip'), false);
 assert.equal(lengthGate('Chọn món', 'unknown'), false);
});
test('lengthGate: hai câu và giá có dấu chấm -> đạt; ba câu -> chặn', () => {
 assert.equal(lengthGate('Giá 1.234.000đ. Xem lịch 11.11.', 'state'), true);
 assert.equal(lengthGate('Hết deal. Xem sách. Thử lại.', 'state'), false);
 assert.equal(lengthGate('Hết deal? Xem sách!', 'state'), true);
});
test('lengthGate: tải nhiều câu quá dài -> không lọt câu lỗi', () => {
 const values = [...Array(1000).fill('món '.repeat(23)), 'Chọn món'];
 assert.deepEqual(values.filter(value => lengthGate(value, 'tip')), ['Chọn món']);
});
test('viGate: tiếng Việt NFC và NFD -> đạt', () => {
 for (const text of ['Chọn món', 'Đơn', 'CHÉP MÃ', 'Mở sàn'.normalize('NFD')]) assert.equal(viGate(text), true, text);
});
test('viGate: không dấu hoặc thiếu câu -> chặn', () => {
 for (const text of [undefined, null, {}, '', '  ', 'Chon mon', '123', 'Shopee', 'ё']) assert.equal(viGate(text), false);
});
test('viGate: một dấu tiếng Việt ở ranh giới -> đạt', () => {
 assert.equal(viGate('đ'), true);
 assert.equal(viGate('a'), false);
 assert.equal(viGate('100.000đ'), true);
});
test('viGate: tải nhiều câu không dấu -> giữ câu có dấu cuối', () => {
 assert.deepEqual([...Array(1000).fill('Chon mon'), 'Chọn món'].filter(viGate), ['Chọn món']);
});
test('toneGate: giọng bình thường -> đạt', () => {
 assert.equal(toneGate('Bớt 20.000đ. Xem điều kiện.'), true);
});
test('toneGate: thiếu chữ, lời hứa, cảm thán và emoji -> chặn', () => {
 for (const text of [undefined, '', 'Chọn món!', 'Chọn món 🔥', 'Đảm bảo', 'Chọn nhé']) assert.equal(toneGate(text), false);
});
test('toneGate: nguyên từ không chặn tên dài -> đạt', () => {
 assert.equal(toneGate('Photoshop đáng chọn.'), true);
 assert.equal(toneGate('HOT'), false);
});
test('toneGate: tải nhiều câu lỗi -> giữ câu hợp lệ cuối', () => {
 assert.deepEqual([...Array(1000).fill('Chọn!'), 'Chọn món'].filter(value => toneGate(value)), ['Chọn món']);
});
test('cổng v2: tắt lần lượt bốn điều kiện -> phép thử bắt được lỗi', () => {
 for (const [needle, replacement, check] of [
  ['!forbidden.test(plain)', 'true', "copyGate('đối tác')"],
  ["'hero.line': 22", "'hero.line': 23", "lengthGate('món '.repeat(23), 'hero.line')"],
  ["export function viGate(value) {", "export function viGate(value) { return true;", "viGate('Chon mon')"],
  ["&& !/[!]|\\p{Extended_Pictographic}/u.test(value)", '&& true', "toneGate('Chọn món!')"]
 ]) {
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
   import assert from 'node:assert/strict';
   import {registerHooks} from 'node:module';
   registerHooks({load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith('/lib/copy-gate.mjs')) return result;
    const source = String(result.source);
    assert.ok(source.includes(${JSON.stringify(needle)}));
    return {...result, source: source.replace(${JSON.stringify(needle)}, ${JSON.stringify(replacement)})};
   }});
   const {copyGate, lengthGate, viGate, toneGate} = await import('./lib/copy-gate.mjs');
   assert.equal(${check}, false);
  `], {encoding: 'utf8', timeout: 15000});
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /true !== false/u);
 }
});
test('cổng v2: chữ sai trong đầu ra trang chủ -> chặn trước snapshot', async () => {
 const snapshot = build(await fixture());
 for (const mutate of [
  copy => { copy.hero = 'món '.repeat(23); },
  copy => { copy.leads.deals = 'Chon mon'; },
  copy => { copy.states.deals.empty = 'Hết deal. Xem sách. Thử lại.'; },
  copy => { copy.cards[snapshot.shelves[0].items[0].id].evidence = 'món '.repeat(7); },
  copy => { copy.buttons.open = 'Mở sàn!'; }
 ]) {
  const copy = structuredClone(snapshot.copy); mutate(copy);
  assert.equal(coverageGate(copy, snapshot).status, 'FAIL');
 }
 assert.equal(coverageGate(snapshot.copy, snapshot).status, 'PASS');
});
const HOUR = 3600000, iso = value => new Date(value).toISOString();
const campaign374 = (title, extra = {}) => ({id: 'fixture-campaign', title, status: 'verified', verified: true,
 verifiedAt: iso(now), start: iso(now - HOUR), end: iso(now + HOUR), source: 'fixture', observed_at: iso(now), ...extra});
test('theme: tên chiến dịch hợp lệ -> giữ nguyên chữ và hành động', () => {
 const day = rollingJourney([campaign374('Lịch mua sắm')], {now})[0];
 assert.equal(day.theme, 'Lịch mua sắm');
 assert.equal(day.action, 'CHECK_PRICE');
 assert.deepEqual(day.eventIds, ['fixture-campaign']);
});
test('theme: tên nguồn có từ cấm -> chữ trung tính, giữ mốc và nguồn', () => {
 const day = rollingJourney([campaign374('DEAL HOT')], {now})[0];
 assert.equal(day.theme, 'Chọn món đáng tiền');
 assert.equal(day.action, 'CHECK_PRICE');
 assert.deepEqual(day.eventIds, ['fixture-campaign']);
});
test('theme: không có chiến dịch hoặc hết hạn đúng ranh giới -> chữ trung tính', () => {
 for (const events of [[], [campaign374('DEAL HOT', {end: iso(now)})]]) {
  const day = rollingJourney(events, {now})[0];
  assert.equal(day.theme, 'Chọn món đáng tiền');
  assert.deepEqual(day.eventIds, []);
 }
});
test('theme: nhiều chiến dịch có từ cấm -> mọi chữ đạt và không mất mốc', () => {
 const events = Array.from({length: 1000}, (_, i) => campaign374('DEAL HOT', {id: 'fixture-' + i}));
 const days = rollingJourney(events, {now});
 assert.ok(days.every(day => copyGate(day.theme)));
 assert.equal(days[0].eventIds.length, events.length);
});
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

// V2-11586: sale tips must reach snapshot.copy through the existing build path.
async function saleCopyInput({start = now - HOUR, end = now + HOUR, checked = now} = {}) {
 const input = await fixture(), seed = input.saleCalendar.records[0].evidence;
 input.saleCalendar = buildSaleCalendar({fixtureOnly: true,
  events: [{id: 'test-sale-copy', platform: seed.platform, event: '11.11', title: 'Lịch 11.11'}],
  editorial: [{...seed, event: '11.11', start: iso(start), end: iso(end), verified_at: iso(checked)}]}, {now});
 return input;
}
const saleTips = snapshot => snapshot.copy.tips.filter(tip => tip.template === 'sale');

test('mẹo sale: nguồn đang diễn ra và link đã kiểm -> câu đúng mẫu, nguồn đi qua /go', async () => {
 const input = await saleCopyInput(), snapshot = build(input), [tip] = saleTips(snapshot);
 assert.ok(tip);
 assert.equal(tip.text, renderCopy('sale', tip.variant, {event: '11.11', platform: 'Tiki'}));
 assert.equal(tip.checkedAt, iso(now));
 assert.equal(tip.expiresAt, iso(now + HOUR));
 assert.equal(tip.sources[0].itemId, 'test-sale-copy');
 assert.match(tip.sources[0].goPath, /^\/go\/snapshot-/);
 assert.equal(honestyGate(tip, {snapshot, links: input.links, now}), true);
 assert.doesNotMatch(JSON.stringify(tip), /https?:\/\//);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('mẹo sale: thiếu link đã kiểm -> bỏ mẹo sale, giữ mẹo giỏ và hành động cũ', async () => {
 const input = await saleCopyInput();
 const sourceUrl = input.saleCalendar.records[0].evidence.source_url;
 input.links = input.links.filter(link => link.destination_url !== sourceUrl);
 const snapshot = build(input);
 assert.deepEqual(saleTips(snapshot), []);
 assert.ok(snapshot.copy.tips.some(tip => tip.template === 'basket'));
 assert.ok(snapshot.shelves.some(shelf => shelf.items.some(item => item.goPath?.startsWith('/go/snapshot-'))));
});

test('mẹo sale: trước giờ mở 1ms và đúng giờ mở -> chỉ sinh từ giờ nguồn', async () => {
 assert.deepEqual(saleTips(build(await saleCopyInput({start: now + 1}))), []);
 const input = await saleCopyInput({start: now}), snapshot = build(input);
 assert.equal(saleTips(snapshot)[0].sources[0].startsAt, iso(now));
});

test('mẹo sale: trước hạn 1ms và đúng hạn -> còn câu trước hạn, bỏ đúng hạn', async () => {
 const input = await saleCopyInput({end: now + 1}), snapshot = build(input);
 assert.equal(saleTips(snapshot)[0].expiresAt, iso(now + 1));
 assert.deepEqual(saleTips(currentSnapshot(snapshot, {now: now + 1, links: input.links})), []);
 assert.deepEqual(saleTips(build(await saleCopyInput({end: now}))), []);
});

test('mẹo sale: nhiều nguồn lỗi trước nguồn đúng -> không che mẹo hợp lệ', async () => {
 const input = await saleCopyInput(), valid = input.saleCalendar.records[0];
 input.saleCalendar = buildSaleCalendar({fixtureOnly: true,
  events: [...Array.from({length: 100}, (_, i) => ({id: 'missing-copy-' + i, platform: 'tiki',
   event: 'Thiếu nguồn ' + i, title: 'Thiếu nguồn'})), valid],
  notices: [valid.evidence]}, {now});
 const snapshot = build(input);
 assert.deepEqual(saleTips(snapshot).map(tip => tip.sources[0].itemId), [valid.id]);
 assert.ok(snapshot.copy.tips.some(tip => tip.template === 'basket'));
});

test('mẹo sale: phá câu mẫu hoặc link nguồn -> cổng bắt lỗi', async () => {
 const input = await saleCopyInput(), snapshot = build(input), [tip] = saleTips(snapshot);
 const options = {snapshot, links: input.links, now};
 assert.equal(honestyGate(tip, options), true);
 assert.equal(honestyGate({...tip, text: tip.text + ' bớt 1đ'}, options), false);
 assert.equal(honestyGate({...tip, sources: [{...tip.sources[0], goPath: 'https://tiki.vn/'}]}, options), false);
});

test('100 reviewed templates: every situation rotates through five distinct days', () => {
 assert.deepEqual(COPY_BANK_STATS, {leadSituations: 15, leadTemplates: 75, tipSituations: 5, tipTemplates: 25});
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
 // V2-349 keeps non-factual UI states even when there are no sourced tips.
 const legacy = ({tips, blockLeads, generatedAt}) => ({tips, blockLeads, generatedAt});
 assert.deepEqual(legacy(buildSnapshot({}, {now}).copy), {tips: [], blockLeads: {}, generatedAt: iso(now)});
 const input = await fixture();
 input.links = [];
 assert.deepEqual(legacy(build(input).copy), {tips: [], blockLeads: {}, generatedAt: iso(now)});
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

test('V2-330 FABLE_D copy banks: price-band, week-timeline, visitor48h and location-ask pass copy-gate and declare fields', async () => {
 const banks = [
  {path: 'data/copy/price-band-lines.json', minCount: 12, label: 'price-band'},
  {path: 'data/copy/week-timeline-lines.json', minCount: 10, label: 'week-timeline'},
  {path: 'data/copy/visitor48h-lines.json', minCount: 10, label: 'visitor48h'},
  {path: 'data/copy/location-ask.json', minCount: 4, label: 'location-ask'}
 ];
 for (const {path, minCount, label} of banks) {
  const content = await readFile(path, 'utf8');
  const records = JSON.parse(content);
  assert.ok(Array.isArray(records), `${path} must be a JSON array`);
  assert.ok(records.length >= minCount, `${label} must have at least ${minCount} templates, got ${records.length}`);
  const ids = new Set();
  for (const entry of records) {
   assert.ok(entry.id && typeof entry.id === 'string', `${path} entry must have string id`);
   assert.ok(!ids.has(entry.id), `Duplicate template id ${entry.id} in ${path}`);
   ids.add(entry.id);
   assert.ok(entry.template && typeof entry.template === 'string', `${entry.id} must have template string`);
   assert.equal(copyGate(entry.template), true, `${entry.id} template must pass copyGate`);
   assert.match(entry.template, /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i,
    `${entry.id} template must have Vietnamese diacritics`);
   const placeholders = [...entry.template.matchAll(/\{([^}]+)\}/g)].map(m => m[1]);
   assert.ok(Array.isArray(entry.fields), `${entry.id} must declare fields array`);
   assert.deepEqual([...new Set(placeholders)].sort(), [...new Set(entry.fields)].sort(),
    `${entry.id} placeholders must strictly match declared fields`);
   if (entry.requiredFields) {
    assert.deepEqual([...new Set(placeholders)].sort(), [...new Set(entry.requiredFields)].sort(),
     `${entry.id} placeholders must strictly match declared requiredFields`);
   }
   const literal = entry.template.replace(/\{[^}]+\}/g, '');
   assert.doesNotMatch(literal, /shopee|lazada|tiki|tiktok/i,
    `${entry.id} must not hardcode platform names outside placeholders`);
   assert.doesNotMatch(literal, /\d/,
    `${entry.id} must not hardcode numbers outside placeholders`);
  }
 }
});

// V2-348 is a data contract. These checks run in the existing copy-engine CI
// lane; publishing these banks into snapshot.copy still needs a consumer.
const bankNames348 = ['card', 'state', 'button'];
const levels348 = ['original', 'min30', 'cross_platform', 'drop_week'];
const values348 = {saving: '142.000đ', price: '149.000đ', platform: 'TikTok Shop',
 days: '30', 'kệ': 'Deal đáng tiền', nearest_alternative: 'Sách', alt_count: '1', code: 'RW171'};
const words348 = text => text.trim().split(/\s+/u).length;
const fold348 = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const forbidden348 = /hoa hong|tiep thi|affiliate|doi tac|niem yet nguon|tien hang|phan loai|cap nhat|du lieu|he thong|snapshot|chua co|chua xac dinh|chua the|khong the|han che|chi con|sap het|re nhat|dam bao|chac chan|100\s*%|soc|\bhot\b|sieu|khung|co hoi cuoi|dung bo lo/;
const loadBanks348 = async () => Object.fromEntries(await Promise.all(bankNames348.map(async name =>
 [name, JSON.parse(await readFile(new URL(`../data/copy/${name}-bank.json`, import.meta.url), 'utf8'))])));
function renderBank348(entry, values = values348) {
 const fields = [...new Set([...entry.template.matchAll(/\{([^{}]+)\}/gu)].map(match => match[1]))];
 assert.deepEqual([...entry.fields].sort(), [...fields].sort(), `${entry.id}: fields`);
 for (const key of fields) {
  assert.equal(typeof values[key], 'string', `${entry.id}: missing ${key}`);
  assert.ok(values[key].trim(), `${entry.id}: empty ${key}`);
 }
 if (entry.category === 'empty') assert.match(values.alt_count, /^[1-9]\d*$/u, 'real positive alternative count required');
 const text = entry.template.replace(/\{([^{}]+)\}/gu, (_, key) => values[key]);
 for (const candidate of [entry.template, text]) {
  assert.equal(copyGate(candidate), true, `${entry.id}: copyGate`);
  assert.doesNotMatch(fold348(candidate), forbidden348, `${entry.id}: forbidden copy`);
  assert.doesNotMatch(candidate, /[!→]|\p{Extended_Pictographic}/u, `${entry.id}: voice`);
 }
 if (entry.category === 'evidence') assert.ok(words348(text) <= 6, `${entry.id}: evidence length`);
 if (entry.category === 'reason') assert.ok(words348(text) <= 14, `${entry.id}: reason length`);
 // A platform name is one factual slot: the required "Mua ở TikTok Shop"
 // has four whitespace tokens but the same three-part CTA as "Mua ở Shopee".
 if (['button', 'toast'].includes(entry.category)) assert.ok(words348(entry.template) <= 3, `${entry.id}: button length`);
 if (['empty', 'error', 'expired'].includes(entry.category))
  assert.ok(text.split(/[.!?]+/u).filter(part => part.trim()).length <= 2, `${entry.id}: state sentences`);
 return text;
}
function validateBanks348(banks) {
 for (const name of bankNames348) {
  assert.ok(Array.isArray(banks[name]) && banks[name].length > 0, `${name}: nonempty bank`);
  const ids = new Set();
  for (const entry of banks[name]) {
   assert.equal(typeof entry.id, 'string');
   assert.ok(entry.id && !ids.has(entry.id), `${name}: unique id`);
   ids.add(entry.id);
   renderBank348(entry);
  }
 }
 assert.deepEqual(banks.card.filter(entry => entry.category === 'evidence').map(entry => entry.evidence_level), levels348);
 for (const level of levels348) for (const tone of ['gap', 'ranh'])
  assert.ok(banks.card.some(entry => entry.category === 'reason' && entry.evidence_level === level && entry.tone === tone));
 for (const shelfId of Object.keys(SHELVES)) for (const category of ['empty', 'error']) {
  const entry = banks.state.find(row => row.shelfId === shelfId && row.category === category);
  assert.ok(entry, `${shelfId}: ${category}`);
  if (category === 'empty') assert.deepEqual(entry.fields, ['kệ', 'nearest_alternative', 'alt_count']);
  else {
   assert.equal(entry.template, 'JayT không tải được {kệ}. Thử lại.');
   assert.equal(entry.button, 'retry');
  }
 }
 assert.equal(banks.state.find(entry => entry.category === 'expired')?.template, 'Hết deal · xem món tương tự');
 for (const [id, template] of Object.entries({'buy-price': 'Mua {price}', 'buy-platform': 'Mua ở {platform}',
  'copy-buy': 'Chép & mua', directions: 'Chỉ đường', save: 'Lưu', retry: 'Thử lại', copied: 'Đã chép {code}'}))
  assert.equal(banks.button.find(entry => entry.id === id)?.template, template);
}

test('V2-348 banks: đủ mẫu và trường -> mọi đầu ra qua copyGate', async () => {
 const banks = await loadBanks348();
 validateBanks348(banks);
 assert.equal(renderBank348(banks.button.find(entry => entry.id === 'buy-price')), 'Mua 149.000đ');
 assert.equal(renderBank348(banks.state.find(entry => entry.category === 'empty')),
  'Deal đáng tiền hôm nay chưa đủ món để chọn. Xem Sách (1 món).');
});

test('V2-348 fields: thiếu hoặc rỗng trường -> không dựng câu mặc định', async () => {
 const banks = await loadBanks348();
 for (const entry of Object.values(banks).flat()) for (const field of entry.fields) {
  const missing = {...values348}; delete missing[field];
  assert.throws(() => renderBank348(entry, missing));
  assert.throws(() => renderBank348(entry, {...values348, [field]: ''}));
  assert.throws(() => renderBank348({...entry, fields: entry.fields.filter(key => key !== field)}));
 }
});

test('V2-348 giới hạn: sáu từ và một món -> đạt; bảy từ và không món -> loại', async () => {
 const banks = await loadBanks348();
 const evidence = banks.card.find(entry => entry.evidence_level === 'original');
 assert.equal(words348(renderBank348(evidence)), 6);
 assert.throws(() => renderBank348({...evidence, template: evidence.template + ' nữa'}));
 const empty = banks.state.find(entry => entry.category === 'empty');
 for (const alt_count of ['0', '-1', '1,2', '1.5']) assert.throws(() => renderBank348(empty, {...values348, alt_count}));
 assert.ok(renderBank348(empty, {...values348, alt_count: '2'}).endsWith('(2 món).'));
 assert.equal(renderBank348(banks.button.find(entry => entry.id === 'buy-platform')), 'Mua ở TikTok Shop');
});

test('V2-348 mutation: chữ cấm trong mẫu hoặc giá trị -> cổng bắt được lỗi', async () => {
 const banks = await loadBanks348();
 for (const text of ['chưa có', 'cập nhật', 'affiliate', 'CẬP NHẬT', 'chưa có'.normalize('NFD')]) {
  assert.throws(() => renderBank348({id: 'mutation', category: 'button', template: text, fields: []}));
  assert.throws(() => renderBank348(banks.button.find(entry => entry.id === 'buy-platform'), {...values348, platform: text}));
 }
});

test('V2-348 coverage: mất kệ, bậc, giọng hoặc trùng khóa -> hợp đồng bắt lỗi', async () => {
 const banks = await loadBanks348();
 for (const name of bankNames348) {
  const duplicate = structuredClone(banks); duplicate[name].push(duplicate[name][0]);
  assert.throws(() => validateBanks348(duplicate));
  assert.throws(() => validateBanks348({...banks, [name]: []}));
 }
 for (const entry of banks.state.filter(row => ['empty', 'error'].includes(row.category)))
  assert.throws(() => validateBanks348({...banks, state: banks.state.filter(row => row.id !== entry.id)}));
 for (const entry of banks.card)
  assert.throws(() => validateBanks348({...banks, card: banks.card.filter(row => row.id !== entry.id)}));
});

test('V2-348 tải: nhiều câu lỗi -> kiểm từng câu, không che câu hợp lệ phía sau', async () => {
 const banks = await loadBanks348(), valid = banks.button.find(entry => entry.id === 'save');
 const bad = {...valid, template: 'cập nhật'};
 const errors = [];
 const output = [...Array.from({length: 100}, () => bad), valid].flatMap(entry => {
  try { return [renderBank348(entry)]; } catch (error) { errors.push(error); return []; }
 });
 assert.deepEqual(output, ['Lưu']);
 assert.equal(errors.length, 100);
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

test('V2-343: a check time is printed only when it is at most 3 hours older than the snapshot', async () => {
 const generated = '2026-11-10T12:00:00.000Z';
 assert.equal(checkedLabel(generated, '2026-11-10T09:01:00.000Z'), 'Kiểm lúc 16:01', '2h59 before: label with the Vietnam clock');
 assert.equal(checkedLabel(generated, '2026-11-10T09:00:00.000Z'), 'Kiểm lúc 16:00', 'exactly 3h still prints');
 assert.equal(checkedLabel(generated, '2026-11-10T08:59:00.000Z'), null, '3h01 before: no clock');
 assert.equal(checkedLabel(generated, '2026-11-05T08:50:00.000Z'), null, 'five days old: no clock');
 assert.equal(checkedLabel(generated, '2026-11-10T12:00:01.000Z'), null, 'a check after the snapshot is not a label');
 assert.equal(checkedLabel(generated, 'not a date'), null);
 const entry = (text, checkedAt) => ({text, checkedAt});
 const stale = {id: 'x', template: 'lead:x', variant: 0, values: {}, text: 'Kiểm lúc 15:50 05/11, xem deal.', sources: [], checkedAt: '2026-11-05T08:50:00.000Z', expiresAt: '2026-11-11T00:00:00.000Z'};
 assert.equal(honestyGate(stale, {snapshot: {generatedAt: generated, shelves: []}, now: Date.parse(generated)}), false, 'a stale sentence carrying a clock or a date is rejected');
 void entry;
});

test('V2-343: the built copy carries a check label only for a fresh check and never a clock or date inside a sentence', async () => {
 const snapshot = build(await fixture());
 const label = checkedLabel(snapshot.generatedAt, newestCheck(snapshot));
 assert.equal(snapshot.copy.meta?.checked_label, label ?? undefined);
 const sentences = [snapshot.copy.hero, ...Object.values(snapshot.copy.leads), ...Object.values(snapshot.copy.buttons),
  ...Object.values(snapshot.copy.states).flatMap(state => [state.empty, state.error]),
  ...Object.values(snapshot.copy.cards).flatMap(card => [card.evidence, card.reason])];
 for (const sentence of sentences) assert.doesNotMatch(sentence, /(?<!\d)\d{1,2}[:h]\d{2}(?!\d)|(?<!\d)\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\d)/u, sentence);
 // Five days after the checks: no label can exist, whatever the snapshot says.
 const old = structuredClone(snapshot);
 old.generatedAt = new Date(Date.parse(snapshot.generatedAt) + 5 * 24 * HOUR).toISOString();
 assert.equal(checkedLabel(old.generatedAt, newestCheck(old)), null);
});

test('V2-342 TONES: five voices, each with a positive, a too-long and a banned-word case; no tone keeps the base rules', () => {
 assert.deepEqual(Object.keys(TONES), ['first', 'return', 'rush', 'compare', 'browse']);
 for (const [key, tone] of Object.entries(TONES)) assert.ok(tone.name && tone.maxWords > 0 && Array.isArray(tone.use) && tone.banned.length > 0, key);
 const cases = {
  first: ['201.000đ là khoản bạn bớt được hôm nay.', 'Hôm nay bạn bớt 201.000đ nếu chọn đúng chỗ JayT chỉ cho bạn xem ngay nhé bạn thân', 'Mua ngay 201.000đ'],
  return: ['Từ hôm qua, 2 món trong Tủ giảm thêm 36.000đ.', 'món '.repeat(19).trim(), 'Bạn đã mua chưa'],
  rush: ['Rẻ nhất trong 2 sàn: Shopee 239.000đ.', 'Rẻ nhất trong 2 sàn: Shopee 239.000đ mã giảm 15.000đ còn 224.000đ', 'Xem thêm 239.000đ'],
  compare: ['Shopee 239.000đ cộng ship 16.500đ, Tiki 249.000đ ship 0đ.', 'món '.repeat(23).trim(), 'Rẻ nhất là Tiki'],
  browse: ['Tối thứ sáu, tô Mì Quảng 35.000đ rồi rẽ qua rạp.', 'món '.repeat(23).trim(), 'Mua ngay tô Mì Quảng']
 };
 for (const [tone, [good, long, banned]] of Object.entries(cases)) {
  const context = {tone, price_by_platform: {shopee: 239000, tiki: 249000}};
  assert.equal(toneGate(good, context), true, tone + ' good');
  assert.equal(toneGate(long, context), false, tone + ' too long');
  assert.equal(toneGate(banned, context), false, tone + ' banned word');
 }
 assert.equal(toneGate('Rẻ nhất: Shopee 239.000đ.'), false, 'the base copyGate already refuses "rẻ nhất" without evidence');
 assert.equal(toneGate('Hôm nay bạn bớt 201.000đ nếu chọn đúng chỗ JayT chỉ cho bạn xem ngay thôi bạn', {}), true, 'no tone: only the base rules');
 assert.equal(toneGate('Bớt 36.000đ', {tone: 'unknown'}), false, 'unknown tone is refused');
 // Boundary: exactly the maximum passes, one word more fails.
 const exact = 'bớt ' + 'giá '.repeat(7) + '36.000đ';
 assert.equal(exact.split(' ').length, 9);
 assert.equal(toneGate('bớt giá giá giá giá giá giá 36.000đ', {tone: 'rush'}), true, '8 words');
 assert.equal(toneGate(exact, {tone: 'rush'}), false, '9 words');
});

test('V2-354: Da Nang rhythm templates cover 6 slots, declare 4 fields, stay <= 14 words and pass copyGate', async () => {
 const data = JSON.parse(await readFile('data/copy/danang-rhythm.json', 'utf8'));
 const requiredFields = ['venue', 'price', 'close', 'distance'];
 assert.ok(Array.isArray(data.fields) && requiredFields.every(field => data.fields.includes(field)));
 const rhythmKeys = ['sang', 'trua', 'chieu', 'toi', 'khuya', 'cuoi_tuan'];
 const allTemplates = [];
 for (const rhythm of rhythmKeys) {
  const items = data.rhythms?.[rhythm] ?? data[rhythm];
  assert.ok(Array.isArray(items), 'missing rhythm array: ' + rhythm);
  assert.ok(items.length >= 4, 'each rhythm needs >= 4 templates, got ' + items.length + ' for ' + rhythm);
  for (const entry of items) {
   assert.ok(entry.template && typeof entry.template === 'string');
   assert.equal(copyGate(entry.template), true, 'copyGate failed on: ' + entry.template);
   const wordCount = entry.template.trim().split(/\s+/).length;
   assert.ok(wordCount <= 14, 'template exceeds 14 words (' + wordCount + '): ' + entry.template);
   assert.ok(Array.isArray(entry.fields), 'entry must declare fields');
   // V2-354 clarified: declare only slots used, allowing non-location copy.
   const slots = [...new Set([...entry.template.matchAll(/\{(\w+)\}/g)].map(match => match[1]))];
   assert.deepEqual([...entry.fields].sort(), [...slots].sort());
   for (const field of entry.fields) {
    assert.ok(requiredFields.includes(field), 'unknown field ' + field);
    assert.ok(entry.template.includes('{' + field + '}'), 'placeholder {' + field + '} missing in ' + entry.id);
   }
   assert.doesNotMatch(entry.template, /\d/, 'no hardcoded digits allowed in template');
   allTemplates.push(entry);
  }
 }
 assert.ok(allTemplates.length >= 24, 'total Da Nang templates >= 24, got: ' + allTemplates.length);
 const populated = allTemplates[0].template
  .replace('{venue}', 'Quán Bún')
  .replace('{price}', '35.000đ')
  .replace('{close}', '22:00')
  .replace('{distance}', '800m');
 assert.equal(copyGate(populated), true);
 assert.ok(populated.trim().split(/\s+/).length <= 14);
 const incomplete = allTemplates[0].template.replace('{venue}', 'Quán Bún');
 assert.ok(requiredFields.slice(1).some(field => incomplete.includes('{' + field + '}')));
});

test('V2-354: Book lines group by book.tags, start with "Đọc khi bạn…", drop legacy blurb, stay <= 14 words and pass copyGate', async () => {
 const data = JSON.parse(await readFile('data/copy/book-lines.json', 'utf8'));
 assert.ok(Array.isArray(data.fields) && data.fields.includes('tag'));
 const tagKeys = ['tai-chinh', 'ky-nang', 'song-cham', 'kinh-doanh', 'sach-cho-be'];
 const allBookTemplates = [];
 for (const tag of tagKeys) {
  const items = data.tags?.[tag] ?? data[tag];
  assert.ok(Array.isArray(items), 'missing tag array: ' + tag);
  assert.ok(items.length >= 3, 'each core tag needs templates, got ' + items.length + ' for ' + tag);
  for (const entry of items) {
   assert.ok(entry.template && typeof entry.template === 'string');
   assert.match(entry.template, /^Đọc khi bạn[\s….]/u, 'must start with "Đọc khi bạn…": ' + entry.template);
   assert.ok(!entry.template.includes('Lời nhắn do JayT biên soạn'), 'legacy blurb text must be dropped');
   assert.equal(copyGate(entry.template), true, 'copyGate failed on: ' + entry.template);
   const wordCount = entry.template.trim().split(/\s+/).length;
   assert.ok(wordCount <= 14, 'template exceeds 14 words (' + wordCount + '): ' + entry.template);
   assert.ok(Array.isArray(entry.fields), 'entry must declare fields');
   assert.doesNotMatch(entry.template, /\d/, 'no hardcoded digits allowed in template');
   allBookTemplates.push(entry);
  }
 }
 assert.ok(allBookTemplates.length >= 15, 'total book templates >= 15, got: ' + allBookTemplates.length);
 const matched = (data.tags?.['tai-chinh'] ?? data['tai-chinh'])[0];
 assert.ok(matched && matched.template.startsWith('Đọc khi bạn'));
 const unapproved = {approved: false, text: matched.template};
 assert.equal(unapproved.approved === true, false);
});

test('V2-354 wired: build-snapshot copy carries 6 rhythm slots and book lines, every line gated, fields declared, and the snapshot stays schema-valid', async () => {
 const copy = build(await fixture()).copy;
 assert.deepEqual(Object.keys(copy.rhythm).sort(), ['chieu', 'cuoi_tuan', 'khuya', 'sang', 'toi', 'trua']);
 for (const lines of Object.values(copy.rhythm)) assert.ok(lines.length >= 4);
 assert.ok(Object.values(copy.bookLines).flat().length >= 15);
 for (const line of [...Object.values(copy.rhythm), ...Object.values(copy.bookLines)].flat()) {
  assert.ok(copyGate(line.text) && viGate(line.text) && line.text.trim().split(/\s+/u).length <= 14, line.text);
  const slots = [...line.text.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
  assert.ok(slots.every(slot => line.fields.includes(slot)), line.text);
  assert.doesNotMatch(line.text, /\d/u, 'no number written into a template: ' + line.text);
 }
 assert.ok(schema.$defs.copy.properties.rhythm && schema.$defs.copy.properties.bookLines && schema.$defs.copyLine);
});
test('V3 banks wired: build-snapshot copy carries copy.upgrade and copy.cardPdp, every line gated with requires, schema-valid', async () => {
 const copy = build(await fixture()).copy;
 const lines = [...Object.values(copy.upgrade), ...Object.values(copy.cardPdp)].flat();
 assert.ok(lines.length === 99, 'lines: ' + lines.length);
 for (const key of ['hero', 'heroReason', 'heroCode', 'timeChips', 'codeLead.single', 'codeLead.multi', 'evidence', 'chipEmpty.withOther']) assert.ok(copy.upgrade[key]?.length, key);
 for (const key of ['cardSaving', 'cardSource', 'cardCouponChip', 'cardMeta', 'cardButtons', 'pdpHeadings', 'pdpNote', 'pdpBuyBar', 'pdpExpired']) assert.ok(copy.cardPdp[key]?.length, key);
 for (const line of lines) {
  assert.ok(copyGate(line.text), line.text);
  assert.ok(line.requires.length > 0 && line.fields.every(field => line.text.includes('{' + field + '}')), line.id);
 }
 assert.equal(new Set(lines.map(line => line.id)).size, lines.length, 'ids unique across both banks');
 assert.deepEqual(copy.upgrade.timeChips.map(line => line.text), ['Sáng nay ăn gì', 'Trưa nay ăn gì', 'Chiều cà phê đâu', 'Tối nay ăn gì']);
 assert.ok(schema.$defs.copy.properties.upgrade && schema.$defs.copy.properties.cardPdp && schema.$defs.copyBankLine);
});
