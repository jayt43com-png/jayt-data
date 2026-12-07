import test from 'node:test';
import assert from 'node:assert/strict';
import {atDeepToCatalogRecords, mergeAtDeepIntoInput} from '../lib/at-deep-deals-catalog.mjs';
import {selectDeals, selectorInput} from '../scripts/deal-selector.mjs';
import {candidateLinkRecords} from '../scripts/cloud-feed-jobs.mjs';

const NOW = Date.parse('2026-12-08T00:00:00Z');
const OBS = '2026-12-07T22:00:00.000Z';
const row = (over = {}) => ({
 id: 'tiki:123456', product_id: '123456', platform: 'tiki', domain: 'tiki.vn',
 title: 'Bình giữ nhiệt inox 500ml', category: 'home', price_vnd: 120000, price_original: 300000, sale_pct_declared: 60,
 image: 'https://salt.tikicdn.com/cache/280x280/ts/product/aa/bb/cc.jpg',
 url: 'https://tiki.vn/binh-giu-nhiet-p123456.html',
 aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=https%3A%2F%2Ftiki.vn%2Fbinh-giu-nhiet-p123456.html',
 go_link: '/go/at-tiki-123456', observed_at: OBS, source_updated_at: OBS, ...over
});
const doc = records => ({schema: 'jayt-at-deep-deals-v1', status: 'OK', observed_at: OBS, records});

test('chuyển deal giảm sâu thành bản ghi catalog có bằng chứng giá gốc từ feed, không gắn /go chưa kiểm', () => {
 const {records} = atDeepToCatalogRecords(doc([row()]), {now: NOW});
 assert.equal(records.length, 1);
 const r = records[0];
 assert.equal(r.id, '123456');
 assert.equal(r.name, 'Bình giữ nhiệt inox 500ml');
 assert.equal(r.listing_price_vnd, 300000);
 assert.equal(r.discountEvidence.source_url, r.product_url);
 assert.equal(r.goPath, undefined);
 assert.equal(r.declaredSalePct, undefined);
});

test('loại dòng giảm dưới 30%, quá 72 giờ, link không https và tài liệu HELD', () => {
 const out = atDeepToCatalogRecords(doc([
  row({product_id: '1', price_original: 150000}),
  row({product_id: '2', observed_at: '2026-12-04T00:00:00Z'}),
  row({product_id: '3', aff_link: 'http://go.isclix.com/x'}),
  row({product_id: '4'})
 ]), {now: NOW});
 assert.deepEqual(out.records.map(r => r.id), ['4']);
 assert.equal(out.dropped.PCT, 1);
 assert.equal(out.dropped.STALE, 1);
 assert.equal(out.dropped.LINK, 1);
 assert.equal(atDeepToCatalogRecords({...doc([row()]), status: 'HELD_NO_DATA'}, {now: NOW}).records.length, 0);
});

test('không có giá gốc thì đi đường phần trăm sàn khai (tier B)', () => {
 const {records} = atDeepToCatalogRecords(doc([row({price_original: null, sale_pct_declared: 45})]), {now: NOW});
 assert.equal(records[0].declaredSalePct, 45);
 assert.equal(records[0].listing_price_vnd, undefined);
});

test('ghép vào catalog không đè bản ghi sẵn có, không thêm link', () => {
 const input = {catalog: {records: [{id: '123456', platform: 'tiki', name: 'cũ', observed_at: OBS}]}, links: []};
 const res = mergeAtDeepIntoInput(input, doc([row(), row({product_id: '777'})]), {now: NOW, normalizeCatalog: selectorInput});
 assert.equal(res.added, 1);
 assert.equal(input.catalog.records.find(r => r.id === '123456').name, 'cũ');
 assert.equal(input.links.length, 0);
});

test('selectDeals nhận deal giảm sâu làm deal hợp lệ (giảm >= 30%)', () => {
 const {records} = atDeepToCatalogRecords(doc([row(), row({product_id: '654321', platform: 'cellphones', domain: 'cellphones.com.vn',
  title: 'Ốp lưng chống sốc Galaxy A55', url: 'https://cellphones.com.vn/op-lung-a55.html',
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=https%3A%2F%2Fcellphones.com.vn%2Fop-lung-a55.html'})]), {now: NOW});
 const result = selectDeals({records}, {now: NOW, topN: 10});
 assert.equal(result.metrics.byPlatform.tiki.deep30, 1);
 assert.equal(result.metrics.byPlatform.cellphones.deep30, 1);
});

test('CellphoneS vào danh sách bấm kiểm link của vòng D1', () => {
 const {records} = atDeepToCatalogRecords(doc([row({product_id: '9', platform: 'cellphones', domain: 'cellphones.com.vn',
  url: 'https://cellphones.com.vn/a.html', aff_link: 'https://go.isclix.com/deep_link/1?url=https%3A%2F%2Fcellphones.com.vn%2Fa.html'})]), {now: NOW});
 assert.equal(candidateLinkRecords(records, null, new Set()).length, 1);
});
