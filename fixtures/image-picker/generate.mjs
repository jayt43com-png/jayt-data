// Procedural diagnostic fixtures, not photographs, real feed captures or assets
// permitted for publication. Expected choices are specified before scoring.
import {writeFile, mkdir} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

const table = Array.from({length: 256}, (_, i) => {
 let c = i; for (let n = 0; n < 8; n++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1; return c >>> 0;
});
function chunk(type, data) {
 const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(data.length + 12);
 out.writeUInt32BE(data.length); body.copy(out, 4); let c = 0xffffffff;
 for (const b of body) c = table[(c ^ b) & 255] ^ c >>> 8;
 out.writeUInt32BE((c ^ 0xffffffff) >>> 0, out.length - 4); return out;
}
function png(width, height, pixel, level = 9) {
 const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
 const raw = Buffer.alloc((width * 3 + 1) * height);
 for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const rgb = pixel(x / width, y / height); for (let c = 0; c < 3; c++) raw[y * (width * 3 + 1) + 1 + x * 3 + c] = rgb[c];
 }
 return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, {level})), chunk('IEND', Buffer.alloc(0))]);
}
function object(x, y, kind = 'a') {
 if (kind === 'b') {
  if ((x - .5) ** 2 / .12 + (y - .55) ** 2 / .09 < 1) return [45, 115, 60];
  if (x > .57 && x < .67 && y > .15 && y < .53) return [90, 65, 30];
 } else {
  if (x > .27 && x < .68 && y > .24 && y < .81) return y < .35 ? [30, 40, 50] : [70, 110, 155];
  if (x > .68 && x < .77 && y > .38 && y < .55) return [30, 40, 50];
 }
 return [250, 250, 250];
}
const root = new URL('./', import.meta.url); await mkdir(root, {recursive: true});
const specs = [
 ['clean-a', 640, 640, (x, y) => object(x, y)], ['clean-b', 640, 640, (x, y) => object(x, y, 'b')],
 ['band-a', 640, 640, (x, y) => y < .15 ? (y > .04 && y < .095 && Math.floor(x * 32) % 2 ? [255, 255, 255] : [220, 40, 20]) : object(x, y)],
 ['band-black', 640, 640, (x, y) => y < .18 ? (y > .04 && y < .1 && Math.floor(x * 32) % 2 ? [255, 255, 255] : [25, 25, 25]) : object(x, y, 'b')],
 ['band-white', 640, 640, (x, y) => y > .04 && y < .1 && Math.floor(x * 32) % 2 ? [15, 15, 15] : object(x, y)],
 ['small-a', 96, 96, (x, y) => object(x, y)], ['wide-a', 960, 160, (x, y) => object(x, y)],
 ['blank', 640, 640, () => [255, 255, 255]],
 ['duplicate-a', 640, 640, (x, y) => object(x, y), 1],
 ['bright-a', 640, 640, (x, y) => object(x, y).map(c => Math.min(255, c + 3))],
 ['resized-a', 320, 320, (x, y) => object(x, y)]
];
for (const [name, width, height, pixel, level] of specs) await writeFile(new URL(name + '.png', root), png(width, height, pixel, level));
const labels = [
 [['band-a', 'clean-a', 'small-a'], 'clean-a'], [['band-a', 'small-a', 'clean-a'], 'clean-a'],
 [['band-black', 'clean-b'], 'clean-b'], [['small-a', 'clean-a'], 'clean-a'],
 [['wide-a', 'clean-a'], 'clean-a'], [['blank', 'clean-b'], 'clean-b'],
 [['clean-a', 'band-a'], 'clean-a'], [['band-white', 'clean-a'], 'clean-a'],
 [['small-a', 'band-a', 'clean-b'], 'clean-b'], [['blank', 'wide-a', 'clean-a'], 'clean-a'],
 [['band-black', 'small-a', 'clean-b'], 'clean-b'], [['band-white', 'blank', 'clean-a'], 'clean-a']
].map(([images, expected], i) => ({id: 'choice-' + (i + 1), images, expected}));
await writeFile(new URL('labels.json', root), JSON.stringify({fixtureOnly: true, labelBasis: 'Expected diagnostic choices specified manually in generate.mjs; not a human-labelled real-feed benchmark.', cases: labels,
 duplicatePairs: [['clean-a', 'duplicate-a'], ['clean-a', 'bright-a'], ['clean-a', 'resized-a']], distinctPairs: [['clean-a', 'clean-b']]}, null, 1) + '\n');
const image = name => ({url: 'https://cf.shopee.vn/file/jayt-fixture-' + name + '.png', fixtureFile: name + '.png', width: 640, height: 640});
const product = (id, block, names) => ({id, block, platform: 'shopee', product_url: 'https://shopee.vn/product/800001/' + id,
 aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=' + encodeURIComponent('https://shopee.vn/product/800001/' + id),
 feed: {type: 'product-feed', official: true, provider: 'ACCESSTRADE_DATAFEED', campaignId: '4751584435713464237', source_url: 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn', observed_at: '2026-11-08T00:00:00Z'}, images: names.map(image)});
await writeFile(new URL('feed.json', root), JSON.stringify({schema: 'jayt-product-images-v1', fixtureOnly: true,
 note: 'Diagnostic shapes only. No real product, rights, redirect or publishable feed evidence.',
 products: [product('900001', 'home', ['band-a', 'clean-a', 'small-a']), product('900002', 'deals', ['duplicate-a']),
 product('900003', 'books', ['band-black', 'clean-b']), product('900001', 'saved', ['bright-a'])]}, null, 1) + '\n');
process.stdout.write('Diagnostic image fixtures written locally: ' + fileURLToPath(root) + '\n');
