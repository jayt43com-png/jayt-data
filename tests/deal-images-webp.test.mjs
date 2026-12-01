import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {convertDealImagesToWebp, rewriteDealImageRefs} from '../scripts/export-studio-bundle.mjs';

function makeFakeWebp(width, height, totalBytes) {
 const size = Math.max(30, totalBytes);
 const buf = Buffer.alloc(size);
 buf.write('RIFF', 0, 'ascii');
 buf.writeUInt32LE(size - 8, 4);
 buf.write('WEBP', 8, 'ascii');
 buf.write('VP8X', 12, 'ascii');
 buf.writeUInt32LE(10, 16);
 const w = width - 1;
 const h = height - 1;
 buf[24] = w & 0xff; buf[25] = (w >> 8) & 0xff; buf[26] = (w >> 16) & 0xff;
 buf[27] = h & 0xff; buf[28] = (h >> 8) & 0xff; buf[29] = (h >> 16) & 0xff;
 return buf;
}

const MOCK_MAGICK_SRC = String.raw`
import fs from 'node:fs';
import path from 'node:path';

function makeFakeWebp(width, height, totalBytes) {
 const size = Math.max(30, totalBytes);
 const buf = Buffer.alloc(size);
 buf.write('RIFF', 0, 'ascii');
 buf.writeUInt32LE(size - 8, 4);
 buf.write('WEBP', 8, 'ascii');
 buf.write('VP8X', 12, 'ascii');
 buf.writeUInt32LE(10, 16);
 const w = width - 1;
 const h = height - 1;
 buf[24] = w & 0xff; buf[25] = (w >> 8) & 0xff; buf[26] = (w >> 16) & 0xff;
 buf[27] = h & 0xff; buf[28] = (h >> 8) & 0xff; buf[29] = (h >> 16) & 0xff;
 return buf;
}

const [logPath, ...args] = process.argv.slice(2);
if (logPath) fs.appendFileSync(logPath, JSON.stringify(args) + '\n');
if (args[0] === '-version') {
 process.stdout.write('ImageMagick 7.1.1-mock\n');
 process.exit(0);
}
if (args[0] === 'identify') {
 const file = args[args.length - 1];
 const buf = fs.readFileSync(file);
 if (buf.length >= 30 && buf.toString('ascii', 12, 16) === 'VP8X') {
  const w = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
  const h = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
  process.stdout.write(w + 'x' + h + ' ');
  process.exit(0);
 }
 process.exit(1);
}
const src = args[0];
const dst = args[args.length - 1];
const name = path.basename(src);
const qIdx = args.indexOf('-quality');
const q = qIdx >= 0 ? Number(args[qIdx + 1]) : 78;
const rIdx = args.indexOf('-resize');
const edge = rIdx >= 0 ? Number(String(args[rIdx + 1]).split('x')[0]) : 480;
if (name === 'corrupt.png') {
 process.stderr.write('decode error\n');
 process.exit(1);
}
if (name === 'tiny.png') {
 fs.writeFileSync(dst, Buffer.alloc(500));
 process.exit(0);
}
if (name === 'heavy.jpg') {
 const sz = edge <= 420 ? 32000 : (q >= 78 ? 55000 : (q >= 70 ? 45000 : 42000));
 fs.writeFileSync(dst, makeFakeWebp(edge, Math.round(edge * 0.75), sz));
 process.exit(0);
}
fs.writeFileSync(dst, makeFakeWebp(edge, Math.round(edge * 0.75), 20000));
`;

async function setupFixture() {
 const root = await mkdtemp(join(tmpdir(), 'jayt-webp-'));
 const imgDir = join(root, 'deals');
 const mockScript = join(root, 'mock-magick.mjs');
 const logPath = join(root, 'calls.jsonl');
 await writeFile(mockScript, MOCK_MAGICK_SRC);
 await writeFile(logPath, '');
 await import('node:fs/promises').then(m => m.mkdir(imgDir, {recursive: true}));
 return {root, imgDir, mockScript, logPath, magick: [process.execPath, mockScript, logPath]};
}

test('convertDealImagesToWebp converts, applies white-bg and fallback ladder, and keeps failed originals', async () => {
 const fx = await setupFixture();
 try {
  await writeFile(join(fx.imgDir, 'transparent.png'), Buffer.alloc(100000, 1));
  await writeFile(join(fx.imgDir, 'heavy.jpg'), Buffer.alloc(120000, 2));
  await writeFile(join(fx.imgDir, 'corrupt.png'), Buffer.alloc(50000, 3));
  await writeFile(join(fx.imgDir, 'tiny.png'), Buffer.alloc(20000, 4));
  await writeFile(join(fx.imgDir, 'already-ok.webp'), makeFakeWebp(320, 240, 15000));
  await writeFile(join(fx.imgDir, 'oversize-dim.webp'), makeFakeWebp(800, 600, 25000));

  const res = await convertDealImagesToWebp(fx.imgDir, {magick: fx.magick});
  assert.equal(res.checked, 6);
  assert.equal(res.converted, 3);
  assert.equal(res.kept, 1);
  assert.equal(res.failed.length, 2);
  assert.deepEqual(res.failed.map(x => x.file).sort(), ['corrupt.png', 'tiny.png']);
  assert.equal(res.rename.get('transparent.png'), 'transparent.webp');
  assert.equal(res.rename.get('heavy.jpg'), 'heavy.webp');
  assert.equal(res.rename.has('corrupt.png'), false);
  assert.equal(res.rename.has('tiny.png'), false);
  assert.equal(res.rename.has('oversize-dim.webp'), false);
  assert.ok(res.bytesAfter < res.bytesBefore);

  const files = (await readdir(fx.imgDir)).sort();
  assert.deepEqual(files, ['already-ok.webp', 'corrupt.png', 'heavy.webp', 'oversize-dim.webp', 'tiny.png', 'transparent.webp']);

  const calls = (await readFile(fx.logPath, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
  const pngCall = calls.find(c => c[0]?.endsWith('transparent.png'));
  assert.ok(pngCall.includes('-background') && pngCall.includes('white') && pngCall.includes('-alpha') && pngCall.includes('remove') && pngCall.includes('-strip'));
  const heavySteps = calls.filter(c => c[0]?.endsWith('heavy.jpg')).map(c => `${c[c.indexOf('-resize') + 1]}@${c[c.indexOf('-quality') + 1]}`);
  assert.deepEqual(heavySteps, ['480x480>@78', '480x480>@70', '480x480>@62', '420x420>@62']);
 } finally {
  await rm(fx.root, {recursive: true, force: true});
 }
});

test('convertDealImagesToWebp is idempotent on second run without re-encoding compliant WebP', async () => {
 const fx = await setupFixture();
 try {
  await writeFile(join(fx.imgDir, 'a.png'), Buffer.alloc(90000, 1));
  await writeFile(join(fx.imgDir, 'b.jpg'), Buffer.alloc(80000, 2));

  const run1 = await convertDealImagesToWebp(fx.imgDir, {magick: fx.magick});
  assert.equal(run1.converted, 2);
  assert.equal(run1.rename.size, 2);

  await writeFile(fx.logPath, '');
  const run2 = await convertDealImagesToWebp(fx.imgDir, {magick: fx.magick});
  assert.equal(run2.checked, 2);
  assert.equal(run2.converted, 0);
  assert.equal(run2.kept, 2);
  assert.equal(run2.failed.length, 0);
  assert.equal(run2.rename.size, 0);
  assert.equal(run2.bytesBefore, run2.bytesAfter);

  const calls = (await readFile(fx.logPath, 'utf8')).trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.deepEqual(calls, [['-version']]);
 } finally {
  await rm(fx.root, {recursive: true, force: true});
 }
});

test('rewriteDealImageRefs updates exact single paths, srcset, comma lists, arrays, and provenance keys only', () => {
 const bundle = {
  deals: [
   {image: '/assets/deals/a.png', gallery: ['/assets/deals/a.png', '/assets/deals/b.jpg', '/img/danang/a.png']},
   {srcset: '/assets/deals/a.png 1x, /assets/deals/b.jpg 2x, /img/danang/hero.png 3x'},
   {wset: '/assets/deals/a.png 320w, /assets/deals/keep.png 640w'},
   {csv: '/assets/deals/a.png,/assets/deals/b.jpg'}
  ],
  imageSources: {
   '/assets/deals/a.png': {origin: 'shopee'},
   '/img/danang/a.png': {origin: 'local'}
  },
  untouched: [
   '/assets/deals/ba.png',
   '/assets/deals/a.png.bak',
   '/assets/books/a.png',
   'https://cdn.example.com/assets/deals/a.png',
   'mo ta /assets/deals/a.png trong cau',
   null,
   undefined
  ]
 };
 const rename = new Map([['a.png', 'a.webp'], ['b.jpg', 'b.webp']]);
 const count = rewriteDealImageRefs(bundle, rename);
 assert.ok(count >= 9);
 assert.equal(bundle.deals[0].image, '/assets/deals/a.webp');
 assert.deepEqual(bundle.deals[0].gallery, ['/assets/deals/a.webp', '/assets/deals/b.webp', '/img/danang/a.png']);
 assert.equal(bundle.deals[1].srcset, '/assets/deals/a.webp 1x, /assets/deals/b.webp 2x, /img/danang/hero.png 3x');
 assert.equal(bundle.deals[2].wset, '/assets/deals/a.webp 320w, /assets/deals/keep.png 640w');
 assert.equal(bundle.deals[3].csv, '/assets/deals/a.webp,/assets/deals/b.webp');
 assert.deepEqual(bundle.imageSources['/assets/deals/a.webp'], {origin: 'shopee'});
 assert.equal('/assets/deals/a.png' in bundle.imageSources, false);
 assert.deepEqual(bundle.imageSources['/img/danang/a.png'], {origin: 'local'});
 assert.deepEqual(bundle.untouched, [
  '/assets/deals/ba.png',
  '/assets/deals/a.png.bak',
  '/assets/books/a.png',
  'https://cdn.example.com/assets/deals/a.png',
  'mo ta /assets/deals/a.png trong cau',
  null,
  undefined
 ]);
 assert.equal(rewriteDealImageRefs(null, rename), 0);
 assert.equal(rewriteDealImageRefs(bundle, null), 0);
});

test('convertDealImagesToWebp skips cleanly with stderr warning when magick is missing', async () => {
 const fx = await setupFixture();
 const origErr = console.error;
 const warnings = [];
 console.error = (...a) => warnings.push(a.join(' '));
 try {
  await writeFile(join(fx.imgDir, 'a.png'), Buffer.alloc(50000, 1));
  const res = await convertDealImagesToWebp(fx.imgDir, {magick: 'nonexistent-magick-binary-xyz'});
  assert.equal(res.skipped, true);
  assert.equal(res.converted, 0);
  assert.equal(res.rename.size, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /magick/i);
  assert.deepEqual(await readdir(fx.imgDir), ['a.png']);
 } finally {
  console.error = origErr;
  await rm(fx.root, {recursive: true, force: true});
 }
});
