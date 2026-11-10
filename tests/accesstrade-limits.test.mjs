import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {get} from '../src/accesstrade.js';

const big = bytes => JSON.stringify({data: [], pad: 'x'.repeat(bytes)});
const respond = text => async () => new Response(text, {status: 200, headers: {'content-type': 'application/json'}});

test('a 5 MB response is refused by default (coupon pages) and accepted only with the campaign limit', async () => {
 const text = big(5 * 1024 * 1024);
 await assert.rejects(get('https://api.accesstrade.vn/v1/offers_informations/coupon?limit=50&page=1', 't', respond(text)), /MAX_BYTES/);
 const accepted = await get('https://api.accesstrade.vn/v1/campaigns?approval=successful&limit=50&page=1', 't', respond(text), Date.now, 32 * 1024 * 1024);
 assert.equal(accepted.text.length, text.length);
});

test('even the campaign limit stops a runaway response', async () => {
 await assert.rejects(get('https://api.accesstrade.vn/v1/campaigns?page=1', 't', respond(big(33 * 1024 * 1024)), Date.now, 32 * 1024 * 1024), /MAX_BYTES/);
});

test('only the campaigns listing is read with the larger limit (09/11: 14 MB listing broke every cron run)', async () => {
 const source = await readFile(new URL('../src/accesstrade.js', import.meta.url), 'utf8');
 assert.match(source, /campaign \? MAX_CAMPAIGN_BYTES : MAX_BYTES/);
 assert.match(source, /MAX_CAMPAIGN_BYTES = 32 \* 1024 \* 1024/);
});
