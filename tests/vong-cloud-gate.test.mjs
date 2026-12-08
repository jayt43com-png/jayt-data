import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SQL,
  comparePlatformCounts,
  countVisibleDealsByPlatform,
  checkInbox,
  shouldSkipHomeD1Write,
} from '../scripts/vong-cloud-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GATE_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'vong-cloud-gate.mjs');

function makeDeals(platform, count, extra = {}) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${platform}-${i + 1}`,
    platform,
    title: `Deal ${platform} ${i + 1}`,
    ...extra,
  }));
}

function makeD1WranglerJson(payloadObj) {
  return JSON.stringify([
    {
      results: [{ payload: JSON.stringify(payloadObj) }],
      success: true,
    },
  ]);
}

function runGateCli({ candidateData, wranglerBehavior, db = 'jayt-test-db', extraArgs = [] }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vong-cloud-gate-test-'));
  try {
    const candidatePath = path.join(tmpDir, 'site-snapshot.json');
    if (candidateData !== undefined) {
      const content = typeof candidateData === 'string' ? candidateData : JSON.stringify(candidateData);
      fs.writeFileSync(candidatePath, content, 'utf8');
    }
    const ghOutput = path.join(tmpDir, 'github-output.txt');
    const ghSummary = path.join(tmpDir, 'github-summary.md');
    const argsFile = path.join(tmpDir, 'wrangler-args.json');
    const mockWrangler = path.join(tmpDir, 'mock-wrangler.mjs');
    const behavior = { ...wranglerBehavior, recordArgsFile: argsFile };
    fs.writeFileSync(
      mockWrangler,
      [
        "import fs from 'node:fs';",
        `const behavior = ${JSON.stringify(behavior)};`,
        'if (behavior.recordArgsFile) fs.writeFileSync(behavior.recordArgsFile, JSON.stringify(process.argv.slice(2)), "utf8");',
        'if (behavior.stderr) process.stderr.write(behavior.stderr);',
        'if (behavior.stdout !== undefined) process.stdout.write(behavior.stdout);',
        'process.exit(behavior.exitCode ?? 0);',
      ].join('\n'),
      'utf8',
    );
    const res = spawnSync(
      process.execPath,
      [GATE_SCRIPT, 'compare', '--candidate', candidatePath, '--db', db, ...extraArgs],
      {
        cwd: tmpDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          JAYT_WRANGLER_SCRIPT: mockWrangler,
          GITHUB_OUTPUT: ghOutput,
          GITHUB_STEP_SUMMARY: ghSummary,
        },
      },
    );
    const outputText = fs.existsSync(ghOutput) ? fs.readFileSync(ghOutput, 'utf8') : '';
    const summaryText = fs.existsSync(ghSummary) ? fs.readFileSync(ghSummary, 'utf8') : '';
    const wranglerArgs = fs.existsSync(argsFile) ? JSON.parse(fs.readFileSync(argsFile, 'utf8')) : null;
    return { res, outputText, summaryText, wranglerArgs };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('ca 1: san roi 60% -> chan ghi D1, ghi canh bao summary, workflow van xanh (exit 0)', () => {
  const unit = comparePlatformCounts({ tiki: 100, lazada: 50 }, { tiki: 40, lazada: 50 });
  assert.equal(unit.allow_publish, false);
  assert.equal(unit.decision, 'block');
  assert.deepEqual(unit.blocked_platforms, ['tiki']);

  const currentSnap = { deals: [...makeDeals('tiki', 100), ...makeDeals('lazada', 50)] };
  const candidateSnap = { deals: [...makeDeals('tiki', 40), ...makeDeals('lazada', 50)] };
  const { res, outputText, summaryText, wranglerArgs } = runGateCli({
    candidateData: candidateSnap,
    wranglerBehavior: { stdout: makeD1WranglerJson(currentSnap), exitCode: 0 },
  });

  assert.equal(res.status, 0);
  assert.match(outputText, /allow_publish=false/);
  assert.match(outputText, /decision=block/);
  assert.match(outputText, /blocked_platforms=tiki/);
  assert.match(summaryText, /Chặn ghi D1/);
  assert.match(summaryText, /tiki/);
  assert.match(summaryText, /60%/);
  assert.equal(summaryText.includes('!'), false);

  const report = JSON.parse(res.stdout);
  assert.equal(report.allow_publish, false);
  assert.equal(report.decision, 'block');
  assert.deepEqual(report.blocked_platforms, ['tiki']);

  assert.ok(Array.isArray(wranglerArgs));
  assert.ok(wranglerArgs.includes('--remote'));
  assert.ok(wranglerArgs.includes(DEFAULT_SQL));
  assert.equal(wranglerArgs.some((a) => String(a).includes('migration')), false);
});

test('ca 2: san roi 30% -> cho phep ghi D1 (exit 0) va bo qua deal an', () => {
  const currentSnap = { deals: [...makeDeals('tiki', 100), ...makeDeals('cellphones', 50)] };
  const candidateSnap = {
    deals: [
      ...makeDeals('tiki', 70),
      ...makeDeals('tiki', 15, { visible: false }),
      ...makeDeals('tiki', 5, { status: 'expired' }),
      ...makeDeals('cellphones', 50),
    ],
  };
  assert.deepEqual(countVisibleDealsByPlatform(candidateSnap), { tiki: 70, cellphones: 50 });

  const { res, outputText, summaryText } = runGateCli({
    candidateData: candidateSnap,
    wranglerBehavior: { stdout: makeD1WranglerJson(currentSnap), exitCode: 0 },
    db: 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f',
  });

  assert.equal(res.status, 0);
  assert.match(outputText, /allow_publish=true/);
  assert.match(outputText, /decision=allow/);
  assert.match(summaryText, /Cho phép ghi D1/);

  const report = JSON.parse(res.stdout);
  assert.equal(report.allow_publish, true);
  assert.equal(report.decision, 'allow');
  const tikiRow = report.platforms.find((r) => r.platform === 'tiki');
  assert.equal(tikiRow.before, 100);
  assert.equal(tikiRow.after, 70);
  assert.equal(tikiRow.drop_pct, 30);
  assert.equal(tikiRow.blocked, false);
});

test('ca 3: san moi 0 -> n -> cho phep ghi D1 (exit 0)', () => {
  const unit = comparePlatformCounts({ tiki: 80, shopee: 0 }, { tiki: 80, shopee: 20, cellphones: 35 });
  assert.equal(unit.allow_publish, true);
  assert.equal(unit.platforms.find((r) => r.platform === 'cellphones').status, 'new');
  assert.equal(unit.platforms.find((r) => r.platform === 'shopee').status, 'new');

  const currentSnap = { deals: makeDeals('tiki', 80) };
  const candidateSnap = { deals: [...makeDeals('tiki', 80), ...makeDeals('cellphones', 35)] };
  const { res, outputText } = runGateCli({
    candidateData: candidateSnap,
    wranglerBehavior: { stdout: makeD1WranglerJson(currentSnap), exitCode: 0 },
  });

  assert.equal(res.status, 0);
  assert.match(outputText, /allow_publish=true/);
  assert.match(outputText, /decision=allow/);

  const report = JSON.parse(res.stdout);
  assert.equal(report.allow_publish, true);
  const cpsRow = report.platforms.find((r) => r.platform === 'cellphones');
  assert.equal(cpsRow.before, 0);
  assert.equal(cpsRow.after, 35);
  assert.equal(cpsRow.status, 'new');
  assert.equal(cpsRow.blocked, false);
});

test('ca 4: bo do loi (wrangler fail / JSON hong / thieu ban ghi / thieu tep ung vien) -> exit khac 0', () => {
  const validCandidate = { deals: makeDeals('tiki', 50) };

  const errWrangler = runGateCli({
    candidateData: validCandidate,
    wranglerBehavior: { stdout: '', stderr: 'D1 authentication failed', exitCode: 1 },
  });
  assert.notEqual(errWrangler.res.status, 0);
  assert.match(errWrangler.outputText, /allow_publish=false/);
  assert.match(errWrangler.outputText, /decision=error/);
  assert.match(errWrangler.summaryText, /Lỗi bộ đo/);

  const badJson = runGateCli({
    candidateData: validCandidate,
    wranglerBehavior: { stdout: 'khong phai json', exitCode: 0 },
  });
  assert.notEqual(badJson.res.status, 0);

  const emptyD1Row = runGateCli({
    candidateData: validCandidate,
    wranglerBehavior: { stdout: JSON.stringify([{ results: [], success: true }]), exitCode: 0 },
  });
  assert.notEqual(emptyD1Row.res.status, 0);

  const missingCandidate = runGateCli({
    candidateData: undefined,
    wranglerBehavior: { stdout: makeD1WranglerJson(validCandidate), exitCode: 0 },
  });
  assert.notEqual(missingCandidate.res.status, 0);
});

test('bo sung: kiem tuoi inbox <= 6h va co 50 phut chong ghi de hai noi', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vong-cloud-inbox-test-'));
  try {
    const outDir = path.join(tmpDir, 'state', 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const nowMs = Date.parse('2026-12-08T06:35:00.000Z');
    const freshPath = path.join(outDir, 'tiktok-offers.json');
    const stalePath = path.join(outDir, 'lazada-offers.json');
    const emptyPath = path.join(outDir, 'tiki-shock.json');

    const freshContent = JSON.stringify({ updatedAt: '2026-12-08T04:00:00.000Z', deals: [{ id: 1 }] });
    const staleContent = JSON.stringify({ updatedAt: '2026-12-07T20:00:00.000Z', deals: [{ id: 2 }] });
    fs.writeFileSync(freshPath, freshContent, 'utf8');
    fs.writeFileSync(stalePath, staleContent, 'utf8');
    fs.writeFileSync(emptyPath, JSON.stringify({ updatedAt: '2026-12-08T06:00:00.000Z', deals: [] }), 'utf8');

    const rep = checkInbox({ repoRoot: tmpDir, maxAgeHours: 6, nowMs, syncFromGit: false });
    assert.equal(rep.total_files, 3);
    assert.equal(rep.fresh_count, 1);
    assert.equal(rep.files.find((f) => f.file.includes('tiktok-offers')).action, 'use_inbox');
    assert.equal(rep.files.find((f) => f.file.includes('lazada-offers')).action, 'keep_d1');
    assert.equal(rep.files.find((f) => f.file.includes('tiki-shock')).action, 'keep_d1');
    assert.equal(fs.readFileSync(stalePath, 'utf8'), staleContent);

    const flagPath = path.join(tmpDir, 'state', 'cloud', 'vong-cloud-last.json');
    const flagRes = spawnSync(
      process.execPath,
      [GATE_SCRIPT, 'write-flag', '--out', flagPath, '--skip-minutes', '50'],
      { cwd: tmpDir, encoding: 'utf8' },
    );
    assert.equal(flagRes.status, 0);
    const writtenFlag = JSON.parse(fs.readFileSync(flagPath, 'utf8'));
    assert.equal(writtenFlag.d1_written, true);
    assert.equal(writtenFlag.skip_window_minutes, 50);
    assert.equal(shouldSkipHomeD1Write(writtenFlag, writtenFlag.written_epoch_ms + 30 * 60000).skip, true);
    assert.equal(shouldSkipHomeD1Write(writtenFlag, writtenFlag.written_epoch_ms + 65 * 60000).skip, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
