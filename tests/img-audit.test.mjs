import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {deriveMedia} from '../lib/media-derive.mjs';

const {auditSnapshot, auditHtml, run} = createRequire(import.meta.url)('../scripts/img-audit.cjs');

const goodImage = {aiGenerated: false, derivatives: {'1x': '/img/a-1x.webp', '2x': '/img/a-2x.webp'}, placeholderColor: '#EFEFEF'};
const snap = items => ({schema: 'site-snapshot-v1', shelves: [{id: 's', items}]});
const withMedia = (over = {}, item = {}) => ({id: 'i1', title: 'Ao thun', platform: 'shopee', image: goodImage,
 media: deriveMedia({title: 'Ao thun', platform: 'shopee', kind: 'product', image: goodImage}), ...item, ...(Object.keys(over).length ? {media: {...deriveMedia({title: 'Ao thun', platform: 'shopee', kind: 'product', image: goodImage}), ...over}} : {})});
const codes = (items) => auditSnapshot(snap(items)).findings.map(f => f.code);

test('clean: real deriveMedia output with image, without image, and old snapshot without media -> no findings', () => {
 assert.deepEqual(codes([withMedia()]), []);
 assert.deepEqual(codes([{id: 'i2', title: 'Quan', platform: 'tiki', media: deriveMedia({title: 'Quan', platform: 'tiki', kind: 'product', image: null})}]), []);
 assert.deepEqual(codes([{id: 'old', title: 'Cu'}]), [], 'media is optional in snapshot v1');
});

test('each snapshot defect -> its own finding code', () => {
 assert.ok(codes([withMedia({width: 0})]).includes('MEDIA_NO_DIMENSIONS'));
 assert.ok(codes([withMedia({height: undefined})]).includes('MEDIA_NO_DIMENSIONS'));
 assert.ok(codes([withMedia({ratio: '16:9'})]).includes('MEDIA_RATIO_MISMATCH'));
 assert.ok(codes([withMedia({ratio: 'wide'})]).includes('MEDIA_RATIO_INVALID'));
 assert.ok(codes([withMedia({placeholderColor: 'red'})]).includes('MEDIA_NO_PLACEHOLDER'));
 assert.ok(codes([withMedia({fallback: {active: true}})]).includes('MEDIA_FALLBACK_MISMATCH'));
 assert.ok(codes([withMedia({src: null, srcset: '', fallback: {active: false}})]).includes('MEDIA_FALLBACK_MISSING'));
 assert.ok(codes([withMedia({}, {image: {...goodImage, aiGenerated: true}})]).includes('MEDIA_AI_OR_UNVERIFIED'));
 assert.ok(codes([withMedia({}, {image: undefined})]).includes('MEDIA_AI_OR_UNVERIFIED') === false, 'no item.image: nothing to verify here');
 assert.ok(codes([withMedia({alt: 'Giảm giá 🔥'})]).includes('MEDIA_EMOJI'));
 assert.ok(codes([{id: 'x', media: 'oops'}]).includes('MEDIA_INVALID'));
});

test('input shapes: {snapshot}, D1 backup rows with JSON payload', () => {
 const s = snap([withMedia({width: 0})]);
 assert.equal(auditSnapshot({snapshot: s}).findings.length, 1);
 assert.equal(auditSnapshot([{id: 1, payload: JSON.stringify(s)}]).findings.length, 1);
 assert.equal(auditSnapshot([{id: 1, payload: JSON.stringify(snap([withMedia()]))}]).items, 1);
});

const page = body => `<html><head><style>.a{color:#111}</style></head><body>${body}</body></html>`;
const hcodes = html => auditHtml(html).map(f => f.code);

test('html clean: good alt, dimensions, sprite logo, plain css -> no findings', () => {
 assert.deepEqual(hcodes(page('<img src="/img/a.webp" alt="Áo thun cotton trắng" width="480" height="480"><img class="logo" src="/sprite.svg#shopee" alt="Shopee" width="96" height="32"><p>Giảm 20k</p>')), []);
});

test('each html defect -> its own finding code', () => {
 assert.ok(hcodes(page('<img src="/a.webp" width="1" height="1">')).includes('IMG_NO_ALT'));
 assert.ok(hcodes(page('<img src="/a.webp" alt="image" width="1" height="1">')).includes('IMG_BAD_ALT'));
 assert.ok(hcodes(page('<img src="/img/a.webp" alt="a.webp" width="1" height="1">')).includes('IMG_BAD_ALT'));
 assert.ok(hcodes(page('<img src="/a.webp" alt="" width="1" height="1">')).includes('IMG_BAD_ALT'), 'empty alt only OK when decorative');
 assert.deepEqual(hcodes(page('<img src="/a.webp" alt="" role="presentation" width="1" height="1">')), []);
 assert.ok(hcodes(page('<img src="/a.webp" alt="Áo">')).includes('IMG_NO_DIMENSIONS'));
 assert.ok(hcodes(page('<img class="logo" src="/img/shopee-logo.png" alt="Shopee" width="96" height="32">')).includes('LOGO_OUTSIDE_SPRITE'));
 assert.ok(hcodes(page('<p>Mua ngay 🔥</p>')).includes('EMOJI_IN_TEXT'));
 assert.ok(hcodes(page('<p>Ngon ⭐</p>')).includes('EMOJI_IN_TEXT'));
 assert.ok(!hcodes(page('<p>4,6★ · © kfcvietnam.com.vn</p>')).includes('EMOJI_IN_TEXT'));
 assert.ok(hcodes('<style>.c{box-shadow:0 2px 8px #0003}</style>').includes('STYLE_BOX_SHADOW'));
 assert.ok(hcodes('<div style="backdrop-filter:blur(8px)"></div>').includes('STYLE_BACKDROP'));
 assert.ok(hcodes('<style>.c{background:linear-gradient(#fff,#000)}</style>').includes('STYLE_GRADIENT'));
 assert.deepEqual(hcodes('<style>.c{box-shadow:none;backdrop-filter:none}</style>'), [], 'explicit none is allowed');
});

test('CLI run: read-only on a temp snapshot, PASS then FAIL with counts', async () => {
 const {mkdtemp, writeFile, rm, mkdir} = await import('node:fs/promises');
 const {tmpdir} = await import('node:os');
 const {join} = await import('node:path');
 const dir = await mkdtemp(join(tmpdir(), 'img-audit-'));
 try {
  const file = join(dir, 's.json'), html = join(dir, 'site');
  await mkdir(html);
  await writeFile(file, JSON.stringify(snap([withMedia()])));
  await writeFile(join(html, 'index.html'), page('<img src="/a.webp" alt="Áo thun" width="1" height="1">'));
  assert.equal(run(file, html).status, 'PASS');
  await writeFile(join(html, 'bad.html'), page('<img src="/a.webp">'));
  const bad = run(file, html);
  assert.equal(bad.status, 'FAIL');
  assert.ok(bad.findings.every(f => f.where === 'bad.html'));
 } finally { await rm(dir, {recursive: true, force: true}); }
});
