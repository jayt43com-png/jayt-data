import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import permissions from '../../config/campaign-permissions.json' with {type: 'json'};
import {snapshotSample, now} from '../../fixtures/site-snapshot.sample.mjs';
import {runBuildSnapshot} from '../../scripts/build-snapshot.mjs';
import {selectAffiliateRoutes} from '../../lib/affiliate-routes.mjs';
import {entertainmentAction} from '../../lib/entertainment-links.mjs';

// Offline contract evidence only: never treat FIXTURE captures as production coverage.
const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const options = {now, fixtureOnly: true};
let artifacts;

before(async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-af-03-'));
 try {
  const outputFile = join(root, 'site-snapshot.json'), routesFile = join(root, 'snapshot-routes.json');
  const built = await runBuildSnapshot({input: await snapshotSample(), root, outputFile, routesFile,
   now, allowFixtures: true});
  const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
  assert.deepEqual(snapshot, built, 'measure the serialized build output');
  artifacts = {snapshot, routes: JSON.parse(await readFile(routesFile, 'utf8'))};
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});

function measure({snapshot, routes}, settings = options) {
 const used = new Set();
 const visit = value => {
  if (!value || typeof value !== 'object') return;
  if (typeof value.goPath === 'string') used.add(value.goPath);
  for (const child of Object.values(value)) visit(child);
 };
 visit(snapshot);
 const selected = selectAffiliateRoutes(routes, settings).links;
 const paths = new Map(platforms.map(platform => [platform, new Set()]));
 for (const route of selected) {
  const channel = permissions.channels[route.platform];
  if (!channel || channel.campaign !== 'APPROVED' || channel.publication !== 'ALLOWED_WITH_GUARD' ||
      !used.has(route.goPath) || !/^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(route.goPath)) continue;
  // The production gate checks exact merchant/hop host allowlists, owner,
  // campaign, capture age, HTTP success and tracking at the final destination.
  const action = entertainmentAction(route.destination_url, {...settings, links: selected});
  if (action.href !== route.goPath) continue;
  if (!paths.has(route.platform)) paths.set(route.platform, new Set());
  paths.get(route.platform).add(route.goPath);
 }
 const byPlatform = Object.fromEntries([...paths].map(([platform, values]) => [platform, values.size]));
 return {active: Object.values(byPlatform).filter(count => count >= 1).length, byPlatform};
}

function requireCoverage(result) {
 for (const platform of platforms) assert.ok(result.byPlatform[platform] >= 1, `AF-03: ${platform} mất hết route`);
 assert.equal(result.active, platforms.length);
}

test('AF-03: snapshot và snapshot-routes đã build -> số route chính xác theo từng sàn', t => {
 const result = measure(artifacts);
 assert.equal(artifacts.snapshot.fixtureOnly, true);
 assert.deepEqual(result, {active: platforms.length,
  byPlatform: {shopee: 1, tiktokshop: 1, lazada: 1, tiki: 1, cellphones: 1}});
 requireCoverage(result);
 t.diagnostic(`AF-03 FIXTURE ${JSON.stringify(result)}`);
});

for (const platform of platforms) {
 test(`AF-03: ${platform} mất route cuối cùng -> giảm một sàn và assertion phát hiện`, () => {
  const broken = structuredClone(artifacts);
  broken.routes = broken.routes.filter(route => route.platform !== platform);
  const result = measure(broken);
  assert.equal(result.active, measure(artifacts).active - 1);
  assert.equal(result.byPlatform[platform], 0);
  assert.throws(() => requireCoverage(result), {code: 'ERR_ASSERTION', message: new RegExp(platform)});
 });
}

for (const [name, mutate] of [
 ['thiếu bằng chứng chuyển hướng', route => {delete route.redirect_report;}],
 ['host giả cùng hậu tố', route => {
  const result = route.redirect_report.results[0];
  result.final_url = result.final_url.replace('shopee.vn', 'shopee.vn.attacker.invalid');
  result.steps[0].location = result.final_url;
  result.steps.at(-1).url = result.final_url;
 }],
 ['host ngoài allowlist ở bước giữa', route => {
  const result = route.redirect_report.results[0], url = 'https://attacker.invalid/hop';
  result.steps[0].location = url;
  result.steps.splice(1, 0, {url, status: 302, location: result.final_url});
 }],
 ['mất mã theo dõi ở sàn', route => {
  const result = route.redirect_report.results[0];
  result.final_url = route.destination_url;
  result.steps[0].location = result.final_url;
  result.steps.at(-1).url = result.final_url;
 }],
 ['trạng thái held', route => {route.status = 'held';}],
 ['thu hồi chiến dịch', route => {route.publication = 'HELD_CAMPAIGN_REVOKED';}],
 ['HTTP 503', route => {route.redirect_report.results[0].http_status = 503;}],
 ['đúng ranh giới hết hạn bảy ngày', route => {
  route.redirect_report.checked_at = new Date(now - 7 * 86400000).toISOString();
 }],
 ['đường mua ngoài /go/', route => {route.goPath = route.aff_link;}]
]) test(`AF-03: ${name} -> không tính sàn có route lỗi`, () => {
 const broken = structuredClone(artifacts);
 mutate(broken.routes.find(route => route.platform === 'shopee'));
 const result = measure(broken);
 assert.equal(result.byPlatform.shopee, 0);
 assert.equal(result.active, measure(artifacts).active - 1);
 assert.throws(() => requireCoverage(result), {code: 'ERR_ASSERTION'});
});

test('AF-03: còn một mili giây trước hạn -> vẫn tính route cuối cùng', () => {
 const boundary = structuredClone(artifacts);
 for (const route of boundary.routes)
  route.redirect_report.checked_at = new Date(now - 7 * 86400000 + 1).toISOString();
 assert.deepEqual(measure(boundary), measure(artifacts));
});

test('AF-03: nhiều thẻ cùng goPath -> mỗi route chỉ được đếm một lần', () => {
 const repeated = structuredClone(artifacts);
 repeated.snapshot.shelves.push(...structuredClone(repeated.snapshot.shelves));
 assert.deepEqual(measure(repeated), measure(artifacts));
});

test('AF-03: registry trùng khóa -> route mơ hồ không được tính', () => {
 const repeated = structuredClone(artifacts);
 repeated.routes.push(structuredClone(repeated.routes.find(route => route.platform === 'shopee')));
 const result = measure(repeated);
 assert.equal(result.byPlatform.shopee, 0);
 assert.equal(result.active, measure(artifacts).active - 1);
});

test('AF-03: route không được snapshot sử dụng hoặc registry rỗng -> không có sàn hoạt động', () => {
 for (const input of [{snapshot: {shelves: []}, routes: artifacts.routes},
  {snapshot: artifacts.snapshot, routes: []}]) {
  const result = measure(input);
  assert.equal(result.active, 0);
  assert.deepEqual(Object.values(result.byPlatform), platforms.map(() => 0));
 }
});

test('AF-03: hai mươi route lỗi trước các route tốt -> vẫn đếm đủ sàn còn sống', () => {
 const loaded = structuredClone(artifacts);
 const seed = loaded.routes.find(route => route.platform === 'shopee');
 const failed = Array.from({length: 20}, (_, i) => ({...structuredClone(seed),
  destination_url: `${seed.destination_url}?fixture-failed=${i}`,
  goPath: `/go/snapshot-TESTONLY-failed-${i}`, status: 'held'}));
 loaded.routes.unshift(...failed);
 loaded.snapshot.shelves.push({items: failed.map(route => ({goPath: route.goPath}))});
 const result = measure(loaded);
 assert.deepEqual(result, measure(artifacts));
 requireCoverage(result);
});

test('AF-03: mọi route đều lỗi hoặc fixture trong chế độ thật -> số sàn bằng không', () => {
 const failed = structuredClone(artifacts);
 failed.routes.forEach(route => {route.status = 'held';});
 assert.equal(measure(failed).active, 0);
 assert.equal(measure(artifacts, {now, fixtureOnly: false}).active, 0);
});
