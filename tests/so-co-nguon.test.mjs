import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import gate from '../qa/so-co-nguon.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = resolve(root, 'qa/so-co-nguon.cjs');
const observation = {source: 'Nguồn kiểm thử', observed_at: '2026-11-09T06:00:00Z'};
const run = (args, cwd = root) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});

function temporary(t) {
 const dir = mkdtempSync(join(tmpdir(), 'jayt-source-'));
 t.after(() => rmSync(dir, {recursive: true, force: true}));
 return dir;
}

test('JSON requires both fields together and reports the exact orphan path', t => {
 const dir = temporary(t), file = join(dir, 'input.json');
 const sample = {...observation, items: [{priceVnd: 100, lat: 16, lng: 108,
  open_hour: 8, close_hour: 22, discountPercent: 10, savings: 50, sold: 0, rating: 4.5}]};
 writeFileSync(file, JSON.stringify(sample));
 assert.equal(run([file]).status, 0);
 for (const missing of ['source', 'observed_at']) {
  const broken = structuredClone(sample);
  delete broken[missing];
  writeFileSync(file, JSON.stringify(broken));
  const result = run([file]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\$\.items\[0\]\.priceVnd/);
 }
});

test('nearest provenance cannot be split across ancestors, siblings or partial overrides', () => {
 assert.equal(gate.jsonIssues({source: 'parent', items: [{observed_at: observation.observed_at, price: 1}]}).length, 1);
 assert.equal(gate.jsonIssues({...observation, items: [{source: 'new source', price: 1}]}).length, 1);
 assert.equal(gate.jsonIssues({items: [observation, {price: 1}]}).length, 1);
 for (const invalid of [null, '', ' ', {}, []]) {
  assert.equal(gate.jsonIssues({...observation, source: invalid, price: 0}).length, 1);
 }
 assert.equal(gate.jsonIssues({...observation, observed_at: null, price: 0}).length, 1);
 assert.equal(gate.jsonIssues({items: [{...observation, detail: {price: 1}}]}).length, 0);
 assert.equal(gate.jsonIssues({price: null, rating: 'unknown', point_count: 7, count: 3}).length, 0);
 assert.equal(gate.jsonIssues({'price strange': 4})[0].path, '$["price strange"]');
});

test('MJS literal arrays fail from three elements, with nested objects and trailing commas', t => {
 const dir = temporary(t), file = join(dir, 'input.mjs');
 for (const key of ['lat', 'lng', 'price', 'price_vnd', 'open', 'close_hour']) {
  writeFileSync(file, `export const rows = [{${key}: 1}, {id: 2}, {id: 3},];`);
  const result = run([file]);
  assert.equal(result.status, 1, key);
  assert.match(result.stderr, /du lieu viet cung trong ma/);
  assert.match(result.stderr, /\$:line:1/);
 }
 assert.equal(gate.moduleIssues('const rows = [{lat: 1}, {lat: 2}];').length, 0);
 assert.equal(gate.moduleIssues('const rows = [{details: {"lat": 1}}, 2, 3];').length, 1);
 assert.equal(gate.moduleIssues('const rows = [{price: 1, tags: [1, 2, 3]}];').length, 0);
 assert.equal(gate.moduleIssues('const rows = ["]", {lat: 1}, 3];').length, 1);
 assert.equal(gate.moduleIssues('export default [{price: 1}, 2, 3];').length, 1);
});

test('MJS shorthand properties fail like explicit keys and respect exemptions', t => {
 const dir = temporary(t), file = join(dir, 'shorthand.mjs');
 for (const key of ['lat', 'lng', 'price', 'price_vnd', 'open', 'close_hour']) {
  writeFileSync(file, `export const rows = [{${key}}, {${key}}, {${key}},];`);
  const result = run([file]);
  assert.equal(result.status, 1, key);
  assert.match(result.stderr, /du lieu viet cung trong ma/);
  assert.match(result.stderr, /\$:line:1/);
 }
 assert.equal(gate.moduleIssues('const rows = [{id: 1, price}, 2, 3];').length, 1);
 assert.equal(gate.moduleIssues('const rows = [{price}, {price}];').length, 0);
 assert.equal(gate.moduleIssues('const rows = [price, price, price];').length, 0);
 assert.equal(gate.moduleIssues('const rows = [{id: price}, 2, 3];').length, 0);
 assert.equal(gate.moduleIssues('const rows = ["price", 2, 3];').length, 0);
 assert.equal(gate.moduleIssues('// no-source-ok\nconst config = [{price}, {price}, {price}];').length, 0);
 assert.equal(gate.moduleIssues('const config = [\n// no-source-ok\n{price}, 2, 3];').length, 0);
});

test('no-source-ok comments exempt only the annotated key or configuration array', () => {
 for (const code of [
  'const config = [{lat: 1}, 2, 3]; // no-source-ok',
  '// no-source-ok: local configuration\nconst config = [{lat: 1}, 2, 3];',
  'const config = [\n// no-source-ok\n{lat: 1}, 2, 3];',
  'const config = [ // no-source-ok: algorithm inputs\n{lat: 1}, 2, 3];'
 ]) assert.equal(gate.moduleIssues(code).length, 0, code);
 const code = '// no-source-ok\nconst config = [{lat: 1}, 2, 3];\nconst offers = [{price: 1}, 2, 3];';
 assert.equal(gate.moduleIssues(code).length, 1);
 assert.equal(gate.moduleIssues('const rows = [{note: "// no-source-ok", lat: 1}, 2, 3];').length, 1);
 assert.equal(gate.moduleIssues('const rows = [\n{lat: 1}, // no-source-ok\n{lng: 2}, 3];').length, 1);
});

test('MJS is inspected without importing it; comments, strings and regex are not data keys', t => {
 const dir = temporary(t), file = join(dir, 'input.mjs');
 writeFileSync(file, 'throw new Error("must never execute");\nexport const rows = [{lat: 1}, 2, 3];');
 assert.equal(run([file]).status, 1);
 assert.doesNotMatch(run([file]).stderr, /must never execute/);
 assert.equal(gate.moduleIssues('const s = "[{lat: 1}, 2, 3]"; /* [{lng: 1}, 2, 3] */').length, 0);
 assert.equal(gate.moduleIssues('const s = /[{lat: 1}, 2, 3]/;').length, 0);
});

test('default recursive scan checks all three directories; bad/missing input fails closed', t => {
 const dir = temporary(t);
 for (const folder of ['data/nested', 'state/out', 'fixtures']) mkdirSync(join(dir, folder), {recursive: true});
 writeFileSync(join(dir, 'data/nested/good.json'), JSON.stringify({...observation, price: 10}));
 writeFileSync(join(dir, 'fixtures/good.mjs'), 'export const ok = true;');
 assert.equal(run([], dir).status, 0);
 const bad = join(dir, 'state/out/bad.json');
 writeFileSync(bad, '{"sold": 0}');
 assert.equal(run([], dir).status, 1);
 writeFileSync(bad, '{');
 assert.equal(run([bad], dir).status, 1);
 assert.equal(run(['absent.json'], dir).status, 1);
 writeFileSync(join(dir, 'ignored.txt'), 'price: 1');
 assert.equal(run(['ignored.txt'], dir).status, 1);
});

test('existing fixtures pass; exceptions do not exempt another file or new paths', t => {
 assert.equal(run(['fixtures']).status, 0, run(['fixtures']).stderr);
 const visitor = readFileSync(join(root, 'fixtures/visitor-48h.sample.mjs'), 'utf8');
 assert.deepEqual(gate.moduleIssues(visitor), []);
 // Mutation: each fixture array needs its own reason; no file-wide exemption.
 for (const marker of visitor.matchAll(/^\s*\/\/ no-source-ok:.*$/gm)) {
  assert.ok(gate.moduleIssues(visitor.replace(marker[0], '')).length > 0);
 }
 const dir = temporary(t);
 const original = join(root, 'fixtures/at-datafeed-lazada.sample.json');
 const data = JSON.parse(readFileSync(original, 'utf8'));
 writeFileSync(join(dir, 'at-datafeed-lazada.sample.json'), JSON.stringify(data));
 assert.equal(run([join(dir, 'at-datafeed-lazada.sample.json')]).status, 1);
 assert.ok(gate.jsonIssues({...data, price_new: 1}).some(issue => issue.path === '$.price_new'));
});

test('visitor fixture: scoped synthetic arrays pass but missing exemptions and new arrays fail', () => {
 const code = readFileSync(join(root, 'fixtures/visitor-48h.sample.mjs'), 'utf8');
 assert.deepEqual(gate.moduleIssues(code), []);
 const annotations = [...code.matchAll(/^.*\/\/ no-source-ok:.*\n/gm)].map(match => match[0]);
 assert.ok(annotations.length > 0);
 for (const annotation of annotations) {
  assert.ok(gate.moduleIssues(code.replace(annotation, '')).length > gate.moduleIssues(code).length);
 }
 const extra = '\nexport const unmarked = [{price: 1}, {price: 2}, {price: 3}];';
 const issues = gate.moduleIssues(code + extra);
 assert.equal(issues.length, gate.moduleIssues(extra).length);
 assert.ok(issues.length > gate.moduleIssues(code).length);
});

test('data contract retains all six requirements and explains snapshot v1 compatibility', () => {
 const doc = readFileSync(join(root, 'docs/DATA_CONTRACT.md'), 'utf8');
 for (const pattern of [
  /voucher_id[\s\S]*item_id[\s\S]*platform[\s\S]*place_id/,
  /platform_wide, shop, category[\s\S]*shop_id[\s\S]*Thiếu scope/,
  /min_spend[\s\S]*new_user_only[\s\S]*category_ids[\s\S]*CHƯA BIẾT/,
  /observed_at[\s\S]*expires_at[\s\S]*refresh_by[\s\S]*72 giờ/,
  /original[\s\S]*min30[\s\S]*point_count ≥ 7[\s\S]*cross_platform[\s\S]*≥ 2 sàn[\s\S]*drop_week[\s\S]*none/,
  /go_path[\s\S]*\/go\/\.\.\.[\s\S]*affiliate/,
  /source\.checkedAt[\s\S]*expiresAt[\s\S]*hạn hiển thị bảo thủ/,
  /NEEDS_AFFILIATE[\s\S]*goPath=null/,
  /site-snapshot-v1\.schema\.json/
 ]) assert.match(doc, pattern);
 const schema = JSON.parse(readFileSync(join(root, 'config/site-snapshot-v1.schema.json'), 'utf8'));
 assert.ok(schema.$defs.source.required.includes('checkedAt'));
 assert.ok(schema.$defs.item.required.includes('goPath'));
});
