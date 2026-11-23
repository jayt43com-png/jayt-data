import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runRuleGates, GATES} from '../scripts/rule-gates-run.mjs';

const NOW = '2026-11-24T00:00:00.000Z';
const row = (fail = 0, pass = 0, manual = 0) => ({fail, pass, manual});
const runner = fileURLToPath(new URL('../scripts/rule-gates-run.mjs', import.meta.url));
async function fixture(t) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-rule-gates-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 for (const directory of ['scripts', 'src', 'state/out']) await mkdir(join(root, directory), {recursive: true});
 await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify({source: 'fixture', observed_at: NOW, generatedAt: NOW, shelves: []}));
 return root;
}
async function gate(root, rows, name = 'copy-rule-lint', code = 0) {
 await writeFile(join(root, 'scripts', `${name}.mjs`), `console.log(${JSON.stringify(JSON.stringify({by_rule_id: rows}))}); process.exitCode = ${code};\n`);
}
async function baseline(root, rows) {
 await writeFile(join(root, 'state/out/rule-gates.baseline.json'), JSON.stringify({generated_at: NOW, by_rule_id: rows}));
}
const run = root => runRuleGates({root, now: NOW});

test('nền: không đổi FAIL -> 0 và giữ nguyên nền', async t => {
 const root = await fixture(t), rows = {'NG-01': row(2, 3, 1)};
 await gate(root, rows, undefined, 1); await baseline(root, rows);
 const before = await readFile(join(root, 'state/out/rule-gates.baseline.json'), 'utf8');
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 0); assert.deepEqual(report.by_rule_id, rows);
 assert.deepEqual(report.new_failures, {});
 assert.equal(await readFile(join(root, 'state/out/rule-gates.baseline.json'), 'utf8'), before);
 assert.deepEqual(JSON.parse(await readFile(join(root, 'state/out/rule-gates.json'), 'utf8')), report);
});

test('nền: thêm đúng một FAIL -> 1', async t => {
 const root = await fixture(t);
 await gate(root, {'NG-01': row(3)}); await baseline(root, {'NG-01': row(2)});
 const result = await run(root);
 assert.equal(result.exitCode, 1); assert.deepEqual(result.report.new_failures, {'NG-01': 1});
});

test('nền: bớt FAIL và tăng MANUAL -> 0', async t => {
 const root = await fixture(t);
 await gate(root, {'NG-01': row(1, 4, 8)}); await baseline(root, {'NG-01': row(2)});
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 0); assert.equal(report.totals.manual, 8);
});

test('nền: tổng bằng nhau nhưng có mã FAIL mới -> 1', async t => {
 const root = await fixture(t);
 await gate(root, {'HA-01': row(1)}); await baseline(root, {'NG-01': row(1)});
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 1); assert.deepEqual(report.new_failures, {'HA-01': 1});
});

test('cổng: tất cả ABSENT -> 0, không bịa PASS', async t => {
 const root = await fixture(t), {report, exitCode} = await run(root);
 assert.equal(exitCode, 0); assert.equal(report.totals.absent, GATES.length);
 assert.deepEqual(report.by_rule_id, {}); assert.equal(report.totals.pass, 0);
 assert.ok(Object.values(report.gates).every(g => g.status === 'ABSENT'));
});

test('nền: thiếu nền -> so với rỗng, chỉ FAIL gây mã 1', async t => {
 const root = await fixture(t);
 await gate(root, {'NG-01': row(0, 1, 2)});
 assert.equal((await run(root)).exitCode, 0);
 await gate(root, {'NG-01': row(1)});
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 1); assert.equal(report.baseline_status, 'ABSENT');
});

test('nền: JSON hỏng hoặc sai hợp đồng -> 2, không ghi đè nền', async t => {
 const root = await fixture(t);
 for (const text of ['{broken', 'null', '{"by_rule_id":{"NG-01":{"fail":-1,"pass":0,"manual":0}}}', '{"by_rule_id":{"NG-01":{"fail":0}}}']) {
  await writeFile(join(root, 'state/out/rule-gates.baseline.json'), text);
  const result = await run(root);
  assert.equal(result.exitCode, 2); assert.equal(result.report.baseline_status, 'ERROR');
  assert.equal(await readFile(join(root, 'state/out/rule-gates.baseline.json'), 'utf8'), text);
 }
});

test('cổng: JSON hỏng, crash và số đếm sai -> 2, vẫn chạy cổng tiếp', async t => {
 const root = await fixture(t);
 await gate(root, {'HA-01': row(0, 2)}, 'image-ratio-gate');
 for (const code of ['console.log("broken")', 'process.exitCode = 2', 'console.log(JSON.stringify({by_rule_id:{x:{fail:0,pass:"1",manual:0}}}))']) {
  await writeFile(join(root, 'scripts/copy-rule-lint.mjs'), code);
  const {report, exitCode} = await run(root);
  assert.equal(exitCode, 2); assert.equal(report.gates['copy-rule-lint'].status, 'ERROR');
  assert.equal(report.by_rule_id['HA-01'].pass, 2);
 }
});

test('lặp: cùng đầu vào và giờ -> hai lần cùng đầu ra', async t => {
 const root = await fixture(t);
 await gate(root, {'NG-01': row(2, 1)}); await baseline(root, {'NG-01': row(2)});
 assert.deepEqual(await run(root), await run(root));
});

test('gộp: mọi cổng có tệp được gọi, cộng theo rule_id và MANUAL', async t => {
 const root = await fixture(t);
 // The two real library adapters are exercised separately below.
 const names = GATES.filter(name => !['content-rule-gate', 'data-rule-gate'].includes(name));
 for (const name of names) await gate(root, {'TL-06': row(1, 2, 3)}, name);
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 1); assert.deepEqual(report.by_rule_id['TL-06'], row(names.length, names.length * 2, names.length * 3));
 assert.equal(report.totals.absent, GATES.length - names.length);
});

test('CLI: gọi độc lập, in tổng và nhận đường dẫn có dấu cách', async t => {
 const root = await fixture(t);
 await gate(root, {'NG-01': row(1, 2, 3)});
 const output = join(root, 'thư mục có dấu', 'result.json');
 const result = spawnSync(process.execPath, [runner, '--root', root, '--output', output], {encoding: 'utf8'});
 assert.equal(result.status, 1, result.stderr);
 assert.match(result.stdout, /FAIL=1 PASS=2 MANUAL=3 ABSENT=7 NEW_FAIL=1/);
 assert.equal(JSON.parse(await readFile(output, 'utf8')).by_rule_id['NG-01'].fail, 1);
});

test('bảo vệ: output trùng nền hoặc input -> từ chối', async t => {
 const root = await fixture(t);
 for (const outputFile of ['state/out/rule-gates.baseline.json', 'src/site-snapshot.json'])
  await assert.rejects(runRuleGates({root, outputFile}), /must not overwrite/);
});

test('đầu vào: JSON hỏng hoặc tệp thiếu -> 2, cổng vắng vẫn ABSENT', async t => {
 const root = await fixture(t);
 await gate(root, {'NG-01': row(0, 1)});
 await writeFile(join(root, 'src/site-snapshot.json'), '{broken');
 for (const inputFile of ['src/site-snapshot.json', 'missing.json']) {
  const result = await runRuleGates({root, inputFile, now: NOW});
  assert.equal(result.exitCode, 2);
  assert.equal(result.report.gates['copy-rule-lint'].status, 'ERROR');
  assert.equal(result.report.totals.absent, 7);
  assert.equal(result.report.totals.pass, 0);
 }
});

test('cổng: violations được gom đúng FAIL/PASS/MANUAL theo mã', async t => {
 const root = await fixture(t);
 const violations = [{rule_id: 'KH-01'}, {rule_id: 'KH-01', status: 'PASS'}, {rule_id: 'TL-06', status: 'MANUAL'}];
 await writeFile(join(root, 'scripts/customer-copy-gate.mjs'), `console.log(${JSON.stringify(JSON.stringify({violations}))});\n`);
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 1);
 assert.deepEqual(report.by_rule_id, {'KH-01': row(1, 1), 'TL-06': row(0, 0, 1)});
});

test('biên tải: hàng nghìn mã và khóa trùng thuộc tính object -> đếm độc lập', async t => {
 const root = await fixture(t);
 const rows = Object.fromEntries(Array.from({length: 1000}, (_, i) => [`NG-${i}`, row(1, 1, 1)]));
 for (const id of ['__proto__', 'constructor', 'toString']) Object.defineProperty(rows, id, {value: row(1, 2, 3), enumerable: true});
 await gate(root, rows); await baseline(root, rows);
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 0);
 assert.equal(report.totals.fail, Object.keys(rows).length);
 assert.deepEqual(report.by_rule_id.__proto__, row(1, 2, 3));
});

test('CLI: tham số thiếu hoặc lạ -> 2', async t => {
 const root = await fixture(t);
 for (const args of [['--root'], ['--unknown', root]]) {
  const result = spawnSync(process.execPath, [runner, ...args], {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 2); assert.match(result.stderr, /Expected/);
 }
});

test('cổng thật: ND/QL kiểm snapshot, không ghi vào state thật', async t => {
 const root = await fixture(t);
 await mkdir(join(root, 'lib'));
 for (const name of ['content-rule-gate', 'data-rule-gate']) {
  const url = pathToModule(name);
  await writeFile(join(root, 'lib', `${name}.mjs`), `export * from ${JSON.stringify(url)};\n`);
 }
 const input = {source: 'fixture', observed_at: NOW, generatedAt: NOW, shelves: [{id: 'deals', title: 'JayT chọn cho bạn', items: [{id: 'fixture-1', title: 'Món cho bạn'}]}],
  copy: {hero: 'Tôi chọn cho bạn', tips: [{text: 'Xem mã cho bạn', field: 'min_spend', when: 'min_spend > 0'}]}};
 await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(input));
 const {report, exitCode} = await run(root);
 assert.equal(exitCode, 1);
 assert.ok(report.by_rule_id['ND-02'].fail > 0);
 assert.equal(report.by_rule_id['ND-04'].pass, 1);
 assert.equal(report.by_rule_id.QL02_REQUIRED_FIELDS.fail, 1);
 assert.equal(report.totals.absent, 6);
 // Mutation of a required condition must be visible in the gate output.
 input.copy.hero = 'JayT chọn cho bạn'; delete input.copy.tips[0].when;
 await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify(input));
 const changed = await run(root);
 assert.equal(changed.report.by_rule_id['ND-04'].fail, 1);
 assert.equal(changed.report.by_rule_id['ND-02'].fail, 0);
});

function pathToModule(name) {
 return new URL(`../lib/${name}.mjs`, import.meta.url).href;
}
