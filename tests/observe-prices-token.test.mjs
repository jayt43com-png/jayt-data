import test from 'node:test';
import assert from 'node:assert/strict';
import {fileAccessTradeToken} from '../scripts/observe-prices-job.mjs';

test('file token is read from the collector env file', () => {
 assert.equal(fileAccessTradeToken('PUBLISHER_ID=1\r\nACCESSTRADE_API_TOKEN= abc123 \r\n'), 'abc123');
});
test('missing or empty token line gives null', () => {
 assert.equal(fileAccessTradeToken('PUBLISHER_ID=1\n'), null);
 assert.equal(fileAccessTradeToken('ACCESSTRADE_API_TOKEN=\n'), null);
 assert.equal(fileAccessTradeToken(undefined), null);
});
