import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildShopeeShopVoucherCoverage as build, runShopeeShopVoucherCoverage as run} from '../scripts/shopee-shop-voucher-coverage.mjs';

const now = Date.parse('2026-11-19T06:00:00Z'), observed_at = new Date(now).toISOString();
const script = fileURLToPath(new URL('../scripts/shopee-shop-voucher-coverage.mjs', import.meta.url));
const conditionsModule = new URL('../lib/voucher-conditions.mjs', import.meta.url).href;
const readScriptSource = async () => (await readFile(script, 'utf8')).replace("from '../lib/voucher-conditions.mjs'", `from '${conditionsModule}'`);
const fixtureRoot = fileURLToPath(new URL('./fixtures/V2-10743/', import.meta.url));
const coupon = (shop, id = 'v-' + shop, extra = {}) => ({platform: 'shopee', scope: 'shop',
 shop_id: shop, voucher_id: id, code: 'CÙNG MÃ', source: 'fixture', observed_at, ...extra});
const deal = (shop, extra = {}) => ({platform: 'shopee', shop_id: shop, id: 'p-' + shop,
 source: 'fixture', observed_at, ...extra});
const report = (coupons, deals = []) => build(coupons, deals, {now});
async function fixture(fn) {
 await mkdir(fixtureRoot, {recursive: true});
 const directory = await mkdtemp(join(fixtureRoot, 'run-'));
 try {
  await mkdir(join(directory, 'state/out'), {recursive: true});
  await mkdir(join(directory, 'state/cloud'), {recursive: true});
  const couponFile = join(directory, 'state/out/coupons-optimized.json');
  const dealFile = join(directory, 'state/cloud/snapshot-input.json');
  const outputFile = join(directory, 'state/out/shopee-shop-voucher-coverage.json');
  await writeFile(couponFile, JSON.stringify({schema: 'jayt-coupons-optimized-v1', coupons: [coupon('1'), coupon('2')]}));
  await writeFile(dealFile, JSON.stringify({catalog: {records: [deal('1')]}}));
  await fn({directory, couponFile, dealFile, outputFile, now});
 } finally { await rm(directory, {recursive: true, force: true}); }
}
const cli = (directory, args = []) => spawnSync(process.execPath, [script, ...args],
 {cwd: directory, encoding: 'utf8', timeout: 10000});

const workflowFile = new URL('../.github/workflows/feed-jobs.yml', import.meta.url);
function scheduledCommand(workflow) {
 assert.match(workflow, /schedule:\s*\n[\s\S]*?cron:/);
 const steps = workflow.split(/(?=^      - name:)/m);
 const collect = steps.findIndex(step => step.includes('run: node scripts/cloud-feed-jobs.mjs --live'));
 const report = steps.findIndex(step => step.includes('run: node scripts/shopee-shop-voucher-coverage.mjs'));
 assert.ok(collect >= 0 && report > collect, 'coverage must run after collection');
 assert.match(steps[report], /^        if: env.FIXTURES != 'true' && steps.collect.outcome == 'success'$/m);
 const upload = steps.find(step => step.includes('name: Keep logs, state and outbox for every run'));
 assert.match(upload, /if: always\(\)/);
 assert.match(upload, /uses: \.\/(?:v2\/jayt-data\/)?\.github\/actions\/nop-artifact/);
 assert.match(upload, /^            state\/out\/shopee-shop-voucher-coverage.json$/m);
 const command = steps[report].match(/run: node (.+)/)[1].trim().split(/\s+/);
 assert.deepEqual(command, ['scripts/shopee-shop-voucher-coverage.mjs']);
 return command;
}
async function scheduledRun(directory) {
 const [file, ...args] = scheduledCommand(await readFile(workflowFile, 'utf8'));
 return spawnSync(process.execPath, [fileURLToPath(new URL('../' + file, import.meta.url)), ...args],
  {cwd: directory, encoding: 'utf8', timeout: 10000});
}

test('scheduled coverage: collected coupon and deal files -> exact report and retained inputs', async () => {
 await fixture(async options => {
  const before = await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8')));
  const result = await scheduledRun(options.directory);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(await readFile(options.outputFile, 'utf8'));
  assert.equal(output.shops_with_vouchers, 2);
  assert.equal(output.shops_with_vouchers_and_deals, 1);
  assert.equal(output.shops_with_vouchers_without_deals, 1);
  assert.equal(output.coverage_ratio, 1 / 2);
  assert.deepEqual(output.top_missing_shops, [{shop_id: '2', voucher_count: 1}]);
  assert.deepEqual(output.input_files, {coupons: 'state/out/coupons-optimized.json', deals: 'state/cloud/snapshot-input.json'});
  assert.deepEqual(JSON.parse(result.stdout), output);
  assert.deepEqual(await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8'))), before);
 });
});

test('scheduled coverage: missing or invalid feed -> failure preserves previous report', async () => {
 await fixture(async options => {
  await writeFile(options.outputFile, 'previous-report');
  for (const file of [options.couponFile, options.dealFile]) {
   const before = await readFile(file, 'utf8');
   await rm(file);
   assert.equal((await scheduledRun(options.directory)).status, 1);
   assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
   await writeFile(file, '{}');
   assert.equal((await scheduledRun(options.directory)).status, 1);
   assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
   await writeFile(file, before);
  }
 });
});

test('scheduled coverage: empty and over-20-shop feeds -> finite ratio and top-20 ranking', async () => {
 await fixture(async options => {
  for (const count of [0, 25]) {
   const coupons = Array.from({length: count}, (_, index) => coupon(String(index + 1)));
   if (count) coupons.push(coupon('25', 'extra'));
   await writeFile(options.couponFile, JSON.stringify({schema: 'jayt-coupons-optimized-v1', coupons}));
   await writeFile(options.dealFile, JSON.stringify({catalog: {records: []}}));
   const result = await scheduledRun(options.directory);
   assert.equal(result.status, 0, result.stderr);
   const output = JSON.parse(await readFile(options.outputFile, 'utf8'));
   assert.equal(output.shops_with_vouchers, count);
   assert.equal(output.shops_with_vouchers_without_deals, count);
   assert.equal(output.coverage_ratio, 0);
   assert.equal(output.top_missing_shops.length, Math.min(count, 20));
   if (count) assert.deepEqual(output.top_missing_shops[0], {shop_id: '25', voucher_count: 2});
  }
 });
});

test('scheduled coverage: removed call, unsafe guard or missing artifact -> wiring assertion catches mutations', async () => {
 const workflow = await readFile(workflowFile, 'utf8');
 scheduledCommand(workflow);
 const step = workflow.split(/(?=^      - name:)/m)
  .find(value => value.includes('run: node scripts/shopee-shop-voucher-coverage.mjs'));
 for (const mutant of [workflow.replace(step, ''),
  workflow.replace(step, step.replace("env.FIXTURES != 'true' && ", '')),
  workflow.replace(step, step.replace("steps.collect.outcome == 'success'", "steps.collect.outcome != 'skipped'")),
  workflow.replace(/^            state\/out\/shopee-shop-voucher-coverage\.json\r?$/m, '')]) {
  assert.notEqual(mutant, workflow);
  assert.throws(() => scheduledCommand(mutant), assert.AssertionError);
 }
});

test('coverage: three voucher shops and two covered -> exact counts and 2/3 ratio', () => {
 const result = report([coupon('1'), coupon('2'), coupon('3')], [deal('1'), deal('2'), deal('99')]);
 assert.equal(result.shops_with_vouchers, 3);
 assert.equal(result.shops_with_vouchers_and_deals, 2);
 assert.equal(result.shops_with_vouchers_without_deals, 1);
 assert.equal(result.coverage_ratio, 2 / 3);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '3', voucher_count: 1}]);
 assert.equal(result.generated_at, observed_at);
});

test('coverage: empty inventory -> zero finite ratio and no missing shops', () => {
 const result = report([], [deal('1')]);
 assert.equal(result.shops_with_vouchers, 0);
 assert.equal(result.shops_with_vouchers_and_deals, 0);
 assert.equal(result.shops_with_vouchers_without_deals, 0);
 assert.equal(result.coverage_ratio, 0);
 assert.deepEqual(result.top_missing_shops, []);
});

test('coverage: no deals -> all voucher shops missing; repeated deals -> shop counted once', () => {
 const coupons = [coupon('1'), coupon('2')];
 const empty = report(coupons);
 assert.equal(empty.shops_with_vouchers_without_deals, empty.shops_with_vouchers);
 assert.equal(empty.coverage_ratio, 0);
 const full = report(coupons, [deal('1'), deal('1'), deal('2')]);
 assert.equal(full.shops_with_vouchers_and_deals, 2);
 assert.equal(full.coverage_ratio, 1);
 assert.deepEqual(full.top_missing_shops, []);
});

test('identity: repeated voucher id and same code with different ids -> unique vouchers, not code count', () => {
 const result = report([coupon('1', 'a'), coupon(1, 'a'), coupon('1', 'b'), coupon('2', 'c')]);
 assert.equal(result.shops_with_vouchers, 2);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '1', voucher_count: 2}, {shop_id: '2', voucher_count: 1}]);
});

test('identity: normalized id fallback and numeric voucher id zero -> both retained', () => {
 const result = report([coupon('1', undefined, {voucher_id: undefined, id: 'normalized'}), coupon('1', 0)]);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '1', voucher_count: 2}]);
});

test('identity: one voucher id assigned to different shops -> neither inflated', () => {
 const result = report([coupon('1', 'conflict'), coupon('2', 'conflict'), coupon('3', 'valid')]);
 assert.equal(result.conflicting_voucher_ids, 1);
 assert.equal(result.shops_with_vouchers, 1);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '3', voucher_count: 1}]);
});

test('shop scope: missing scope, platform scope or invalid shop -> rejected without inferred scope', () => {
 const invalid = [coupon('1', 'a', {scope: undefined}), coupon('1', 'b', {scope: 'platform_wide'}),
  ...[undefined, null, '', '0', 0, -1, '1,2', 'shop', {}, Number.MAX_SAFE_INTEGER + 1]
   .map((shop, index) => coupon(shop, 'invalid-' + index))];
 const result = report([...invalid, coupon('2')]);
 assert.equal(result.shops_with_vouchers, 1);
 assert.equal(result.rejected_vouchers, invalid.length);
});

test('voucher: missing code or identity -> rejected instead of default identity', () => {
 const invalid = [coupon('1', null), coupon('1', ''), coupon('1', 'a', {code: ''}), coupon('1', 'b', {code: null})];
 const result = report(invalid);
 assert.equal(result.shops_with_vouchers, 0);
 assert.equal(result.rejected_vouchers, invalid.length);
});

test('platform: foreign and unknown rows -> no cross-marketplace shop matches', () => {
 const result = report([coupon('1'), coupon('2', 'foreign', {platform: 'lazada'}),
  coupon('3', 'unknown', {platform: undefined}), null],
 [deal('1', {platform: 'tiki'}), deal('1', {platform: undefined}), null]);
 assert.equal(result.shops_with_vouchers, 1);
 assert.equal(result.shops_with_vouchers_and_deals, 0);
 assert.equal(result.coverage_ratio, 0);
});

test('platform: merchant alias and trimmed numeric shop -> normalized match', () => {
 const result = report([coupon(' 12 ', 'v', {platform: undefined, merchant: 'Shopee'})], [deal(12)]);
 assert.equal(result.shops_with_vouchers_and_deals, 1);
 assert.equal(result.coverage_ratio, 1);
});

test('deal identity: explicit Shopee product URL -> covered; unrelated host -> unresolved', () => {
 for (const field of ['url', 'product_url', 'source_url']) {
  const result = report([coupon('12')], [deal(undefined, {[field]: 'https://shopee.vn/product/12/34?x=1'})]);
  assert.equal(result.shops_with_vouchers_and_deals, 1);
 }
 const result = report([coupon('12')], [deal(null, {url: 'https://shopee.vn.evil.test/product/12/34'}), deal('0')]);
 assert.equal(result.unresolved_deals, 2);
 assert.equal(result.shops_with_vouchers_and_deals, 0);
});

test('deal inventory: reference explicitly marked non-deal -> no coverage', () => {
 const result = report([coupon('1')], [deal('1', {is_deal: false})]);
 assert.equal(result.shops_with_vouchers_and_deals, 0);
});

test('inventory: expired voucher -> retained for sourcing diagnostic without eligibility claim', () => {
 const result = report([coupon('1', 'expired', {expires_at: observed_at})]);
 assert.equal(result.shops_with_vouchers, 1);
 assert.equal(result.top_missing_shops[0].voucher_count, 1);
 assert.equal(JSON.stringify(result).includes('price'), false);
});

test('ranking: more than 20 missing shops -> most vouchers first with stable shop tie order', () => {
 const coupons = Array.from({length: 25}, (_, index) => coupon(String(index + 1)));
 coupons.push(coupon('25', 'extra-1'), coupon('25', 'extra-2'), coupon('24', 'extra-3'));
 const result = report(coupons);
 assert.equal(result.shops_with_vouchers_without_deals, 25);
 assert.equal(result.top_missing_shops.length, 20);
 assert.deepEqual(result.top_missing_shops.slice(0, 2), [{shop_id: '25', voucher_count: 3}, {shop_id: '24', voucher_count: 2}]);
 assert.deepEqual(result.top_missing_shops, report([...coupons].reverse()).top_missing_shops);
 for (let index = 1; index < result.top_missing_shops.length; index++)
  assert.ok(result.top_missing_shops[index - 1].voucher_count >= result.top_missing_shops[index].voucher_count);
});

test('ranking: exactly 20 shops -> all retained; all invalid rows -> zero shops', () => {
 const coupons = Array.from({length: 20}, (_, index) => coupon(String(index + 1)));
 assert.equal(report(coupons).top_missing_shops.length, coupons.length);
 const result = report(coupons.map(row => ({...row, shop_id: 0})));
 assert.equal(result.shops_with_vouchers, 0);
 assert.equal(result.coverage_ratio, 0);
});

test('input: non-arrays and invalid clocks -> explicit failure', () => {
 for (const args of [[null, []], [[], {}], [[], [], {now: NaN}], [[], [], {now: 1e20}]])
  assert.throws(() => build(...args), /SHOP_COVERAGE_INPUT_INVALID/);
});

test('mutation: reversed coverage division -> exact ratio assertion catches error', async () => {
 const source = await readScriptSource();
 const mutant = source.replace('covered.size / shops.size', 'shops.size / covered.size');
 assert.notEqual(mutant, source);
 const module = await import('data:text/javascript,' + encodeURIComponent(mutant));
 const result = module.buildShopeeShopVoucherCoverage([coupon('1'), coupon('2'), coupon('3')],
  [deal('1'), deal('2')], {now});
 assert.throws(() => assert.equal(result.coverage_ratio, 2 / 3), assert.AssertionError);
});

test('runner: real optimized and cloud shapes -> only output changes, inputs preserved, no network', async () => {
 await fixture(async options => {
  const before = await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8')));
  const previousFetch = globalThis.fetch;
  globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
  try {
   const result = await run(options);
   assert.equal(result.coverage_ratio, 1 / 2);
   assert.deepEqual(JSON.parse(await readFile(options.outputFile, 'utf8')), result);
  } finally { globalThis.fetch = previousFetch; }
  assert.deepEqual(await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8'))), before);
  assert.deepEqual((await readdir(join(options.directory, 'state/out'))).sort(), ['coupons-optimized.json', 'shopee-shop-voucher-coverage.json']);
 });
});

test('runner: normalized arrays, couponRecords and feeds.coupons -> supported inputs', async () => {
 await fixture(async options => {
  for (const input of [[coupon('1')], {couponRecords: [coupon('1')]}, {feeds: {coupons: {records: [coupon('1')]}}}, {records: [coupon('1')]}]) {
   await writeFile(options.couponFile, JSON.stringify(input));
   for (const catalog of [[deal('1')], {items: [deal('1')]}, {batches: [{records: [deal('1')]}]}]) {
    await writeFile(options.dealFile, JSON.stringify(catalog));
    assert.equal((await run({...options, dryRun: true})).coverage_ratio, 1);
   }
  }
 });
});

test('runner: missing, corrupt or malformed input -> previous output preserved', async () => {
 await fixture(async options => {
  await writeFile(options.outputFile, 'previous-report');
  for (const input of ['{', '{}', '{"catalog":{"batches":[{}]}}', '{"catalog":{"batches":{}}}']) {
   await writeFile(options.dealFile, input);
   await assert.rejects(run(options));
   assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
  }
  await rm(options.dealFile);
  await assert.rejects(run(options), {code: 'ENOENT'});
  assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
 });
});

test('runner: malformed coupon envelope or output aliases input -> rejection without writes', async () => {
 await fixture(async options => {
  await writeFile(options.couponFile, '{}');
  await assert.rejects(run(options), /SHOP_COVERAGE_COUPONS_INVALID/);
  await assert.rejects(run({...options, outputFile: options.couponFile}), /SHOP_COVERAGE_OUTPUT_IS_INPUT/);
  await assert.rejects(run({...options, outputFile: options.dealFile}), /SHOP_COVERAGE_OUTPUT_IS_INPUT/);
  assert.equal(await readFile(options.couponFile, 'utf8'), '{}');
 });
});

test('CLI: default paths -> actual report at requested state/out destination', async () => {
 await fixture(async options => {
  const result = cli(options.directory, ['--now', observed_at]);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(await readFile(options.outputFile, 'utf8'));
  assert.equal(output.coverage_ratio, 1 / 2);
  assert.equal(output.generated_at, observed_at);
  assert.deepEqual(JSON.parse(result.stdout), output);
 });
});

test('CLI: custom input paths and dry-run -> calculated output, zero file changes', async () => {
 await fixture(async options => {
  const result = cli(options.directory, ['--coupons', options.couponFile, '--deals', options.dealFile,
   '--output', options.outputFile, '--now', observed_at, '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).coverage_ratio, 1 / 2);
  await assert.rejects(readFile(options.outputFile), {code: 'ENOENT'});
 });
});

test('CLI: unknown, duplicate, missing-value or invalid-time arguments -> failure and zero report writes', async () => {
 await fixture(async options => {
  for (const args of [['--unknown'], ['--dry-run', '--dry-run'], ['--coupons'], ['--deals', '--dry-run'],
   ['--now', 'invalid'], ['--now', observed_at, '--now', observed_at]]) {
   const result = cli(options.directory, args);
   assert.equal(result.status, 1, JSON.stringify(args));
   assert.match(result.stderr, /SHOP_COVERAGE_(ARGUMENT|INPUT)_INVALID/);
  }
  await assert.rejects(readFile(options.outputFile), {code: 'ENOENT'});
 });
});

test('shop identity: safe integer and 30-digit string boundaries -> exact shops; invalid neighbors -> rejected', () => {
 const valid = [1, Number.MAX_SAFE_INTEGER, '9'.repeat(30)];
 const invalid = ['9'.repeat(31), '01', 1.5, '1.5', '1e3', true, [], '1\n2'];
 const result = report([...valid, ...invalid].map((shop, index) => coupon(shop, 'boundary-' + index)),
  valid.map(shop => deal(shop)));
 assert.equal(result.shops_with_vouchers, valid.length);
 assert.equal(result.shops_with_vouchers_and_deals, valid.length);
 assert.equal(result.rejected_vouchers, invalid.length);
 assert.equal(result.coverage_ratio, 1);
});

test('voucher identity: trimmed ids and null fallback -> deduplicated; invalid ids and non-text codes -> rejected', () => {
 const invalid = [false, {}, [], -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '   ']
  .map(id => coupon('1', id));
 invalid.push(...[0, false, {}, [], ' \n '].map((code, index) => coupon('1', 'bad-code-' + index, {code})));
 const result = report([coupon('1', ' v '), coupon('1', 'v'),
  coupon('1', null, {id: 'fallback'}), coupon('1', Number.MAX_SAFE_INTEGER), ...invalid]);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '1', voucher_count: 3}]);
 assert.equal(result.rejected_vouchers, invalid.length);
});

test('conflict: repeated ambiguous ids across three shops -> excluded once, independent vouchers retained', () => {
 const coupons = [coupon('1', 'shared'), coupon('2', 'shared'), coupon('3', 'shared'),
  coupon('1', 'shared'), coupon('1', 'own'), coupon('2', 'own-2'),
  coupon('9', 'own', {scope: 'platform_wide'})];
 const result = report(coupons, [deal('3')]);
 assert.equal(result.conflicting_voucher_ids, 1);
 assert.equal(result.rejected_vouchers, 1);
 assert.equal(result.shops_with_vouchers_and_deals, 0);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '1', voucher_count: 1}, {shop_id: '2', voucher_count: 1}]);
 assert.deepEqual(result, report([...coupons].reverse(), [deal('3')]));
});

test('inventory load: thousands of invalid or conflicting vouchers -> zero shops, valid tail still counted', () => {
 const invalid = Array.from({length: 2000}, (_, index) => coupon(0, 'invalid-' + index));
 const conflicts = Array.from({length: 1000}, (_, index) =>
  [coupon('1', 'conflict-' + index), coupon('2', 'conflict-' + index)]).flat();
 const empty = report([...invalid, ...conflicts]);
 assert.equal(empty.rejected_vouchers, invalid.length);
 assert.equal(empty.conflicting_voucher_ids, conflicts.length / 2);
 assert.equal(empty.shops_with_vouchers, 0);
 assert.equal(empty.coverage_ratio, 0);
 assert.deepEqual(empty.top_missing_shops, []);
 const result = report([...invalid, ...conflicts, coupon('3')],
  [...Array.from({length: 2000}, () => deal(undefined)), deal('3')]);
 assert.equal(result.shops_with_vouchers, 1);
 assert.equal(result.unresolved_deals, 2000);
 assert.equal(result.coverage_ratio, 1);
});

test('deal URL: exact product identity and suffix boundaries -> covered; malformed identities -> unresolved', () => {
 for (const suffix of ['', '/', '?x=1', '#detail']) {
  const result = report([coupon('12')], [deal(undefined, {url: 'https://shopee.vn/product/12/34' + suffix})]);
  assert.equal(result.coverage_ratio, 1, suffix);
 }
 const invalid = ['http://shopee.vn/product/12/34', 'https://shopee.vn/product/12/34extra',
  'https://shopee.vn/product/12/', 'https://shopee.vn/product/012/34',
  'https://shopee.vn/product/0/34', 'https://shopee.vn/product/' + '9'.repeat(31) + '/34',
  'https://evil.test/?url=https://shopee.vn/product/12/34'];
 const result = report([coupon('12')], invalid.map(url => deal(undefined, {url})));
 assert.equal(result.unresolved_deals, invalid.length);
 assert.equal(result.coverage_ratio, 0);
});

test('deal identity precedence: direct shop then URL fields -> first valid identity; non-deals skipped before resolution', () => {
 const result = report([coupon('1'), coupon('2'), coupon('3')], [
  deal('1', {url: 'https://shopee.vn/product/2/34'}),
  deal(0, {url: 'invalid', product_url: 'https://shopee.vn/product/3/34'}),
  deal(undefined, {is_deal: false}), deal(undefined, {platform: 'tiki'})]);
 assert.equal(result.shops_with_vouchers_and_deals, 2);
 assert.equal(result.unresolved_deals, 0);
 assert.deepEqual(result.top_missing_shops, [{shop_id: '2', voucher_count: 1}]);
});

test('ranking ties: covered shop has most vouchers -> excluded; remaining shop ids use string order', () => {
 const result = report(['2', '10', '9', '100', '1'].map(shop => coupon(shop))
  .concat(coupon('1', 'extra')), [deal('1')]);
 assert.deepEqual(result.top_missing_shops, ['10', '100', '2', '9'].map(shop_id => ({shop_id, voucher_count: 1})));
 assert.equal(result.shops_with_vouchers_without_deals, 4);
});

test('build purity: frozen input rows and arrays -> unchanged inputs and versioned output', () => {
 const coupons = Object.freeze([Object.freeze(coupon('1'))]);
 const deals = Object.freeze([Object.freeze(deal('1'))]);
 const result = report(coupons, deals);
 assert.deepEqual(Object.fromEntries(Object.entries(result).filter(([key]) => !['shop_voucher_records', 'shops_with_vouchers_not_in_deals', 'condition_coverage'].includes(key))), {
  schema: 'jayt-shopee-shop-voucher-coverage-v1', generated_at: observed_at,
  shops_with_vouchers: 1, shops_with_vouchers_and_deals: 1, shops_with_vouchers_without_deals: 0,
  coverage_ratio: 1, top_missing_shops: [], rejected_vouchers: 0, conflicting_voucher_ids: 0, unresolved_deals: 0
 });
 assert.equal(result.shop_voucher_records, 1);
 assert.equal(result.shops_with_vouchers_not_in_deals, 0);
 assert.equal(result.condition_coverage.total, 1);
 assert.equal(result.condition_coverage.fields.applies_to.known, 1);
 assert.equal(result.condition_coverage.fields.usage_left.missing, 1);
 assert.deepEqual(coupons, [coupon('1')]);
 assert.deepEqual(deals, [deal('1')]);
});

test('runner envelopes: BOM and multiple catalog batches including empty -> merged unique coverage', async () => {
 await fixture(async options => {
  await writeFile(options.couponFile, '\uFEFF' + JSON.stringify({feeds: {coupons: {records: [coupon('1'), coupon('2')]}}}));
  await writeFile(options.dealFile, '\uFEFF' + JSON.stringify({catalog: {batches: [
   {records: []}, {records: [deal('1')]}, {records: [deal('1'), deal('2')]}
  ]}}));
  const result = await run(options);
  assert.equal(result.shops_with_vouchers_and_deals, 2);
  assert.equal(result.coverage_ratio, 1);
  assert.deepEqual(JSON.parse(await readFile(options.outputFile, 'utf8')), result);
 });
});

test('runner envelope failures: invalid selected rows cannot fall back to valid lower-priority rows -> old report retained', async () => {
 await fixture(async options => {
  const original = await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8')));
  await writeFile(options.outputFile, 'previous-report\n');
  const cases = [
   ['couponFile', [null, {}, {schema: 'unknown', coupons: []}, {schema: 'jayt-coupons-optimized-v1', coupons: {}},
    {feeds: {coupons: {records: {}}}, couponRecords: []}, {couponRecords: {}, records: []}], 'COUPONS'],
   ['dealFile', [null, {}, {catalog: {items: {}}}, {catalog: {records: {}, items: []}},
    {catalog: {batches: {}, records: []}}, {catalog: {batches: [null]}},
    {catalog: {batches: [{records: [deal('1')]}, {records: {}}]}}], 'DEALS']
  ];
  for (const [key, inputs, kind] of cases) {
   for (const input of inputs) {
    await writeFile(options[key], JSON.stringify(input));
    await assert.rejects(run(options), {message: 'SHOP_COVERAGE_' + kind + '_INVALID'});
    assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report\n');
   }
   await writeFile(options[key], original[key === 'couponFile' ? 0 : 1]);
  }
  await assert.rejects(readFile(options.outputFile + '.tmp'), {code: 'ENOENT'});
 });
});

test('runner dry-run: existing report or absent nested destination -> no writes or directory creation', async () => {
 await fixture(async options => {
  await writeFile(options.outputFile, 'previous-report');
  assert.equal((await run({...options, dryRun: true})).coverage_ratio, 1 / 2);
  assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
  const destination = join(options.directory, 'not-created', 'nested', 'report.json');
  assert.equal((await run({...options, outputFile: destination, dryRun: true})).coverage_ratio, 1 / 2);
  await assert.rejects(readdir(join(options.directory, 'not-created')), {code: 'ENOENT'});
  await assert.rejects(readFile(options.outputFile + '.tmp'), {code: 'ENOENT'});
 });
});

test('runner output safety: normalized aliases of either input -> rejected even in dry-run with inputs intact', async () => {
 await fixture(async options => {
  for (const [key, alias] of [
   ['couponFile', options.directory + '/state/out/../out/coupons-optimized.json'],
   ['dealFile', options.directory + '/state/out/../cloud/snapshot-input.json']
  ]) {
   const before = await readFile(options[key], 'utf8');
   for (const dryRun of [false, true])
    await assert.rejects(run({...options, outputFile: alias, dryRun}), /SHOP_COVERAGE_OUTPUT_IS_INPUT/);
   assert.equal(await readFile(options[key], 'utf8'), before);
  }
 });
});

test('runner publication failure: staging path is a directory -> error preserves previous report and inputs', async () => {
 await fixture(async options => {
  const before = await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8')));
  await writeFile(options.outputFile, 'previous-report');
  await mkdir(options.outputFile + '.tmp');
  await assert.rejects(run(options));
  assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
  assert.deepEqual(await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8'))), before);
 });
});

test('CLI publication: custom nested output -> created report replaces prior output without staging residue', async () => {
 await fixture(async options => {
  const output = join(options.directory, 'custom', 'nested', 'report.json');
  const args = ['--coupons', options.couponFile, '--deals', options.dealFile, '--output', output, '--now', observed_at];
  for (const iteration of [0, 1]) {
   if (iteration) await writeFile(output, 'previous-report');
   const result = cli(options.directory, args);
   assert.equal(result.status, 0, result.stderr);
   const stored = await readFile(output, 'utf8');
   assert.ok(stored.endsWith('\n'));
   assert.deepEqual(JSON.parse(stored), JSON.parse(result.stdout));
   assert.equal(JSON.parse(stored).generated_at, observed_at);
   assert.equal(JSON.parse(stored).coverage_ratio, 1 / 2);
   assert.deepEqual(await readdir(join(options.directory, 'custom', 'nested')), ['report.json']);
  }
 });
});

test('mutation: numeric tie ordering or disabled conflict exclusion -> output contract detects both errors', async () => {
 const source = await readScriptSource();
 const coupons = [coupon('2'), coupon('10'), coupon('3', 'conflict'), coupon('4', 'conflict')];
 const expected = report(coupons);
 for (const [before, after] of [
  ['(a < b ? -1 : a > b ? 1 : 0)', '(Number(a) - Number(b))'],
  ['if (conflicts.has(id)) continue;', 'if (false) continue;']
 ]) {
  const mutant = source.replace(before, after);
  assert.notEqual(mutant, source);
  const module = await import('data:text/javascript,' + encodeURIComponent(mutant));
  assert.throws(() => assert.deepEqual(module.buildShopeeShopVoucherCoverage(coupons, [], {now}), expected), assert.AssertionError);
 }
});

test('CLI input adapters: BOM, merchant alias and batched product URLs -> exact shop coverage and unchanged inputs', async () => {
 await fixture(async options => {
  await writeFile(options.couponFile, '\uFEFF' + JSON.stringify({feeds: {coupons: {records: [
   coupon('1', 'first', {platform: undefined, merchant: ' Shopee '}),
   coupon('1', 'second'), coupon('2', 'third'), coupon('3', 'fourth')
  ]}}}));
  await writeFile(options.dealFile, '\uFEFF' + JSON.stringify({catalog: {batches: [
   {records: []}, {records: [deal(undefined, {product_url: 'https://shopee.vn/product/1/10'})]},
   {records: [deal('1'), deal('2'), deal('3', {is_deal: false})]}
  ]}}));
  const before = await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8')));
  const result = cli(options.directory, ['--now', observed_at]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const output = JSON.parse(result.stdout);
  assert.equal(output.shops_with_vouchers, 3);
  assert.equal(output.shops_with_vouchers_and_deals, 2);
  assert.equal(output.shops_with_vouchers_without_deals, 1);
  assert.equal(output.coverage_ratio, 2 / 3);
  assert.deepEqual(output.top_missing_shops, [{shop_id: '3', voucher_count: 1}]);
  assert.deepEqual(JSON.parse(await readFile(options.outputFile, 'utf8')), output);
  assert.deepEqual(await Promise.all([options.couponFile, options.dealFile].map(file => readFile(file, 'utf8'))), before);
 });
});

test('CLI failure: corrupt JSON or malformed envelopes in either input -> nonzero exit and previous report retained', async () => {
 await fixture(async options => {
  const files = [options.couponFile, options.dealFile];
  const before = await Promise.all(files.map(file => readFile(file, 'utf8')));
  await writeFile(options.outputFile, 'previous-report\n');
  for (const [index, file] of files.entries()) {
   for (const content of ['{', '{}']) {
    await writeFile(file, content);
    const result = cli(options.directory);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.notEqual(result.stderr, '');
    assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report\n');
    assert.equal(await readFile(file, 'utf8'), content);
    assert.equal(await readFile(files[1 - index], 'utf8'), before[1 - index]);
    await assert.rejects(readFile(options.outputFile + '.tmp'), {code: 'ENOENT'});
   }
   await writeFile(file, before[index]);
  }
 });
});

test('CLI dry-run boundary: epoch clock and flag before input flags -> exact zero ratio without replacing report', async () => {
 await fixture(async options => {
  await writeFile(options.couponFile, '[]');
  await writeFile(options.dealFile, '[]');
  await writeFile(options.outputFile, 'previous-report');
  const result = cli(options.directory, ['--dry-run', '--coupons', options.couponFile,
   '--deals', options.dealFile, '--output', options.outputFile, '--now', '1970-01-01T00:00:00Z']);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.generated_at, '1970-01-01T00:00:00.000Z');
  assert.equal(output.shops_with_vouchers, 0);
  assert.equal(output.shops_with_vouchers_and_deals, 0);
  assert.equal(output.shops_with_vouchers_without_deals, 0);
  assert.equal(output.coverage_ratio, 0);
  assert.deepEqual(output.top_missing_shops, []);
  assert.equal(await readFile(options.outputFile, 'utf8'), 'previous-report');
  await assert.rejects(readFile(options.outputFile + '.tmp'), {code: 'ENOENT'});
 });
});

test('CLI load: invalid rows, duplicate deals and over-20 missing shops -> valid tail retained and top 20 sorted before truncation', async () => {
 await fixture(async options => {
  const invalid = Array.from({length: 1000}, (_, index) => coupon(0, 'invalid-' + index));
  const shops = Array.from({length: 24}, (_, index) => String(index + 1));
  const coupons = [...invalid, ...shops.flatMap(shop =>
   [coupon(shop), coupon(shop), coupon(shop, 'extra-' + shop)]), coupon('25', 'tail')];
  const deals = [deal('1'), deal('1'), deal('2'), deal('3'), deal('4'), deal('25', {platform: 'tiki'})];
  await writeFile(options.couponFile, JSON.stringify({schema: 'jayt-coupons-optimized-v1', coupons}));
  await writeFile(options.dealFile, JSON.stringify({catalog: {records: deals}}));
  const result = cli(options.directory, ['--now', observed_at]);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(await readFile(options.outputFile, 'utf8'));
  assert.deepEqual(JSON.parse(result.stdout), output);
  assert.equal(output.rejected_vouchers, invalid.length);
  assert.equal(output.shops_with_vouchers, shops.length + 1);
  assert.equal(output.shops_with_vouchers_and_deals, 4);
  assert.equal(output.shops_with_vouchers_without_deals, shops.length - 4 + 1);
  assert.equal(output.coverage_ratio, 4 / (shops.length + 1));
  assert.deepEqual(output.top_missing_shops, shops.slice(4).sort()
   .map(shop_id => ({shop_id, voucher_count: 2})));
 });
});

test('mutation: ascending voucher counts or a 19-shop cap -> top-20 output assertions catch errors', async () => {
 const coupons = Array.from({length: 25}, (_, index) => coupon(String(index + 1)))
  .concat(coupon('25', 'extra'));
 const expected = report(coupons);
 const source = await readScriptSource();
 for (const [before, after] of [['m - n ||', 'n - m ||'], ['missing.slice(0, 20)', 'missing.slice(0, 19)']]) {
  const mutant = source.replace(before, after);
  assert.notEqual(mutant, source);
  const module = await import('data:text/javascript,' + encodeURIComponent(mutant));
  assert.throws(() => assert.deepEqual(module.buildShopeeShopVoucherCoverage(coupons, [], {now}), expected),
   assert.AssertionError);
 }
});
