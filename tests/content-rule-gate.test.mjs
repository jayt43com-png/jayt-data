import assert from 'node:assert/strict';
import {test} from 'node:test';
import {contentRuleGate, sentencesOf} from '../lib/content-rule-gate.mjs';

const reasons = result => result.violations.map(row => row.reason);
const one = (text, kind) => contentRuleGate({texts: [{path: 't', text, kind}]});

test('ND-02: short warm sentences in JayT voice pass', () => {
 assert.equal(one('JayT đã xem giá giúp bạn. Mã này còn dùng được hôm nay.').passed, true);
});
test('ND-02: a sentence over 12 words fails, exactly 12 passes', () => {
 assert.deepEqual(reasons(one('Bạn nên xem kỹ điều kiện của mã này trước khi bấm mua món đồ nhé nhé')), ['SENTENCE_TOO_LONG', 'FORBIDDEN_COPY']);
 assert.equal(one('JayT thấy mã này dùng được cho đơn từ hai trăm nghìn').passed, true);
});
test('ND-02: decimal prices and dates do not split or inflate sentences', () => {
 assert.deepEqual(sentencesOf('Giá 239.000đ hôm nay. Hết hạn 21.11 nhé'), ['Giá 239000đ hôm nay', 'Hết hạn 2111 nhé']);
 assert.equal(one('Giá còn 239.000đ, thấp hơn hôm qua 20.000đ').passed, true);
});
test('ND-02: JayT calls the reader "bạn"; corporate or first-person address fails', () => {
 for (const text of ['Chúng tôi chọn món này cho bạn', 'Quý khách nên xem mã này', 'Tôi thấy món này ổn']) assert.ok(reasons(one(text)).includes('ADDRESS_NOT_JAYT_BAN'), text);
});
test('ND-02: the brand closing line must be exact on a closing slot', () => {
 assert.equal(one('Đáng tiền thì JayT mới nói', 'closing').passed, true);
 assert.equal(one('Đáng tiền thì JayT mới nói.', 'closing').passed, true);
 assert.deepEqual(reasons(one('Đáng giá thì JayT mới nói', 'closing')), ['BRAND_CLOSING_EXACT']);
 assert.deepEqual(reasons(one('Mã này dùng được. Đáng tiền thì JayT mới nói', 'closing')), ['BRAND_CLOSING_EXACT']);
});
test('ND-02: a misquoted closing line in ordinary copy fails, the exact line as its own sentence passes', () => {
 assert.deepEqual(reasons(one('Hay thì JayT mới nói')), ['BRAND_CLOSING_EXACT']);
 assert.equal(one('Mã này dùng được hôm nay. Đáng tiền thì JayT mới nói').passed, true);
});
test('ND-02: empty text and NG-01 words are refused', () => {
 assert.deepEqual(reasons(one('  ')), ['TEXT_REQUIRED']);
 assert.ok(reasons(one('JayT nhận hoa hồng từ sàn')).includes('FORBIDDEN_COPY'));
});
test('ND-04: a tip needs text, a real source field and a display condition', () => {
 const tip = {path: 'tip1', text: 'Mã này chỉ áp cho đơn từ 200.000đ. Đọc kỹ điều kiện trước khi bấm.', field: 'min_spend_vnd', when: 'min_spend_vnd > 0'};
 assert.equal(contentRuleGate({tips: [tip]}).passed, true);
 for (const key of ['field', 'when', 'text']) assert.deepEqual(reasons(contentRuleGate({tips: [{...tip, [key]: ''}]})), ['TIP_SOURCE_FIELD_AND_CONDITION_REQUIRED'], key);
});
test('ND-04: a tip over 22 words fails', () => {
 const text = Array.from({length: 23}, (_v, i) => 'chữ' + i).join(' ');
 assert.ok(reasons(contentRuleGate({tips: [{text, field: 'f', when: 'w'}]})).includes('TIP_TOO_LONG'));
});
test('counts and status report every violation', () => {
 const result = contentRuleGate({texts: [{text: 'Tôi chọn giúp bạn'}], tips: [{text: 'x'}]});
 assert.equal(result.status, 'FAIL'); assert.equal(result.counts['ND-02'], 1); assert.equal(result.counts['ND-04'], 1);
});
