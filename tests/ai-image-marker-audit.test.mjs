import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {auditAiImageMarkers} from '../scripts/ai-image-marker-audit.mjs';

const script = fileURLToPath(new URL('../scripts/ai-image-marker-audit.mjs', import.meta.url));
const empty = {so_tep_quet: 0, so_tep_co_dau: 0, danh_sach: []};
async function fixture(t, files = {}) {
 const root = await mkdtemp(join(tmpdir(), 'V2-10792-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 await mkdir(join(root, 'state/cloud/images'), {recursive: true});
 for (const [file, bytes] of Object.entries(files)) {
  const target = join(root, 'state/cloud/images', file);
  await mkdir(dirname(target), {recursive: true});
  await writeFile(target, bytes);
 }
 return root;
}
const finding = (file, marker) => ({file: `state/cloud/images/${file}`, marker});

test('ảnh sạch: byte nhị phân không dấu -> quét một, không phát hiện', async t => {
 const root = await fixture(t, {'real.jpg': Buffer.from([0xff, 0xd8, 0x00, 0xfe, 0xff, 0xd9])});
 assert.deepEqual(await auditAiImageMarkers({root}), {...empty, so_tep_quet: 1});
});

for (const marker of ['c2pa', 'jumbf', 'trainedAlgorithmicMedia',
 'compositeWithTrainedAlgorithmicMedia', 'midjourney', 'dall-e', 'stable diffusion', 'firefly', 'imagen']) {
 test(`dấu ${marker}: viết hoa trong byte ảnh -> đúng tệp và dấu`, async t => {
  const root = await fixture(t, {'nested/tag.PNG': Buffer.concat([
   Buffer.from([0x89, 0x50, 0, 0xff]), Buffer.from(marker.toUpperCase()), Buffer.from([0, 0xfe])])});
  const expected = marker === 'compositeWithTrainedAlgorithmicMedia'
   ? ['trainedAlgorithmicMedia', marker] : [marker];
  assert.deepEqual(await auditAiImageMarkers({root}), {so_tep_quet: 1, so_tep_co_dau: 1,
   danh_sach: expected.map(value => finding('nested/tag.PNG', value))});
 });
}

test('ảnh quá nhỏ: rỗng, một byte, dấu bốn byte -> vẫn đọc và đếm đúng', async t => {
 const root = await fixture(t, {'empty.jpg': Buffer.alloc(0), 'tiny.jpeg': 'x', 'tag.webp': 'C2PA'});
 assert.deepEqual(await auditAiImageMarkers({root}), {so_tep_quet: 3, so_tep_co_dau: 1,
  danh_sach: [finding('tag.webp', 'c2pa')]});
});

test('đuôi tệp: không phải ảnh và tên thư mục có dấu -> bỏ qua', async t => {
 const root = await fixture(t, {'c2pa/real.JPEG': 'clean', 'tag.json': 'c2pa',
  'tag.jpg.txt': 'firefly', 'tag.gif': 'midjourney', 'no-extension': 'imagen'});
 assert.deepEqual(await auditAiImageMarkers({root}), {...empty, so_tep_quet: 1});
});

test('thư mục rỗng: không có ảnh -> báo cáo rỗng', async t => {
 assert.deepEqual(await auditAiImageMarkers({root: await fixture(t)}), empty);
});

test('thiếu thư mục ảnh: checkout chưa có ảnh -> không bịa tệp quét', async t => {
 const root = await fixture(t);
 await rm(join(root, 'state/cloud/images'), {recursive: true});
 assert.deepEqual(await auditAiImageMarkers({root}), empty);
});

test('giới hạn 64 KiB: dấu kết thúc tại ranh giới -> phát hiện; cắt ngang hoặc sau -> bỏ qua', async t => {
 const limit = 64 * 1024;
 const root = await fixture(t, {
  'at.jpg': Buffer.concat([Buffer.alloc(limit - 4), Buffer.from('c2pa')]),
  'cross.jpg': Buffer.concat([Buffer.alloc(limit - 3), Buffer.from('c2pa')]),
  'after.webp': Buffer.concat([Buffer.alloc(limit), Buffer.from('midjourney')])
 });
 assert.deepEqual(await auditAiImageMarkers({root}), {so_tep_quet: 3, so_tep_co_dau: 1,
  danh_sach: [finding('at.jpg', 'c2pa')]});
});

test('nhiều dấu lặp: một ảnh -> đếm ảnh một lần, mỗi dấu một dòng', async t => {
 const root = await fixture(t, {'tag.jpg': 'c2pa C2PA jumbf Firefly firefly'});
 assert.deepEqual(await auditAiImageMarkers({root}), {so_tep_quet: 1, so_tep_co_dau: 1,
  danh_sach: ['c2pa', 'jumbf', 'firefly'].map(marker => finding('tag.jpg', marker))});
});

test('tải nhiều: mọi ảnh ở nhiều cấp đều có dấu -> không bỏ sót, thứ tự ổn định', async t => {
 const files = Object.fromEntries(Array.from({length: 80}, (_, i) => [`nested/${String(i).padStart(3, '0')}.webp`, 'imagen']));
 const root = await fixture(t, files);
 const report = await auditAiImageMarkers({root});
 assert.equal(report.so_tep_quet, Object.keys(files).length);
 assert.equal(report.so_tep_co_dau, report.so_tep_quet);
 assert.deepEqual(report.danh_sach, Object.keys(files).map(file => finding(file, 'imagen')));
});

for (const [name, files, code] of [['sạch', {'clean.jpg': 'clean'}, 0],
 ['có dấu', {'tag.jpg': 'c2pa'}, 2], ['rỗng', {}, 0]]) {
 test(`lệnh độc lập ${name}: ghi JSON đúng hợp đồng -> mã ${code}, ảnh nguyên vẹn`, async t => {
  const root = await fixture(t, files);
  const result = spawnSync(process.execPath, [script, '--root', root], {encoding: 'utf8', timeout: 10000, windowsHide: true});
  assert.equal(result.status, code, result.stderr);
  const output = JSON.parse(await readFile(join(root, 'state/out/ai-image-marker-audit.json'), 'utf8'));
  assert.deepEqual(output, await auditAiImageMarkers({root}));
  assert.deepEqual(JSON.parse(result.stdout), output);
  for (const [file, bytes] of Object.entries(files))
   assert.deepEqual(await readFile(join(root, 'state/cloud/images', file)), Buffer.from(bytes));
 });
}

test('đường dẫn ảnh không hợp lệ: tệp thay thư mục -> mã lỗi 1, không báo sạch', async t => {
 const root = await fixture(t);
 const directory = join(root, 'state/cloud/images');
 await rm(directory, {recursive: true});
 await writeFile(directory, 'c2pa');
 const result = spawnSync(process.execPath, [script, '--root', root], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.equal(result.status, 1, result.stderr);
 assert.match(result.stderr, /IMAGE_DIRECTORY_INVALID/);
 await assert.rejects(readFile(join(root, 'state/out/ai-image-marker-audit.json')), {code: 'ENOENT'});
});

test('hợp đồng phát hiện: cố ý bỏ chuẩn hóa hoa thường -> phép thử bắt được lỗi', async t => {
 const root = await fixture(t, {'tag.png': 'C2PA'});
 const expected = {so_tep_quet: 1, so_tep_co_dau: 1, danh_sach: [finding('tag.png', 'c2pa')]};
 assert.deepEqual(await auditAiImageMarkers({root}), expected);
 const original = await readFile(script, 'utf8');
 const needle = ".toString('latin1').toLowerCase()";
 assert.ok(original.includes(needle));
 const mutant = join(root, 'mutant.mjs');
 await writeFile(mutant, original.replace(needle, ".toString('latin1')"));
 const broken = await import(pathToFileURL(mutant).href);
 const report = await broken.auditAiImageMarkers({root});
 assert.deepEqual(report, {...empty, so_tep_quet: 1});
 assert.throws(() => assert.deepEqual(report, expected), assert.AssertionError);
});
