import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {DAY} from '../lib/recurring-events.mjs';
import {now, links, linkConfig} from '../fixtures/entertainment.sample.mjs';

const destination = links[0].destination_url;
const options = () => ({links: structuredClone(links), now, fixtureOnly: true, config: linkConfig});
const missing = reason => ({href: null, affiliate_status: reason, needs_affiliate: true});

test('affiliate: chứng cứ hợp lệ -> trả đường mua đã xác minh', () => {
 assert.deepEqual(entertainmentAction(destination, options()),
  {href: links[0].goPath, affiliate_status: 'VERIFIED_CAPTURE', needs_affiliate: false});
});

test('đích: rỗng, null, số không, âm và rất lớn -> từ chối', () => {
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER, 'http://example.com'])
  assert.deepEqual(entertainmentAction(value, options()), missing('DESTINATION_MISSING_OR_INVALID'));
});

test('liên kết: rỗng, trùng đích hoặc trùng đường mua -> từ chối đúng lý do', () => {
 assert.deepEqual(entertainmentAction(destination, {...options(), links: []}), missing('MISSING_AFFILIATE'));
 const duplicate = options(); duplicate.links.push(structuredClone(duplicate.links[0]));
 assert.deepEqual(entertainmentAction(destination, duplicate), missing('AMBIGUOUS_GO_BINDING'));
 const pathCollision = options(); pathCollision.links[1].goPath = pathCollision.links[0].goPath;
 assert.deepEqual(entertainmentAction(destination, pathCollision), missing('UNVERIFIED_GO_BINDING'));
});

test('chứng cứ: trạng thái sai hoặc thiếu quyền sở hữu -> từ chối', () => {
 const badStatus = options(); badStatus.links[0].status = 'pending';
 assert.deepEqual(entertainmentAction(destination, badStatus), missing('UNVERIFIED_GO_BINDING'));
 const noOwnership = options(); noOwnership.links[0].aff_link = destination;
 assert.deepEqual(entertainmentAction(destination, noOwnership), missing('AFFILIATE_OWNERSHIP_OR_CAMPAIGN_INVALID'));
});

test('thời gian chứng cứ: trước và đúng bảy ngày -> chỉ nhận trước hạn', () => {
 const before = options(); before.links[0].redirect_report.checked_at = new Date(now - 7 * DAY + 1).toISOString();
 assert.equal(entertainmentAction(destination, before).href, links[0].goPath);
 const at = options(); at.links[0].redirect_report.checked_at = new Date(now - 7 * DAY).toISOString();
 assert.deepEqual(entertainmentAction(destination, at), missing('FINAL_TRACKING_NOT_WITNESSED'));
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER]) {
  const invalid = options(); invalid.links[0].redirect_report.checked_at = value;
  assert.deepEqual(entertainmentAction(destination, invalid), missing('FINAL_TRACKING_NOT_WITNESSED'));
 }
});

test('đột biến: đổi >= thành > ở hạn bảy ngày -> kiểm tra ranh giới bắt lỗi', async () => {
 const url = new URL('../lib/entertainment-links.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 const original = 'now - at >= 7 * DAY';
 assert.ok(source.includes(original));
 const mutant = source.replace(original, 'now - at > 7 * DAY')
  .replaceAll("'../config/campaign-permissions.json'", `'${new URL('../config/campaign-permissions.json', url).href}'`)
  .replaceAll("'./truth-and-affiliate-guard.mjs'", `'${new URL('./truth-and-affiliate-guard.mjs', url).href}'`)
  .replaceAll("'./data-window.mjs'", `'${new URL('./data-window.mjs', url).href}'`)
  .replaceAll("'./recurring-events.mjs'", `'${new URL('./recurring-events.mjs', url).href}'`);
 const {entertainmentAction: mutated} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 const at = options(); at.links[0].redirect_report.checked_at = new Date(now - 7 * DAY).toISOString();
 assert.throws(() => assert.deepEqual(mutated(destination, at), missing('FINAL_TRACKING_NOT_WITNESSED')), assert.AssertionError);
});
