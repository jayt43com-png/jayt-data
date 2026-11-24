import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm, access} from 'node:fs/promises';
import {join, resolve, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {deflateSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {runDanangMedia, mediaRequester, robotsPolicy, auditDanangLedger, optimizePhoto} from '../scripts/danang-media-job.mjs';
import {decodeImage} from '../lib/image-raster.mjs';

const NOW = Date.parse('2026-11-17T06:00:00Z');
const LEDGER = 'state/cloud/images/danang-photo-ledger.json';
const WEBP = Buffer.from('RIFF0000WEBPfixture');
const source = 'https://venue.example/photo.png';
// Offline pixels exercise the real PNG decoder and quality measurements, not feed hints.
function png(width = 1080, height = 720) {
 function crc(data) {
  let c = 0xffffffff;
  for (const byte of data) { c ^= byte; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); }
  return (c ^ 0xffffffff) >>> 0;
 }
 function chunk(name, data) {
  const type = Buffer.from(name), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc(Buffer.concat([type, data])));
  return Buffer.concat([length, type, data, checksum]);
 }
 const info = Buffer.alloc(13); info.writeUInt32BE(width); info.writeUInt32BE(height, 4); info[8] = 8; info[9] = 2;
 const raw = Buffer.alloc((width * 3 + 1) * height); let seed = 17;
 for (let y = 0; y < height; y++) for (let x = 0; x < width * 3; x++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; raw[y * (width * 3 + 1) + x + 1] = (seed >>> 24) % 220;
 }
 return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', info), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PHOTO = png();
const fakeDecode = async data => data.equals(WEBP) ? {width: 480, height: 320, data: Buffer.alloc(480 * 320 * 4)} : decodeImage(data);

async function fixture(t, {tags = {image: source}, second, handler, options = {}, old} = {}) {
 const base = resolve('tests/fixtures'); await mkdir(base, {recursive: true});
 const root = await mkdtemp(join(base, 'V2-10615-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const venues = Array.from({length: 15}, (_, i) => ({id: `osm-node-${i + 1}`, category: 'cafe', name: `Quán ${i + 1}`, source: 'fixture', observed_at: new Date(NOW).toISOString(), tags: i === 0 ? tags : i === 1 && second ? second : {}}));
 await mkdir(join(root, 'state/out'), {recursive: true});
 await writeFile(join(root, 'state/out/danang-osm-venues.json'), JSON.stringify({fixtureOnly: true, venues}));
 if (old) { await mkdir(join(root, 'state/cloud/images/danang'), {recursive: true}); await writeFile(join(root, LEDGER), JSON.stringify({records: old})); }
 const calls = [], delays = [];
 const fetchImpl = async (url, init) => {
  calls.push({url, init});
  const custom = handler?.(url, init); if (custom) return custom;
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
  return new Response(PHOTO, {headers: {'content-type': 'image/png'}});
 };
 const args = {root, execute: true, now: NOW, fetchImpl, wait: async ms => delays.push(ms), decode: fakeDecode, optimize: async () => WEBP, ...options};
 const result = await runDanangMedia(args);
 const ledger = args.execute ? JSON.parse(await readFile(join(root, LEDGER), 'utf8')) : null;
 return {root, args, calls, delays, result, ledger, row: ledger?.records.find(r => r.venue_id === 'osm-node-1')};
}

test('ảnh hợp lệ: nguồn OSM -> ảnh riêng 3:2, sổ đủ nguồn và giờ, img-audit PASS', async t => {
 const f = await fixture(t);
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, source);
 assert.equal(f.row.page_url, 'https://www.openstreetmap.org/node/1');
 assert.equal(f.row.fetched_at, new Date(NOW).toISOString());
 assert.equal(f.row.file, 'state/cloud/images/danang/osm-node-1.webp');
 assert.deepEqual([f.row.width, f.row.height, f.row.aiGenerated], [480, 320, false]);
 assert.deepEqual(await readFile(join(f.root, f.row.file)), WEBP);
 assert.equal(f.result.active, 1); assert.equal(f.result.total, 15);
 assert.equal(f.result.missing, f.result.total - f.result.active);
 const audit = await auditDanangLedger({root: f.root, decode: fakeDecode});
 assert.deepEqual(audit, {status: 'PASS', active: 1, findings: []});
 assert.ok(!JSON.stringify(f.ledger).includes('base64'));
 assert.ok(f.delays.every(ms => ms >= 2000));
});

for (const [name, handler, reason] of [
 ['404', url => !url.endsWith('/robots.txt') && new Response('', {status: 404}), 'SOURCE_HTTP_404'],
 ['không phải ảnh', url => !url.endsWith('/robots.txt') && new Response('<html>', {headers: {'content-type': 'text/html'}}), 'NOT_AN_IMAGE'],
 ['quá nhỏ', url => !url.endsWith('/robots.txt') && new Response(png(719, 720), {headers: {'content-type': 'image/png'}}), 'IMAGE_TOO_SMALL'],
 ['robots chặn', () => new Response('User-agent: *\nDisallow: /'), 'ROBOTS_BLOCKED'],
 ['robots lỗi', () => new Response('', {status: 503}), 'ROBOTS_HTTP_503'],
 ['nội dung giả MIME ảnh', url => !url.endsWith('/robots.txt') && new Response('html', {headers: {'content-type': 'image/jpeg'}}), 'IMAGE_FORMAT_UNSUPPORTED'],
 ['ảnh quá nặng', url => !url.endsWith('/robots.txt') && new Response('x', {headers: {'content-type': 'image/jpeg', 'content-length': '20000000'}}), 'RESPONSE_TOO_LARGE']
]) test(`nguồn ảnh: ${name} -> MISSING có lý do thật`, async t => {
 const f = await fixture(t, {handler});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.file, null); assert.equal(f.row.reason, reason);
 assert.equal(f.result.missing, f.result.total);
});

test('thiếu tag ảnh: tất cả nguồn thiếu -> xử lý đủ hàng đợi, không bịa ảnh', async t => {
 const f = await fixture(t, {tags: {}});
 assert.equal(f.result.missing, f.result.total); assert.equal(f.row.reason, 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING');
 assert.equal(f.calls.length, 0);
});

test('trùng ảnh: khác URL cùng pixel -> quán thứ hai MISSING', async t => {
 const f = await fixture(t, {second: {image: 'https://venue.example/copy.png'}});
 assert.equal(f.row.status, 'ACTIVE');
 assert.equal(f.ledger.records.find(r => r.venue_id === 'osm-node-2').reason, 'DUPLICATE_IMAGE');
});

test('REMOVED: yêu cầu gỡ -> xóa tệp, giữ tombstone, lần sau không tải lại', async t => {
 const f = await fixture(t);
 const result = await runDanangMedia({...f.args, removedIds: ['osm-node-1']});
 assert.equal(result.active, 0); assert.equal(result.removed, 1);
 await assert.rejects(access(join(f.root, f.row.file)), {code: 'ENOENT'});
 let ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.equal(ledger.records[0].status, 'REMOVED'); assert.equal(ledger.records[0].file, null);
 const before = f.calls.length; await runDanangMedia(f.args); assert.equal(f.calls.length, before);
 ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.equal(ledger.records[0].reason, 'OWNER_REMOVAL_REQUEST');
});

test('gỡ ngoài lượt chọn: id mới -> tombstone; đường dẫn lạ -> bị từ chối', async t => {
 const f = await fixture(t, {tags: {}, options: {removedIds: ['osm-way-999']}});
 assert.equal(f.ledger.records.find(r => r.venue_id === 'osm-way-999').status, 'REMOVED');
 await assert.rejects(runDanangMedia({...f.args, removedIds: ['../../escape']}), /VENUE_ID_INVALID/);
});

test('website chính chủ: tag website + og:image đảo thuộc tính -> lấy URL tương đối', async t => {
 const f = await fixture(t, {tags: {website: 'https://venue.example/cafe'}, handler: url => url.endsWith('/cafe') && new Response('<meta content="/photo.png?x=1&amp;y=2" property="og:image">')});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, source + '?x=1&y=2');
 assert.equal(f.row.page_url, 'https://venue.example/cafe');
});

test('website thiếu og:image -> MISSING có lý do', async t => {
 const f = await fixture(t, {tags: {website: 'https://venue.example/'}, handler: url => url === 'https://venue.example/' && new Response('<html></html>')});
 assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING');
});

for (const [label, html, image, origin] of [
 ['Twitter tuyệt đối', `<meta name="twitter:image" content="${source}">`, source, 'official-twitter-image'],
 ['Twitter tương đối, thuộc tính không ngoặc', '<META CONTENT=/photo.png NAME=twitter:image>', source, 'official-twitter-image'],
 ['contact:website và URL theo protocol', '<meta content="//venue.example/photo.png" name="twitter:image">', source, 'official-twitter-image'],
 ['Open Graph ưu tiên trước Twitter', '<meta name="twitter:image" content="/other.png"><meta property="og:image" content="/photo.png">', source, 'official-og-image'],
 ['Open Graph sai, Twitter còn hợp lệ', `<meta property="og:image" content="http://venue.example/unsafe.png"><meta name="twitter:image" content="${source}">`, source, 'official-twitter-image'],
 ['nhiều Open Graph, ảnh đầu lỗi', '<meta property="og:image" content="https://127.0.0.1/photo.png"><meta property="og:image" content="/photo.png">', source, 'official-og-image']
]) test(`website metadata: ${label} -> ACTIVE đúng URL và nguồn`, async t => {
 const website = 'https://venue.example/cafe';
 const f = await fixture(t, {tags: {[label.startsWith('contact:') ? 'contact:website' : 'website']: website},
  handler: url => url === website && new Response(html)});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, image);
 assert.equal(f.row.origin, origin); assert.equal(f.row.page_url, website);
 assert.equal(f.row.fetched_at, new Date(NOW).toISOString()); assert.equal(f.row.aiGenerated, false);
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: 1, findings: []});
});

async function websiteFixture(t, html, {tags = {website: 'https://venue.example/cafe'}, handler, ...rest} = {}) {
 return fixture(t, {tags, ...rest, handler: (url, init) => handler?.(url, init) ||
  (url === 'https://venue.example/cafe' && new Response(html, {headers: {'content-type': 'text/html'}}))});
}

for (const [label, decoy, real] of [
 ['thẻ thật sau thuộc tính chứa ví dụ', `<div data-example='<meta property="og:image" content="/fake.png">'>`, true],
 ['chỉ ví dụ trong thuộc tính', `<div data-example='<meta property="og:image" content="/fake.png">'>`, false],
 ['dấu lớn hơn trong thuộc tính', `<div title='a > b <meta name="twitter:image" content="/fake.png">'>`, true],
  ['ngoặc kép bao ví dụ', `<div data-example="<meta property='og:image' content='/fake.png'>">`, false],
  ['thuộc tính không ngoặc chỉ có ví dụ', '<div data-example=<meta property="og:image" content="/fake.png">>', false],
  ['thuộc tính không ngoặc có thẻ thật phía sau', '<div data-example=<meta property="og:image" content="/fake.png">>', true]
]) test(`website thẻ meta thật: ${label} -> ${real ? 'ACTIVE đúng ảnh' : 'MISSING'}`, async t => {
 const f = await websiteFixture(t, decoy + '</div>' + (real ? '<meta property="og:image" content="/photo.png">' : ''));
 assert.equal(f.row.status, real ? 'ACTIVE' : 'MISSING');
 assert.equal(f.calls.some(call => call.url.endsWith('/fake.png')), false);
 if (real) {
  assert.equal(f.row.source_url, source); assert.equal(f.row.origin, 'official-og-image');
  assert.equal(f.row.page_url, 'https://venue.example/cafe');
 } else {
  assert.equal(f.row.file, null); assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING');
 }
});

test('website thẻ meta thật: 58 trang chỉ có ví dụ -> xử lý hết, mọi ảnh MISSING', async t => {
 const f = await fixture(t, {options: {execute: false}}), input = join(f.root, 'state/out/danang-osm-venues.json');
 const data = JSON.parse(await readFile(input, 'utf8'));
 data.venues = Array.from({length: 58}, (_, i) => ({...data.venues[0], id: `osm-node-${i + 1}`, tags: {website: `https://venue.example/cafe-${i}`}}));
 await writeFile(input, JSON.stringify(data));
 const pages = [], images = [];
 const result = await runDanangMedia({...f.args, execute: true, limit: 100, fetchImpl: async url => {
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
  if (url.endsWith('.png')) { images.push(url); return new Response(PHOTO, {headers: {'content-type': 'image/png'}}); }
  pages.push(url);
  return new Response(`<div data-example='<meta property="og:image" content="/fake.png">'></div>`);
 }});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.equal(pages.length, data.venues.length); assert.deepEqual(images, []);
 assert.equal(result.active, 0); assert.equal(result.missing, data.venues.length);
 assert.ok(ledger.records.every(row => row.status === 'MISSING' && row.file === null && row.reason === 'WEBSITE_OG_IMAGE_MISSING'));
});

for (const element of ['title', 'textarea']) for (const fallback of [false, true])
test(`website: meta là văn bản trong ${element}, twitter thật=${fallback} -> ${fallback ? 'ACTIVE' : 'MISSING'}`, async t => {
 const html = `<${element.toUpperCase()}><meta property="og:image" content="/fake.png"></${element.toUpperCase()} >` +
  (fallback ? '<meta name="twitter:image" content="/photo.png">' : '');
 const f = await websiteFixture(t, html);
 assert.equal(f.row.status, fallback ? 'ACTIVE' : 'MISSING');
 assert.equal(f.calls.some(c => c.url.endsWith('/fake.png')), false);
 if (fallback) {
  assert.equal(f.row.source_url, source); assert.equal(f.row.origin, 'official-twitter-image');
 } else {
  assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING'); assert.equal(f.row.file, null);
  assert.equal(f.result.missing, f.result.total);
 }
});

test('website: HTML fixture có cả hai thẻ -> ưu tiên og:image, bỏ meta trong comment và script', async t => {
 const html = await readFile(new URL('./fixtures/V2-10637/website.html', import.meta.url), 'utf8');
 const f = await websiteFixture(t, html);
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.origin, 'official-og-image');
 assert.equal(f.row.source_url, source + '?x=1&y=2');
 assert.equal(f.row.page_url, 'https://venue.example/cafe');
 assert.equal(f.row.fetched_at, new Date(NOW).toISOString());
 assert.equal(f.calls.some(c => /wrong\.example|twitter\.png/.test(c.url)), false);
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: 1, findings: []});
});

for (const html of [
 '<meta name="twitter:image">', '<meta property="og:image" content=" ">',
 '<!-- <meta property="og:image" content="/photo.png"> -->',
 '<script>const example = \'<meta name="twitter:image" content="/photo.png">\';</script>'
]) test(`website metadata: thiếu ảnh thật ${html.slice(0, 32)} -> MISSING không tải ảnh`, async t => {
 const website = 'https://venue.example/cafe';
 const f = await fixture(t, {tags: {website}, handler: url => url === website && new Response(html)});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.file, null);
 assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING');
 assert.equal(f.calls.some(c => c.url === source), false);
});

for (const html of [
 '<meta name="twitter:image" content="/photo.png">',
 '<META CONTENT=&#x2f;photo.png NAME=twitter:image>',
 '<meta property="og:image" content="https://127.0.0.1/bad.png"><meta name="twitter:image" content="/photo.png">',
 '<meta property="og:image" content="http://venue.example/bad.png"><meta property="twitter:image" content="/photo.png">'
]) test(`website: twitter hợp lệ (${html}) -> ACTIVE với URL tuyệt đối`, async t => {
 const f = await websiteFixture(t, html);
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, source);
 assert.equal(f.row.origin, 'official-twitter-image');
 assert.equal(f.calls.some(c => c.url.includes('bad.png')), false);
});

test('website: og:image tải lỗi -> thử twitter:image, giữ ảnh đạt và không gắn lý do lỗi', async t => {
 const f = await websiteFixture(t, '<meta property="og:image" content="/gone.png"><meta name="twitter:image" content="/photo.png">',
  {handler: url => url.endsWith('/gone.png') && new Response('', {status: 404})});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.origin, 'official-twitter-image');
 assert.equal(f.row.source_url, source); assert.equal(f.row.reason, undefined);
});

for (const html of [
 '<html></html>', '<meta name="twitter:image">', '<meta name="twitter:image" content=" ">',
 '<!-- <meta property="og:image" content="/photo.png"> --><script>let x = \'<meta name="twitter:image" content="/photo.png">\';</script>'
]) test(`website: thiếu nội dung ảnh (${html}) -> MISSING có lý do, không tải ảnh`, async t => {
 const f = await websiteFixture(t, html);
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.file, null);
 assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING');
 assert.equal(f.calls.some(c => c.url === source), false);
});

test('website dự phòng: Open Graph tải lỗi, Twitter hợp lệ -> ACTIVE', async t => {
 const website = 'https://venue.example/cafe';
 const f = await fixture(t, {tags: {website}, handler: url => url === website ?
  new Response('<meta property="og:image" content="/gone.png"><meta name="twitter:image" content="/photo.png">') :
  url.endsWith('/gone.png') && new Response('', {status: 404})});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, source);
 assert.equal(f.row.origin, 'official-twitter-image'); assert.equal(f.row.reason, undefined);
});

test('website trùng metadata: OG và Twitter cùng ảnh lỗi -> chỉ tải một lần', async t => {
 const website = 'https://venue.example/cafe';
 const f = await fixture(t, {tags: {website}, handler: url => url === website ?
  new Response('<meta property="og:image" content="/photo.png"><meta name="twitter:image" content="/photo.png">') :
  url === source && new Response('', {status: 503})});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.reason, 'SOURCE_HTTP_503');
 assert.equal(f.calls.filter(c => c.url === source).length, 1);
});

for (const [label, response, reason] of [
 ['đúng 1 MB', () => new Response('<meta name="twitter:image" content="/photo.png">'.padEnd(1024 * 1024, ' ')), null],
 ['vượt 1 MB khi stream', () => new Response('x'.repeat(1024 * 1024 + 1)), 'RESPONSE_TOO_LARGE'],
 ['content-length vượt 1 MB', () => new Response('x', {headers: {'content-length': String(1024 * 1024 + 1)}}), 'RESPONSE_TOO_LARGE']
]) test(`website giới hạn HTML: ${label} -> ${reason ?? 'ACTIVE'}`, async t => {
 const website = 'https://venue.example/cafe';
 const f = await fixture(t, {tags: {website}, handler: url => url === website && response()});
 assert.equal(f.row.status, reason ? 'MISSING' : 'ACTIVE'); assert.equal(f.row.reason, reason ?? undefined);
 assert.equal(f.calls.some(c => c.url === source), reason === null);
});

for (const [label, website, reason] of [
 ['HTTP', 'http://venue.example/cafe', 'SOURCE_URL_FORBIDDEN'],
 ['nội bộ', 'https://127.0.0.1/cafe', 'SOURCE_URL_FORBIDDEN'],
 ['không phải URL', 'venue.example', 'SOURCE_URL_INVALID']
]) test(`website nguồn: ${label} -> MISSING trước yêu cầu`, async t => {
 const f = await fixture(t, {tags: {website}});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.reason, reason); assert.equal(f.calls.length, 0);
});

test('website robots: cấm trang -> không GET HTML, MISSING có lý do', async t => {
 const website = 'https://venue.example/private';
 const f = await fixture(t, {tags: {website}, handler: url => url.endsWith('/robots.txt') && new Response('User-agent: JayTMediaBot\nDisallow: /private')});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.reason, 'ROBOTS_BLOCKED');
 assert.deepEqual(f.calls.map(c => c.url), ['https://venue.example/robots.txt']);
});

test('website chuyển hướng: trang cuối làm nguồn -> giải ảnh tương đối và kiểm robots từng host', async t => {
 const website = 'https://venue.example/cafe', finalPage = 'https://official.example/menu/';
 const f = await fixture(t, {tags: {website}, handler: url => url === website ?
  new Response('', {status: 302, headers: {location: finalPage}}) : url === finalPage && new Response('<meta name="twitter:image" content="photo.png">')});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, 'https://official.example/menu/photo.png');
 assert.equal(f.row.page_url, finalPage);
 assert.ok(f.calls.findIndex(c => c.url === 'https://official.example/robots.txt') < f.calls.findIndex(c => c.url === finalPage));
 assert.ok(f.delays.every(ms => ms >= 2000));
 assert.ok(f.calls.every(c => c.init.headers['user-agent'].startsWith('JayTMediaBot/')));
 assert.ok(f.calls.every(c => c.init.redirect === 'manual' && c.init.credentials === 'omit' && c.init.signal instanceof AbortSignal));
});

test('website timeout: tín hiệu 15 giây -> MISSING, không tải ảnh', async t => {
 const timeout = AbortSignal.timeout;
 t.mock.method(AbortSignal, 'timeout', ms => { assert.equal(ms, 15000); return AbortSignal.abort(Error('WEBSITE_TIMEOUT')); });
 const f = await fixture(t, {tags: {website: 'https://venue.example/cafe'}, handler: (url, init) => {
  if (!url.endsWith('/robots.txt')) init.signal.throwIfAborted();
 }});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.reason, 'WEBSITE_TIMEOUT');
 assert.equal(f.calls.some(c => c.url === source), false);
 t.mock.restoreAll(); assert.equal(AbortSignal.timeout, timeout);
});

test('website hàng đợi: 58 nguồn đều HTTP 503 -> xử lý hết, không có ACTIVE giả', async t => {
 const f = await fixture(t, {options: {execute: false}}), input = join(f.root, 'state/out/danang-osm-venues.json');
 const data = JSON.parse(await readFile(input, 'utf8'));
 data.venues = Array.from({length: 58}, (_, i) => ({...data.venues[0], id: `osm-node-${i + 1}`, tags: {website: `https://venue.example/cafe-${i}`}}));
 await writeFile(input, JSON.stringify(data));
 const calls = [], delays = [];
 const result = await runDanangMedia({...f.args, execute: true, limit: 100, wait: async ms => delays.push(ms), fetchImpl: async url => {
  calls.push(url); return url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response('', {status: 503});
 }});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.equal(result.active, 0); assert.equal(result.missing, data.venues.length);
 assert.equal(calls.filter(url => !url.endsWith('/robots.txt')).length, data.venues.length);
 assert.ok(ledger.records.every(row => row.status === 'MISSING' && row.file === null && row.reason === 'SOURCE_HTTP_503'));
 assert.ok(delays.every(ms => ms >= 2000));
});

async function websiteQueue(t, count, run = runDanangMedia) {
 const f = await fixture(t, {options: {execute: false}});
 const venues = Array.from({length: 269}, (_, i) => ({id: `osm-node-${i + 1}`, category: 'cafe',
  source: 'fixture', observed_at: new Date(NOW).toISOString(), tags: i < 269 - count ? {} :
   {[i % 2 ? 'website' : 'contact:website']: `https://venue.example/cafe-${i}`}}));
 await writeFile(join(f.root, 'state/out/danang-osm-venues.json'), JSON.stringify({fixtureOnly: true, venues}));
 const pages = [];
 const result = await run({...f.args, execute: true, limit: 100, fetchImpl: async url => {
  if (url.endsWith('/robots.txt')) return new Response('', {status: 404});
  pages.push(url); return new Response('', {status: 503});
 }});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 return {pages, result, ledger, expected: venues.filter(v => v.tags.website || v.tags['contact:website'])
  .slice(0, 100).map(v => v.tags.website || v.tags['contact:website'])};
}

for (const count of [0, 1, 58, 100, 101]) test(`ưu tiên website: ${count} nguồn ở cuối 269 quán -> chọn trước trong giới hạn 100`, async t => {
 const {pages, result, ledger, expected} = await websiteQueue(t, count);
 assert.deepEqual(pages, expected);
 assert.equal(result.active, 0); assert.equal(result.missing, result.selected);
 assert.ok(ledger.records.every(row => row.status === 'MISSING' && row.file === null && row.fetched_at === new Date(NOW).toISOString()));
 assert.equal(ledger.records.filter(row => row.reason === 'SOURCE_HTTP_503').length, expected.length);
 assert.ok(ledger.records.filter(row => row.reason !== 'SOURCE_HTTP_503').every(row => row.reason === 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING'));
});

test('ưu tiên website: bỏ sắp xếp -> phép kiểm hàng đợi phát hiện thiếu nguồn', async t => {
 const original = await readFile(new URL('../scripts/danang-media-job.mjs', import.meta.url), 'utf8');
 const needle = 'Number(hasWebsite(b)) - Number(hasWebsite(a))';
 assert.ok(original.includes(needle));
 const file = resolve('scripts', `.V2-10629-mutant-${process.pid}.mjs`);
 try {
  await writeFile(file, original.replace(needle, '0'));
  const {runDanangMedia: brokenRun} = await import(pathToFileURL(file).href);
  const {pages, expected} = await websiteQueue(t, 58, brokenRun);
  assert.throws(() => assert.deepEqual(pages, expected), assert.AssertionError);
 } finally { await rm(file, {force: true}); }
});

test('lịch ảnh: chỉ kỳ thật hai giờ hoặc thủ công -> execute 100 quán, audit trước xuất snapshot', async () => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 const step = workflow.split(/(?=^      - name:)/m).find(block => block.includes('node scripts/danang-media-job.mjs --execute'));
 assert.ok(step);
 assert.match(step, /if: env\.FIXTURES != 'true' && \(github\.event_name == 'workflow_dispatch' \|\| github\.event\.schedule == '0 \*\/2 \* \* \*'\)/);
 assert.match(step, /node scripts\/danang-media-job\.mjs --execute --limit=100\s+node scripts\/danang-media-job\.mjs --audit/);
 assert.ok(workflow.indexOf('run: node scripts/danang-osm-job.mjs') < workflow.indexOf(step));
 assert.ok(workflow.indexOf(step) < workflow.indexOf('run: node scripts/cloud-feed-jobs.mjs --live'));
 assert.match(workflow, /run: node --test tests\/danang-media-job\.test\.mjs tests\/danang-photo-wiring\.test\.mjs/);
});

test('website test bắt lỗi: đổi source_url đầu ra -> kiểm URL chính xác thất bại', async t => {
 const f = await fixture(t, {tags: {website: 'https://venue.example/cafe'}, handler: url => url.endsWith('/cafe') && new Response(`<meta name="twitter:image" content="${source}">`)});
 assert.equal(f.row.source_url, source);
 f.row.source_url = 'https://wrong.example/photo.png';
 assert.throws(() => assert.equal(f.row.source_url, source), {code: 'ERR_ASSERTION'});
});

for (const declared of [false, true]) for (const extra of [0, 1])
test(`website: HTML ${1024 * 1024 + extra} byte, content-length=${declared} -> ${extra ? 'MISSING' : 'ACTIVE'}`, async t => {
 const meta = '<meta property="og:image" content="/photo.png">';
 const html = meta + ' '.repeat(1024 * 1024 + extra - Buffer.byteLength(meta));
 const f = await websiteFixture(t, html, {handler: url => url.endsWith('/cafe') && new Response(html,
  {headers: declared ? {'content-length': String(Buffer.byteLength(html))} : {}})});
 assert.equal(f.row.status, extra ? 'MISSING' : 'ACTIVE');
 if (extra) { assert.equal(f.row.reason, 'RESPONSE_TOO_LARGE'); assert.equal(f.row.file, null); }
 assert.equal(f.calls.some(c => c.url === source), extra === 0);
});

test('website: robots chặn trang -> không GET trang, không tải ảnh', async t => {
 const f = await websiteFixture(t, '<meta property="og:image" content="/photo.png">', {handler: url =>
  url.endsWith('/robots.txt') && new Response('User-agent: JayTMediaBot\nDisallow: /cafe')});
 assert.equal(f.row.reason, 'ROBOTS_BLOCKED'); assert.equal(f.row.status, 'MISSING');
 assert.equal(f.calls.some(c => c.url.endsWith('/cafe')), false);
});

test('website: redirect HTTPS -> lấy ảnh tương đối theo trang cuối, robots từng host và chờ ít nhất hai giây', async t => {
 const f = await websiteFixture(t, '', {handler: url => url.endsWith('/cafe') ?
  new Response('', {status: 302, headers: {location: 'https://official.example/menu/'}}) :
  url === 'https://official.example/menu/' && new Response('<meta name="twitter:image" content="photo.png">')});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.page_url, 'https://official.example/menu/');
 assert.equal(f.row.source_url, 'https://official.example/menu/photo.png');
 assert.ok(f.calls.some(c => c.url === 'https://official.example/robots.txt'));
 assert.equal(f.delays.length, f.calls.length - 1); assert.ok(f.delays.every(ms => ms >= 2000));
 for (const {init} of f.calls) { assert.match(init.headers['user-agent'], /^JayTMediaBot\//); assert.equal(init.redirect, 'manual'); }
});

test('website: timeout 15 giây và lỗi toàn bộ hàng đợi -> ghi MISSING cho từng quán', async t => {
 const timeout = AbortSignal.timeout;
 t.mock.method(AbortSignal, 'timeout', ms => { assert.equal(ms, 15000); return timeout(ms); });
 const f = await websiteFixture(t, '', {options: {execute: false}});
 const inputPath = join(f.root, 'state/out/danang-osm-venues.json');
 const input = JSON.parse(await readFile(inputPath, 'utf8'));
 for (const venue of input.venues) venue.tags = {website: 'https://venue.example/cafe'};
 await writeFile(inputPath, JSON.stringify(input));
 const result = await runDanangMedia({...f.args, execute: true, fetchImpl: async url =>
  url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : Promise.reject(new DOMException('fixture timeout', 'TimeoutError'))});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.equal(result.missing, input.venues.length); assert.equal(result.active, 0);
 assert.ok(ledger.records.every(row => row.status === 'MISSING' && row.reason === 'fixture timeout' && row.file === null));
});

test('website: input thật 12 quán, HTML giả -> HTTPS có ảnh đạt, HTTP bị loại, không gọi mạng thật', async t => {
 const input = JSON.parse(await readFile(new URL('./fixtures/real/danang-osm-venues-with-website.json', import.meta.url), 'utf8'));
 const f = await websiteFixture(t, '', {options: {execute: false}});
 const file = join(f.root, 'state/out/danang-osm-venues.json'), data = JSON.parse(await readFile(file, 'utf8'));
 const venues = input.venues.map(v => ({...v, source: 'fixture', observed_at: new Date(NOW).toISOString()}));
 await writeFile(file, JSON.stringify({fixtureOnly: true, venues: [...venues, ...data.venues.slice(0, Math.max(0, 15 - venues.length))]}));
 const calls = [];
 const result = await runDanangMedia({...f.args, execute: true, fetchImpl: async url => {
  calls.push(url);
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
  if (url.endsWith('/photo.png')) return new Response(PHOTO, {headers: {'content-type': 'image/png'}});
  return new Response('<meta name="twitter:image" content="/photo.png">');
 }});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 const https = venues.filter(v => v.tags.website.startsWith('https://'));
 assert.equal(result.active, Math.min(1, https.length)); // Identical fixture pixels cannot approve different venues.
 for (const venue of venues) {
  const row = ledger.records.find(r => r.venue_id === venue.id);
  assert.ok(row);
  if (!venue.tags.website.startsWith('https://')) { assert.equal(row.status, 'MISSING'); assert.equal(row.reason, 'SOURCE_URL_FORBIDDEN'); }
 }
 assert.ok(calls.every(url => url.startsWith('https://')));
});

test('website: cố ý tăng trần HTML lên 2 MB -> hợp đồng 1 MB bắt được lỗi', async t => {
 const file = resolve('scripts/danang-media-job.mjs'), original = await readFile(file, 'utf8');
 const mutated = original.replace('request(publicUrl(website).href, {max: 1024 * 1024})', 'request(publicUrl(website).href, {max: 2 * 1024 * 1024})');
 assert.notEqual(mutated, original);
 const code = mutated.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
  (_, start, path, end) => start + pathToFileURL(resolve(dirname(file), path)).href + end);
 const broken = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
 const html = '<meta property="og:image" content="/photo.png">' + ' '.repeat(1024 * 1024);
 const f = await websiteFixture(t, html);
 const check = row => { assert.equal(row.status, 'MISSING'); assert.equal(row.reason, 'RESPONSE_TOO_LARGE'); };
 check(f.row);
 await broken.runDanangMedia(f.args);
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.throws(() => check(ledger.records.find(row => row.venue_id === f.row.venue_id)), assert.AssertionError);
});

for (const image of ['not-a-url', 'https://maps.google.com/photo.jpg']) test(`nguồn dự phòng: tag ${image} sai -> dùng ảnh website chính chủ`, async t => {
 const f = await fixture(t, {tags: {image, website: 'https://venue.example/cafe'},
  handler: url => url.endsWith('/cafe') && new Response('<meta property="og:image" content="/photo.png">')});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, source);
 assert.equal(f.row.page_url, 'https://venue.example/cafe');
 assert.equal(f.calls.some(c => c.url === image), false);
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: 1, findings: []});
});

test('nguồn dự phòng: ảnh OSM 404 -> dùng ảnh og:image còn tải được', async t => {
 const f = await fixture(t, {tags: {image: 'https://venue.example/gone.png', website: 'https://venue.example/cafe'}, handler: url =>
  url.endsWith('/cafe') ? new Response('<meta property="og:image" content="/photo.png">') : url.endsWith('/gone.png') && new Response('', {status: 404})});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.source_url, source);
 assert.equal(f.row.origin, 'official-og-image'); assert.equal(f.row.reason, undefined);
});

test('nguồn dự phòng: mọi nguồn lỗi -> giữ cả lỗi ảnh và lỗi website', async t => {
 const f = await fixture(t, {tags: {image: source, website: 'https://venue.example/cafe'}, handler: url =>
  url.endsWith('/cafe') ? new Response('<html></html>') : url === source && new Response('', {status: 404})});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.file, null);
 assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING;SOURCE_HTTP_404');
 assert.equal(f.result.missing, f.result.total);
});

test('nguồn dự phòng: URL sai và Commons thiếu quyền -> ghi đủ lý do, không tải ảnh', async t => {
 const f = await fixture(t, {tags: {image: 'invalid', wikimedia_commons: 'File:Quan.jpg'}, handler: url =>
  url.includes('/w/api.php') && Response.json({query: {pages: {1: {imageinfo: [{url: source}]}}}})});
 assert.equal(f.row.status, 'MISSING');
 assert.equal(f.row.reason, 'SOURCE_URL_INVALID;COMMONS_LICENSE_OR_ATTRIBUTION_MISSING');
 assert.equal(f.calls.some(c => c.url === source), false);
});

test('Commons: đúng file OSM, giấy phép và tác giả -> lưu ghi công', async t => {
 const f = await fixture(t, {tags: {wikimedia_commons: 'File:Quan Da Nang.jpg'}, handler: url => url.includes('/w/api.php') && Response.json({query: {pages: {1: {imageinfo: [{url: source, descriptionurl: 'https://commons.wikimedia.org/wiki/File:Quan_Da_Nang.jpg', extmetadata: {LicenseShortName: {value: 'CC BY-SA 4.0'}, Artist: {value: '<b>Tác giả</b>'}}}]}}}})});
 assert.equal(f.row.status, 'ACTIVE'); assert.equal(f.row.license, 'CC BY-SA 4.0'); assert.equal(f.row.attribution, 'Tác giả');
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: 1, findings: []});
});

for (const [field, value] of [['license', undefined], ['attribution', undefined], ['license', 'CC BY-NC 4.0'], ['attribution', '   ']]) test(`img-audit Commons: ${field}=${value} -> FAIL sau khi làm hỏng sổ`, async t => {
 const f = await fixture(t, {tags: {wikimedia_commons: 'File:Quan.jpg'}, handler: url => url.includes('/w/api.php') &&
  Response.json({query: {pages: {1: {imageinfo: [{url: source, descriptionurl: 'https://commons.wikimedia.org/wiki/File:Quan.jpg',
   extmetadata: {LicenseShortName: {value: 'CC BY 4.0'}, Artist: {value: 'Tác giả'}}}]}}}})});
 assert.equal(f.row.status, 'ACTIVE');
 f.row[field] = value; await writeFile(join(f.root, LEDGER), JSON.stringify(f.ledger));
 const audit = await auditDanangLedger({root: f.root, decode: fakeDecode});
 assert.equal(audit.status, 'FAIL'); assert.equal(audit.active, 0);
 assert.deepEqual(audit.findings, [{venue_id: f.row.venue_id, reason: 'LEDGER_COMMONS_ATTRIBUTION_INVALID'}]);
});

test('Commons thiếu quyền -> không dùng ảnh', async t => {
 const f = await fixture(t, {tags: {wikimedia_commons: 'File:Quan.jpg'}, handler: url => url.includes('/w/api.php') && Response.json({query: {pages: {1: {imageinfo: [{url: source}]}}}})});
 assert.equal(f.row.reason, 'COMMONS_LICENSE_OR_ATTRIBUTION_MISSING');
});

for (const [label, image, reason] of [
 ['Google Maps', 'https://maps.google.com/abc.jpg', 'SOURCE_URL_FORBIDDEN'],
 ['URL nội bộ', 'https://127.0.0.1/photo.jpg', 'SOURCE_URL_FORBIDDEN'],
 ['ảnh AI', 'https://venue.example/ai-generated.jpg', 'AI_IMAGE_REJECTED']
]) test(`nguồn bị cấm: ${label} -> không gọi mạng`, async t => {
 const f = await fixture(t, {tags: {image}}); assert.equal(f.row.reason, reason); assert.equal(f.calls.length, 0);
});

test('OSM thiếu tags trong snapshot -> tra đúng id, không tìm ảnh theo tên', async t => {
 const f = await fixture(t, {tags: null, handler: url => url.includes('/api/0.6/node/1.json') && Response.json({elements: [{type: 'node', id: 1, tags: {image: source}}]})});
 assert.equal(f.row.status, 'ACTIVE'); assert.ok(f.calls.some(c => c.url.endsWith('/api/0.6/node/1.json')));
});

test('robots: nhóm riêng, wildcard, Allow cùng độ dài và crawl-delay -> đúng luật', () => {
 const robots = 'User-agent: *\nDisallow: /\nUser-agent: JayTMediaBot\nDisallow: /private*\nAllow: /private/open$\nCrawl-delay: 3';
 assert.equal(robotsPolicy(robots, 'https://venue.example/photo').allowed, true);
 assert.equal(robotsPolicy(robots, 'https://venue.example/private/a').allowed, false);
 assert.equal(robotsPolicy(robots, 'https://venue.example/private/open').allowed, true);
 assert.equal(robotsPolicy(robots, 'https://venue.example/private/open/next').allowed, false);
 assert.equal(robotsPolicy(robots, source).delay, 3000);
 assert.equal(robotsPolicy('User-agent: *\nAllow: /a\nDisallow: /a', 'https://venue.example/a').allowed, true);
});

test('chuyển hướng: host đích chặn robots -> dừng trước tải ảnh', async () => {
 const calls = [], pauses = [];
 const request = mediaRequester({wait: async ms => pauses.push(ms), fetchImpl: async url => {
  calls.push(url);
  if (url === 'https://blocked.example/robots.txt') return new Response('User-agent: *\nDisallow: /');
  if (url.endsWith('/robots.txt')) return new Response('', {status: 404});
  return new Response('', {status: 302, headers: {location: 'https://blocked.example/photo'}});
 }});
 await assert.rejects(request(source), /ROBOTS_BLOCKED/);
 assert.ok(!calls.includes('https://blocked.example/photo')); assert.ok(pauses.every(ms => ms >= 2000));
});

test('dry-run: mặc định không mạng, không ghi; giới hạn 14 và 101 bị chặn', async t => {
 const f = await fixture(t, {options: {execute: false}});
 assert.equal(f.result.status, 'DRY_RUN'); assert.equal(f.calls.length, 0);
 await assert.rejects(access(join(f.root, LEDGER)), {code: 'ENOENT'});
 for (const limit of [0, 14, 101, 15.5]) await assert.rejects(runDanangMedia({...f.args, limit}), /LIMIT_MUST_BE_15_TO_100/);
});

test('biên hàng đợi: 16 bản ghi trùng id -> chỉ xử lý một lần', async t => {
 const f = await fixture(t, {options: {execute: false}}), input = join(f.root, 'state/out/danang-osm-venues.json');
 const data = JSON.parse(await readFile(input, 'utf8')); data.venues.push(data.venues[0]); await writeFile(input, JSON.stringify(data));
 const result = await runDanangMedia({...f.args, execute: true}); assert.equal(result.total, 15);
 assert.equal(f.calls.filter(c => c.url === source).length, 1);
});

test('img-audit: cố ý làm hỏng tệp ảnh -> bắt lỗi đầu ra', async t => {
 const f = await fixture(t); await writeFile(join(f.root, f.row.file), Buffer.from('broken'));
 const audit = await auditDanangLedger({root: f.root, decode: fakeDecode});
 assert.equal(audit.status, 'FAIL'); assert.equal(audit.findings.length, 1);
});

test('img-audit: thiếu kích thước nguồn -> FAIL, không suy từ ảnh phái sinh', async t => {
 const f = await fixture(t); delete f.row.quality.width;
 await writeFile(join(f.root, LEDGER), JSON.stringify(f.ledger));
 const audit = await auditDanangLedger({root: f.root, decode: fakeDecode});
 assert.equal(audit.status, 'FAIL'); assert.equal(audit.findings[0].reason, 'LEDGER_QUALITY_INVALID');
});

test('ảnh phái sinh sai tỉ lệ -> MISSING, không ghi tệp ảnh', async t => {
 const f = await fixture(t, {options: {decode: async data => data.equals(WEBP) ? {width: 479, height: 320} : decodeImage(data)}});
 assert.equal(f.row.status, 'MISSING'); assert.equal(f.row.reason, 'DERIVATIVE_DIMENSIONS_INVALID');
 assert.equal(f.row.file, null);
});

test('tải lại ảnh hỏng -> MISSING và gỡ tệp cũ, không để ảnh hết kiểm', async t => {
 const f = await fixture(t);
 await runDanangMedia({...f.args, fetchImpl: async url => url.endsWith('/robots.txt') ? new Response('') : new Response('', {status: 404})});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 assert.equal(ledger.records.find(r => r.venue_id === f.row.venue_id).status, 'MISSING');
 await assert.rejects(access(join(f.root, f.row.file)), {code: 'ENOENT'});
});

test('tối ưu thật: PNG -> WebP giải mã được 480×320', async t => {
 const decoder = process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'win32' ? 'magick' : 'convert');
 if (spawnSync(decoder, ['-version'], {windowsHide: true}).error?.code === 'ENOENT') { t.skip('Host chưa có ImageMagick; kiểm ở pha 2'); return; }
 const result = await optimizePhoto(PHOTO, {decoder}), raster = await decodeImage(result, {decoder});
 assert.equal(result.toString('ascii', 8, 12), 'WEBP');
 assert.deepEqual([raster.originalWidth, raster.originalHeight], [480, 320]);
});

test('website cắt khoảng trắng: website rỗng rơi sang contact:website -> ACTIVE và đếm đúng withWebsite', async t => {
 const f = await websiteFixture(t, '<meta property="og:image" content="/photo.png">', {
  tags: {website: '   ', 'contact:website': '  https://venue.example/cafe  '}
 });
 assert.equal(f.result.withWebsite, 1);
 assert.equal(f.row.status, 'ACTIVE');
 assert.equal(f.row.page_url, 'https://venue.example/cafe');
 assert.equal(f.row.source_url, source);
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: 1, findings: []});
});

test('website chỉ có khoảng trắng: không có contact:website -> withWebsite=0, MISSING không gọi mạng', async t => {
 const f = await fixture(t, {tags: {website: '   '}});
 assert.equal(f.result.withWebsite, 0);
 assert.equal(f.row.status, 'MISSING');
 assert.equal(f.row.file, null);
 assert.equal(f.row.reason, 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING');
 assert.equal(f.calls.length, 0);
});

for (const [label, html, origin] of [
 ['og:image:secure_url', '<meta property="og:image:secure_url" content="/photo.png">', 'official-og-image'],
 ['og:image:url', '<meta property="og:image:url" content="/photo.png">', 'official-og-image'],
 ['twitter:image:src', '<meta name="twitter:image:src" content="/photo.png">', 'official-twitter-image'],
 ['og:image:secure_url ưu tiên trước twitter:image:src', '<meta name="twitter:image:src" content="/other.png"><meta property="og:image:secure_url" content="/photo.png">', 'official-og-image']
]) test(`website biến thể thẻ meta: ${label} -> ACTIVE đúng nguồn`, async t => {
 const f = await websiteFixture(t, html);
 assert.equal(f.row.status, 'ACTIVE');
 assert.equal(f.row.origin, origin);
 assert.equal(f.row.source_url, source);
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: 1, findings: []});
});

for (const html of [
 '<meta property="og:image:secure_url" content=" ">',
 '<meta property="og:image:url">',
 '<meta name="twitter:image:src" content="   ">'
]) test(`website biến thể thẻ meta rỗng (${html}) -> MISSING không tải ảnh`, async t => {
 const f = await websiteFixture(t, html);
 assert.equal(f.row.status, 'MISSING');
 assert.equal(f.row.file, null);
 assert.equal(f.row.reason, 'WEBSITE_OG_IMAGE_MISSING');
 assert.equal(f.calls.some(c => c.url === source), false);
});

test('fixture V2-10629: hàng đợi ưu tiên website, kiểm đủ ACTIVE và các điều kiện loại thật', async t => {
 const fixtureData = JSON.parse(await readFile(new URL('./fixtures/V2-10629/venues.json', import.meta.url), 'utf8'));
 const f = await fixture(t, {options: {execute: false}});
 await writeFile(join(f.root, 'state/out/danang-osm-venues.json'), JSON.stringify(fixtureData));
 const websiteExpected = fixtureData.venues.filter(v => (v.tags?.website ?? '').trim() || (v.tags?.['contact:website'] ?? '').trim()).length;
 const dry = await runDanangMedia({...f.args, execute: false});
 assert.equal(dry.status, 'DRY_RUN');
 assert.equal(dry.withWebsite, websiteExpected);
 assert.equal(dry.network, false);
 const secondPhoto = png(1081, 720);
 const calls = [], delays = [];
 const result = await runDanangMedia({...f.args, execute: true, wait: async ms => delays.push(ms), fetchImpl: async (url, init) => {
  calls.push({url, init});
  if (url === 'https://blocked-site.example/robots.txt') return new Response('User-agent: JayTMediaBot\nDisallow: /private');
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
  if (url === 'https://og-secure.example/quan') return new Response('<meta property="og:image:secure_url" content="/hero.png">');
  if (url === 'https://og-secure.example/hero.png') return new Response(PHOTO, {headers: {'content-type': 'image/png'}});
  if (url === 'https://twitter-src.example/menu') return new Response('<meta name="twitter:image:src" content="/card.png">');
  if (url === 'https://twitter-src.example/card.png') return new Response(secondPhoto, {headers: {'content-type': 'image/png'}});
  if (url === 'https://no-meta.example/quan') return new Response('<html><head><title>Quán Đà Nẵng</title></head></html>');
  return new Response('', {status: 404});
 }});
 const ledger = JSON.parse(await readFile(join(f.root, LEDGER), 'utf8'));
 const byId = id => ledger.records.find(r => r.venue_id === id);
 assert.equal(result.withWebsite, websiteExpected);
 assert.equal(result.active + result.missing, result.selected);
 assert.equal(byId('osm-node-9011').status, 'ACTIVE');
 assert.equal(byId('osm-node-9011').origin, 'official-og-image');
 assert.equal(byId('osm-node-9012').status, 'ACTIVE');
 assert.equal(byId('osm-node-9012').origin, 'official-twitter-image');
 assert.equal(byId('osm-node-9013').status, 'MISSING');
 assert.equal(byId('osm-node-9013').reason, 'SOURCE_URL_FORBIDDEN');
 assert.equal(byId('osm-node-9014').status, 'MISSING');
 assert.equal(byId('osm-node-9014').reason, 'ROBOTS_BLOCKED');
 assert.equal(byId('osm-node-9015').status, 'MISSING');
 assert.equal(byId('osm-node-9015').reason, 'WEBSITE_OG_IMAGE_MISSING');
 assert.equal(byId('osm-node-9010').status, 'MISSING');
 assert.equal(byId('osm-node-9010').reason, 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING');
 assert.ok(delays.every(ms => ms >= 2000));
 assert.ok(calls.every(c => c.init.headers['user-agent'].startsWith('JayTMediaBot/')));
 assert.deepEqual(await auditDanangLedger({root: f.root, decode: fakeDecode}), {status: 'PASS', active: result.active, findings: []});
});
