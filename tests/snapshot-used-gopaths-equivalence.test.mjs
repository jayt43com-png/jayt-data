import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotUsedGoPaths} from '../lib/snapshot-used-gopaths.mjs';

// Bản chép logic build-snapshot TRƯỚC bản vá, làm mốc so sánh.
function legacyBuildUsed(snapshot) {
 const used = new Set(snapshot.shelves.flatMap(s => s.items.map(item => item.goPath)).filter(Boolean));
 for (const detail of snapshot.productDetails) for (const row of [...detail.platform_prices, ...detail.similar]) used.add(row.goPath);
 for (const cell of Object.values(snapshot.assistantCombos.budgets)) if (cell.answer) {
  used.add(cell.answer.product.goPath); used.add(cell.answer.coupon.goPath);
 }
 for (const combo of snapshot.assistantCombos.tonight) used.add(combo.goPath);
 for (const entry of [...snapshot.copy.tips, ...Object.values(snapshot.copy.blockLeads)]) for (const source of entry.sources) used.add(source.goPath);
 for (const offer of [...Object.values(snapshot.basketFiller), ...Object.values(snapshot.groupBuyOffer)]) {
  for (const candidate of offer?.fillerCandidates ?? (offer ? [offer] : []))
   for (const source of candidate.copy.sources) used.add(source.goPath);
 }
 for (const shelf of snapshot.shelves) for (const item of shelf.items) if (item.best_coupon?.source?.goPath) used.add(item.best_coupon.source.goPath);
 for (const offer of snapshot.listingOffers ?? []) {
  if (offer?.goPath) used.add(offer.goPath);
  if (offer?.best_coupon?.source?.goPath) used.add(offer.best_coupon.source.goPath);
 }
 for (const p of JSON.stringify(snapshot).match(/\/go\/snapshot-[A-Za-z0-9_-]+/g) ?? []) used.add(p);
 used.delete(undefined); used.delete(null);
 return used;
}

// Mỗi nhánh dùng goPath KHÔNG có tiền tố snapshot- để regex không che được nhánh bị rơi.
const full = () => ({
 shelves: [{items: [{goPath: '/go/x-shelf', best_coupon: {source: {goPath: '/go/x-shelfcoupon'}}}, {goPath: ''}, {}]}],
 productDetails: [{platform_prices: [{goPath: '/go/x-price'}], similar: [{goPath: '/go/x-similar'}]}],
 assistantCombos: {budgets: {a: {answer: {product: {goPath: '/go/x-bp'}, coupon: {goPath: '/go/x-bc'}}}, b: {answer: null}}, tonight: [{goPath: '/go/x-tonight'}]},
 copy: {tips: [{sources: [{goPath: '/go/x-tip'}]}], blockLeads: {k: {sources: [{goPath: '/go/x-lead'}]}}},
 basketFiller: {m: {fillerCandidates: [{copy: {sources: [{goPath: '/go/x-fc'}]}}]}, n: {copy: {sources: [{goPath: '/go/x-bf'}]}}, o: null},
 groupBuyOffer: {g: {copy: {sources: [{goPath: '/go/x-gb'}]}}},
 listingOffers: [{goPath: '/go/x-list', best_coupon: {source: {goPath: '/go/x-listcoupon'}}}, null],
 bookCorner: {items: [{buy: {href: '/go/snapshot-sach'}}]}
});

test('dương: hàm mới trả đúng tập của logic build-snapshot cũ, từng nhánh', () => {
 const s = full();
 assert.deepEqual([...snapshotUsedGoPaths(s)].sort(), [...legacyBuildUsed(s)].sort());
 for (const p of ['shelf', 'shelfcoupon', 'price', 'similar', 'bp', 'bc', 'tonight', 'tip', 'lead', 'fc', 'bf', 'gb', 'list', 'listcoupon']) assert.ok(snapshotUsedGoPaths(s).has('/go/x-' + p), p);
 assert.ok(snapshotUsedGoPaths(s).has('/go/snapshot-sach'));
});

test('âm: không có undefined/null/chuỗi rỗng, không thêm route ngoài tập cũ', () => {
 const used = snapshotUsedGoPaths(full());
 assert.ok(!used.has(undefined) && !used.has(null) && !used.has(''));
 assert.equal(used.size, legacyBuildUsed(full()).size);
});

test('biên: regex cắt ở ký tự ngoài [A-Za-z0-9_-], không nuốt đuôi, không lỗi với dữ liệu thiếu', () => {
 const used = snapshotUsedGoPaths({note: 'a /go/snapshot-abc.html b /go/snapshot-q?x=1 c "/go/snapshot-z" d /go/snapshot-ạ', arr: ['/go/snapshot-k/extra']});
 assert.deepEqual([...used].sort(), ['/go/snapshot-abc', '/go/snapshot-k', '/go/snapshot-q', '/go/snapshot-z']);
 assert.equal(snapshotUsedGoPaths(undefined).size, 0);
 assert.equal(snapshotUsedGoPaths({shelves: [{}], copy: {tips: [null], blockLeads: {a: null}}, basketFiller: {a: {}}, assistantCombos: {budgets: {a: null}}}).size, 0);
});

test('biên: route thừa chỉ vào registry khi trùng một link thật (lọc theo links)', () => {
 const used = snapshotUsedGoPaths({note: '/go/snapshot-khong-co-link /go/snapshot-co-link.html'});
 const links = [{goPath: '/go/snapshot-co-link'}, {goPath: '/go/snapshot-khac'}];
 assert.deepEqual(links.filter(l => used.has(l.goPath)).map(l => l.goPath), ['/go/snapshot-co-link']);
});
