import test from 'node:test';
import assert from 'node:assert/strict';
import {heldPathFor} from '../scripts/community-deals-job.mjs';

test('tệp chẩn đoán lượt hỏng không trùng tệp chính', () => {
 assert.equal(heldPathFor('state/out/community-deals.json'), 'state/out/community-deals.held.json');
 assert.equal(heldPathFor('C:\\x\\community-deals.JSON'), 'C:\\x\\community-deals.held.json');
 assert.notEqual(heldPathFor('a.json'), 'a.json');
});