import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cleanVenueName, coffeeShelfOk} from '../lib/venue-name-clean.mjs';

test('venue name: Vietnamese name first, first of several, no site tag', () => {
 assert.equal(cleanVenueName({name: 'Bo De Tam;Bodhicitta'}), 'Bo De Tam');
 assert.equal(cleanVenueName({'name:vi': 'Bữa Nó Nhau', name: 'Bua No Nhau'}), 'Bữa Nó Nhau');
 assert.equal(cleanVenueName({name: 'The Amazing Taco | In Da Nang'}), 'The Amazing Taco');
 assert.equal(cleanVenueName({name: '  Cafe   Việt Anh '}), 'Cafe Việt Anh');
 assert.equal(cleanVenueName({}, 'Fallback'), 'Fallback');
 assert.equal(cleanVenueName({}), null);
 assert.equal(cleanVenueName({name: 'x'}), null);
});
test('coffee shelf: a restaurant tagged as cafe goes to the food shelf', () => {
 assert.equal(coffeeShelfOk('Mộc Nguyên Coffee', {}), true);
 assert.equal(coffeeShelfOk('Mì Quảng Cô Sáu', {}), false);
 assert.equal(coffeeShelfOk('Quán ABC', {cuisine: 'vietnamese'}), false);
 assert.equal(coffeeShelfOk('Art Coffee', {cuisine: 'coffee_shop'}), true);
});