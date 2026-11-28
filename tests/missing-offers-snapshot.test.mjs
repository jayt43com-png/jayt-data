import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {collectWalletOffers, parseWalletOffers, runWalletOffersJob} from '../scripts/wallet-offers-job.mjs';
import {fableCoupons} from '../lib/fable-inputs.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {offersFixture, now} from './fixtures/V2-11477/offers.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = await offersFixture(), options = {now, fixtureOnly: true};
const parse = wallet => parseWalletOffers(wallet.html, wallet.source, options);
const capture = await collectWalletOffers({sources: fixture.wallets.map(wallet => wallet.source)}, {...options,
 fetchImpl: async url => new Response(fixture.wallets.find(wallet => wallet.source.source_url === url).html,
  {headers: {'content-type': 'text/html'}})});
const build = (records = fixture.records, wallets = capture.records, links = fixture.links) => buildSnapshot(
 {fixtureOnly: true, feeds: {records}, walletOffers: {fixtureOnly: true, status: 'READY', records: wallets}, links}, {now, allowFixtures: true});
const items = snapshot => snapshot.shelves.flatMap(shelf => shelf.items);
const walletItems = snapshot => items(snapshot).filter(row => row.id.includes('wallet:'));

for (const [idea, brands] of [['YN-01', ['Agoda', 'Vexere']], ['YN-02', ['GoGi', 'Golden Gate']], ['YN-09', ['VNPAY', 'MoMo', 'ZaloPay']]]) {
 test(`${idea}: nguồn đủ -> mỗi thương hiệu có ưu đãi hợp lệ trong snapshot`, () => {
  assert.equal(capture.status, 'READY');
  const snapshot = build();
  assert.deepEqual(validateSnapshot(snapshot, schema, {now, links: fixture.links, allowFixtures: true}), {status: 'PASS', errors: []});
  for (const brand of brands) {
   const item = items(snapshot).find(row => row.title.includes(brand));
   assert.ok(item, brand);
   assert.equal(item.status, 'AVAILABLE');
   assert.equal(item.goPath, item.source.goPath);
   assert.match(item.goPath, /^\/go\/snapshot-/);
   assert.ok(Date.parse(item.expiresAt) > now);
   assert.ok(Date.parse(item.source.checkedAt) <= now);
  }
  assert.equal(snapshot.schema, 'site-snapshot-v1');
  assert.ok(snapshot.shelves.find(row => row.id === 'my-cabinet').emptyReason);
 });
}

for (const wallet of fixture.wallets) {
 const provider = wallet.source.provider;
 test(`${provider}: mẫu có trường hành động -> giữ tên, nguồn và phân loại đúng số`, () => {
  const rows = parse(wallet), row = rows[0];
  assert.equal(row.title, wallet.title);
  assert.equal(row.product_url, wallet.link.destination_url);
  assert.equal(row.scope, 'platform_wide');
  assert.equal(row.source, 'fixture');
  assert.equal(row.observed_at, new Date(now).toISOString());
  const coupon = fableCoupons({walletOffers: {fixtureOnly: true, records: rows}, links: fixture.links}, {now, allowFixtures: true}).records[0];
  assert.equal(coupon.classification.discount_value, 30000);
  assert.equal(coupon.classification.minimum_spend, 300000);
  assert.equal(coupon.classification.new_customer_only, false);
  assert.equal(coupon.classification.all_categories, true);
  const item = walletItems(build([], rows))[0];
  assert.equal(item.code, 'VI30');
  assert.equal(item.terms, wallet.conditions);
  assert.equal(item.source.checkedAt, row.observed_at);
  assert.equal(item.goPath, wallet.link.goPath);
 });

 test(`${provider}: thiếu trường đã khai báo hoặc mẫu sai -> giữ nguồn, không xuất thiếu`, () => {
  for (const field of ['title', 'product_url', 'scope']) {
   const {start, end} = wallet.source.template[field];
   assert.throws(() => parse({...wallet, html: wallet.html.replace(new RegExp(`${start}.*?${end}`), '')}), /SOURCE_STRUCTURE_CHANGED/);
   const source = structuredClone(wallet.source); source.template[field] = {start: '', end};
   assert.throws(() => parse({...wallet, source}), /SOURCE_TEMPLATE_REQUIRED/);
  }
  const row = parse(wallet)[0];
  for (const field of ['source', 'observed_at', 'expires_at', 'title', 'product_url', 'scope', 'conditions']) {
   const invalid = {...row}; delete invalid[field];
   assert.deepEqual(walletItems(build([], [invalid])), [], field);
  }
  assert.deepEqual(walletItems(build([], [row], [])), []);
  const links = structuredClone(fixture.links);
  links.find(link => link.goPath === wallet.link.goPath).redirect_report.results[0].final_url = wallet.link.destination_url;
  assert.deepEqual(walletItems(build([], [row], links)), []);
 });

 test(`${provider}: hết hạn đúng biên, trùng mã khác id và danh sách rỗng -> đúng hợp đồng`, () => {
  const row = parse(wallet)[0];
  assert.deepEqual(walletItems(build([], [{...row, expires_at: new Date(now).toISOString()}])), []);
  assert.equal(walletItems(build([], [{...row, expires_at: new Date(now + 1).toISOString()}]))[0].expiresAt, new Date(now + 1).toISOString());
  assert.deepEqual(walletItems(build([], [{...row, observed_at: new Date(now - 86400000).toISOString()}])), []);
  assert.equal(walletItems(build([], [row, row])).length, 1);
  assert.equal(walletItems(build([], [row, {...row, voucher_id: row.voucher_id + '-2'}])).length, 2);
  assert.deepEqual(walletItems(build([], [])), []);
 });

 test(`${provider}: 500 bản ghi lỗi hoặc vượt giới hạn -> không xuất rác, còn xử lý bản đúng`, () => {
  const row = parse(wallet)[0];
  const invalid = Array.from({length: 499}, (_, i) => ({...row, voucher_id: `invalid-${i}`, source: ''}));
  assert.deepEqual(walletItems(build([], invalid)), []);
  assert.equal(walletItems(build([], [...invalid, row]))[0].code, row.code);
  assert.deepEqual(walletItems(build([], [...invalid, row, row])), []);
 });
}

test('job ví: 403, 0 dòng hoặc lỗi tải -> HELD, LEO_THANG và không ghi đè', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-11477-'));
 try {
  const configFile = join(root, 'sources.json'), outputFile = join(root, 'offers.json');
  await writeFile(configFile, JSON.stringify({sources: [fixture.wallets[0].source]}));
  const old = JSON.stringify({records: parse(fixture.wallets[0])});
  for (const fetchImpl of [async () => new Response('', {status: 403}),
   async () => new Response('<html></html>', {headers: {'content-type': 'text/html'}}), async () => { throw Error('network'); }]) {
   await writeFile(outputFile, old);
   const result = await runWalletOffersJob({execute: true, configFile, outputFile}, {...options, fetchImpl});
   assert.equal(result.status, 'HELD');
   assert.equal(result.escalation, 'LEO_THANG');
   assert.equal(result.writes, 0);
   assert.equal(await readFile(outputFile, 'utf8'), old);
  }
  // Repository defaults disable unapproved sources, so this command stays offline.
  const result = spawnSync(process.execPath, ['scripts/wallet-offers-job.mjs', '--execute'], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).escalation, 'LEO_THANG');
  assert.match(result.stderr, /LEO_THANG/);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('đột biến: bỏ trường đích mua -> test hợp đồng bắt được lỗi', async () => {
 const url = new URL('../scripts/wallet-offers-job.mjs', import.meta.url);
 const source = await readFile(url, 'utf8');
 const original = "['title', 'product_url', 'scope']";
 assert.ok(source.includes(original));
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(source.replace(original, "['title', 'scope']")).toString('base64')}`);
 assert.throws(() => assert.equal(mutant.parseWalletOffers(fixture.wallets[0].html, fixture.wallets[0].source, options)[0].product_url,
  fixture.wallets[0].link.destination_url), {code: 'ERR_ASSERTION'});
});
