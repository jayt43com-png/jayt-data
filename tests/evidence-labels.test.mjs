import test from 'node:test';
import assert from 'node:assert/strict';
import {evidenceText, BANNED} from '../lib/evidence-labels.mjs';

const ev = (tier, saving_vnd = 45000, price_history_days = 12) => ({tier, label_key: 'evidence_' + tier.toLowerCase(), price_history_days, saving_vnd});
test('each proving tier returns plain Vietnamese with money formatted', () => {
 assert.equal(evidenceText(ev('E1')), 'Rẻ hơn giá thường 45.000đ (JayT theo dõi 12 ngày)');
 assert.equal(evidenceText(ev('E2')), 'Thấp nhất 12 ngày qua (JayT theo dõi)');
 assert.equal(evidenceText(ev('E3')), 'Vừa giảm 45.000đ so với lần JayT ghi trước');
 assert.equal(evidenceText(ev('E4')), 'Mã giảm 45.000đ, xem điều kiện đơn tại sàn');
 assert.equal(evidenceText(ev('E7')), 'Rẻ hơn 45.000đ so với giá niêm yết của sàn');
});
test('no tier, unknown tier, E5/E6 (rules not approved) -> no text', () => {
 for (const tier of [null, undefined, 'E5', 'E6', 'E9']) assert.equal(evidenceText({tier, saving_vnd: 1000, price_history_days: 9}), null);
 assert.equal(evidenceText(null), null);
});
test('missing or non-positive saving, or fewer than 7 history days, never produces reduction wording', () => {
 assert.equal(evidenceText(ev('E1', null)), null); assert.equal(evidenceText(ev('E3', 0)), null); assert.equal(evidenceText(ev('E4', -5)), null);
 assert.equal(evidenceText(ev('E1', 45000, 6)), null); assert.equal(evidenceText(ev('E2', 0, 3)), null); assert.equal(evidenceText(ev('E2', 0, 12)), null);
});
test('wording passes the banned-word gate', () => {
 for (const tier of ['E1', 'E2', 'E3', 'E4', 'E7']) assert.equal(BANNED.test(evidenceText(ev(tier))), false);
});
