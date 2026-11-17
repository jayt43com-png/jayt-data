import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {testHealth} from '../test/health.mjs';

const entry = new URL('../test/health.mjs', import.meta.url);
const marker = 'PASS: health web failure/recovery';
const run = (args, options = {}) => spawnSync(process.execPath, args, {
 encoding:'utf8', timeout:15000, ...options
});
const passed = result => {
 assert.equal(result.error, undefined);
 assert.equal(result.status, 0, result.stderr);
 assert.ok(result.stdout.includes(marker), result.stdout);
};

test('Health: web, ngưỡng dữ liệu, Telegram và cron giả lập -> hợp đồng đạt ngoại tuyến', async () => {
 await testHealth();
});

test('Cổng deploy: gọi trực tiếp tệp health -> thực sự chạy kiểm thử', () => {
 passed(run([fileURLToPath(entry)]));
});

test('Cổng deploy: chỉ import tệp health -> không tự chạy kiểm thử lần hai', () => {
 const result = run(['--input-type=module', '-e',
  `const module = await import(${JSON.stringify(entry.href)}); if (typeof module.testHealth !== 'function') throw Error('MISSING_HEALTH_TEST');`]);
 assert.equal(result.error, undefined);
 assert.equal(result.status, 0, result.stderr);
 assert.equal(result.stdout, '');
});

test('Cổng deploy: đường dẫn tuyệt đối từ thư mục khác -> vẫn chạy kiểm thử', () => {
 passed(run([fileURLToPath(entry)], {cwd:tmpdir()}));
});
