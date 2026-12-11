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

// 11/12 M3: data_runs 91/92 AbortError đúng 10 giây -> chờ dài hơn + thử lại một lần, quá giờ ghi API_TIMEOUT.
test('jayt-data-live: campaign chờ 45 giây, trang khác 20 giây, AbortError thử lại 1 lần rồi API_TIMEOUT', async () => {
 const live = await readFile(new URL('../src/jayt-data-live.js', import.meta.url), 'utf8');
 assert.match(live, /maxBytes > MAX_BYTES \? 45e3 : 2e4/);
 assert.match(live, /error\?\.name !== "AbortError"\) throw error; if \(lan >= 1\) throw Error\("API_TIMEOUT"\)/);
 assert.match(live, /var MAX_CAMPAIGN_BYTES = 32 \* 1024 \* 1024/);
});
