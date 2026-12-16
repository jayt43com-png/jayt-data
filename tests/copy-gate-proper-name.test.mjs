import test from 'node:test';
import assert from 'node:assert/strict';
import {copyGate} from '../lib/copy-gate.mjs';

test('tên quán Cơm gà A Hải qua cổng chữ', () => {
 assert.equal(copyGate('Cơm gà A Hải (Thái Phiên)'), true);
 assert.equal(copyGate('Cơm gà A Hải'), true);
});

test('chữ "A" đứng riêng trong câu khác vẫn bị chặn', () => {
 assert.equal(copyGate('Quán A Hải'), false);
 assert.equal(copyGate('Ghé quán ăn trưa a'), false);
 assert.equal(copyGate('Cơm gà A Hải ngon a'), false);
});
