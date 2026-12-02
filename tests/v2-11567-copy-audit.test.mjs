import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditAllCopy, auditCopyBank, auditLabelGenerators, auditSnapshotCopy} from '../lib/snapshot-copy-audit.mjs';
import {copyGate, rewriteGate} from '../lib/copy-gate.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {BASKET_EMPTY_REASON_CLEAN, optimizeCoupons, publicBasketTable, refreshBasketTable} from '../lib/coupon-basket-optimizer.mjs';
import {buildEntertainmentInventory} from '../lib/entertainment-inventory.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {runSnapshotCopyAudit} from '../scripts/snapshot-copy-audit.mjs';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {optimizerSample, now as optNow, config as optConfig} from '../fixtures/coupon-basket-optimizer.sample.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/V2-11567/copy-audit-sample.json', import.meta.url), 'utf8'));

test('I9 copy-audit: snapshot fixture buildSnapshot đủ dữ liệu -> 0 vi phạm trên toàn bộ trường chữ', async () => {
 const sample = await snapshotSample();
 const snapshot = buildSnapshot(sample, {now: sampleNow, allowFixtures: true, enforceCopyAudit: true});
 const result = auditAllCopy(snapshot, {now: sampleNow});
 assert.equal(result.status, 'PASS');
 assert.equal(result.violation_count, 0);
 assert.equal(result.snapshot.status, 'PASS');
 assert.equal(result.snapshot.violation_count, 0);
 assert.ok(result.snapshot.checked > 0);
 assert.equal(result.copyBank.status, 'PASS');
 assert.equal(result.copyBank.violation_count, 0);
 assert.ok(result.copyBank.checked > 0);
 assert.equal(result.labelGenerators.status, 'PASS');
 assert.equal(result.labelGenerators.violation_count, 0);
 assert.ok(result.labelGenerators.checked > 0);
 // Verify snapshot emptyReason & bestCouponByBasket use clean voice without forbidden words.
 for (const shelf of snapshot.shelves) {
  if (shelf.emptyReason) assert.equal(copyGate(shelf.emptyReason), true, shelf.emptyReason);
 }
 for (const platforms of Object.values(snapshot.bestCouponByBasket ?? {})) {
  for (const cell of Object.values(platforms)) {
   assert.equal(copyGate(cell.reason), true, cell.reason);
  }
 }
});

test('I9 copy-audit: thiếu hoặc sai đầu vào snapshot -> ném lỗi, 0 chuỗi -> FAIL ZERO_STRINGS_CHECKED', () => {
 assert.throws(() => auditSnapshotCopy(null), /COPY_AUDIT_SNAPSHOT_INVALID/);
 assert.throws(() => auditSnapshotCopy({}), /COPY_AUDIT_SNAPSHOT_INVALID/);
 const empty = auditSnapshotCopy({shelves: []});
 assert.equal(empty.status, 'FAIL');
 assert.equal(empty.checked, 0);
 assert.equal(empty.reason, 'ZERO_STRINGS_CHECKED');
});

test('I9 copy-audit: ranh giới tiếng Việt có dấu (nhà/nhẹ được qua; nhé/nha/từ cấm bị chặn) và so sàn đúng số lượng', () => {
 const clean = auditSnapshotCopy(fixture.cleanSnapshot);
 assert.equal(clean.status, 'PASS');
 assert.equal(clean.violation_count, 0);
 assert.ok(clean.checked > 0);

 // Mutation check: removing price_by_platform breaks "Rẻ nhất trong 2 sàn đã kiểm."
 const missingPrices = structuredClone(fixture.cleanSnapshot);
 delete missingPrices.shelves[0].items[0].price_by_platform;
 const failedPriceClaim = auditSnapshotCopy(missingPrices);
 assert.equal(failedPriceClaim.status, 'FAIL');
 assert.equal(failedPriceClaim.violation_count, 1);
 assert.match(failedPriceClaim.violations[0].path, /decision\.reason$/);

 // Mutation check: every forbidden sample in fixture must fail auditSnapshotCopy.
 for (const sample of fixture.forbiddenSamples) {
  assert.equal(sample.source, 'fixture');
  assert.ok(sample.observed_at);
  const mutated = structuredClone(fixture.cleanSnapshot);
  if (sample.field === 'emptyReason') mutated.shelves[1].emptyReason = sample.text;
  else if (sample.field === 'cinemaBlock.title') mutated.cinemaBlock.title = sample.text;
  else mutated.shelves[0].items[0].title = sample.text;
  const audit = auditSnapshotCopy(mutated);
  assert.equal(audit.status, 'FAIL', sample.id);
  assert.equal(audit.violation_count, 1, sample.id);
 }
});

test('I9 copy-audit: biên tải nhiều bản ghi lỗi lẫn sạch -> bắt đúng số vi phạm bằng số bản ghi lỗi', () => {
 const badCount = 40;
 const goodCount = 25;
 const items = [
  ...Array.from({length: badCount}, (_, i) => ({
   id: `bad-${i}`,
   title: `Deal sốc chỉ còn ${100 + i}.000đ`,
   reason: 'Giá tốt hôm nay.'
  })),
  ...Array.from({length: goodCount}, (_, i) => ({
   id: `good-${i}`,
   title: `Bình giữ nhiệt mẫu ${i + 1}`,
   reason: 'Bớt 30.000đ so với giá sàn đang treo.'
  }))
 ];
 const audit = auditSnapshotCopy({
  shelves: [{id: 'deals', title: 'Deal đáng tiền', status: 'READY', emptyReason: null, items}]
 });
 assert.equal(audit.status, 'FAIL');
 assert.equal(audit.violation_count, badCount);
 assert.equal(audit.violations.length, badCount);
});

test('I9 copy-bank & generators: rewriteGroups giữ khớp rewriteGate; cinemaBlock và basket emptyReason sạch từ cấm', () => {
 const bank = auditCopyBank();
 assert.equal(bank.status, 'PASS');
 assert.equal(bank.violation_count, 0);
 // Equivalent wording rewrite ("bớt" <-> "giảm") stays valid under rewriteGate.
 const values = {title: 'Bình giữ nhiệt', percent: '15', price: '199.000đ'};
 const original = renderCopy('deal', 0, values);
 const rewritten = original.replace('bớt', 'giảm');
 assert.equal(rewriteGate({template: 'deal', variant: 0, values, text: rewritten, sources: []}, {shelves: []}), true);

 const labels = auditLabelGenerators();
 assert.equal(labels.status, 'PASS');
 assert.equal(labels.violation_count, 0);

 const ent = buildEntertainmentInventory({}, {now: sampleNow, fixtureOnly: true});
 assert.equal(copyGate(ent.cinemaBlock.title), true);

 const optimized = optimizeCoupons(optimizerSample(), {now: optNow, config: optConfig});
 const cleanTable = publicBasketTable(optimized, [], {emptyReason: BASKET_EMPTY_REASON_CLEAN});
 assert.equal(cleanTable[100000].shopee.reason, BASKET_EMPTY_REASON_CLEAN);
 assert.equal(copyGate(cleanTable[100000].shopee.reason), true);
 const refreshed = refreshBasketTable(cleanTable, []);
 assert.equal(refreshed[100000].shopee.reason, BASKET_EMPTY_REASON_CLEAN);
});

test('I9 copy-audit CLI: --fixture PASS (exit 0); vi phạm/0 dòng/thiếu tệp -> exit khác 0 + LEO_THANG', async () => {
 const okRun = spawnSync(process.execPath, ['scripts/snapshot-copy-audit.mjs', '--fixture', '--dry-run'], {encoding: 'utf8'});
 assert.equal(okRun.status, 0, okRun.stderr);
 const okJson = JSON.parse(okRun.stdout);
 assert.equal(okJson.status, 'PASS');
 assert.equal(okJson.summary.violation_count, 0);
 assert.ok(okJson.summary.checked > 0);

 const dir = mkdtempSync(join(tmpdir(), 'jayt-copy-audit-'));
 const emptyFile = join(dir, 'empty.json');
 writeFileSync(emptyFile, JSON.stringify({shelves: []}));
 const zeroRun = spawnSync(process.execPath, ['scripts/snapshot-copy-audit.mjs', '--snapshot', emptyFile, '--dry-run'], {encoding: 'utf8'});
 assert.notEqual(zeroRun.status, 0);
 assert.match(zeroRun.stderr, /LEO_THANG COPY_AUDIT_ZERO_ROWS/);

 const badFile = join(dir, 'bad.json');
 const badSnap = structuredClone(fixture.cleanSnapshot);
 badSnap.shelves[1].emptyReason = 'Chưa có dữ liệu snapshot';
 writeFileSync(badFile, JSON.stringify(badSnap));
 const badRun = spawnSync(process.execPath, ['scripts/snapshot-copy-audit.mjs', '--snapshot', badFile, '--dry-run'], {encoding: 'utf8'});
 assert.notEqual(badRun.status, 0);
 assert.match(badRun.stderr, /LEO_THANG COPY_AUDIT_I9_VIOLATIONS/);

 const missingRun = spawnSync(process.execPath, ['scripts/snapshot-copy-audit.mjs', '--snapshot', join(dir, 'missing.json'), '--dry-run'], {encoding: 'utf8'});
 assert.notEqual(missingRun.status, 0);
 assert.match(missingRun.stderr, /LEO_THANG/);

 const direct = await runSnapshotCopyAudit({fixture: true, dryRun: true, now: sampleNow});
 assert.equal(direct.status, 'PASS');
 assert.equal(direct.summary.violation_count, 0);
});

test('I9 copy-audit: quét đủ copy.rhythm -> sạch được qua, tiêm từ cấm bị chặn đúng đường dẫn', () => {
 const withCleanRhythm = structuredClone(fixture.cleanSnapshot);
 withCleanRhythm.copy = {rhythm: {sang: [{text: 'Sáng ở Đà Nẵng, ghé chọn món vừa túi tiền.'}]}};
 const cleanAudit = auditSnapshotCopy(withCleanRhythm);
 assert.equal(cleanAudit.status, 'PASS');
 assert.equal(cleanAudit.violation_count, 0);

 const withBadRhythm = structuredClone(fixture.cleanSnapshot);
 withBadRhythm.copy = {rhythm: {sang: [{text: 'Deal hot'}]}};
 const badAudit = auditSnapshotCopy(withBadRhythm);
 assert.equal(badAudit.status, 'FAIL');
 assert.equal(badAudit.violation_count, 1);
 assert.equal(badAudit.violations[0].path, 'copy.rhythm.sang[0].text');
});
