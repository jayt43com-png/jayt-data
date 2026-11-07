import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {dailyFunnel, funnelMarkdown} from '../scripts/daily-funnel.mjs';

export async function testDailyFunnel() {
 const fixture = JSON.parse(await readFile(new URL('../fixtures/daily-funnel.sample.json', import.meta.url), 'utf8'));
 const day = '2026-11-07';
 const report = await dailyFunnel(fixture, day);
 const shopee = report.rows.find(row => row.merchant === 'shopee');
 assert.equal(shopee.go_clicks, 2);
 assert.equal(shopee.orders, 2, 'Two clicks must not multiply orders or commission');
 assert.equal(shopee.commission_vnd, 1234.5);
 assert.equal(shopee.confirmed_commission_vnd, 234.5);
 assert.equal(report.rows.find(row => row.merchant === 'lazada').orders, 0);
 assert.equal(report.rows.find(row => row.merchant === 'tiktokshop').orders, null);
 assert.equal(report.rows.find(row => row.merchant === 'tiktokshop').attribution, 'thiếu');
 assert.equal(report.rows.find(row => row.merchant === 'tikivn' && row.industry === 'sach').orders, null,
  'Unattributed Tiki order must not be assigned to a clicked article');
 assert.equal(report.rows.find(row => row.merchant === 'tikivn' && row.industry === 'thiếu').orders, 1);
 assert.equal(report.status, 'MISSING_DATA');
 const md = funnelMarkdown(report);
 assert.ok(md.includes('| shopee | gia-dung | facebook | social | campaign-1 | post-1 | 2 | 2 | 1234.5 | 1 | 234.5 |'));
 assert.ok(md.includes('thiếu'));
 const copy = () => structuredClone(fixture);
 let input = copy(); delete input.accesstrade;
 assert.ok((await dailyFunnel(input, day)).rows.every(row => row.orders === null));
 input = copy(); input.accesstrade.rows = [];
 assert.ok((await dailyFunnel(input, day)).rows.every(row => row.orders === null), 'Empty source is not scoped zero');
 input = copy();
 input.accesstrade = {schema: 'jayt-affiliate-report-v1', status: 'MISSING_DATA', currency: null,
  source: {complete: true, contract_verified: true}, window: {from_day: day, to_day: day},
  merchants: [{merchant: 'shopee', daily: [{day, orders: 3, commission: 90,
   confirmed_orders: 1, confirmed_commission: 30}]}]};
 let native = await dailyFunnel(input, day);
 let unattributed = native.rows.find(row => row.merchant === 'shopee' && row.industry === 'thiếu');
 assert.equal(unattributed.orders, 3);
 assert.equal(unattributed.commission_vnd, null, 'Unconfirmed source currency cannot be called VND');
 assert.equal(unattributed.attribution, 'thiếu');
 input.accesstrade.currency = 'VND';
 native = await dailyFunnel(input, day);
 assert.equal(native.rows.find(row => row.industry === 'thiếu').commission_vnd, 90);
 input = copy(); input.click_events.push({...fixture.click_events[0], created_at: '2026-11-06T16:59:59Z'},
  {...fixture.click_events[0], created_at: '2026-11-07T17:00:00Z'},
  {...fixture.click_events[0], event: 'view'}, {...fixture.click_events[0], redirected: false});
 assert.equal((await dailyFunnel(input, day)).rows.find(row => row.merchant === 'shopee').go_clicks, 2);
 input = copy(); input.accesstrade.rows[0].utm_content = 'post-2';
 assert.equal((await dailyFunnel(input, day)).rows.find(row => row.merchant === 'shopee' && row.utm_content === 'post-1').orders, null);
 const privateValues = ['PRIVATE-NAME', '0901234567', 'person@example.com', 'PRIVATE-ORDER', 'PRIVATE-TOKEN'];
 input = copy();
 for (const raw of [...input.click_events, ...input.accesstrade.rows]) {
  Object.assign(raw, {customer_name: privateValues[0], phone: privateValues[1], email: privateValues[2],
   order_id: privateValues[3], token: privateValues[4], ip: '192.0.2.1', user_agent: 'PRIVATE-AGENT',
   utm_source: privateValues[2], utm_medium: privateValues[1], utm_campaign: privateValues[0], utm_content: privateValues[3]});
 }
 const safe = await dailyFunnel(input, day);
 const serialized = JSON.stringify(safe) + funnelMarkdown(safe);
 for (const value of [...privateValues, '192.0.2.1', 'PRIVATE-AGENT']) assert.ok(!serialized.includes(value));
 const allowedKeys = ['merchant', 'industry', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content',
  'go_clicks', 'orders', 'commission_vnd', 'confirmed_orders', 'confirmed_commission_vnd', 'attribution', 'missing'].sort();
 for (const row of safe.rows) assert.deepEqual(Object.keys(row).sort(), allowedKeys);
 for (const change of [
  value => { value.accesstrade.complete = false; },
  value => { value.accesstrade.currency = null; },
  value => { value.accesstrade.rows.push({...value.accesstrade.rows[0]}); },
  value => { value.accesstrade.rows[0].orders = -1; },
  value => { value.accesstrade.rows[0].commission_vnd = '1.234'; },
  value => { value.accesstrade.rows[0].commission_vnd = Number.MAX_SAFE_INTEGER; },
  value => { value.accesstrade.rows[0].confirmed_orders = 3; },
  value => { value.accesstrade.rows[0].commission_vnd = null; value.accesstrade.rows[0].confirmed_commission_vnd = 1; },
  value => { value.click_events[0].created_at = '2026-11-07T00:00:00'; },
  value => { value.articles[0].utm_content = 'person@example.com'; }
 ]) {
  input = copy(); change(input);
  await assert.rejects(() => dailyFunnel(input, day));
 }
 await assert.rejects(() => dailyFunnel(fixture, '2026-02-30'));
 const empty = await dailyFunnel({...copy(), click_events: [], accesstrade: null}, day);
 assert.equal(empty.status, 'MISSING_DATA'); assert.ok(funnelMarkdown(empty).includes('thiếu'));
 const directory = await mkdtemp(new URL('../.tmp-funnel-', import.meta.url));
 try {
  const prefix = fileURLToPath(new URL('daily', pathToFileURL(directory + '/')));
  const stdout = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/daily-funnel.mjs', import.meta.url)),
   fileURLToPath(new URL('../fixtures/daily-funnel.sample.json', import.meta.url)), day, prefix], {encoding: 'utf8'});
  assert.equal(JSON.parse(stdout).rows, report.rows.length);
  assert.deepEqual(JSON.parse(await readFile(prefix + '.json', 'utf8')), report);
  assert.equal(await readFile(prefix + '.md', 'utf8'), md);
 } finally { await rm(directory, {recursive: true, force: true}); }
 console.log('PASS: daily funnel SQL, VN day, exact dimensions, no multiplied money, missing vs zero, privacy and offline CLI.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
 await testDailyFunnel();
}
