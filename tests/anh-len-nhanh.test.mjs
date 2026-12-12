import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gomAnh, anhTrongGoi, anhThieu, TRAN_ANH} from '../scripts/anh-len-nhanh.mjs';
const webp = n => { const b = Buffer.alloc(n); b.write('RIFF', 0, 'latin1'); b.write('WEBP', 8, 'latin1'); return b; };
test('chep anh hop le, giu tep cu, loai tep hong, qua nang va ten la', async () => {
 const d = await mkdtemp(join(tmpdir(), 'anh-')), tu = join(d, 'tu'), vao = join(d, 'vao'); await mkdir(tu); await mkdir(vao);
 await writeFile(join(vao, 'aaaaaaaaaa.webp'), webp(50));
 await writeFile(join(tu, '0123456789.webp'), webp(100)); await writeFile(join(tu, 'bbbbbbbbbb.webp'), webp(TRAN_ANH + 1));
 await writeFile(join(tu, 'cccccccccc.webp'), Buffer.from('<html>khong phai anh</html>')); await writeFile(join(tu, 'cookie.json'), '{}');
 assert.deepEqual(await gomAnh(tu, vao), {thay: 3, moi: 1, loai: 2});
 assert.deepEqual((await readdir(vao)).sort(), ['0123456789.webp', 'aaaaaaaaaa.webp']);
 assert.deepEqual(await gomAnh(join(d, 'khong-co'), vao), {thay: 0, moi: 0, loai: 0});
});
test('do anh thieu theo khoi; tep o nhanh hoac o trang deu tinh la co', async () => {
 const goi = {snapshot: {dnUuDaiChuoi: {items: [{anh: '/img/0123456789.webp'}, {anh: '/img/aaaaaaaaaa.webp'}]}, shelves: [{image: '/img/bbbbbbbbbb.webp'}, {image: 'https://x/y.jpg'}]}};
 assert.equal(anhTrongGoi(goi).size, 3);
 assert.deepEqual(await anhThieu(goi, new Set(['0123456789.webp']), async f => f === 'aaaaaaaaaa.webp'), [{f: 'bbbbbbbbbb.webp', khoi: 'shelves'}]);
});
