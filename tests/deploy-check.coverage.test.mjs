import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkDeploy, parseWrangler, secretFindings} from '../scripts/deploy-check.mjs';

const configs = [
 ['wrangler.toml', 'jayt-data', '"0 23 * * *", "0 11 * * *"'],
 ['wrangler.health.toml', 'jayt-health', '"*/5 * * * *"']
];
const configText = (name, crons, main = 'worker.mjs') => `name = "${name}"\nmain = "${main}"\ncrons = [${crons}]\nbinding = "JAYT_DATA_DB"\ndatabase_id = "fixture-id"\n`;
async function fixture(t) {
 const root = await mkdtemp(join(tmpdir(), 'deploy-check-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 for (const [file, name, crons] of configs) await writeFile(join(root, file), configText(name, crons));
 await writeFile(join(root, 'worker.mjs'), 'export default { scheduled() {} };\n');
 return root;
}

test('parseWrangler: cấu hình đủ -> đọc đúng các trường', () => {
 assert.deepEqual(parseWrangler(configText('jayt-data', configs[0][2])), {name: 'jayt-data', main: 'worker.mjs', crons: ['0 23 * * *', '0 11 * * *'], databaseIds: ['fixture-id'], hasD1Binding: true});
});
test('parseWrangler: rỗng và danh sách rỗng -> không tự bổ sung', () => {
 assert.deepEqual(parseWrangler('crons = []'), {name: null, main: null, crons: [], databaseIds: [], hasD1Binding: false});
});
test('secretFindings: tên biến và ngưỡng độ dài -> chỉ nhận bí mật đủ dài', () => {
 assert.equal(secretFindings('API_TOKEN=placeholder'), 0);
 assert.equal(secretFindings(`password="${'a'.repeat(23)}"`), 0);
 assert.equal(secretFindings(`password="${'a'.repeat(24)}"`), 1);
 assert.equal(secretFindings(`ghp_${'a'.repeat(30)} cfut_${'b'.repeat(20)}`), 2);
 assert.equal(secretFindings('x'.repeat(200000)), 0);
});
test('checkDeploy: hai worker hợp lệ -> báo cáo offline chính xác', async t => {
 const root = await fixture(t);
 await writeFile(join(root, 'extra.txt'), 'safe');
 assert.deepEqual(await checkDeploy({root, files: ['extra.txt']}), {schema: 'jayt-deploy-check-v1', workers: configs.map(([, name, crons]) => ({name, main: 'worker.mjs', crons: [...crons.matchAll(/"([^"]+)"/g)].map(m => m[1]), scheduled: true})), scannedFiles: 3, secretFindings: 0, network: 'FORBIDDEN', deploys: 0});
});
for (const [label, change, error] of [
 ['tên sai', s => s.replace('jayt-data', 'other'), 'WORKER_NAME_CHANGED'],
 ['entry thiếu', s => s.replace('worker.mjs', 'missing.mjs'), 'WORKER_ENTRY_MISSING'],
 ['cron rỗng', s => s.replace(configs[0][2], ''), 'CRON_CHANGED'],
 ['cron đảo thứ tự', s => s.replace(configs[0][2], '"0 11 * * *", "0 23 * * *"'), 'CRON_CHANGED'],
 ['binding thiếu', s => s.replace('JAYT_DATA_DB', 'OTHER'), 'D1_BINDING_INVALID'],
 ['id rỗng', s => s.replace('fixture-id', ''), 'D1_BINDING_INVALID'],
 ['hai id', s => s + 'database_id = "second"\n', 'D1_BINDING_INVALID']
]) test(`checkDeploy: ${label} -> từ chối`, async t => {
 const root = await fixture(t);
 const file = join(root, 'wrangler.toml');
 await writeFile(file, change(await readFile(file, 'utf8')));
 await assert.rejects(checkDeploy({root}), {message: `${error}:wrangler.toml`});
});
test('checkDeploy: handler thiếu -> từ chối', async t => {
 const root = await fixture(t);
 await writeFile(join(root, 'worker.mjs'), 'export default {};\n');
 await assert.rejects(checkDeploy({root}), {message: 'SCHEDULED_HANDLER_MISSING:wrangler.toml'});
});
test('checkDeploy: tệp bổ sung lớn có bí mật -> từ chối', async t => {
 const root = await fixture(t);
 await writeFile(join(root, 'extra.txt'), `${'x'.repeat(200000)}\npassword="${'a'.repeat(24)}"`);
 await assert.rejects(checkDeploy({root, files: ['extra.txt']}), {message: 'SECRET_IN_SOURCE'});
});
for (const [label, original, mutated, alter] of [
 ['tên worker', 'parsed.name === config.name', 'true', s => s.replace('jayt-data', 'other')],
 ['binding D1', 'parsed.hasD1Binding && parsed.databaseIds.length === 1', 'true', s => s.replace('JAYT_DATA_DB', 'OTHER')]
]) test(`đột biến: bỏ kiểm tra ${label} -> test phát hiện`, async t => {
 const root = await fixture(t);
 const source = await readFile(new URL('../scripts/deploy-check.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(original));
 const mutant = join(root, 'mutant.mjs');
 await writeFile(mutant, source.replace(original, mutated));
 const file = join(root, 'wrangler.toml');
 await writeFile(file, alter(await readFile(file, 'utf8')));
 const mutatedCheck = (await import(pathToFileURL(mutant).href)).checkDeploy;
 await assert.rejects(async () => assert.rejects(mutatedCheck({root}), {message: label === 'tên worker' ? 'WORKER_NAME_CHANGED:wrangler.toml' : 'D1_BINDING_INVALID:wrangler.toml'}), {code: 'ERR_ASSERTION'});
});
