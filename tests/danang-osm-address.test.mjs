import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formatAddress, fromTags, fromNominatim, enrichAddresses} from '../scripts/danang-osm-address.mjs';

test('address: number + street + area; no street means no address', () => {
 assert.equal(formatAddress({housenumber: '46', street: 'Trần Phú', suburb: 'Phường Hải Châu 1', district: 'Hải Châu'}), '46 Trần Phú, Phường Hải Châu 1, Hải Châu');
 assert.equal(formatAddress({street: 'Hải Phòng'}), 'Hải Phòng');
 assert.equal(formatAddress({housenumber: '9', suburb: 'Hải Châu'}), null);
 assert.equal(formatAddress({street: 'Lê Duẩn', suburb: 'Hải Châu', district: 'Hải Châu'}), 'Lê Duẩn, Hải Châu');
 assert.equal(formatAddress({}), null);
 assert.equal(formatAddress(), null);
});
test('address from OSM tags and from a Nominatim answer', () => {
 assert.equal(fromTags({'addr:housenumber': '29', 'addr:street': 'Mỹ An 5', 'addr:suburb': 'Ngũ Hành Sơn'}), 'Số 29 Mỹ An 5, Ngũ Hành Sơn');
 assert.equal(fromTags({name: 'x'}), null);
 assert.equal(fromNominatim({address: {house_number: '5', road: 'Bạch Đằng', suburb: 'Hải Châu 1', city_district: 'Hải Châu'}}), 'Số 5 Bạch Đằng, Hải Châu 1, Hải Châu');
 assert.equal(fromNominatim({address: {city: 'Đà Nẵng'}}), null);
});
test('enrich: only places without an address are looked up, results cached, an unreachable service stops after 5 failures', async () => {
 const places = [{id: 'a', lat: 16, lon: 108, address: '1 X'}, {id: 'b', lat: 16.1, lon: 108.1, address: null}];
 let calls = 0;
 const ok = async () => { calls++; return {status: 200, json: async () => ({address: {road: 'Trần Phú'}})}; };
 const result = await enrichAddresses(places, {fetchImpl: ok, wait: async () => {}});
 assert.equal(calls, 1); assert.equal(places[1].address, 'Trần Phú'); assert.equal(result.withAddress, 2);
 const down = Array.from({length: 9}, (_, i) => ({id: 'p' + i, lat: 16, lon: 108, address: null}));
 let tries = 0;
 const bad = await enrichAddresses(down, {fetchImpl: async () => { tries++; throw new Error('down'); }, wait: async () => {}});
 assert.equal(tries, 5); assert.equal(bad.withAddress, 0);
});