import test from 'node:test';
import assert from 'node:assert/strict';
import {nextSaleWindow} from '../lib/sale-calendar.mjs';

const now = Date.parse('2026-11-10T12:00:00Z');
const base = {platform: 'shopee', event: '11.11', date: '2026-11-11', source: 'https://accesstrade.vn/fixture', source_type: 'accesstrade', observed_at: '2026-11-10T10:00:00Z'};
const timed = {...base, starts_at: '2026-11-10T17:00:00Z', ends_at: '2026-11-11T16:00:00Z'};
const select = (...events) => nextSaleWindow(now, {events, fixtureOnly: true});
test('lịch: giờ có nguồn -> giữ hạn thật', () => assert.equal(select(timed).ends_at, timed.ends_at));
test('lịch: chỉ có ngày -> không có giờ', () => { const row = select(base); assert.equal(row.label, '11.11 · 11/11/2026'); assert.equal(Object.hasOwn(row, 'ends_at'), false); });
test('lịch: thiếu nguồn hoặc giờ kiểm -> loại', () => assert.equal(select({...base, source: ''}, {...base, observed_at: null}), null));
test('lịch: hết hạn đúng ranh giới -> loại', () => assert.equal(nextSaleWindow(Date.parse(timed.ends_at), {events: [timed], fixtureOnly: true}), null));
test('lịch: đang diễn ra -> giữ sự kiện', () => assert.equal(nextSaleWindow(Date.parse(timed.starts_at), {events: [timed], fixtureOnly: true}).event, '11.11'));
test('lịch: nhiều sàn -> chọn ngày sớm nhất', () => assert.equal(select({...base, platform: 'tiki', date: '2026-12-12'}, {...base, platform: 'lazada'}).platform, 'lazada'));
test('lịch: giờ thiếu hoặc ngày sai -> loại', () => assert.equal(select({...base, ends_at: timed.ends_at}, {...base, date: '2026-02-30'}), null));
test('lịch: nhiều bản ghi lỗi và mảng rỗng -> không có sự kiện', () => { assert.equal(select(...Array(30).fill({})), null); assert.equal(select(), null); });

test('source: invalid host and valid source', () => {
 assert.equal(select({...base, source: 'https://example.com/fixture'}), null);
 assert.equal(select({...base, source_type: 'campaign_page'}), null);
 assert.equal(Object.hasOwn(select(base), 'source'), false);
});
