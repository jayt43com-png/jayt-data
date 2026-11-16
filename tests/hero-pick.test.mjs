import assert from 'node:assert/strict';
import {test} from 'node:test';
import {heroScore, pickHeroIndex, promoteHero} from '../lib/hero-pick.mjs';

const card = (id, extra = {}) => ({id, title: 'San pham ' + id, image: 'https://x/a.jpg', priceVnd: 100000, saving_vnd: 50000, sold: 0, ...extra});
test('hero score needs a picture, a price and a real saving', () => {
 assert.equal(heroScore(card('a', {image: null})), 0);
 assert.equal(heroScore(card('a', {saving_vnd: 0})), 0);
 assert.equal(heroScore(card('a', {priceVnd: 0})), 0);
 assert.ok(heroScore(card('a', {sold: 1000})) > heroScore(card('a', {sold: 0})));
});
test('hero: biggest saving x popularity wins, a book only when nothing else qualifies', () => {
 const items = [card('book-1', {title: 'Sách Tư Tưởng Việt Nam', saving_vnd: 400000}), card('b', {saving_vnd: 300000, sold: 200}), card('c', {saving_vnd: 900000, sold: 5})];
 assert.equal(pickHeroIndex(items), 2);
 assert.equal(pickHeroIndex([items[0], card('x', {image: null})]), 0);
 assert.equal(pickHeroIndex([]), -1);
});
test('promote: the chosen card goes first, the rest keep their order, an already-first hero changes nothing', () => {
 const items = [card('a', {saving_vnd: 10000}), card('b', {saving_vnd: 20000}), card('c', {saving_vnd: 900000})];
 const out = promoteHero(items);
 assert.deepEqual(out.items.map(i => i.id), ['c', 'a', 'b']);
 assert.deepEqual(out.moved, {from: 2, id: 'c'});
 assert.equal(promoteHero(out.items).moved, null);
 assert.equal(items.length, 3);
});